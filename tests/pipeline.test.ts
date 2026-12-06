import { describe, expect, it } from 'vitest';
import { rewriteSection } from '../src/pipeline';
import { CancelledError, EmptyResponseError, type ChatMessage, type LlmClient } from '../src/types';
import { EchoLlm, OPTS } from './helpers';

const sec = (body: string[], title = 'Titel') => ({ id: 's1', depth: 2, title, body });

class ScriptedLlm implements LlmClient {
	calls: ChatMessage[][] = [];
	constructor(private replies: (string | Error)[]) {}
	async chat(messages: ChatMessage[]): Promise<string> {
		this.calls.push(messages);
		const r = this.replies[Math.min(this.calls.length - 1, this.replies.length - 1)];
		if (r instanceof Error) throw r;
		return r;
	}
}

describe('rewriteSection', () => {
	it('akzeptiert eine gute Antwort im ersten Versuch und korrigiert den Titel', async () => {
		const llm = new ScriptedLlm(['TITEL: Verallgemeinerung\n- für reelles a (statt natürlichem)\n\t- für k = 0']);
		const r = await rewriteSection(
			sec(['für reelles a(statt natürlichem)', '- für k = 0'], 'Veralgemeinerung'),
			llm,
			OPTS,
		);
		expect(r.status).toBe('ok');
		expect(r.attempts).toBe(1);
		expect(r.title).toBe('Verallgemeinerung');
		expect(r.lines).toEqual(['- für reelles a (statt natürlichem)', '\t- für k = 0']);
	});

	it('wiederholt mit Feedback, wenn ein Platzhalter fehlt', async () => {
		const llm = new ScriptedLlm(['TITEL: T\n- Text', 'TITEL: T\n- Text\n- ⟦P1⟧']);
		const r = await rewriteSection(sec(['- Text', '- ![[a.png]]']), llm, OPTS);
		expect(r.status).toBe('ok');
		expect(r.attempts).toBe(2);
		expect(llm.calls[1][llm.calls[1].length - 1].content).toContain('Platzhalter ⟦P1⟧ fehlt');
		expect(r.lines).toEqual(['- Text', '- ![[a.png]]']);
	});

	it('fällt auf deterministisch formatierten Originaltext zurück, wenn das Modell Inhalt verändert', async () => {
		const llm = new ScriptedLlm(['TITEL: T\n- ganz anderer Inhalt hier']);
		const r = await rewriteSection(sec(['Originaltext eins', 'Originaltext zwei'], 'T'), llm, OPTS);
		expect(r.status).toBe('fallback');
		expect(r.attempts).toBe(3);
		expect(r.lines).toEqual(['- Originaltext eins', '- Originaltext zwei']);
		expect(r.problems[0]).toContain('Inhalt weicht ab');
	});

	it('erkennt veränderte Formeln, Tags und Links (Stufe B)', async () => {
		const input = ['- Es gilt $x^2$ siehe [[Notiz]] #mathe'];
		const bad = new ScriptedLlm(['TITEL: T\n- Es gilt $x^3$ siehe [[Notiz]] #mathe']);
		const r = await rewriteSection(sec(input, 'T'), bad, { ...OPTS, maxAttempts: 1 });
		expect(r.status).toBe('fallback');
		expect(r.problems.join(' ')).toContain('$x^2$');
	});

	it('Block-Platzhalter müssen allein in ihrer Zeile stehen', async () => {
		const llm = new ScriptedLlm(['TITEL: T\n- Formel ⟦P1⟧ hier', 'TITEL: T\n- Formel hier\n\t- ⟦P1⟧']);
		const r = await rewriteSection(sec(['- Formel hier', '- $$', 'a=b', '$$']), llm, OPTS);
		expect(r.attempts).toBe(2);
		expect(r.lines.join('\n')).toContain('\t- $$\n\t  a=b\n\t  $$');
	});

	it('überspringt Abschnitte ohne Fließtext (nur Bild) ohne LLM-Aufruf', async () => {
		const llm = new EchoLlm();
		const r = await rewriteSection(sec(['![[a.png]]']), llm, OPTS);
		expect(r.status).toBe('skipped');
		expect(llm.calls).toBe(0);
		expect(r.lines).toEqual(['- ![[a.png]]']);
	});

	it('leere Antworten zählen als Fehlversuch, andere Fehler brechen ab', async () => {
		const ok = new ScriptedLlm([new EmptyResponseError(), 'TITEL: T\n- Text']);
		expect((await rewriteSection(sec(['Text'], 'T'), ok, OPTS)).status).toBe('ok');
		const boom = new ScriptedLlm([new Error('Verbindung abgelehnt')]);
		await expect(rewriteSection(sec(['Text']), boom, OPTS)).rejects.toThrow('Verbindung abgelehnt');
	});

	it('bricht bei Abbruch-Flag ab', async () => {
		await expect(
			rewriteSection(sec(['Text']), new EchoLlm(), { ...OPTS, isCancelled: () => true }),
		).rejects.toBeInstanceOf(CancelledError);
	});

	it('zerlegt lange Abschnitte in Teile und setzt sie zusammen', async () => {
		const body = Array.from({ length: 6 }, (_, i) => `- Punkt ${i}\n\t- Detail ${i}`).join('\n').split('\n');
		const llm = new EchoLlm();
		const r = await rewriteSection(sec(body), llm, { ...OPTS, maxChunkChars: 40 });
		expect(llm.calls).toBeGreaterThan(1);
		expect(r.status).toBe('ok');
		expect(r.lines).toEqual(body);
	});
});

import { BASE_CTX, estimateCtx } from '../src/pipeline';
describe('estimateCtx', () => {
	it('bleibt für normale Abschnitte konstant (kein Modell-Reload in Ollama)', () => {
		expect(estimateCtx(100)).toBe(BASE_CTX);
		expect(estimateCtx(6500)).toBe(BASE_CTX);
		expect(estimateCtx(40000)).toBeGreaterThan(BASE_CTX);
	});
});

describe('Abbruch und Fortschritt werden an das Modell durchgereicht', () => {
	it('signal/onProgress erreichen den Client; abgebrochenes Signal stoppt vor dem Aufruf', async () => {
		const seen: { signal?: AbortSignal; onProgress?: (n: number) => void }[] = [];
		const llm: LlmClient = {
			chat: async (_m, o) => (seen.push(o), 'TITEL: T\n- Text'),
		};
		const ac = new AbortController();
		const progress = (_: number) => undefined;
		await rewriteSection(sec(['Text'], 'T'), llm, { ...OPTS, signal: ac.signal, onStream: progress });
		expect(seen[0].signal).toBe(ac.signal);
		expect(seen[0].onProgress).toBe(progress);
		ac.abort();
		await expect(rewriteSection(sec(['Text'], 'T'), llm, { ...OPTS, signal: ac.signal })).rejects.toBeInstanceOf(CancelledError);
		expect(seen).toHaveLength(1);
	});
});
