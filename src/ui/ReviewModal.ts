import { Modal, Notice, type App } from 'obsidian';
import { compareText, type Tok } from '../compare';
import { pickResult, renderSection } from '../assemble';
import { applyTerms } from '../glossary';
import { baseText, computeHunks, newText } from '../hunks';
import { trimBlank } from '../parser';
import type { GlossaryEntry } from '../glossary';
import type { RewriteMode, Section, SectionResult } from '../types';

export interface BuildResult {
	text: string;
	/** Angewendete Begriffe (für das Glossar). */
	entries: GlossaryEntry[];
	added: string[];
	updated: string[];
}

export type ReviewDecision = { action: 'accept'; result: BuildResult } | { action: 'discard' } | { action: 'regenerate' };

export interface ReviewDeps {
	noteName: string;
	sections: Section[];
	results: Map<string, SectionResult>;
	/** Baut Notiztext + Glossar-Änderungen aus dem aktuellen Review-Stand. */
	build: () => BuildResult;
	glossaryPath?: string;
	mode: RewriteMode;
	/** Akzeptierte Fachbegriffe werden fett markiert (und im Review so angezeigt). */
	markTerms?: boolean;
	aliases?: Map<string, string[]>;
	regenerateSection: (sec: Section) => Promise<SectionResult>;
}

function highlight(el: HTMLElement, text: string, toks: Tok[], matched: boolean[], cls: string): void {
	let pos = 0;
	toks.forEach((t, i) => {
		if (matched[i]) return;
		if (t.start > pos) el.appendText(text.slice(pos, t.start));
		el.createSpan({ cls, text: text.slice(t.start, t.end) });
		pos = t.end;
	});
	el.appendText(text.slice(pos));
}

export class ReviewModal extends Modal {
	private decision: ReviewDecision | null = null;
	private resolver!: (d: ReviewDecision | 'dismissed') => void;
	private onlyDeviations = false;
	private listEl!: HTMLElement;
	private summaryEl!: HTMLElement;
	private glossaryEl!: HTMLElement;

	constructor(
		app: App,
		private readonly deps: ReviewDeps,
	) {
		super(app);
	}

	/** 'dismissed' = Fenster ohne Entscheidung geschlossen (z. B. versehentlich) – Stand bleibt erhalten. */
	openAndWait(): Promise<ReviewDecision | 'dismissed'> {
		return new Promise((resolve) => {
			this.resolver = resolve;
			this.open();
		});
	}

	onOpen(): void {
		this.modalEl.addClass('nr-review');
		const { contentEl } = this;
		contentEl.createEl('h3', { text: `Review: ${this.deps.noteName}` });
		this.summaryEl = contentEl.createDiv({ cls: 'nr-summary' });
		this.glossaryEl = contentEl.createDiv({ cls: 'nr-summary nr-glossary-sum' });

		const bar = contentEl.createDiv({ cls: 'nr-toolbar' });
		const label = bar.createEl('label');
		const cb = label.createEl('input', { type: 'checkbox' });
		label.appendText(' Nur Abschnitte mit inhaltlichen Abweichungen, Fallback oder Begriffsvorschlägen zeigen');
		cb.addEventListener('change', () => {
			this.onlyDeviations = cb.checked;
			this.renderList();
		});
		bar.createSpan({
			cls: 'nr-legend',
			text: 'Links: Original · Rechts: neu. Markiert sind nur inhaltliche Abweichungen; reine Formatänderungen sind nicht markiert.',
		});

		this.listEl = contentEl.createDiv({ cls: 'nr-list' });

		const footer = contentEl.createDiv({ cls: 'nr-buttons' });
		if (this.deps.mode !== 'format') {
			footer.createEl('button', { text: 'Alles neu generieren' }).addEventListener('click', () =>
				this.finish({ action: 'regenerate' }),
			);
		}
		footer.createEl('button', { text: 'Verwerfen' }).addEventListener('click', () => this.finish({ action: 'discard' }));
		footer
			.createEl('button', { text: 'Übernehmen', cls: 'mod-cta' })
			.addEventListener('click', () => this.finish({ action: 'accept', result: this.deps.build() }));

		this.renderList();
	}

	onClose(): void {
		this.contentEl.empty();
		if (!this.decision) this.resolver('dismissed');
	}

	private finish(d: ReviewDecision): void {
		this.decision = d;
		this.resolver(d);
		this.close();
	}

