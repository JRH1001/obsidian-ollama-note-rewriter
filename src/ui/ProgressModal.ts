import { Modal, type App } from 'obsidian';

export class ProgressModal extends Modal {
	private bar!: HTMLProgressElement;
	private status!: HTMLElement;
	private logEl!: HTMLElement;
	private finished = false;

	constructor(
		app: App,
		private readonly noteName: string,
		private readonly onCancel: () => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass('nr-progress');
		contentEl.createEl('h3', { text: `Formatiere „${this.noteName}“` });
		this.bar = contentEl.createEl('progress');
		this.bar.max = 1;
		this.bar.value = 0;
		this.status = contentEl.createDiv({ cls: 'nr-status', text: 'Starte …' });
		this.logEl = contentEl.createDiv({ cls: 'nr-log' });
		const row = contentEl.createDiv({ cls: 'nr-buttons' });
		row.createEl('button', { text: 'Abbrechen' }).addEventListener('click', () => this.close());
	}

	setProgress(done: number, total: number, text: string): void {
		this.bar.max = Math.max(total, 1);
		this.bar.value = done;
		this.status.setText(text);
	}

	log(line: string, warn = false): void {
		const el = this.logEl.createDiv({ text: line, cls: warn ? 'nr-warn' : '' });
		el.scrollIntoView({ block: 'end' });
	}

	/** Schließt ohne Abbruch-Callback. */
	finish(): void {
		this.finished = true;
		this.close();
	}

	onClose(): void {
		this.contentEl.empty();
		if (!this.finished) this.onCancel();
	}
}
