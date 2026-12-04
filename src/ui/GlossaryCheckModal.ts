import { Modal, type App, type TFile } from 'obsidian';
import type { LinkedOccurrence } from '../glossaryScan';

export interface CheckGroup {
	file: TFile;
	occurrences: LinkedOccurrence[];
	accepted: boolean[];
}

export class GlossaryCheckModal extends Modal {
	private done = false;
	private resolver!: (r: CheckGroup[] | null) => void;
	private applyBtn!: HTMLButtonElement;
	private boxes: HTMLInputElement[][] = [];

	constructor(
		app: App,
		private readonly groups: CheckGroup[],
	) {
		super(app);
	}

	openAndWait(): Promise<CheckGroup[] | null> {
		return new Promise((resolve) => {
			this.resolver = resolve;
			this.open();
		});
	}

	onOpen(): void {
		this.modalEl.addClass('nr-review');
		const { contentEl } = this;
		contentEl.createEl('h3', { text: 'Glossar prüfen: unverlinkte Begriffe' });
		contentEl.createDiv({
			cls: 'nr-summary',
			text: 'Pro Notiz wird nur das erste Vorkommen eines Begriffs verlinkt ([[Glossar#Begriff|Schreibweise]], ohne Fettdruck). Quellen werden im Glossar ergänzt.',
		});

		const list = contentEl.createDiv({ cls: 'nr-list' });
		this.groups.forEach((g, gi) => {
			this.boxes[gi] = [];
			const card = list.createDiv({ cls: 'nr-card' });
			const head = card.createDiv({ cls: 'nr-card-head' });
			head.createSpan({ cls: 'nr-card-title', text: g.file.path });
			const actions = head.createDiv({ cls: 'nr-card-actions' });
			actions.createEl('button', { text: 'Alle' }).addEventListener('click', () => this.setGroup(gi, true));
			actions.createEl('button', { text: 'Keine' }).addEventListener('click', () => this.setGroup(gi, false));

			g.occurrences.forEach((o, oi) => {
				const row = card.createDiv({ cls: 'nr-term' });
				const cb = row.createEl('input', { type: 'checkbox' });
				cb.checked = g.accepted[oi];
				this.boxes[gi].push(cb);
				cb.addEventListener('change', () => {
					g.accepted[oi] = cb.checked;
					this.update();
				});
				row.createSpan({ cls: 'nr-term-name', text: o.term });
				if (o.surface !== o.term) row.createSpan({ cls: 'nr-badge', text: `„${o.surface}“` });
				row.createSpan({ cls: 'nr-badge', text: `Zeile ${o.line}` });
				const ctx = row.createSpan({ cls: 'nr-context' });
				// den von uns gesetzten Link im Kontext hervorheben
				const tail = o.context.indexOf(`#${o.term}|${o.surface}]]`);
				const start = tail < 0 ? -1 : o.context.lastIndexOf('[[', tail);
				if (start < 0) ctx.setText(o.context);
				else {
					const end = tail + `#${o.term}|${o.surface}]]`.length;
					ctx.appendText(o.context.slice(0, start));
					ctx.createSpan({ cls: 'nr-add', text: o.context.slice(start, end) });
					ctx.appendText(o.context.slice(end));
				}
			});
		});

		const footer = contentEl.createDiv({ cls: 'nr-buttons' });
		footer.createEl('button', { text: 'Abbrechen' }).addEventListener('click', () => this.close());
		this.applyBtn = footer.createEl('button', { cls: 'mod-cta' });
		this.applyBtn.addEventListener('click', () => {
			this.done = true;
			this.resolver(this.groups);
			this.close();
		});
		this.update();
	}

	private setGroup(gi: number, on: boolean): void {
		this.groups[gi].accepted = this.groups[gi].accepted.map(() => on);
		this.boxes[gi].forEach((b) => (b.checked = on));
		this.update();
	}

	private update(): void {
		const n = this.groups.reduce((a, g) => a + g.accepted.filter(Boolean).length, 0);
		this.applyBtn.setText(`${n} Link${n === 1 ? '' : 's'} setzen`);
		this.applyBtn.disabled = n === 0;
	}

	onClose(): void {
		this.contentEl.empty();
		if (!this.done) this.resolver(null);
	}
}
