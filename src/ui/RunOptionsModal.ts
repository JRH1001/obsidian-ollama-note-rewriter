import { Modal, Setting, type App } from 'obsidian';
import type { RewriterSettings } from '../settings';
import type { RewriteMode, Section } from '../types';

export interface RunChoice {
	mode: RewriteMode;
	model: string;
	threshold: number;
	maxAttempts: number;
	glossaryEnabled: boolean;
	saveMode: 'replace' | 'new';
	/** Nur bei Abschnittsauswahl. */
	ids?: Set<string>;
	saveDefaults: boolean;
	skipNextTime: boolean;
}

export interface RunOptionsInput {
	note: string;
	mode: RewriteMode;
	prefs: RewriterSettings;
	/** Gesetzt → Abschnitts-Baum zur Auswahl anzeigen. */
	sections?: Section[];
	info?: string;
	listModels: () => Promise<string[]>;
}

/** Optionen für genau diesen Lauf – die globalen Einstellungen bleiben unberührt (außer „Als Standard speichern“). */
export class RunOptionsModal extends Modal {
	private result: RunChoice | null = null;
	private resolver!: (r: RunChoice | null) => void;

	private mode: RewriteMode;
	private model: string;
	private threshold: number;
	private maxAttempts: number;
	private glossaryEnabled: boolean;
	private saveMode: 'replace' | 'new';
	private saveDefaults = false;
	private skipNextTime = false;
	private readonly selected = new Set<string>();

	private rows: Record<string, Setting> = {};
	private startBtn!: HTMLButtonElement;
	private countEl?: HTMLElement;
	private boxes: HTMLInputElement[] = [];

	constructor(
		app: App,
		private readonly o: RunOptionsInput,
	) {
		super(app);
		this.mode = o.mode;
		this.model = o.prefs.model;
		this.threshold = o.prefs.threshold;
		this.maxAttempts = o.prefs.maxAttempts;
		this.glossaryEnabled = o.prefs.glossaryEnabled;
		this.saveMode = o.prefs.saveMode;
		o.sections?.forEach((s) => this.selected.add(s.id));
	}

	openAndWait(): Promise<RunChoice | null> {
		return new Promise((resolve) => {
			this.resolver = resolve;
			this.open();
		});
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass('nr-options');
		contentEl.createEl('h3', { text: `Neuformatierung: ${this.o.note}` });
		if (this.o.info) contentEl.createDiv({ cls: 'nr-summary', text: this.o.info });

		this.rows.mode = new Setting(contentEl)
			.setName('Modus')
			.addDropdown((d) =>
				d
					.addOption('full', 'KI formatiert (+ Fachbegriffe)')
					.addOption('format', 'Nur formatieren, ohne KI')
					.addOption('terms', 'Nur Fachbegriffe & Glossar (Text unverändert)')
					.setValue(this.mode)
					.onChange((v) => {
						this.mode = v as RewriteMode;
						this.refresh();
					}),
			);

		this.rows.model = new Setting(contentEl).setName('Modell').setDesc('Installierte Modelle werden vorgeschlagen.');
		this.rows.model.addText((t) => {
			t.setValue(this.model).onChange((v) => (this.model = v.trim()));
			t.inputEl.setAttr('list', 'nr-model-list');
		});
		const datalist = contentEl.createEl('datalist', { attr: { id: 'nr-model-list' } });
		this.o.listModels().then(
			(names) => names.forEach((n) => datalist.createEl('option', { value: n })),
			() => this.rows.model.setDesc('Ollama nicht erreichbar – Modellname von Hand eingeben.'),
		);

		this.rows.threshold = new Setting(contentEl)
			.setName('Inhaltstreue')
			.setDesc('Mindest-Ähnlichkeit zum Original. Höher = strenger (mehr Wiederholungen).')
			.addSlider((s) => s.setLimits(0.85, 1, 0.01).setValue(this.threshold).setDynamicTooltip().onChange((v) => (this.threshold = v)));

		this.rows.attempts = new Setting(contentEl)
			.setName('Max. Versuche pro Abschnitt')
			.addSlider((s) => s.setLimits(1, 5, 1).setValue(this.maxAttempts).setDynamicTooltip().onChange((v) => (this.maxAttempts = v)));

		this.rows.glossary = new Setting(contentEl)
			.setName('Fachbegriffe vorschlagen')
			.setDesc('Zweiter Durchgang pro Abschnitt; du wählst die Begriffe anschließend aus.')
			.addToggle((t) => t.setValue(this.glossaryEnabled).onChange((v) => (this.glossaryEnabled = v)));

		this.rows.save = new Setting(contentEl)
			.setName('Speichern')
			.addDropdown((d) =>
				d
					.addOption('replace', 'Originalnotiz ersetzen')
					.addOption('new', 'Neue Notiz anlegen')
					.setValue(this.saveMode)
					.onChange((v) => (this.saveMode = v as 'replace' | 'new')),
			);

		if (this.o.sections) this.renderTree(contentEl, this.o.sections);

		new Setting(contentEl)
			.setName('Als Standard speichern')
			.setDesc('Übernimmt diese Optionen in die Plugin-Einstellungen.')
			.addToggle((t) => t.onChange((v) => (this.saveDefaults = v)));
		new Setting(contentEl)
			.setName('Dieses Fenster künftig überspringen')
			.setDesc('Wieder einschaltbar unter Einstellungen → „Vor jedem Lauf Optionen anzeigen“.')
			.addToggle((t) => t.onChange((v) => (this.skipNextTime = v)));

		const footer = contentEl.createDiv({ cls: 'nr-buttons' });
		footer.createEl('button', { text: 'Abbrechen' }).addEventListener('click', () => this.close());
		this.startBtn = footer.createEl('button', { cls: 'mod-cta' });
		this.startBtn.addEventListener('click', () => {
			this.result = {
				mode: this.mode,
				model: this.model,
				threshold: this.threshold,
				maxAttempts: this.maxAttempts,
				glossaryEnabled: this.glossaryEnabled,
				saveMode: this.saveMode,
				ids: this.o.sections ? new Set(this.selected) : undefined,
				saveDefaults: this.saveDefaults,
				skipNextTime: this.skipNextTime,
			};
			this.resolver(this.result);
			this.close();
		});
		this.refresh();
	}

