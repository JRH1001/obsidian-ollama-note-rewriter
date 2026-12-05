import { MarkdownView, Notice, Plugin, TFile, normalizePath } from 'obsidian';
import { REWRITTEN_TAG, buildOutput, buildTermsOnly } from './assemble';
import { linkedTermsInText, markedTermsInText, parseGlossary, planGlossary, type GlossaryDef, type GlossaryEntry } from './glossary';
import { findUnlinked, linkInNote, type GlossaryItem } from './glossaryScan';
import { OllamaClient } from './ollama';
import { flatten, parseNote, sectionAtLine, subtreeIds } from './parser';
import { rewriteSection, rewriteSections, type RewriteOptions } from './pipeline';
import { DEFAULT_SETTINGS, MAX_CHUNK_CHARS, type RewriterSettings } from './settings';
import { NoteRewriterSettingTab } from './settingsTab';
import { CancelledError, type LlmClient, type ParsedNote, type RewriteMode, type Section, type SectionResult } from './types';
import { GlossaryCheckModal, type CheckGroup } from './ui/GlossaryCheckModal';
import { ProgressModal } from './ui/ProgressModal';
import { ReviewModal, type BuildResult } from './ui/ReviewModal';
import { SectionPickerModal } from './ui/SectionPickerModal';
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
	private busy = false;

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

		this.addSettingTab(new NoteRewriterSettingTab(this.app, this));
	}

	async loadSettings(): Promise<void> {
		this.prefs = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.prefs);
	}

	private options(extra: Partial<RewriteOptions> = {}): RewriteOptions {
		return {
			threshold: this.prefs.threshold,
			maxAttempts: this.prefs.maxAttempts,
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

	private async loadGlossary(file: TFile, force = false): Promise<GlossaryCtx | null> {
		if (!force && !this.prefs.glossaryEnabled) return null;
		const g = await this.readGlossary();
		return g.path === file.path ? null : g; // die Glossar-Notiz selbst nie mit Begriffen versehen
	}

	private async rewriteAtCursor(file: TFile, line: number): Promise<void> {
		await this.app.workspace.getActiveViewOfType(MarkdownView)?.save(); // Zeilennummern müssen zur Datei passen
		await this.rewrite(file, { kind: 'cursor', line });
	}

	async rewrite(file: TFile, scope: Scope = { kind: 'all' }, initialMode: RewriteMode = 'full'): Promise<void> {
		if (this.busy) {
			new Notice('Es läuft bereits eine Neuformatierung.');
			return;
		}
		this.busy = true;
		try {
			const original = await this.app.vault.read(file);
			const parsed = parseNote(original);
			const all = flatten(parsed.root);
			let sections = all;
			let mode = initialMode;
			if (scope.kind === 'pick') {
				const picked = await new SectionPickerModal(this.app, all, new Set(all.map((s) => s.id)), mode).openAndWait();
				if (!picked) return;
				sections = all.filter((s) => picked.ids.has(s.id));
				mode = picked.mode;
			} else if (scope.kind === 'cursor') {
				const at = sectionAtLine(parsed.root, scope.line);
				if (!at) {
					new Notice('Der Cursor steht in keinem Abschnitt (z. B. im Kopf oder Schlussblock).');
					return;
				}
				const ids = subtreeIds(at);
				sections = all.filter((s) => ids.has(s.id));
			}
			if (sections.length === 0) {
				new Notice('Keine Abschnitte zum Formatieren ausgewählt.');
				return;
			}
			let client: LlmClient = NO_LLM;
			if (mode !== 'format') {
				const ollama = new OllamaClient(this.prefs.ollamaUrl, this.prefs.model);
				await ollama.ensureModel();
				client = ollama;
			}
			// „Nur formatieren“ nutzt kein Glossar (Vorschläge brauchen die KI); „Nur Fachbegriffe“ läuft auch bei deaktivierter Einstellung
			const glossary = mode === 'format' ? null : await this.loadGlossary(file, mode === 'terms');
			if (mode === 'terms' && !glossary) {
				new Notice('Die Glossar-Notiz kann nicht gleichzeitig die zu bearbeitende Notiz sein.');
				return;
			}
			const modeOptions: Partial<RewriteOptions> = { noAi: mode === 'format', termsOnly: mode === 'terms' };
			const glossaryOpt = glossary
				? { name: glossary.name, existing: glossary.existing, aliases: glossary.aliases, withDefinition: glossary.withDefinition }
				: undefined;
			// Begriffe, die in der Notiz schon markiert sind (auch in nicht gewählten Abschnitten), nicht erneut vorschlagen
			const linkedBefore = glossary
				? new Set([...linkedTermsInText(original, glossary.name), ...markedTermsInText(original, glossary.entries)])
				: new Set<string>();

			let results = await this.generateAll(file, sections, client, glossaryOpt, linkedBefore, modeOptions);
			while (results) {
				const current = results;
				// Erst die gefundenen Fachbegriffe zur Auswahl zeigen, dann das Review
				if (mode !== 'format' && [...current.values()].some((r) => r.terms.length > 0)) {
					const choice = await new TermPickerModal(this.app, sections, current, mode, glossary?.aliases).openAndWait();
					if (choice === 'cancel') {
						new Notice('Abgebrochen – nichts wurde verändert.');
						break;
					}
				}
				const build = (): BuildResult => {
					const out =
						mode === 'terms' && glossary
							? buildTermsOnly(original, parsed, current, { aliases: glossary.aliases })
							: buildOutput(parsed, current, { markTerms: !!glossary, aliases: glossary?.aliases });
					const plan = glossary ? planGlossary(glossary.text, file.basename, out.applied) : null;
					return { text: out.text, entries: out.applied, added: plan?.added ?? [], updated: plan?.updated ?? [] };
				};
				const decision = await new ReviewModal(this.app, {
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
							this.options({
								...modeOptions,
								glossary: glossaryOpt,
								knownTerms: new Set([...linkedBefore, ...this.acceptedTerms(current, sec.id)]),
							}),
						),
				}).openAndWait();

				if (decision.action === 'regenerate') {
					results = await this.generateAll(file, sections, client, glossaryOpt, linkedBefore, modeOptions);
					continue;
				}
				if (decision.action === 'accept') await this.save(file, original, parsed, decision.result, glossary, mode);
				else new Notice('Verworfen – nichts wurde verändert.');
				break;
			}
		} catch (e) {
			if (!(e instanceof CancelledError)) {
				console.error('[Note Rewriter]', e);
				new Notice(e instanceof Error ? e.message : String(e), 10000);
			}
		} finally {
			this.busy = false;
		}
	}

	private acceptedTerms(results: Map<string, SectionResult>, exceptId: string): Set<string> {
		const out = new Set<string>();
		for (const [id, r] of results) {
			if (id !== exceptId) r.terms.filter((t) => t.accepted).forEach((t) => out.add(t.term.toLowerCase()));
		}
		return out;
	}

	/** Gibt `null` zurück, wenn abgebrochen wurde. */
	private async generateAll(
		file: TFile,
		sections: Section[],
		client: LlmClient,
		glossary: RewriteOptions['glossary'],
		knownTerms: Set<string>,
		modeOptions: Partial<RewriteOptions>,
	): Promise<Map<string, SectionResult> | null> {
		let cancelled = false;
		const modal = new ProgressModal(this.app, file.basename, () => (cancelled = true));
		modal.open();
		try {
			const results = await rewriteSections(
				sections,
				client,
				this.options({
					...modeOptions,
					glossary,
					knownTerms,
					isCancelled: () => cancelled,
					onAttempt: ({ attempt, max }) => {
						if (attempt > 1) modal.log(`  Versuch ${attempt}/${max} …`, true);
					},
				}),
				(i, total, sec, r) => {
					const mark = r.status === 'fallback' ? '⚠' : r.status === 'skipped' ? '–' : '✓';
					const terms = r.terms.length > 0 ? ` · ${r.terms.length} Begriff(e)` : '';
					modal.log(`${mark} ${sec.title || 'Einleitung'}${terms}`, r.status === 'fallback');
					modal.setProgress(i + 1, total, `${i + 1} / ${total} Abschnitte`);
				},
				(i, total, sec) => modal.setProgress(i, total, `${i + 1} / ${total}: ${sec.title || 'Einleitung'}`),
			);
			modal.finish();
			return results;
		} catch (e) {
			modal.finish();
			if (e instanceof CancelledError) {
				new Notice('Abgebrochen – die Notiz wurde nicht verändert.');
				return null;
			}
			throw e;
		}
	}

	private async save(
		file: TFile,
		original: string,
		parsed: ParsedNote,
		result: BuildResult,
		glossary: GlossaryCtx | null,
		mode: RewriteMode,
	): Promise<void> {
		let target = file;

		if (this.prefs.saveMode === 'new') {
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
				new Notice('Die Notiz wurde während der Generierung geändert. Es wurde nichts gespeichert – bitte erneut starten.', 10000);
				return;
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
		new Notice(`Gespeichert: ${target.basename}${mode === 'terms' ? '' : ` (#${REWRITTEN_TAG})`}${glossaryMsg}`);
		if (target !== file) await this.app.workspace.getLeaf(false).openFile(target);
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
		if (this.busy) {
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
