import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Req = { url: string; method?: string; body?: string };
const calls: Req[] = [];
let handler: (r: Req) => { status: number; json?: unknown; text?: string } | Error = () => ({ status: 200, json: {} });

vi.mock('obsidian', () => ({
	requestUrl: async (r: Req) => {
		calls.push(r);
		const res = handler(r);
		if (res instanceof Error) throw res;
		return { status: res.status, json: res.json, text: res.text ?? JSON.stringify(res.json ?? {}) };
	},
	Plugin: class {},
	PluginSettingTab: class {},
	Modal: class {},
	Notice: class {},
	Setting: class {},
	TFile: class {},
	normalizePath: (p: string) => p.replace(/\/+/g, '/'),
}));

import { OllamaClient } from '../src/ollama';
import { CancelledError, EmptyResponseError } from '../src/types';

const opts = { temperature: 0, numCtx: 4096 };
const msgs = [{ role: 'user' as const, content: 'hi' }];

beforeEach(() => {
	calls.length = 0;
	// Standard: Streaming nicht verfügbar → Tests laufen über den blockierenden requestUrl-Weg
	vi.stubGlobal('fetch', () => Promise.reject(new TypeError('fetch failed')));
});

afterEach(() => vi.unstubAllGlobals());

describe('OllamaClient', () => {
	it('chat: sendet non-streaming, think=false, num_ctx und liefert den Inhalt', async () => {
		handler = () => ({ status: 200, json: { message: { content: 'antwort' } } });
		const out = await new OllamaClient('http://localhost:11434/', 'gemma4:26b').chat(msgs, opts);
		expect(out).toBe('antwort');
		expect(calls[0].url).toBe('http://localhost:11434/api/chat');
		const body = JSON.parse(calls[0].body as string);
		expect(body).toMatchObject({ model: 'gemma4:26b', stream: false, think: false, options: { temperature: 0, num_ctx: 4096 } });
	});

	it('chat: wiederholt ohne `think`, wenn das Modell den Parameter ablehnt', async () => {
		let n = 0;
		handler = () =>
			++n === 1
				? { status: 400, json: { error: 'model does not support thinking' } }
				: { status: 200, json: { message: { content: 'ok' } } };
		expect(await new OllamaClient('http://x', 'm').chat(msgs, opts)).toBe('ok');
		expect(JSON.parse(calls[1].body as string)).not.toHaveProperty('think');
	});

	it('chat: leere Antwort → EmptyResponseError, HTTP-Fehler → verständliche Meldung', async () => {
		handler = () => ({ status: 200, json: { message: { content: '  ' } } });
		await expect(new OllamaClient('http://x', 'm').chat(msgs, opts)).rejects.toBeInstanceOf(EmptyResponseError);
		handler = () => ({ status: 500, json: { error: 'out of memory' } });
		await expect(new OllamaClient('http://x', 'm').chat(msgs, opts)).rejects.toThrow('HTTP 500): out of memory');
	});

	it('Verbindungsfehler → Hinweis auf ollama serve', async () => {
		handler = () => new Error('ECONNREFUSED');
		await expect(new OllamaClient('http://x', 'm').chat(msgs, opts)).rejects.toThrow('ollama serve');
	});

	it('ensureModel: erkennt installierte und fehlende Modelle', async () => {
		handler = () => ({ status: 200, json: { models: [{ name: 'gemma4:26b' }, { name: 'qwen3.5:35b-a3b' }] } });
		await expect(new OllamaClient('http://x', 'gemma4:26b').ensureModel()).resolves.toBeUndefined();
		await expect(new OllamaClient('http://x', 'llama3').ensureModel()).rejects.toThrow('ollama pull llama3');
	});
});

const enc = new TextEncoder();
const ndjson = (...chunks: string[]) =>
	new Response(new ReadableStream({ start: (c) => (chunks.forEach((x) => c.enqueue(enc.encode(x))), c.close()) }), { status: 200 });
const piece = (t: string, done = false) => JSON.stringify({ message: { role: 'assistant', content: t }, done }) + '\n';

