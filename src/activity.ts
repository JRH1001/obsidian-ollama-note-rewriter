/**
 * Zustand eines Laufs, unabhängig von jedem Fenster: Fortschritt, Restzeit, Abbruch und das
 * Wiederöffnen versehentlich geschlossener Dialoge. Rein logisch (ohne Obsidian), daher testbar.
 */
import type { RewriteMode, SectionStatus } from './types';

export type Phase = 'idle' | 'preparing' | 'generating' | 'waiting' | 'saving' | 'done' | 'cancelled' | 'error';

export interface LogEntry {
	text: string;
	warn: boolean;
	at: number;
}

export interface ActivityState {
	phase: Phase;
	note: string;
	mode: RewriteMode;
	model: string;
	total: number;
	done: number;
	/** Aktueller Abschnitt bzw. Statustext. */
	current: string;
	step: 'format' | 'terms' | '';
	attempt: number;
	maxAttempts: number;
	/** Bisher erzeugte Zeichen der laufenden Modellantwort. */
	streamChars: number;
	startedAt: number;
	generationStartedAt: number;
	finishedAt: number;
	/** Arbeitsmenge in Zeichen (Grundlage der Restzeit-Schätzung). */
	workTotal: number;
	workDone: number;
	waitingFor: string;
	/** Dialog wurde geschlossen, ohne zu entscheiden – kann wieder geöffnet werden. */
	awaitingReopen: boolean;
	summary: string;
	error: string;
	log: LogEntry[];
}

const BUSY: Phase[] = ['preparing', 'generating', 'waiting', 'saving'];
const MAX_LOG = 300;
const THROTTLE_MS = 250;

const blank = (): ActivityState => ({
	phase: 'idle', note: '', mode: 'full', model: '', total: 0, done: 0, current: '', step: '', attempt: 0, maxAttempts: 0,
	streamChars: 0, startedAt: 0, generationStartedAt: 0, finishedAt: 0, workTotal: 0, workDone: 0, waitingFor: '',
	awaitingReopen: false, summary: '', error: '', log: [],
});