	private texts(sec: Section, r: SectionResult) {
		if (this.deps.mode === 'terms') {
			// Originaltext bleibt; rechts mit den akzeptierten Begriffen in Fettdruck
			const head = sec.depth > 0 ? sec.raw.slice(0, 1) : [];
			const body = sec.raw.slice(sec.depth > 0 ? 1 : 0);
			const applied = this.deps.markTerms ? applyTerms(body, r.terms, this.deps.aliases, { preserve: true }).lines : body;
			const original = trimBlank([...head, ...body]).join('\n');
			const next = trimBlank([...head, ...applied]).join('\n');
			return { original, next, cmp: compareText(original, next) };
		}
		const original = [
			...(sec.depth > 0 ? [`${'#'.repeat(Math.min(sec.depth, 6))} ${sec.title}`] : []),
			...trimBlank(sec.body),
		].join('\n');
		const picked = pickResult(r);
		// akzeptierte Begriffe fett anzeigen (Fettdruck beeinflusst den Inhaltsvergleich nicht)
		const shown = this.deps.markTerms && r.terms.length > 0 ? applyTerms(picked.lines, r.terms, this.deps.aliases).lines : picked.lines;
		const next = renderSection(sec.depth, picked.title, shown).join('\n');
		return { original, next, cmp: compareText(original, next) };
	}

	private isDeviating(sec: Section, r: SectionResult): boolean {
		if (this.deps.mode === 'terms') return r.terms.length > 0;
		return r.status === 'fallback' || r.terms.length > 0 || (!r.useBaseline && this.texts(sec, r).cmp.score < 1);
	}

	private renderSummary(): void {
		const all = [...this.deps.results.values()];
		const count = (s: string) => all.filter((r) => r.status === s).length;
		const changed = this.deps.sections.filter((s) => {
			const r = this.deps.results.get(s.id);
			return r && this.isDeviating(s, r);
		}).length;
		const mode = this.deps.mode;
		this.summaryEl.setText(
			mode === 'terms'
				? `${all.length} Abschnitte · ${changed} mit Begriffsvorschlägen · Der Text wird nicht umformatiert, nur Begriffe werden fett markiert`
				: mode === 'format'
					? `${all.length} Abschnitte · rein deterministisch formatiert (ohne KI) · Tag #rewritten wird ergänzt`
					: `${all.length} Abschnitte · ${count('ok')} vom Modell formatiert · ${count('skipped')} nur strukturiert · ` +
						`${count('fallback')} Fallback (Originaltext) · ${changed} auffällig · Tag #rewritten wird ergänzt`,
		);
		if (this.deps.glossaryPath) {
			const b = this.deps.build();
			this.glossaryEl.setText(
				`Glossar (${this.deps.glossaryPath}): ${b.added.length} neue Einträge${b.added.length ? ` (${b.added.join(', ')})` : ''}, ` +
					`${b.updated.length} ergänzte Quellen${b.updated.length ? ` (${b.updated.join(', ')})` : ''}`,
			);
		}
	}

	private renderList(): void {
		this.renderSummary();
		this.listEl.empty();
		for (const sec of this.deps.sections) {
			const r = this.deps.results.get(sec.id);
			if (!r) continue;
			if (this.onlyDeviations && !this.isDeviating(sec, r)) continue;
			this.renderCard(this.listEl.createDiv({ cls: 'nr-card' }), sec);
		}
		if (this.listEl.childElementCount === 0) {
			this.listEl.createDiv({ cls: 'nr-empty', text: 'Keine Abschnitte mit inhaltlichen Abweichungen. 🎉' });
		}
	}

	private renderCard(card: HTMLElement, sec: Section): void {
		card.empty();
		const r = this.deps.results.get(sec.id) as SectionResult;
		const { original, next, cmp } = this.texts(sec, r);

		const head = card.createDiv({ cls: 'nr-card-head' });
		head.createSpan({ cls: 'nr-card-title', text: sec.title || 'Einleitung' });
		const badge = head.createSpan({ cls: 'nr-badge' });
		const mode = this.deps.mode;
		if (mode === 'terms') {
			if (r.terms.length > 0) badge.addClass('nr-badge-ok');
			badge.setText(`${r.terms.length} Begriff${r.terms.length === 1 ? '' : 'e'}`);
		} else if (r.status === 'fallback') {
			badge.addClass('nr-badge-warn');
			badge.setText(`⚠ Fallback nach ${r.attempts} Versuchen`);
		} else if (r.status === 'skipped') {
			badge.setText('nur strukturiert');
		} else {
			badge.addClass(cmp.score < 1 ? 'nr-badge-diff' : 'nr-badge-ok');
			badge.setText(`${(cmp.score * 100).toFixed(1)} % · ${r.attempts} Versuch${r.attempts === 1 ? '' : 'e'}`);
		}
		const actions = head.createDiv({ cls: 'nr-card-actions' });

		const regen = actions.createEl('button', { text: mode === 'terms' ? '↻ Begriffe neu vorschlagen' : '↻ Neu generieren' });
		if (mode === 'format') regen.hide();
		regen.addEventListener('click', async () => {
			regen.disabled = true;
			regen.setText('… läuft');
			try {
				this.deps.results.set(sec.id, await this.deps.regenerateSection(sec));
			} catch (e) {
				new Notice(e instanceof Error ? e.message : String(e), 8000);
			}
			this.renderSummary();
			this.renderCard(card, sec);
		});

		if (r.status === 'ok' && mode === 'full') {
			const toggle = actions.createEl('button', { text: r.useBaseline ? 'KI-Version nutzen' : 'Original-Text behalten' });
			toggle.addEventListener('click', () => {
				r.useBaseline = !r.useBaseline;
				this.renderSummary();
				this.renderCard(card, sec);
			});
		}

		if (r.problems.length > 0) {
			const ul = card.createEl('ul', { cls: 'nr-problems' });
			r.problems.forEach((p) => ul.createEl('li', { text: p }));
		}

		const grid = card.createDiv({ cls: 'nr-grid' });
		highlight(grid.createEl('pre', { cls: 'nr-pane' }), original, cmp.aTokens, cmp.aMatch, 'nr-del');
		highlight(grid.createEl('pre', { cls: 'nr-pane' }), next, cmp.bTokens, cmp.bMatch, 'nr-add');

		if (mode === 'full' && r.status === 'ok' && !r.useBaseline) this.renderHunks(card, sec, r);
		if (r.terms.length > 0) this.renderTerms(card, r);
	}

