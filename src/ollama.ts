import { requestUrl, type RequestUrlResponse } from 'obsidian';
import { CancelledError, EmptyResponseError, type ChatMessage, type ChatOptions, type LlmClient } from './types';

/** Streaming per fetch nicht möglich (z. B. CORS, Mobil) → Rückfall auf den blockierenden Weg. */
class StreamUnavailable extends Error {}

/**
 * Ollama-Client. Bevorzugt Streaming über `fetch`: die Anfrage lässt sich per AbortSignal sofort
 * abbrechen (Ollama stoppt dann die Generierung) und liefert Live-Fortschritt. Ist das nicht
 * möglich, wird Obsidians `requestUrl` genutzt (kein CORS-Problem, aber nicht abbrechbar).
 */
export class OllamaClient implements LlmClient {
	private readonly base: string;

	constructor(
		baseUrl: string,
		private readonly model: string,
	) {
		this.base = baseUrl.replace(/\/+$/, '');
	}

	private unreachable(e: unknown): Error {
		const detail = e instanceof Error ? e.message : String(e);
		return new Error(`Ollama ist unter ${this.base} nicht erreichbar (${detail}). Läuft „ollama serve“?`);
	}

	async listModels(): Promise<string[]> {
		let res: RequestUrlResponse;
		try {
			res = await requestUrl({ url: this.base + '/api/tags', method: 'GET', throw: false });
		} catch (e) {
			throw this.unreachable(e);
		}
		if (res.status !== 200) throw new Error(`Ollama antwortete mit HTTP ${res.status}.`);
		const models = (res.json as { models?: { name: string }[] }).models ?? [];
		return models.map((m) => m.name).sort();
	}

	/** Wirft eine verständliche Fehlermeldung, wenn Ollama oder das Modell fehlt. */
	async ensureModel(): Promise<void> {
		const names = await this.listModels();
		const wanted = this.model.includes(':') ? this.model : `${this.model}:latest`;
		if (!names.includes(wanted)) {
			throw new Error(`Modell „${this.model}“ ist nicht installiert. Installiere es mit: ollama pull ${this.model}`);
		}
	}

	private body(messages: ChatMessage[], options: ChatOptions, stream: boolean, disableThinking: boolean): Record<string, unknown> {
		const body: Record<string, unknown> = {
			model: this.model,
			messages,
			stream,
			keep_alive: '15m',
			options: { temperature: options.temperature, num_ctx: options.numCtx },
		};
		if (disableThinking) body.think = false; // Denkphase aus: schneller, die Ausgabe enthält nur das Ergebnis
		return body;
	}

	async chat(messages: ChatMessage[], options: ChatOptions): Promise<string> {
		if (options.signal?.aborted) throw new CancelledError();
		if (typeof fetch === 'function') {
			try {
				return await this.chatStream(messages, options, true);
			} catch (e) {
				if (!(e instanceof StreamUnavailable)) throw e;
			}
		}
		return this.chatBlocking(messages, options);
	}

	private async chatStream(messages: ChatMessage[], options: ChatOptions, disableThinking: boolean): Promise<string> {
		let res: Response;
		try {
			res = await fetch(this.base + '/api/chat', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(this.body(messages, options, true, disableThinking)),
				signal: options.signal,
			});
		} catch (e) {
			if (options.signal?.aborted) throw new CancelledError();
			throw new StreamUnavailable(e instanceof Error ? e.message : String(e));
		}
		if (!res.ok) {
			const text = await res.text().catch(() => '');
			if (res.status === 400 && disableThinking && /think/i.test(text)) return this.chatStream(messages, options, false); // Modell kennt `think` nicht
			throw new Error(`Ollama-Fehler (HTTP ${res.status}): ${this.errorText(text)}`);
		}
		if (!res.body) throw new StreamUnavailable('Keine Stream-Antwort');

		const reader = res.body.getReader();
		const decoder = new TextDecoder();
		let buf = '';
		let content = '';
		const handle = (line: string) => {
			const j = JSON.parse(line) as { error?: string; message?: { content?: string } };
			if (j.error) throw new Error(`Ollama-Fehler: ${j.error}`);
			const piece = j.message?.content ?? '';
			if (piece) {
				content += piece;
				options.onProgress?.(content.length);
			}
		};
		try {
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				buf += decoder.decode(value, { stream: true });
				for (let nl = buf.indexOf('\n'); nl >= 0; nl = buf.indexOf('\n')) {
					const line = buf.slice(0, nl).trim();
					buf = buf.slice(nl + 1);
					if (line) handle(line);
				}
			}
			if (buf.trim()) handle(buf.trim());
		} catch (e) {
			if (options.signal?.aborted) throw new CancelledError();
			throw e;
		}
		if (content.trim() === '') throw new EmptyResponseError();
		return content;
	}

	private errorText(text: string): string {
		try {
			return (JSON.parse(text) as { error?: string }).error ?? text;
		} catch {
			return text;
		}
	}

	private async post(body: unknown): Promise<RequestUrlResponse> {
		try {
			return await requestUrl({
				url: this.base + '/api/chat',
				method: 'POST',
				contentType: 'application/json',
				body: JSON.stringify(body),
				throw: false,
			});
		} catch (e) {
			throw this.unreachable(e);
		}
	}

	private async chatBlocking(messages: ChatMessage[], options: ChatOptions): Promise<string> {
		let res = await this.post(this.body(messages, options, false, true));
		if (res.status === 400 && /think/i.test(res.text)) {
			res = await this.post(this.body(messages, options, false, false)); // Modell kennt `think` nicht
		}
		if (res.status !== 200) throw new Error(`Ollama-Fehler (HTTP ${res.status}): ${this.errorText(res.text)}`);
		const content = (res.json as { message?: { content?: string } }).message?.content ?? '';
		if (content.trim() === '') throw new EmptyResponseError();
		options.onProgress?.(content.length);
		return content;
	}
}
