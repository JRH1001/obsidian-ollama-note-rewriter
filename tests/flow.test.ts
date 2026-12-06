/**
 * Ablauf-Tests für main.ts mit gemockten Fenstern: Optionsdialog, Aktivitätszentrum,
 * versehentlich geschlossene Dialoge, Abbruch, Doppelstart.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

/* eslint-disable @typescript-eslint/no-explicit-any */
const h = vi.hoisted(() => ({
	notices: [] as string[],
	review: [] as any[],
	reviewInstances: [] as any[],
	picker: [] as any[],
	pickerCount: 0,
	runOptions: null as any,
	runOptionsCalls: 0,
	activityOpened: 0,
	chat: null as null | ((m: any[], o: any) => Promise<string>),
	fakeModal: (queue: () => any[], count: () => void, instances?: () => any[]) =>
		class {
			resolve?: (v: unknown) => void;
			constructor(
				public app: unknown,
				public deps?: any,
			) {
				instances?.().push(this);
				count();
			}
			close() {
				this.resolve?.('dismissed');
			}
			openAndWait() {
				const next = queue().shift();
				if (next === 'hang') return new Promise((res) => (this.resolve = res));
				return Promise.resolve(typeof next === 'function' ? next(this.deps) : next);
			}
		},
}));

vi.mock('obsidian', () => ({
	Plugin: class {
		app: unknown;
		constructor(app: unknown) {
			this.app = app;
		}
	},
	PluginSettingTab: class {},
	Setting: class {},
	Modal: class {},
	MarkdownView: class {},
	Notice: class {
		constructor(m: string) {
			h.notices.push(m);
		}
		hide() {}
		setMessage() {}
	},
	TFile: class {
		path = '';
		basename = '';
		extension = 'md';
		parent = { path: '' };
		constructor(o: object = {}) {
			Object.assign(this, o);
		}
	},
	normalizePath: (p: string) => p.replace(/\/+/g, '/'),
}));

vi.mock('../src/ui/ReviewModal', () => ({ ReviewModal: h.fakeModal(() => h.review, () => undefined, () => h.reviewInstances) }));
vi.mock('../src/ui/TermPickerModal', () => ({ TermPickerModal: h.fakeModal(() => h.picker, () => h.pickerCount++) }));
vi.mock('../src/ui/GlossaryCheckModal', () => ({ GlossaryCheckModal: class {} }));
vi.mock('../src/ui/RunOptionsModal', () => ({
	RunOptionsModal: class {
		async openAndWait() {
			h.runOptionsCalls++;
			return h.runOptions;
		}
	},
}));
vi.mock('../src/ui/ActivityModal', () => ({
	ActivityModal: class {
		constructor(
			_a: unknown,
			_c: unknown,
			private onClosed: () => void,
		) {}
		open() {
			h.activityOpened++;
		}
		close() {
			this.onClosed();
		}
	},
}));
vi.mock('../src/ollama', () => ({
	OllamaClient: class {
		async ensureModel() {}
		async listModels() {
			return ['m'];
		}
		chat(m: any[], o: any) {
			return h.chat!(m, o);
		}
	},
}));

import NoteRewriterPlugin from '../src/main';
import { DEFAULT_SETTINGS } from '../src/settings';
import { CancelledError } from '../src/types';
import { TFile } from 'obsidian';

const NOTE = '# Titel\nzeile eins\n';
const FORMATTED = '#rewritten\n\n# Titel\n- zeile eins\n';

let saved: string | null;
let vaultWrites: number;
let plugin: NoteRewriterPlugin;
const file = new (TFile as any)({ path: 'N.md', basename: 'N' }) as TFile;

const accept = (deps: any) => ({ action: 'accept', result: deps.build() });
/** Wartet, bis eine Bedingung gilt (Mikrotask-Schleife genügt, es gibt keine echten Timer). */
const until = (cond: () => boolean) => vi.waitFor(() => expect(cond()).toBe(true));

beforeEach(() => {
	h.notices = [];
	h.review = [];
	h.reviewInstances = [];
	h.picker = [];
	h.pickerCount = 0;
	h.runOptions = null;
	h.runOptionsCalls = 0;
	h.activityOpened = 0;
	h.chat = async () => {
		throw new Error('KI nicht erwartet');
	};
	saved = null;
	vaultWrites = 0;
	const app = {
		vault: {
			read: async () => NOTE,
			process: async (_f: unknown, fn: (d: string) => string) => {
				vaultWrites++;
				saved = fn(NOTE);
			},
			getAbstractFileByPath: () => null,
			create: async () => file,
			createFolder: async () => undefined,
		},
		fileManager: { processFrontMatter: async () => undefined },
		workspace: { getLeaf: () => ({ openFile: async () => undefined }) },
	};
	plugin = new NoteRewriterPlugin(app as any, {} as any);
	plugin.prefs = { ...DEFAULT_SETTINGS, askBeforeRun: false, glossaryEnabled: false };
});

