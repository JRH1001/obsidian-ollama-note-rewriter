import { Modal, type App } from 'obsidian';
import { boldRe, plainRe, termContext } from '../glossary';
import type { RewriteMode, Section, SectionResult, TermSuggestion } from '../types';

/**
 * Erster Schritt nach der Generierung: alle gefundenen Fachbegriffe mit Textstelle zur Auswahl.
 * Gewählte Begriffe werden im Text fett markiert und ins Glossar eingetragen (Definition + Quelle).
 */
export class TermPickerModal extends Modal {
	private settled = false;
	private resolver!: (r: 'continue' | 'cancel' | 'dismissed') => void;
	private rows: { t: TermSuggestion; cb: HTMLInputElement }[] = [];
	private countEl!: HTMLElement;
	private nextBtn!: HTMLButtonElement;

	constructor(
		app: App,
		private readonly sections: Section[],
		private readonly results: Map<string, SectionResult>,
		private readonly mode: RewriteMode,
		private readonly aliases?: Map<string, string[]>,
	) {
		super(app);
	}

	/** 'dismissed' = Fenster ohne Entscheidung geschlossen – Auswahl bleibt erhalten. */
	openAndWait(): Promise<'continue' | 'cancel' | 'dismissed'> {
		return new Promise((resolve) => {
			this.resolver = resolve;
			this.open();
		});
	}

	onOpen(): void {
		this.modalEl.addClass('nr-review');
		const { contentEl } = this;
		contentEl.createEl('h3', { text: 'Fachbegriffe auswählen' });
		const total = this.sections.reduce((n, s) => n + (this.results.get(s.id)?.terms.length ?? 0), 0);
		contentEl.createDiv({
			cls: 'nr-summary',
			text:
				`${total} Fachbegriffe gefunden. Gewählte Begriffe werden beim ersten Vorkommen im Text **fett** markiert (ohne Link) ` +
				'und mit Kurzdefinition und Quelle ins Glossar eingetragen. Die Definition kannst du anpassen.',
		});

		const bar = contentEl.createDiv({ cls: 'nr-toolbar' });
		bar.createEl('button', { text: 'Alle' }).addEventListener('click', () => this.setAll(() => true));
		bar.createEl('button', { text: 'Keine' }).addEventListener('click', () => this.setAll(() => false));
		bar.createEl('button', { text: 'Nur eingeführte Definitionen' }).addEventListener('click', () =>
			this.setAll((t) => t.kind === 'def'),
		);
		this.countEl = bar.createSpan({ cls: 'nr-legend' });

		const list = contentEl.createDiv({ cls: 'nr-list' });
		for (const sec of this.sections) {
			const r = this.results.get(sec.id);
			if (!r || r.terms.length === 0) continue;
			const card = list.createDiv({ cls: 'nr-card' });
			card.createDiv({ cls: 'nr-card-head' }).createSpan({ cls: 'nr-card-title', text: sec.title || 'Einleitung' });
			// Kontext aus dem Text, den der Nutzer später sieht (formatierte Zeilen bzw. Originaltext)
			const textLines = this.mode === 'terms' ? sec.body : r.lines;
			for (const t of r.terms) this.renderRow(card, t, textLines);
		}

		const footer = contentEl.createDiv({ cls: 'nr-buttons' });
		footer.createEl('button', { text: 'Abbrechen' }).addEventListener('click', () => this.finish('cancel'));
		footer.createEl('button', { text: 'Keine markieren' }).addEventListener('click', () => {
			this.setAll(() => false);
			this.finish('continue');
		});
		this.nextBtn = footer.createEl('button', { cls: 'mod-cta' });
		this.nextBtn.addEventListener('click', () => this.finish('continue'));
		this.update();
	}

	private renderRow(card: HTMLElement, t: TermSuggestion, textLines: string[]): void {
		const row = card.createDiv({ cls: 'nr-termrow' });
		const top = row.createDiv({ cls: 'nr-term' });
		const cb = top.createEl('input', { type: 'checkbox' });
		cb.checked = t.accepted;
		cb.addEventListener('change', () => {
			t.accepted = cb.checked;
			this.update();
		});
		this.rows.push({ t, cb });

		top.createSpan({ cls: 'nr-term-name', text: t.term });
		top.createSpan({ cls: 'nr-badge', text: t.kind === 'def' ? 'Definition' : 'Schlüsselbegriff' });
		if (t.inGlossary) top.createSpan({ cls: 'nr-badge', text: t.hasDefinition ? 'bereits im Glossar' : 'im Glossar, Definition fehlt' });
		if (t.definition && !(t.inGlossary && t.hasDefinition)) {
			const pct = Math.round(t.grounded * 100);
			top.createSpan({ cls: `nr-badge ${t.grounded < 0.6 ? 'nr-badge-warn' : 'nr-badge-ok'}`, text: `${pct} % im Text belegt` });
		}
		const input = top.createEl('input', { type: 'text', cls: 'nr-term-def', placeholder: 'Kurzdefinition (optional)' });
		input.value = t.definition;
		input.disabled = t.inGlossary && t.hasDefinition;
		input.addEventListener('input', () => (t.definition = input.value));

		const forms = [t.term, ...(this.aliases?.get(t.term.toLowerCase()) ?? [])];
		const ctx = termContext(textLines, forms);
		if (ctx) {
			const el = row.createDiv({ cls: 'nr-context' });
			const m = boldRe(forms).exec(ctx) ?? plainRe(forms).exec(ctx);
			if (!m) el.setText(ctx);
			else {
				el.appendText(ctx.slice(0, m.index));
				el.createSpan({ cls: 'nr-hit', text: m[0] });
				el.appendText(ctx.slice(m.index + m[0].length));
			}
		}
	}

	private setAll(pred: (t: TermSuggestion) => boolean): void {
		for (const { t, cb } of this.rows) {
			t.accepted = pred(t);
			cb.checked = t.accepted;
		}
		this.update();
	}

	private update(): void {
		const n = this.rows.filter((r) => r.t.accepted).length;
		this.countEl.setText(`${n} von ${this.rows.length} gewählt`);
		this.nextBtn.setText(`Weiter zum Review (${n})`);
	}

	private finish(choice: 'continue' | 'cancel'): void {
		this.settled = true;
		this.resolver(choice);
		this.close();
	}

	onClose(): void {
		this.contentEl.empty();
		if (!this.settled) this.resolver('dismissed');
	}
}