	/** Zeilenweises Review: jede inhaltliche Änderung einzeln annehmen oder auf den Originalwortlaut zurücksetzen. */
	private renderHunks(card: HTMLElement, sec: Section, r: SectionResult): void {
		const hunks = computeHunks(r.baselineLines, r.lines)
			.map((h, idx) => ({ h, idx }))
			.filter((x) => x.h.kind === 'content');
		if (hunks.length === 0) return;
		const rejected = new Set(r.rejectedHunks);

		const box = card.createDiv({ cls: 'nr-hunks' });
		const head = box.createDiv({ cls: 'nr-terms-head' });
		head.setText(`Inhaltliche Änderungen (${hunks.length}) – Häkchen entfernen = Originalwortlaut behalten`);
		const all = head.createEl('button', { text: 'Alle zurücksetzen' });
		all.addEventListener('click', () => {
			r.rejectedHunks = hunks.map((x) => x.idx);
			this.renderSummary();
			this.renderCard(card, sec);
		});

		for (const { h, idx } of hunks) {
			const row = box.createDiv({ cls: 'nr-hunk' });
			const cb = row.createEl('input', { type: 'checkbox' });
			cb.checked = !rejected.has(idx);
			cb.addEventListener('change', () => {
				const set = new Set(r.rejectedHunks);
				if (cb.checked) set.delete(idx);
				else set.add(idx);
				r.rejectedHunks = [...set].sort((a, b) => a - b);
				this.renderSummary();
				this.renderCard(card, sec);
			});
			const left = baseText(r.baselineLines, h);
			const right = newText(r.lines, h);
			const cmp = compareText(left, right);
			const grid = row.createDiv({ cls: 'nr-grid nr-hunk-grid' });
			const lp = grid.createEl('pre', { cls: 'nr-pane' });
			const rp = grid.createEl('pre', { cls: 'nr-pane' });
			if (left) highlight(lp, left, cmp.aTokens, cmp.aMatch, 'nr-del');
			else lp.createSpan({ cls: 'nr-none', text: '(nichts im Original)' });
			if (right) highlight(rp, right, cmp.bTokens, cmp.bMatch, 'nr-add');
			else rp.createSpan({ cls: 'nr-none', text: '(entfernt)' });
		}
	}

	private renderTerms(card: HTMLElement, r: SectionResult): void {
		const box = card.createDiv({ cls: 'nr-terms' });
		box.createDiv({
			cls: 'nr-terms-head',
			text: `Fachbegriffe → fett + Glossar-Eintrag (${r.terms.length}) – Häkchen entfernen oder Definition anpassen`,
		});
		for (const t of r.terms) {
			const row = box.createDiv({ cls: 'nr-term' });
			const cb = row.createEl('input', { type: 'checkbox' });
			cb.checked = t.accepted;
			cb.addEventListener('change', () => {
				t.accepted = cb.checked;
				this.renderSummary();
			});
			row.createSpan({ cls: 'nr-term-name', text: t.term });
			row.createSpan({ cls: 'nr-badge', text: t.kind === 'def' ? 'Definition' : 'Schlüsselbegriff' });
			if (t.inGlossary) {
				row.createSpan({ cls: 'nr-badge', text: t.hasDefinition ? 'bereits im Glossar' : 'im Glossar, Definition fehlt' });
			}
			if (t.definition && !(t.inGlossary && t.hasDefinition)) {
				const pct = Math.round(t.grounded * 100);
				row.createSpan({ cls: `nr-badge ${t.grounded < 0.6 ? 'nr-badge-warn' : 'nr-badge-ok'}`, text: `${pct} % im Text belegt` });
			}
			const input = row.createEl('input', { type: 'text', cls: 'nr-term-def', placeholder: 'Kurzdefinition (optional)' });
			input.value = t.definition;
			input.disabled = t.inGlossary && t.hasDefinition;
			input.addEventListener('input', () => {
				t.definition = input.value;
				this.renderSummary();
			});
		}
	}
}