describe('Lauf ohne Optionsdialog (Standardwerte)', () => {
	it('Modus „ohne KI“: formatiert, speichert, Zentrum meldet „done“', async () => {
		h.review = [accept];
		await plugin.rewrite(file, { kind: 'all' }, 'format');
		expect(saved).toBe(FORMATTED);
		expect(plugin.activity.state.phase).toBe('done');
		expect(plugin.activity.state.summary).toContain('Gespeichert: N');
		expect(h.runOptionsCalls).toBe(0);
		expect(h.activityOpened).toBe(1);
	});
});

describe('Optionsdialog vor dem Lauf', () => {
	it('wird gezeigt (askBeforeRun) und überschreibt Einstellungen nur für diesen Lauf', async () => {
		plugin.prefs.askBeforeRun = true;
		h.runOptions = { mode: 'format', model: 'x', threshold: 0.9, maxAttempts: 2, glossaryEnabled: false, saveMode: 'replace', saveDefaults: false, skipNextTime: false };
		h.review = [accept];
		await plugin.rewrite(file);
		expect(h.runOptionsCalls).toBe(1);
		expect(saved).toBe(FORMATTED);
		expect(plugin.prefs).toMatchObject({ model: DEFAULT_SETTINGS.model, threshold: DEFAULT_SETTINGS.threshold, askBeforeRun: true });
	});

	it('„Als Standard speichern“ und „künftig überspringen“ ändern die Einstellungen', async () => {
		plugin.prefs.askBeforeRun = true;
		(plugin as any).saveData = vi.fn(async () => undefined);
		h.runOptions = { mode: 'format', model: 'qwen3.5:35b-a3b', threshold: 0.9, maxAttempts: 2, glossaryEnabled: false, saveMode: 'new', saveDefaults: true, skipNextTime: true };
		h.review = [accept];
		await plugin.rewrite(file);
		expect(plugin.prefs).toMatchObject({ model: 'qwen3.5:35b-a3b', threshold: 0.9, maxAttempts: 2, saveMode: 'new', askBeforeRun: false });
		expect((plugin as any).saveData).toHaveBeenCalledTimes(1);
	});

	it('Abbrechen im Dialog: nichts läuft, Zentrum bleibt im Leerlauf', async () => {
		plugin.prefs.askBeforeRun = true;
		h.runOptions = null;
		await plugin.rewrite(file);
		expect([plugin.activity.state.phase, plugin.activity.busy, h.activityOpened, vaultWrites]).toEqual(['idle', false, 0, 0]);
	});
});

describe('Versehentlich geschlossene Fenster', () => {
	it('Review geschlossen → Lauf bleibt erhalten; „wieder öffnen“ zeigt dasselbe Review mit gleichem Stand', async () => {
		h.review = ['hang', accept];
		const run = plugin.rewrite(file, { kind: 'all' }, 'format');
		await until(() => h.reviewInstances.length === 1 && plugin.activity.state.phase === 'waiting');
		h.reviewInstances[0].close(); // Klick neben das Fenster
		await until(() => plugin.activity.state.awaitingReopen);
		expect(plugin.activity.busy).toBe(true);
		expect(vaultWrites).toBe(0);
		plugin.activity.resolveUser('reopen');
		await run;
		expect(h.reviewInstances).toHaveLength(2);
		expect(h.reviewInstances[1].deps.results).toBe(h.reviewInstances[0].deps.results); // Auswahlen bleiben erhalten
		expect(saved).toBe(FORMATTED);
	});

	it('Verwerfen im Aktivitätszentrum beendet den Lauf ohne zu speichern', async () => {
		h.review = ['hang'];
		const run = plugin.rewrite(file, { kind: 'all' }, 'format');
		await until(() => h.reviewInstances.length === 1);
		h.reviewInstances[0].close();
		await until(() => plugin.activity.state.awaitingReopen);
		plugin.activity.resolveUser('discard');
		await run;
		expect([plugin.activity.state.phase, vaultWrites]).toEqual(['cancelled', 0]);
	});

	it('Abbrechen bei offenem Review schließt es und beendet den Lauf', async () => {
		h.review = ['hang'];
		const run = plugin.rewrite(file, { kind: 'all' }, 'format');
		await until(() => h.reviewInstances.length === 1 && plugin.activity.state.phase === 'waiting');
		plugin.activity.cancel();
		await run;
		expect([plugin.activity.state.phase, vaultWrites]).toEqual(['cancelled', 0]);
	});

	it('Doppelstart während eines Laufs wird abgelehnt (kein zweites Fenster)', async () => {
		h.review = ['hang'];
		const run = plugin.rewrite(file, { kind: 'all' }, 'format');
		await until(() => plugin.activity.state.phase === 'waiting');
		await plugin.rewrite(file, { kind: 'all' }, 'format');
		expect(h.notices.some((n) => n.includes('Es läuft bereits'))).toBe(true);
		expect(h.reviewInstances).toHaveLength(1);
		plugin.activity.cancel();
		await run;
	});
});

