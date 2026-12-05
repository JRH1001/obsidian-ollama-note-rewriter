import { beforeEach, describe, expect, it, vi } from 'vitest';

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
import { EmptyResponseError } from '../src/types';

const opts = { temperature: 0, numCtx: 4096 };
const msgs = [{ role: 'user' as const, content: 'hi' }];

beforeEach(() => {
	calls.length = 0;
});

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

describe('Plugin-Bundle', () => {
	it('registriert Befehl, Ribbon, Dateimenü und Settings-Tab', async () => {
		const { default: Plugin } = await import('../src/main');
		const p = Object.create(Plugin.prototype) as InstanceType<typeof Plugin> & Record<string, unknown>;
		const reg = { commands: [] as { id: string }[], ribbon: 0, events: 0, tabs: 0 };
		Object.assign(p, {
			loadData: async () => ({ model: 'qwen3.5:35b-a3b' }),
			saveData: async () => undefined,
			addRibbonIcon: () => reg.ribbon++,
			addCommand: (c: { id: string }) => reg.commands.push(c),
			registerEvent: () => reg.events++,
			addSettingTab: () => reg.tabs++,
			app: { workspace: { on: () => ({}) } },
		});
		await p.onload();
		expect(reg).toMatchObject({ ribbon: 1, events: 1, tabs: 1 });
		expect(reg.commands.map((c) => c.id)).toEqual([
			'rewrite-active-note',
			'format-only-no-ai',
			'terms-only',
			'rewrite-selected-sections',
			'rewrite-section-at-cursor',
			'check-glossary',
		]);
		expect(p.prefs).toMatchObject({ model: 'qwen3.5:35b-a3b', ollamaUrl: 'http://localhost:11434', threshold: 0.97 });
	});
});
