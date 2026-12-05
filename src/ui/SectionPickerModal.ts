import { Modal, type App } from 'obsidian';
import type { RewriteMode, Section } from '../types';

export interface PickResult {
	ids: Set<string>;
	mode: RewriteMode;
}

/** Baumansicht der Abschnitte mit Häkchen; ein Haken auf einem Abschnitt wählt auch seine Unterabschnitte. */
export class SectionPickerModal extends Modal {
	private result: PickResult | null = null;
	private resolver!: (r: PickResult | null) => void;
	private mode: RewriteMode;
	private countEl!: HTMLElement;
	private startBtn!: HTMLButtonElement;
	private boxes: HTMLInputElement[] = [];

	constructor(
		app: App,
		private readonly sections: Section[],
		private readonly selected: Set<string>,
		mode: RewriteMode = 'full',
	) {
		super(app);
		this.mode = mode;
	}

	openAndWait(): Promise<PickResult | null> {
		return new Promise((resolve) => {
			this.resolver = resolve;
			this.open();
		});
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass('nr-picker');
		contentEl.createEl('h3', { text: 'Abschnitte auswählen' });
		contentEl.createDiv({
			cls: 'nr-summary',
			text: 'Nur gewählte Abschnitte werden formatiert. Alle anderen bleiben Zeichen für Zeichen unverändert.',
		});

		const modeRow = contentEl.createDiv({ cls: 'nr-toolbar' });
		modeRow.createSpan({ text: 'Modus: ' });
		const sel = modeRow.createEl('select');
		const modes: [RewriteMode, string][] = [
			['full', 'KI formatiert (+ Fachbegriffe, falls aktiv)'],
			['format', 'Nur formatieren, ohne KI'],
			['terms', 'Nur Fachbegriffe & Glossar (Text unverändert)'],
		];
		for (const [value, text] of modes) sel.createEl('option', { value, text });
		sel.value = this.mode;
		sel.addEventListener('change', () => (this.mode = sel.value as RewriteMode));

		const quick = contentEl.createDiv({ cls: 'nr-toolbar' });
		quick.createEl('button', { text: 'Alle' }).addEventListener('click', () => this.setAll(true));
		quick.createEl('button', { text: 'Keine' }).addEventListener('click', () => this.setAll(false));
		this.countEl = quick.createSpan({ cls: 'nr-legend' });

		const list = contentEl.createDiv({ cls: 'nr-picker-list' });
		this.sections.forEach((sec, idx) => {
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
					for (let k = idx + 1; k < this.sections.length && this.sections[k].depth > sec.depth; k++) {
						this.boxes[k].checked = cb.checked;
						this.toggle(this.sections[k].id, cb.checked);
					}
				}
				this.update();
			});
		});

		const footer = contentEl.createDiv({ cls: 'nr-buttons' });
		footer.createEl('button', { text: 'Abbrechen' }).addEventListener('click', () => this.close());
		this.startBtn = footer.createEl('button', { cls: 'mod-cta' });
		this.startBtn.addEventListener('click', () => {
			this.result = { ids: new Set(this.selected), mode: this.mode };
			this.resolver(this.result);
			this.close();
		});
		this.update();
	}

	private toggle(id: string, on: boolean): void {
		if (on) this.selected.add(id);
		else this.selected.delete(id);
	}

	private setAll(on: boolean): void {
		this.sections.forEach((s, i) => {
			this.boxes[i].checked = on;
			this.toggle(s.id, on);
		});
		this.update();
	}

	private update(): void {
		const n = this.sections.filter((s) => this.selected.has(s.id)).length;
		this.countEl.setText(`${n} von ${this.sections.length} gewählt`);
		this.startBtn.setText(`Formatieren (${n})`);
		this.startBtn.disabled = n === 0;
	}

	onClose(): void {
		this.contentEl.empty();
		if (!this.result) this.resolver(null);
	}
}
