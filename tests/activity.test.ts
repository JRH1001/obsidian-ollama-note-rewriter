import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActivityCenter, formatDuration } from '../src/activity';

let t = 0;
const make = () => new ActivityCenter(() => t);
afterEach(() => vi.useRealTimers());

describe('formatDuration', () => {
	it('formatiert Sekunden, Minuten, Stunden', () => {
		expect([0, 45_000, 130_000, 3_725_000].map(formatDuration)).toEqual(['0 s', '45 s', '2 min 10 s', '1 h 02 min']);
	});
});

describe('ActivityCenter: Zustand, Fortschritt, Restzeit', () => {
	it('durchläuft die Phasen und ist nur während des Laufs busy', () => {
		const a = make();
		expect(a.busy).toBe(false);
		t = 0;
		a.begin('Notiz');
		expect([a.busy, a.state.phase]).toEqual([true, 'preparing']);
		a.startGenerating(4, 400);
		expect(a.state.phase).toBe('generating');
		a.finish('fertig');
		expect([a.busy, a.state.phase, a.state.summary]).toEqual([false, 'done', 'fertig']);
		a.begin('Neu');
		expect([a.state.note, a.state.done, a.state.log.length]).toEqual(['Neu', 0, 0]);
	});

	it('schätzt die Restzeit nach Arbeitsmenge, nicht nach Abschnittszahl', () => {
		const a = make();
		t = 1000;
		a.begin('N');
		a.startGenerating(3, 1000);
		expect(a.eta(t)).toBeNull(); // noch nichts fertig
		t = 11_000; // 10 s für 100 von 1000 Zeichen
		a.sectionStart(0, 'A');
		a.sectionDone('A', 'ok', 0, 100);
		expect(a.state.done).toBe(1);
		expect(a.eta(t)).toBe(90_000);
		t = 31_000; // 30 s für 500 von 1000
		a.sectionDone('B', 'ok', 2, 400);
		expect(a.eta(t)).toBe(30_000);
		expect(a.elapsed(t)).toBe(30_000);
		a.sectionDone('C', 'fallback', 0, 500);
		expect(a.eta(t)).toBeNull();
		expect(a.state.log.map((l) => [l.text, l.warn])).toEqual([
			['Starte Generierung (3 Abschnitte)', false], ['✓ A', false], ['✓ B · 2 Begriffe', false], ['⚠ C', true],
		]);
	});

	it('benachrichtigt Beobachter; Stream-Updates werden gedrosselt, das letzte kommt an', () => {
		vi.useFakeTimers();
		const a = new ActivityCenter(() => Date.now());
		const seen: number[] = [];
		const off = a.subscribe(() => seen.push(a.state.streamChars));
		a.begin('N');
		a.startGenerating(1, 10);
		const before = seen.length;
		for (let i = 1; i <= 50; i++) a.stream(i);
		expect(seen.length - before).toBeLessThanOrEqual(1);
		vi.advanceTimersByTime(300);
		expect(seen[seen.length - 1]).toBe(50);
		off();
		a.stream(99);
		vi.advanceTimersByTime(300);
		expect(seen[seen.length - 1]).toBe(50);
	});
});

describe('ActivityCenter: Abbruch', () => {
	it('cancel bricht Signal ab, schließt wartenden Dialog und ist idempotent', () => {
		const a = make();
		a.begin('N');
		const closed = vi.fn();
		void a.interact('Review', async (register) => (register(closed), new Promise<'dismissed'>(() => undefined)));
		a.cancel();
		a.cancel();
		expect([a.signal.aborted, a.isCancelled(), closed.mock.calls.length]).toEqual([true, true, 1]);
	});
	it('cancel im Leerlauf macht nichts; begin setzt Abbruch zurück', () => {
		const a = make();
		a.cancel();
		expect(a.isCancelled()).toBe(false);
		a.begin('N');
		a.cancel();
		a.markCancelled();
		a.begin('M');
		expect([a.signal.aborted, a.isCancelled()]).toEqual([false, false]);
	});
});

describe('ActivityCenter.interact: versehentlich geschlossene Dialoge', () => {
	it('gibt das Ergebnis zurück, wenn der Dialog entscheidet', async () => {
		const a = make();
		a.begin('N');
		expect(await a.interact('Review', async () => 'accept')).toBe('accept');
	});

	it('Schließen ohne Entscheidung hält den Lauf am Leben; „erneut öffnen“ zeigt den Dialog wieder', async () => {
		const a = make();
		a.begin('N');
		const answers = ['dismissed', 'continue'] as const;
		let opened = 0;
		const p = a.interact('Fachbegriffe', async () => answers[opened++]);
		await Promise.resolve();
		await Promise.resolve();
		expect([a.state.phase, a.state.awaitingReopen, a.state.waitingFor]).toEqual(['waiting', true, 'Fachbegriffe']);
		a.resolveUser('reopen');
		expect(await p).toBe('continue');
		expect(opened).toBe(2);
		expect(a.state.awaitingReopen).toBe(false);
	});

	it('„Verwerfen“ im Aktivitätszentrum beendet das Warten mit discard', async () => {
		const a = make();
		a.begin('N');
		const p = a.interact('Review', async () => 'dismissed' as const);
		await Promise.resolve();
		await Promise.resolve();
		a.resolveUser('discard');
		expect(await p).toBe('discard');
	});

	it('Abbruch während offenem Dialog: Dialog wird geschlossen und liefert discard', async () => {
		const a = make();
		a.begin('N');
		let finish!: (v: 'dismissed') => void;
		const p = a.interact('Review', (register) => new Promise<'dismissed'>((res) => ((finish = res), register(() => finish('dismissed')))));
		a.cancel();
		expect(await p).toBe('discard');
	});
});
