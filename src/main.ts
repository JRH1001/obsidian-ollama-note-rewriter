import { Notice, Plugin, TFile, normalizePath } from 'obsidian';
import { REWRITTEN_TAG, assemble } from './assemble';
import { OllamaClient } from './ollama';
import { flatten, parseNote } from './parser';
import { rewriteSection, rewriteSections, type RewriteOptions } from './pipeline';
import { DEFAULT_SETTINGS, MAX_CHUNK_CHARS, type RewriterSettings } from './settings';
import { NoteRewriterSettingTab } from './settingsTab';
import { CancelledError, type ParsedNote, type Section, type SectionResult } from './types';
import { ProgressModal } from './ui/ProgressModal';
import { ReviewModal } from './ui/ReviewModal';

const COMMAND_NAME = 'Aktive Notiz mit Ollama neu formatieren';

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

	async rewrite(file: TFile): Promise<void> {
		if (this.busy) {
			new Notice('Es läuft bereits eine Neuformatierung.');
			return;
		}
		this.busy = true;
		try {
			const original = await this.app.vault.read(file);
			const parsed = parseNote(original);
			const sections = flatten(parsed.root);
			if (sections.length === 0) {
				new Notice('Die Notiz enthält keinen Inhalt zum Formatieren.');
				return;
			}
			const client = new OllamaClient(this.prefs.ollamaUrl, this.prefs.model);
			await client.ensureModel();

			let results = await this.generateAll(file, sections, client);
			while (results) {
				const current = results;
				const decision = await new ReviewModal(this.app, {
					noteName: file.basename,
					sections,
					results: current,
					buildText: () => assemble(parsed, current),
					regenerateSection: (sec) =>
						rewriteSection(sec, client, this.options()),
				}).openAndWait();

				if (decision.action === 'regenerate') {
					results = await this.generateAll(file, sections, client);
					continue;
				}
				if (decision.action === 'accept') await this.save(file, original, parsed, decision.text);
				else new Notice('Verworfen – die Notiz wurde nicht verändert.');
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

	/** Gibt `null` zurück, wenn abgebrochen wurde. */
	private async generateAll(
		file: TFile,
		sections: Section[],
		client: OllamaClient,
	): Promise<Map<string, SectionResult> | null> {
		let cancelled = false;
		const modal = new ProgressModal(this.app, file.basename, () => (cancelled = true));
		modal.open();
		try {
			const results = await rewriteSections(
				sections,
				client,
				this.options({
					isCancelled: () => cancelled,
					onAttempt: ({ attempt, max }) => {
						if (attempt > 1) modal.log(`  Versuch ${attempt}/${max} …`, true);
					},
				}),
				(i, total, sec, r) => {
					const mark = r.status === 'fallback' ? '⚠' : r.status === 'skipped' ? '–' : '✓';
					modal.log(`${mark} ${sec.title || 'Einleitung'}`, r.status === 'fallback');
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

	private async save(file: TFile, original: string, parsed: ParsedNote, text: string): Promise<void> {
		let target = file;

		if (this.prefs.saveMode === 'new') {
			const dir = file.parent?.path ?? '';
			let path = normalizePath(`${dir}/${file.basename} (rewritten).md`);
			for (let n = 2; this.app.vault.getAbstractFileByPath(path); n++) {
				path = normalizePath(`${dir}/${file.basename} (rewritten ${n}).md`);
			}
			target = await this.app.vault.create(path, text);
		} else {
			let conflict = false;
			await this.app.vault.process(file, (data) => {
				if (data !== original) {
					conflict = true;
					return data;
				}
				return text;
			});
			if (conflict) {
				new Notice('Die Notiz wurde während der Generierung geändert. Es wurde nichts gespeichert – bitte erneut starten.', 10000);
				return;
			}
		}

		if (parsed.hasFrontmatter) {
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

		new Notice(`Gespeichert: ${target.basename} (#${REWRITTEN_TAG})`);
		if (target !== file) await this.app.workspace.getLeaf(false).openFile(target);
	}
}
