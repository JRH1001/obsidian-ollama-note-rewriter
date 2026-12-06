import { Modal, type App } from 'obsidian';
import { formatDuration, type ActivityCenter } from '../activity';
import type { RewriteMode } from '../types';

const MODE_LABEL: Record<RewriteMode, string> = {
	full: 'KI formatiert',
	format: 'Nur formatieren (ohne KI)',
	terms: 'Nur Fachbegriffe & Glossar',
};

/**
 * Aktivitätszentrum: zeigt den Lauf live (Fortschritt, Restzeit, Log) und steuert ihn. Das Fenster
 * hat keinen Einfluss auf den Lauf – Schließen (auch versehentlich) bricht nichts ab. Die Buttons
 * werden einmal erzeugt und nur umgeschaltet, damit ein Neuzeichnen keine Klicks verschluckt.
 */
export class ActivityModal extends Modal {
	private unsub?: () => void;
	private timer?: number;
	private confirmTimer?: number;
	private confirming = false;

	private metaEl!: HTMLElement;
	private statusEl!: HTMLElement;
	private bar!: HTMLProgressElement;
	private statsEl!: HTMLElement;
	private logEl!: HTMLElement;
	private cancelBtn!: HTMLButtonElement;
	private reopenBtn!: HTMLButtonElement;
	private discardBtn!: HTMLButtonElement;
	private closeBtn!: HTMLButtonElement;

	constructor(
		app: App,
		private readonly center: ActivityCenter,
		private readonly onClosed: () => void,
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass('nr-activity');
		contentEl.createEl('h3', { text: '✨ Note Rewriter – Aktivität' });
		this.metaEl = contentEl.createDiv({ cls: 'nr-summary' });
		this.statusEl = contentEl.createDiv({ cls: 'nr-status' });
		this.bar = contentEl.createEl('progress');
		this.statsEl = contentEl.createDiv({ cls: 'nr-summary' });
		this.logEl = contentEl.createDiv({ cls: 'nr-log' });

		const row = contentEl.createDiv({ cls: 'nr-buttons' });
		this.cancelBtn = row.createEl('button', { text: 'Abbrechen' });
		this.cancelBtn.addEventListener('click', () => this.onCancelClick());
		this.reopenBtn = row.createEl('button', { cls: 'mod-cta' });
		this.reopenBtn.addEventListener('click', () => this.center.resolveUser('reopen'));
		this.discardBtn = row.createEl('button', { text: 'Verwerfen' });
		this.discardBtn.addEventListener('click', () => this.center.resolveUser('discard'));
		this.closeBtn = row.createEl('button', { text: 'Schließen' });
		this.closeBtn.addEventListener('click', () => this.close());

		this.unsub = this.center.subscribe(() => this.render());
		this.timer = window.setInterval(() => this.render(), 1000); // Laufzeit/Restzeit weiterzählen
		this.render();
	}

	/** Zweistufig, damit ein Fehlklick nicht sofort alles abbricht. */
	private onCancelClick(): void {
		if (!this.confirming) {
			this.confirming = true;
			this.cancelBtn.setText('Wirklich abbrechen?');
			this.confirmTimer = window.setTimeout(() => {
				this.confirming = false;
				this.render();
			}, 4000);
			return;
		}
		window.clearTimeout(this.confirmTimer);
		this.confirming = false;
		this.center.cancel();
	}

	private render(): void {
		const s = this.center.state;
		const busy = this.center.busy;

		this.metaEl.setText(
			s.phase === 'idle'
				? 'Kein Lauf aktiv.'
				: `${s.note} · ${MODE_LABEL[s.mode]}${s.model && s.mode !== 'format' ? ` · ${s.model}` : ''}`,
		);

		let status = '';
		switch (s.phase) {
			case 'preparing':
				status = s.current || 'Vorbereitung …';
				break;
			case 'generating': {
				const step = s.step === 'terms' ? 'Fachbegriffe werden vorgeschlagen' : 'Formatierung';
				const attempt = s.step === 'format' && s.attempt > 1 ? ` · Versuch ${s.attempt}/${s.maxAttempts}` : '';
				status = `Abschnitt ${Math.min(s.done + 1, s.total)} / ${s.total}: ${s.current}\n${step}${attempt}`;
				break;
			}
			case 'waiting':
				status = `Wartet auf deine Entscheidung: ${s.waitingFor}${s.awaitingReopen ? ' – das Fenster wurde geschlossen' : ''}`;
				break;
			case 'saving':
				status = 'Speichere …';
				break;
			case 'done':
				status = `✓ ${s.summary}`;
				break;
			case 'cancelled':
				status = s.summary;
				break;
			case 'error':
				status = `Fehler: ${s.error}`;
				break;
			default:
				status = '';
		}
		this.statusEl.setText(status);
		this.statusEl.toggleClass('nr-warn', s.phase === 'error' || s.phase === 'cancelled');

		this.bar.toggle(s.phase === 'generating' || s.phase === 'waiting' || s.phase === 'saving');
		this.bar.max = Math.max(s.total, 1);
		this.bar.value = s.phase === 'generating' ? s.done : s.total;

		const eta = this.center.eta();
		const parts: string[] = [];
		if (s.phase !== 'idle') parts.push(`Laufzeit ${formatDuration(this.center.elapsed())}`);
		if (eta !== null) parts.push(`Restzeit ≈ ${formatDuration(eta)}`);
		if (s.phase === 'generating' && s.streamChars > 0) parts.push(`Ausgabe: ${s.streamChars.toLocaleString('de-DE')} Zeichen`);
		this.statsEl.setText(parts.join(' · '));

		// Log neu aufbauen, Scrollposition erhalten (am Ende bleiben, wenn man dort war)
		const atBottom = this.logEl.scrollHeight - this.logEl.scrollTop - this.logEl.clientHeight < 8;
		const top = this.logEl.scrollTop;
		this.logEl.empty();
		for (const e of s.log) this.logEl.createDiv({ text: e.text, cls: e.warn ? 'nr-warn' : '' });
		this.logEl.scrollTop = atBottom ? this.logEl.scrollHeight : top;

		const canCancel = s.phase === 'preparing' || s.phase === 'generating' || s.phase === 'waiting';
		this.cancelBtn.toggle(canCancel);
		if (!this.confirming) this.cancelBtn.setText('Abbrechen');
		const reopen = s.phase === 'waiting' && s.awaitingReopen;
		this.reopenBtn.toggle(reopen);
		this.reopenBtn.setText(`${s.waitingFor} wieder öffnen`);
		this.discardBtn.toggle(reopen);
		this.closeBtn.setText(busy ? 'Schließen (läuft weiter)' : 'Schließen');
	}

	onClose(): void {
		this.unsub?.();
		window.clearInterval(this.timer);
		window.clearTimeout(this.confirmTimer);
		this.contentEl.empty();
		this.onClosed();
	}
}
