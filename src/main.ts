import { MarkdownView, Notice, Plugin, TFile, normalizePath } from 'obsidian';
import { ActivityCenter, formatDuration } from './activity';
import { REWRITTEN_TAG, buildOutput, buildTermsOnly } from './assemble';
import { linkedTermsInText, markedTermsInText, parseGlossary, planGlossary, type GlossaryDef, type GlossaryEntry } from './glossary';
import { findUnlinked, linkInNote, type GlossaryItem } from './glossaryScan';
import { OllamaClient } from './ollama';
import { flatten, parseNote, sectionAtLine, subtreeIds } from './parser';
import { rewriteSection, rewriteSections, type RewriteOptions } from './pipeline';
import { DEFAULT_SETTINGS, MAX_CHUNK_CHARS, type RewriterSettings } from './settings';
import { NoteRewriterSettingTab } from './settingsTab';
import { CancelledError, type LlmClient, type ParsedNote, type RewriteMode, type Section, type SectionResult } from './types';
import { ActivityModal } from './ui/ActivityModal';
import { GlossaryCheckModal, type CheckGroup } from './ui/GlossaryCheckModal';
import { ReviewModal, type BuildResult } from './ui/ReviewModal';
import { RunOptionsModal } from './ui/RunOptionsModal';
import { TermPickerModal } from './ui/TermPickerModal';

const COMMAND_NAME = 'Aktive Notiz mit Ollama neu formatieren';

interface GlossaryCtx {
	path: string;
	/** Link-Name (Basename ohne .md). */
	name: string;
	text: string;
	existing: Set<string>;
	/** Begriffe, deren Eintrag bereits eine Definition hat. */
	withDefinition: Set<string>;
	entries: Map<string, GlossaryDef>;
	aliases: Map<string, string[]>;
}

type Scope = { kind: 'all' } | { kind: 'pick' } | { kind: 'cursor'; line: number };

/** Platzhalter-Client für den Modus ohne KI: darf nie aufgerufen werden. */
const NO_LLM: LlmClient = {
	chat: () => Promise.reject(new Error('Dieser Modus läuft ohne KI.')),
};

export default class NoteRewriterPlugin extends Plugin {
	prefs!: RewriterSettings;
	/** Zustand des laufenden/letzten Laufs, unabhängig von jedem Fenster. */
	readonly activity = new ActivityCenter();
	private busy = false;
	private statusEl: HTMLElement | null = null;
	private activityModal: ActivityModal | null = null;