describe('Abbruch während der Generierung', () => {
	it('bricht die laufende Modellanfrage sofort ab und speichert nichts', async () => {
		let sawSignal: AbortSignal | undefined;
		h.chat = (_m, o) =>
			new Promise((_res, rej) => {
				sawSignal = o.signal;
				o.signal.addEventListener('abort', () => rej(new CancelledError()));
			});
		const run = plugin.rewrite(file, { kind: 'all' }, 'full');
		await until(() => plugin.activity.state.phase === 'generating' && !!sawSignal);
		plugin.activity.cancel();
		await run;
		expect(sawSignal!.aborted).toBe(true);
		expect([plugin.activity.state.phase, vaultWrites, h.reviewInstances.length]).toEqual(['cancelled', 0, 0]);
	});

	it('Fortschritt und Streaming landen im Zustand (Abschnitt, Zeichenzahl, Log)', async () => {
		h.chat = async (_m, o) => {
			o.onProgress(7);
			expect(plugin.activity.state.streamChars).toBe(7);
			return 'TITEL: Titel\n- zeile eins';
		};
		h.review = [accept];
		await plugin.rewrite(file, { kind: 'all' }, 'full');
		const log = plugin.activity.state.log.map((l) => l.text);
		expect(log).toContain('✓ Titel');
		expect(plugin.activity.state.done).toBe(1);
		expect(saved).toBe(FORMATTED);
	});
});

describe('Fachbegriff-Auswahl vor dem Review', () => {
	const termNote = '# Fakultät\n- Fakultät von n ist die Anzahl der Anordnungen von n Elementen\n';
	beforeEach(() => {
		plugin.prefs.glossaryEnabled = true;
		(plugin.app as any).vault.read = async () => termNote;
		h.chat = async (m) =>
			m[0].content.includes('Glossar')
				? 'Fakultät | key | Anzahl der Anordnungen von n Elementen.'
				: 'TITEL: Fakultät\n- Fakultät von n ist die Anzahl der Anordnungen von n Elementen';
	});

	it('Picker kommt zuerst; Auswahl wirkt auf das Ergebnis; Abbrechen im Picker beendet den Lauf', async () => {
		let order = '';
		h.picker = [() => ((order += 'P'), 'continue')];
		h.review = [(d: any) => ((order += 'R'), accept(d))];
		await plugin.rewrite(file, { kind: 'all' }, 'full');
		expect(order).toBe('PR');
		expect(h.pickerCount).toBe(1);

		h.picker = ['cancel'];
		h.review = [accept];
		const before = h.reviewInstances.length;
		await plugin.rewrite(file, { kind: 'all' }, 'full');
		expect(h.reviewInstances.length).toBe(before); // kein Review nach Abbruch im Picker
		expect(plugin.activity.state.phase).toBe('cancelled');
	});

	it('Gewählte Begriffe werden fett markiert; „Keine markieren“ lässt den Text unverändert', async () => {
		(plugin.app as any).vault.process = async (_f: unknown, fn: (d: string) => string) => (saved = fn(termNote));
		h.picker = [() => 'continue'];
		h.review = [accept];
		await plugin.rewrite(file, { kind: 'all' }, 'full');
		expect(saved).toContain('- **Fakultät** von n ist');

		h.picker = [() => ((plugin as any)._noop = 1, 'continue')];
		h.review = [(d: any) => (d.results.forEach((r: any) => r.terms.forEach((t: any) => (t.accepted = false))), accept(d))];
		await plugin.rewrite(file, { kind: 'all' }, 'full');
		expect(saved).not.toContain('**');
	});
});

describe('Fehler', () => {
	it('Modellfehler landen als „error“ im Zentrum und nicht als hängender Lauf', async () => {
		h.chat = async () => {
			throw new Error('Ollama ist nicht erreichbar');
		};
		await plugin.rewrite(file, { kind: 'all' }, 'full');
		expect([plugin.activity.state.phase, plugin.activity.busy]).toEqual(['error', false]);
		expect(plugin.activity.state.error).toContain('nicht erreichbar');
		expect(h.notices.some((n) => n.includes('nicht erreichbar'))).toBe(true);
	});
});