	private renderTree(parent: HTMLElement, sections: Section[]): void {
		parent.createEl('h4', { text: 'Abschnitte' });
		const quick = parent.createDiv({ cls: 'nr-toolbar' });
		quick.createEl('button', { text: 'Alle' }).addEventListener('click', () => this.setAll(true));
		quick.createEl('button', { text: 'Keine' }).addEventListener('click', () => this.setAll(false));
		this.countEl = quick.createSpan({ cls: 'nr-legend' });
		const list = parent.createDiv({ cls: 'nr-picker-list' });
		sections.forEach((sec, idx) => {
			const row = list.createDiv({ cls: 'nr-picker-row' });
			row.style.paddingLeft = `${Math.max(sec.depth - 1, 0) * 18}px`;
			const label = row.createEl('label');
			const cb = label.createEl('input', { type: 'checkbox' });
			cb.checked = this.selected.has(sec.id);
			this.boxes.push(cb);
			label.appendText(` ${sec.title || 'Einleitung'}`);
			label.createSpan({ cls: 'nr-legend', text: `  ${sec.body.length} Zeilen` });
			cb.addEventListener('change', () => {
				this.toggle(sec.id, cb.checked);
				if (sec.depth > 0) {
					// ein Haken wählt auch alle Unterabschnitte
					for (let k = idx + 1; k < sections.length && sections[k].depth > sec.depth; k++) {
						this.boxes[k].checked = cb.checked;
						this.toggle(sections[k].id, cb.checked);
					}
				}
				this.refresh();
			});
		});
	}

	private toggle(id: string, on: boolean): void {
		if (on) this.selected.add(id);
		else this.selected.delete(id);
	}

	private setAll(on: boolean): void {
		this.o.sections?.forEach((s, i) => {
			this.boxes[i].checked = on;
			this.toggle(s.id, on);
		});
		this.refresh();
	}

	/** Zeigt nur die Felder, die für den gewählten Modus gelten. */
	private refresh(): void {
		this.rows.model.settingEl.toggle(this.mode !== 'format');
		this.rows.threshold.settingEl.toggle(this.mode === 'full');
		this.rows.attempts.settingEl.toggle(this.mode === 'full');
		this.rows.glossary.settingEl.toggle(this.mode === 'full'); // „nur Fachbegriffe“ nutzt sie immer, „ohne KI“ nie
		const total = this.o.sections?.length;
		const n = total === undefined ? undefined : this.selected.size;
		this.countEl?.setText(`${n} von ${total} gewählt`);
		this.startBtn.setText(n === undefined ? 'Starten' : `Starten (${n} Abschnitt${n === 1 ? '' : 'e'})`);
		this.startBtn.disabled = n === 0;
	}

	onClose(): void {
		this.contentEl.empty();
		if (!this.result) this.resolver(null);
	}
}