export function formatDuration(ms: number): string {
	const s = Math.max(0, Math.round(ms / 1000));
	if (s < 60) return `${s} s`;
	const m = Math.floor(s / 60);
	return m < 60 ? `${m} min ${String(s % 60).padStart(2, '0')} s` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

export class ActivityCenter {
	state: ActivityState = blank();
	private listeners = new Set<() => void>();
	private abort = new AbortController();
	private cancelled = false;
	private closeHook: (() => void) | null = null;
	private userResolver: ((a: 'reopen' | 'discard') => void) | null = null;
	private timer: ReturnType<typeof setTimeout> | null = null;
	private lastNotify = 0;

	constructor(private readonly now: () => number = () => Date.now()) {}

	get busy(): boolean {
		return BUSY.includes(this.state.phase);
	}
	get signal(): AbortSignal {
		return this.abort.signal;
	}
	isCancelled(): boolean {
		return this.cancelled;
	}

	subscribe(fn: () => void): () => void {
		this.listeners.add(fn);
		return () => {
			this.listeners.delete(fn);
		};
	}

	private notify(force = true): void {
		const flush = () => {
			if (this.timer) clearTimeout(this.timer);
			this.timer = null;
			this.lastNotify = this.now();
			this.listeners.forEach((fn) => fn());
		};
		if (force || this.now() - this.lastNotify >= THROTTLE_MS) flush();
		else if (!this.timer) this.timer = setTimeout(flush, THROTTLE_MS);
	}

	log(text: string, warn = false): void {
		this.state.log.push({ text, warn, at: this.now() });
		if (this.state.log.length > MAX_LOG) this.state.log.splice(0, this.state.log.length - MAX_LOG);
		this.notify();
	}

	/** Neuer Lauf; verwirft den Zustand des vorigen. */
	begin(note: string): void {
		this.abort = new AbortController();
		this.cancelled = false;
		this.closeHook = null;
		this.userResolver = null;
		this.state = { ...blank(), phase: 'preparing', note, startedAt: this.now(), current: 'Vorbereitung …' };
		this.notify();
	}

	configure(o: { mode: RewriteMode; model: string; total: number; workTotal: number }): void {
		Object.assign(this.state, o, { phase: 'preparing' as Phase });
		this.notify();
	}

	setCurrent(text: string): void {
		this.state.current = text;
		this.notify();
	}

	startGenerating(total: number, workTotal: number): void {
		Object.assign(this.state, {
			phase: 'generating' as Phase, total, workTotal, done: 0, workDone: 0, streamChars: 0, attempt: 0, step: '' as const,
			generationStartedAt: this.now(), waitingFor: '', awaitingReopen: false,
		});
		this.log(`Starte Generierung (${total} Abschnitt${total === 1 ? '' : 'e'})`);
	}

	sectionStart(index: number, title: string): void {
		Object.assign(this.state, { current: title, attempt: 0, streamChars: 0, step: 'format' as const });
		this.state.done = index;
		this.notify();
	}

	attempt(attempt: number, max: number): void {
		this.state.attempt = attempt;
		this.state.maxAttempts = max;
		if (attempt > 1) this.log(`  Versuch ${attempt}/${max} …`, true);
		else this.notify();
	}

	step(step: 'format' | 'terms'): void {
		this.state.step = step;
		this.state.streamChars = 0;
		this.notify();
	}

	stream(chars: number): void {
		this.state.streamChars = chars;
		this.notify(false);
	}

	sectionDone(title: string, status: SectionStatus, terms: number, work: number): void {
		this.state.done += 1;
		this.state.workDone += Math.max(1, work);
		this.state.streamChars = 0;
		const mark = status === 'fallback' ? '⚠' : status === 'skipped' ? '–' : '✓';
		this.log(`${mark} ${title}${terms > 0 ? ` · ${terms} Begriff${terms === 1 ? '' : 'e'}` : ''}`, status === 'fallback');
	}

	setSaving(): void {
		this.state.phase = 'saving';
		this.state.current = 'Speichere …';
		this.notify();
	}

	finish(summary: string): void {
		Object.assign(this.state, { phase: 'done' as Phase, summary, finishedAt: this.now(), current: '', waitingFor: '', awaitingReopen: false });
		this.log(summary);
	}

	markCancelled(message = 'Abgebrochen – die Notiz wurde nicht verändert.'): void {
		Object.assign(this.state, { phase: 'cancelled' as Phase, summary: message, finishedAt: this.now(), current: '', waitingFor: '', awaitingReopen: false });
		this.log(message, true);
	}

	fail(error: string): void {
		Object.assign(this.state, { phase: 'error' as Phase, error, finishedAt: this.now(), current: '', waitingFor: '', awaitingReopen: false });
		this.log(`Fehler: ${error}`, true);
	}

	/** Zurück in den Leerlauf (z. B. wenn das Optionsfenster abgebrochen wurde). */
	reset(): void {
		this.state = blank();
		this.notify();
	}

	/** Fordert den Abbruch an: stoppt die laufende Modellanfrage sofort und schließt wartende Dialoge. */
	cancel(): void {
		if (!this.busy || this.cancelled) return;
		this.cancelled = true;
		this.state.current = 'Wird abgebrochen …';
		this.abort.abort();
		this.closeHook?.();
		this.userResolver?.('discard');
		this.log('Abbruch angefordert', true);
	}

	resolveUser(action: 'reopen' | 'discard'): void {
		this.userResolver?.(action);
	}

	/**
	 * Zeigt einen Dialog, der eine Entscheidung braucht. Wird er versehentlich geschlossen
	 * ('dismissed'), bleibt der Lauf erhalten und der Dialog lässt sich im Aktivitätszentrum
	 * wieder öffnen. Abbruch/Verwerfen liefert 'discard'.
	 */
	async interact<T>(
		label: string,
		open: (register: (close: () => void) => void) => Promise<T | 'dismissed'>,
	): Promise<T | 'discard'> {
		for (;;) {
			if (this.cancelled) return 'discard';
			Object.assign(this.state, { phase: 'waiting' as Phase, waitingFor: label, awaitingReopen: false, current: '' });
			this.notify();
			const result = await open((close) => {
				this.closeHook = close;
			});
			this.closeHook = null;
			if (result !== 'dismissed') return result;
			if (this.cancelled) return 'discard';
			this.state.awaitingReopen = true;
			this.log(`„${label}“ wurde geschlossen – im Aktivitätszentrum wieder öffnen.`, true);
			const action = await new Promise<'reopen' | 'discard'>((resolve) => {
				this.userResolver = resolve;
			});
			this.userResolver = null;
			this.state.awaitingReopen = false;
			if (action === 'discard') return 'discard';
		}
	}

	elapsed(now = this.now()): number {
		const s = this.state;
		if (s.startedAt === 0) return 0;
		return (s.finishedAt > 0 && !this.busy ? s.finishedAt : now) - s.startedAt;
	}

	/** Geschätzte Restzeit in ms (nach Arbeitsmenge hochgerechnet) oder null, solange noch nichts fertig ist. */
	eta(now = this.now()): number | null {
		const s = this.state;
		if (s.phase !== 'generating' || s.workDone <= 0 || s.workDone >= s.workTotal) return null;
		return ((now - s.generationStartedAt) * (s.workTotal - s.workDone)) / s.workDone;
	}
}