	async onload(): Promise<void> {
		await this.loadSettings();

		this.addRibbonIcon('sparkles', COMMAND_NAME, () => {
			const file = this.app.workspace.getActiveFile();
			if (file?.extension === 'md') void this.rewrite(file);
			else new Notice('Keine Markdown-Notiz geöffnet.');
		});

		this.addCommand({
			id: 'rewrite-active-note',
			name: COMMAND_NAME,
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || file.extension !== 'md') return false;
				if (!checking) void this.rewrite(file);
				return true;
			},
		});

		this.addCommand({
			id: 'format-only-no-ai',
			name: 'Aktive Notiz nur formatieren (ohne KI)',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || file.extension !== 'md') return false;
				if (!checking) void this.rewrite(file, { kind: 'all' }, 'format');
				return true;
			},
		});

		this.addCommand({
			id: 'terms-only',
			name: 'Aktive Notiz: nur Fachbegriffe & Glossar (ohne Umformatieren)',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || file.extension !== 'md') return false;
				if (!checking) void this.rewrite(file, { kind: 'all' }, 'terms');
				return true;
			},
		});

		this.addCommand({
			id: 'rewrite-selected-sections',
			name: 'Ausgewählte Abschnitte mit Ollama neu formatieren …',
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || file.extension !== 'md') return false;
				if (!checking) void this.rewrite(file, { kind: 'pick' });
				return true;
			},
		});

		this.addCommand({
			id: 'rewrite-section-at-cursor',
			name: 'Abschnitt unter dem Cursor mit Ollama neu formatieren',
			editorCheckCallback: (checking, editor, ctx) => {
				if (!ctx.file) return false;
				if (!checking) void this.rewriteAtCursor(ctx.file, editor.getCursor().line);
				return true;
			},
		});

		this.addCommand({
			id: 'check-glossary',
			name: 'Glossar prüfen: unverlinkte Begriffe in Notizen finden',
			callback: () => void this.checkGlossary(),
		});

		this.registerEvent(
			this.app.workspace.on('file-menu', (menu, file) => {
				if (file instanceof TFile && file.extension === 'md') {
					menu.addItem((item) =>
						item
							.setTitle('Mit Ollama neu formatieren')
							.setIcon('sparkles')
							.onClick(() => void this.rewrite(file)),
					);
				}
			}),
		);

		this.addCommand({
			id: 'open-activity',
			name: 'Aktivitätszentrum öffnen (Status, Restzeit, Abbrechen)',
			callback: () => this.openActivity(),
		});
		this.addRibbonIcon('activity', 'Note Rewriter: Aktivitätszentrum', () => this.openActivity());

		// Statusleiste (Desktop): zeigt den Lauf an, Klick öffnet das Aktivitätszentrum
		this.statusEl = this.addStatusBarItem();
		this.statusEl.addClass('nr-status-item');
		this.statusEl.addEventListener('click', () => this.openActivity());
		let lastPhase = this.activity.state.phase;
		let lastAwaiting = false;
		this.activity.subscribe(() => {
			const { phase, awaitingReopen } = this.activity.state;
			// Dialog braucht Entscheidung → Aktivitätszentrum aus dem Weg räumen; wurde er versehentlich geschlossen → zeigen
			if (phase === 'waiting' && lastPhase !== 'waiting') this.activityModal?.close();
			if (awaitingReopen && !lastAwaiting) this.openActivity();
			lastPhase = phase;
			lastAwaiting = awaitingReopen;
			this.updateStatusBar();
		});
		this.registerInterval(window.setInterval(() => this.updateStatusBar(), 1000));
		this.updateStatusBar();

		this.addSettingTab(new NoteRewriterSettingTab(this.app, this));
	}

	openActivity(): void {
		if (this.activityModal) return;
		const modal = new ActivityModal(this.app, this.activity, () => (this.activityModal = null));
		this.activityModal = modal;
		modal.open();
	}

	private updateStatusBar(): void {
		const el = this.statusEl;
		if (!el) return;
		const s = this.activity.state;
		const eta = this.activity.eta();
		let text = '';
		switch (s.phase) {
			case 'preparing':
				text = '✨ Vorbereitung …';
				break;
			case 'generating':
				text = `✨ ${s.done}/${s.total}${eta !== null ? ` · ≈${formatDuration(eta)}` : ''}`;
				break;
			case 'waiting':
				text = s.awaitingReopen ? '✨ Fenster wieder öffnen' : '✨ wartet auf dich';
				break;
			case 'saving':
				text = '✨ speichert …';
				break;
			default: {
				// Ergebnis nach dem Lauf kurz anzeigen, dann ausblenden
				const label = { done: 'fertig', cancelled: 'abgebrochen', error: 'Fehler' }[s.phase as 'done' | 'cancelled' | 'error'];
				if (label && Date.now() - s.finishedAt < 20000) text = `✨ ${label}`;
			}
		}
		el.setText(text);
		el.toggle(text !== '');
		el.setAttr('aria-label', 'Note Rewriter: Aktivitätszentrum öffnen');
	}

	async loadSettings(): Promise<void> {
		this.prefs = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.prefs);
	}

	private options(cfg: RewriterSettings, extra: Partial<RewriteOptions> = {}): RewriteOptions {
		return {
			threshold: cfg.threshold,
			maxAttempts: cfg.maxAttempts,
			maxChunkChars: MAX_CHUNK_CHARS,
			...extra,
		};
	}

	/** Liest die Glossar-Notiz (unabhängig davon, ob der Glossar-Durchgang aktiv ist). */
	private async readGlossary(): Promise<GlossaryCtx> {
		const path = normalizePath(this.prefs.glossaryPath || 'Glossar.md');
		const f = this.app.vault.getAbstractFileByPath(path);
		const text = f instanceof TFile ? await this.app.vault.read(f) : '';
		const entries = parseGlossary(text);
		const aliases = new Map<string, string[]>();
		entries.forEach((e, k) => e.aliases.length > 0 && aliases.set(k, e.aliases));
		const name = (path.split('/').pop() ?? path).replace(/\.md$/i, '');
		const withDefinition = new Set([...entries].filter(([, e]) => e.definition !== '').map(([k]) => k));
		return { path, name, text, existing: new Set(entries.keys()), withDefinition, entries, aliases };
	}

	private async loadGlossary(file: TFile, cfg: RewriterSettings, force = false): Promise<GlossaryCtx | null> {
		if (!force && !cfg.glossaryEnabled) return null;
		const g = await this.readGlossary();
		return g.path === file.path ? null : g; // die Glossar-Notiz selbst nie mit Begriffen versehen
	}

	private async rewriteAtCursor(file: TFile, line: number): Promise<void> {
		await this.app.workspace.getActiveViewOfType(MarkdownView)?.save(); // Zeilennummern müssen zur Datei passen
		await this.rewrite(file, { kind: 'cursor', line });
	}

	async rewrite(file: TFile, scope: Scope = { kind: 'all' }, initialMode: RewriteMode = 'full'): Promise<void> {
		const activity = this.activity;
		if (activity.busy || this.busy) {
			new Notice('Es läuft bereits ein Vorgang – siehe Aktivitätszentrum.');
			this.openActivity();
			return;
		}
		activity.begin(file.basename);
		try {
			const original = await this.app.vault.read(file);
			const parsed = parseNote(original);
			const all = flatten(parsed.root);
			let sections = all;
			let info: string | undefined;
			if (scope.kind === 'cursor') {
				const at = sectionAtLine(parsed.root, scope.line);
				if (!at) {
					new Notice('Der Cursor steht in keinem Abschnitt (z. B. im Kopf oder Schlussblock).');
					return;
				}
				const ids = subtreeIds(at);
				sections = all.filter((s) => ids.has(s.id));
				info = `Abschnitt unter dem Cursor: „${at.title || 'Einleitung'}“ (${sections.length} Abschnitt${sections.length === 1 ? '' : 'e'})`;
			}
			if (sections.length === 0) {
				new Notice('Die Notiz enthält keinen Inhalt zum Formatieren.');
				return;
			}

			// Optionen nur für diesen Lauf (globale Einstellungen bleiben unberührt)
			let mode = initialMode;
			const cfg: RewriterSettings = { ...this.prefs };
			if (scope.kind === 'pick' || this.prefs.askBeforeRun) {
				const choice = await new RunOptionsModal(this.app, {
					note: file.basename,
					mode,
					prefs: this.prefs,
					sections: scope.kind === 'pick' ? all : undefined,
					info,
					listModels: () => new OllamaClient(this.prefs.ollamaUrl, this.prefs.model).listModels(),
				}).openAndWait();
				if (!choice) return;
				mode = choice.mode;
				Object.assign(cfg, {
					model: choice.model,
					threshold: choice.threshold,
					maxAttempts: choice.maxAttempts,
					glossaryEnabled: choice.glossaryEnabled,
					saveMode: choice.saveMode,
				});
				if (choice.ids) sections = all.filter((s) => choice.ids?.has(s.id));
				if (choice.saveDefaults) {
					Object.assign(this.prefs, {
						model: choice.model,
						threshold: choice.threshold,
						maxAttempts: choice.maxAttempts,
						glossaryEnabled: choice.glossaryEnabled,
						saveMode: choice.saveMode,
					});
				}
				if (choice.skipNextTime) this.prefs.askBeforeRun = false;
				if (choice.saveDefaults || choice.skipNextTime) await this.saveSettings();
				if (sections.length === 0) return;
			}

			const work = (list: Section[]) => list.reduce((n, s) => n + Math.max(1, s.body.join('\n').length), 0);
			activity.configure({ mode, model: cfg.model, total: sections.length, workTotal: work(sections) });
			this.openActivity();

			let client: LlmClient = NO_LLM;
			if (mode !== 'format') {
				activity.setCurrent('Prüfe Ollama-Verbindung und Modell …');
				const ollama = new OllamaClient(cfg.ollamaUrl, cfg.model);
				await ollama.ensureModel();
				client = ollama;
			}
			// „Nur formatieren“ nutzt kein Glossar (Vorschläge brauchen die KI); „Nur Fachbegriffe“ läuft auch bei deaktivierter Einstellung
			const glossary = mode === 'format' ? null : await this.loadGlossary(file, cfg, mode === 'terms');
			if (mode === 'terms' && !glossary) {
				activity.fail('Die Glossar-Notiz kann nicht gleichzeitig die zu bearbeitende Notiz sein.');
				return;
			}
			const glossaryOpt = glossary
				? { name: glossary.name, existing: glossary.existing, aliases: glossary.aliases, withDefinition: glossary.withDefinition }
				: undefined;
			// Begriffe, die in der Notiz schon markiert sind (auch in nicht gewählten Abschnitten), nicht erneut vorschlagen
			const linkedBefore = glossary
				? new Set([...linkedTermsInText(original, glossary.name), ...markedTermsInText(original, glossary.entries)])
				: new Set<string>();

			const runOptions = (extra: Partial<RewriteOptions> = {}): RewriteOptions =>
				this.options(cfg, {
					noAi: mode === 'format',
					termsOnly: mode === 'terms',
					glossary: glossaryOpt,
					signal: activity.signal,
					isCancelled: () => activity.isCancelled(),
					...extra,
				});

			const generate = async (): Promise<Map<string, SectionResult> | null> => {
				activity.startGenerating(sections.length, work(sections));
				try {
					return await rewriteSections(
						sections,
						client,
						runOptions({
							knownTerms: linkedBefore,
							onAttempt: ({ attempt, max }) => activity.attempt(attempt, max),
							onStep: (step) => activity.step(step),
							onStream: (chars) => activity.stream(chars),
						}),
						(_i, _total, sec, r) => activity.sectionDone(sec.title || 'Einleitung', r.status, r.terms.length, sec.body.join('\n').length),
						(i, _total, sec) => activity.sectionStart(i, sec.title || 'Einleitung'),
					);
				} catch (e) {
					if (e instanceof CancelledError) return null;
					throw e;
				}
			};

			let results = await generate();
			let outcome: { saved: boolean; message: string } | null = null;
			while (results) {
				const current = results;

				// Erst die gefundenen Fachbegriffe zur Auswahl, dann das Review. Versehentlich geschlossene
				// Fenster lassen sich im Aktivitätszentrum wieder öffnen.
				if (mode !== 'format' && [...current.values()].some((r) => r.terms.length > 0)) {
					const choice = await activity.interact('Fachbegriffe auswählen', (register) => {
						const m = new TermPickerModal(this.app, sections, current, mode, glossary?.aliases);
						register(() => m.close());
						return m.openAndWait();
					});
					if (choice === 'discard' || choice === 'cancel') break;
				}

				const build = (): BuildResult => {
					const out =
						mode === 'terms' && glossary
							? buildTermsOnly(original, parsed, current, { aliases: glossary.aliases })
							: buildOutput(parsed, current, { markTerms: !!glossary, aliases: glossary?.aliases });
					const plan = glossary ? planGlossary(glossary.text, file.basename, out.applied) : null;
					return { text: out.text, entries: out.applied, added: plan?.added ?? [], updated: plan?.updated ?? [] };
				};
				const decision = await activity.interact('Review', (register) => {
					const m = new ReviewModal(this.app, {
						noteName: file.basename,
						sections,
						results: current,
						build,
						glossaryPath: glossary?.path,
						mode,
						markTerms: !!glossary,
						aliases: glossary?.aliases,
						regenerateSection: (sec) =>
							rewriteSection(
								sec,
								client,
								runOptions({ knownTerms: new Set([...linkedBefore, ...this.acceptedTerms(current, sec.id)]) }),
							),
					});
					register(() => m.close());
					return m.openAndWait();
				});

				if (decision === 'discard' || decision.action === 'discard') break;
				if (decision.action === 'regenerate') {
					results = await generate();
					continue;
				}
				activity.setSaving();
				outcome = await this.save(file, original, parsed, decision.result, glossary, mode, cfg);
				break;
			}

			if (outcome?.saved) activity.finish(outcome.message);
			else if (outcome) activity.fail(outcome.message);
			else activity.markCancelled(activity.isCancelled() ? undefined : 'Verworfen – die Notiz wurde nicht verändert.');
		} catch (e) {
			if (e instanceof CancelledError) {
				activity.markCancelled();
			} else {
				console.error('[Note Rewriter]', e);
				const msg = e instanceof Error ? e.message : String(e);
				activity.fail(msg);
				new Notice(msg, 10000);
			}
		} finally {
			if (activity.busy) activity.reset(); // Sicherheitsnetz: nie „hängend“ zurücklassen
		}
	}

	private acceptedTerms(results: Map<string, SectionResult>, exceptId: string): Set<string> {
		const out = new Set<string>();
		for (const [id, r] of results) {
			if (id !== exceptId) r.terms.filter((t) => t.accepted).forEach((t) => out.add(t.term.toLowerCase()));
		}
		return out;
	}

	private async save(
		file: TFile,
		original: string,
		parsed: ParsedNote,
		result: BuildResult,
		glossary: GlossaryCtx | null,
		mode: RewriteMode,
		cfg: RewriterSettings,
	): Promise<{ saved: boolean; message: string }> {
		let target = file;

		if (cfg.saveMode === 'new') {
			const dir = file.parent?.path ?? '';
			let path = normalizePath(`${dir}/${file.basename} (rewritten).md`);
			for (let n = 2; this.app.vault.getAbstractFileByPath(path); n++) {
				path = normalizePath(`${dir}/${file.basename} (rewritten ${n}).md`);
			}
			target = await this.app.vault.create(path, result.text);
		} else {
			let conflict = false;
			await this.app.vault.process(file, (data) => {
				if (data !== original) {
					conflict = true;
					return data;
				}
				return result.text;
			});
			if (conflict) {
				const message = 'Die Notiz wurde während der Generierung geändert. Es wurde nichts gespeichert – bitte erneut starten.';
				new Notice(message, 10000);
				return { saved: false, message };
			}
		}

		// Im Modus „nur Fachbegriffe“ wird nichts umformatiert → kein #rewritten
		if (parsed.hasFrontmatter && mode !== 'terms') {
			await this.app.fileManager.processFrontMatter(target, (fm: Record<string, unknown>) => {
				const cur = fm.tags;
				const list = Array.isArray(cur)
					? cur.map(String)
					: typeof cur === 'string'
						? cur.split(/[,\s]+/).filter(Boolean)
						: [];
				if (!list.includes(REWRITTEN_TAG)) list.push(REWRITTEN_TAG);
				fm.tags = list;
			});
		}

		let glossaryMsg = '';
		if (glossary && result.entries.length > 0) {
			await this.writeGlossary(glossary.path, target.basename, result.entries);
			glossaryMsg = ` · Glossar: +${result.added.length} neu, ${result.updated.length} ergänzt`;
		}
		const message = `Gespeichert: ${target.basename}${mode === 'terms' ? '' : ` (#${REWRITTEN_TAG})`}${glossaryMsg}`;
		new Notice(message);
		if (target !== file) await this.app.workspace.getLeaf(false).openFile(target);
		return { saved: true, message };
	}

	private async writeGlossary(path: string, source: string, entries: GlossaryEntry[]): Promise<void> {
		const f = this.app.vault.getAbstractFileByPath(path);
		if (f instanceof TFile) {
			// Plan erst beim Schreiben aus dem aktuellen Dateistand berechnen: kein Überschreiben fremder Änderungen
			await this.app.vault.process(f, (data) => planGlossary(data, source, entries).text);
			return;
		}
		const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
		if (dir && !this.app.vault.getAbstractFileByPath(dir)) await this.app.vault.createFolder(dir);
		await this.app.vault.create(path, planGlossary('', source, entries).text);
	}

	/** Findet unverlinkte Glossar-Begriffe in allen Notizen und setzt nach Freigabe Links. */
	async checkGlossary(): Promise<void> {
		if (this.busy || this.activity.busy) {
			new Notice('Es läuft bereits ein Vorgang.');
			return;
		}
		this.busy = true;
		try {
			const g = await this.readGlossary();
			if (g.entries.size === 0) {
				new Notice(`Das Glossar „${g.path}“ ist leer oder existiert nicht.`);
				return;
			}
			const items: GlossaryItem[] = [...g.entries.values()].map((e) => ({ term: e.term, forms: [e.term, ...e.aliases] }));
			const files = this.app.vault.getMarkdownFiles().filter((f) => f.path !== g.path);

			const progress = new Notice('Scanne Notizen …', 0);
			const groups: CheckGroup[] = [];
			for (let i = 0; i < files.length; i++) {
				const occ = findUnlinked(await this.app.vault.cachedRead(files[i]), items, g.name);
				if (occ.length > 0) groups.push({ file: files[i], occurrences: occ, accepted: occ.map(() => true) });
				if (i % 40 === 0) {
					progress.setMessage(`Scanne Notizen … ${i}/${files.length}`);
					await new Promise((r) => setTimeout(r, 0));
				}
			}
			progress.hide();
			if (groups.length === 0) {
				new Notice('Keine unverlinkten Glossar-Begriffe gefunden.');
				return;
			}

			const chosen = await new GlossaryCheckModal(this.app, groups).openAndWait();
			if (!chosen) return;

			const sources: { source: string; entries: GlossaryEntry[] }[] = [];
			let count = 0;
			for (const grp of chosen) {
				const terms = new Set(grp.occurrences.filter((_, i) => grp.accepted[i]).map((o) => o.term.toLowerCase()));
				if (terms.size === 0) continue;
				let done: string[] = [];
				await this.app.vault.process(grp.file, (data) => {
					const r = linkInNote(data, items, g.name, terms);
					done = r.linked.map((l) => l.term);
					return r.text;
				});
				if (done.length > 0) {
					count += done.length;
					sources.push({ source: grp.file.basename, entries: done.map((term) => ({ term, definition: '', section: '' })) });
				}
			}
			const gf = this.app.vault.getAbstractFileByPath(g.path);
			if (gf instanceof TFile && sources.length > 0) {
				await this.app.vault.process(gf, (data) => sources.reduce((t, s) => planGlossary(t, s.source, s.entries).text, data));
			}
			new Notice(`${count} Link(s) in ${sources.length} Notiz(en) gesetzt, Quellen im Glossar ergänzt.`);
		} catch (e) {
			console.error('[Note Rewriter]', e);
			new Notice(e instanceof Error ? e.message : String(e), 10000);
		} finally {
			this.busy = false;
		}
	}
}