describe('OllamaClient Streaming & Abbruch', () => {
	it('liest NDJSON (auch über Chunk-Grenzen) und meldet Fortschritt', async () => {
		const whole = piece('Hal') + piece('lo ') + piece('Welt', true);
		const fetchMock = vi.fn(async () => ndjson(whole.slice(0, 30), whole.slice(30, 77), whole.slice(77)));
		vi.stubGlobal('fetch', fetchMock);
		const progress: number[] = [];
		const out = await new OllamaClient('http://x', 'm').chat(msgs, { ...opts, onProgress: (n) => progress.push(n) });
		expect(out).toBe('Hallo Welt');
		expect(progress).toEqual([3, 6, 10]);
		const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
		expect(body).toMatchObject({ stream: true, think: false, options: { num_ctx: 4096 } });
		expect(calls).toHaveLength(0); // kein requestUrl nötig
	});

	it('Abbruch stoppt sofort – vor dem Start und mitten im Stream', async () => {
		const ac = new AbortController();
		ac.abort();
		await expect(new OllamaClient('http://x', 'm').chat(msgs, { ...opts, signal: ac.signal })).rejects.toBeInstanceOf(CancelledError);

		const ac2 = new AbortController();
		vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
			const stream = new ReadableStream({
				start(c) {
					c.enqueue(enc.encode(piece('Teil')));
					init.signal!.addEventListener('abort', () => c.error(new DOMException('Aborted', 'AbortError')));
				},
			});
			return new Response(stream, { status: 200 });
		});
		const p = new OllamaClient('http://x', 'm').chat(msgs, { ...opts, signal: ac2.signal, onProgress: () => queueMicrotask(() => ac2.abort()) });
		await expect(p).rejects.toBeInstanceOf(CancelledError);
	});

	it('fetch nicht möglich → Rückfall auf requestUrl; Stream-Fehler und leere Antwort werden gemeldet', async () => {
		handler = () => ({ status: 200, json: { message: { content: 'blockierend' } } });
		expect(await new OllamaClient('http://x', 'm').chat(msgs, opts)).toBe('blockierend');
		expect(calls).toHaveLength(1);

		vi.stubGlobal('fetch', async () => ndjson(JSON.stringify({ error: 'model failed to load' }) + '\n'));
		await expect(new OllamaClient('http://x', 'm').chat(msgs, opts)).rejects.toThrow('model failed to load');
		vi.stubGlobal('fetch', async () => ndjson(piece('  ', true)));
		await expect(new OllamaClient('http://x', 'm').chat(msgs, opts)).rejects.toBeInstanceOf(EmptyResponseError);
	});

	it('HTTP-Fehler und think-Ablehnung im Stream-Pfad', async () => {
		vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: 'out of memory' }), { status: 500 }));
		await expect(new OllamaClient('http://x', 'm').chat(msgs, opts)).rejects.toThrow('HTTP 500): out of memory');

		const bodies: Record<string, unknown>[] = [];
		vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
			bodies.push(JSON.parse(init.body as string));
			return bodies.length === 1 ? new Response(JSON.stringify({ error: 'does not support thinking' }), { status: 400 }) : ndjson(piece('ok', true));
		});
		expect(await new OllamaClient('http://x', 'm').chat(msgs, opts)).toBe('ok');
		expect(bodies[0].think).toBe(false);
		expect(bodies[1]).not.toHaveProperty('think');
	});
});

describe('Plugin-Bundle', () => {
	it('registriert Befehl, Ribbon, Dateimenü und Settings-Tab', async () => {
		const { default: Plugin } = await import('../src/main');
		const p = new Plugin({} as never, {} as never) as InstanceType<typeof Plugin> & Record<string, unknown>;
		const reg = { commands: [] as { id: string }[], ribbon: 0, events: 0, tabs: 0 };
		Object.assign(p, {
			loadData: async () => ({ model: 'qwen3.5:35b-a3b' }),
			saveData: async () => undefined,
			addRibbonIcon: () => reg.ribbon++,
			addCommand: (c: { id: string }) => reg.commands.push(c),
			registerEvent: () => reg.events++,
			addSettingTab: () => reg.tabs++,
			addStatusBarItem: () => ({ addClass() {}, addEventListener() {}, setText() {}, toggle() {}, setAttr() {} }),
			registerInterval: () => 0,
			app: { workspace: { on: () => ({}) } },
		});
		vi.stubGlobal('window', { setInterval: () => 0 });
		await p.onload();
		expect(reg).toMatchObject({ ribbon: 2, events: 1, tabs: 1 });
		expect(reg.commands.map((c) => c.id)).toEqual([
			'rewrite-active-note',
			'format-only-no-ai',
			'terms-only',
			'rewrite-selected-sections',
			'rewrite-section-at-cursor',
			'check-glossary',
			'open-activity',
		]);
		expect(p.prefs).toMatchObject({ model: 'qwen3.5:35b-a3b', ollamaUrl: 'http://localhost:11434', threshold: 0.97 });
	});
});
