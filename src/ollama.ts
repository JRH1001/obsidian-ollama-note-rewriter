import { requestUrl, type RequestUrlResponse } from 'obsidian';
import { EmptyResponseError, type ChatMessage, type ChatOptions, type LlmClient } from './types';

/**
 * Ollama-Client über Obsidians `requestUrl` (kein CORS-Problem, kein OLLAMA_ORIGINS nötig).
 * Nicht-streamend: Abbruch greift daher zwischen den Abschnitten.
 */
export class OllamaClient implements LlmClient {
	private readonly base: string;

	constructor(
		baseUrl: string,
		private readonly model: string,
	) {
		this.base = baseUrl.replace(/\/+$/, '');
	}

	private async post(path: string, body: unknown): Promise<RequestUrlResponse> {
		try {
			return await requestUrl({
				url: this.base + path,
				method: 'POST',
				contentType: 'application/json',
				body: JSON.stringify(body),
				throw: false,
			});
		} catch (e) {
			throw this.unreachable(e);
		}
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

	async chat(messages: ChatMessage[], options: ChatOptions): Promise<string> {
		const body: Record<string, unknown> = {
			model: this.model,
			messages,
			stream: false,
			think: false, // Denkphase aus: schneller, und die Ausgabe enthält nur das Ergebnis
			keep_alive: '15m',
			options: { temperature: options.temperature, num_ctx: options.numCtx },
		};
		let res = await this.post('/api/chat', body);
		if (res.status === 400 && /think/i.test(res.text)) {
			delete body.think; // Modell kennt den Parameter nicht
			res = await this.post('/api/chat', body);
		}
		if (res.status !== 200) {
			let msg = res.text;
			try {
				msg = (res.json as { error?: string }).error ?? msg;
			} catch {
				/* kein JSON */
			}
			throw new Error(`Ollama-Fehler (HTTP ${res.status}): ${msg}`);
		}
		const content = (res.json as { message?: { content?: string } }).message?.content ?? '';
		if (content.trim() === '') throw new EmptyResponseError();
		return content;
	}
}
