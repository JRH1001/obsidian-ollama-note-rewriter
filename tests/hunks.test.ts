import { describe, expect, it } from 'vitest';
import { computeHunks, logicalLines, mergeHunks } from '../src/hunks';
import { pickResult } from '../src/assemble';
import type { SectionResult } from '../src/types';

const base = ['- Veralgemeinerung der Gramatik', '- unverändert', '\t- Kind', '- Satz eins zwei', '- ⟦X⟧'];

describe('logicalLines', () => {
	it('gruppiert Block-Fortsetzungen mit ihrem Stichpunkt', () => {
		expect(logicalLines(['- a', '\t- $$', '\t  x=1', '\t  $$', '- b'])).toEqual([['- a'], ['\t- $$', '\t  x=1', '\t  $$'], ['- b']]);
	});
});

describe('computeHunks / mergeHunks', () => {
	const next = ['- Verallgemeinerung der Grammatik', '- unverändert', '\t- Kind', '- Satz eins', '- zwei', '- ⟦X⟧'];

	it('trennt inhaltliche von reinen Format-Änderungen', () => {
		const h = computeHunks(base, next);
		expect(h.map((x) => x.kind)).toEqual(['content', 'format']);
		expect(h[1]).toMatchObject({ b0: 3, b1: 4, n0: 3, n1: 5 });
	});

	it('ohne Ablehnung entspricht das Ergebnis dem neuen Text', () => {
		const h = computeHunks(base, next);
		expect(mergeHunks(base, next, h, new Set())).toEqual(next);
	});

	it('abgelehnter inhaltlicher Hunk stellt den Originalwortlaut wieder her, Rest bleibt', () => {
		const h = computeHunks(base, next);
		expect(mergeHunks(base, next, h, new Set([0]))).toEqual(['- Veralgemeinerung der Gramatik', ...next.slice(1)]);
	});

	it('erkennt Hinzufügen, Weglassen und Umstellen als inhaltlich', () => {
		expect(computeHunks(['- a'], ['- a', '- b']).map((x) => x.kind)).toEqual(['content']);
		expect(computeHunks(['- a', '- b'], ['- a']).map((x) => x.kind)).toEqual(['content']);
		expect(computeHunks(['- a', '- b', '- c'], ['- c', '- b', '- a']).some((x) => x.kind === 'content')).toBe(true);
	});

	it('identische Texte (auch mit anderer Einrückung) haben keine Hunks', () => {
		expect(computeHunks(['- a', '- b'], ['- a', '\t- b'])).toEqual([]);
	});

	it('verhindert Einrückungssprünge beim Mischen', () => {
		const b = ['- A', '- Alt eins', '- C'];
		const n = ['- A', '\t- Neu eins', '\t\t- tief', '- C'];
		const h = computeHunks(b, n);
		const merged = mergeHunks(b, n, h, new Set(h.map((_, i) => i)));
		expect(merged).toEqual(['- A', '- Alt eins', '- C']);
	});

	it('Block-Zeilen bleiben beim Ablehnen intakt', () => {
		const b = ['- Tex', '- $$', '  a=b', '  $$'];
		const n = ['- Text', '- $$', '  a=b', '  $$'];
		const h = computeHunks(b, n);
		expect(mergeHunks(b, n, h, new Set([0]))).toEqual(b);
	});
});

describe('pickResult', () => {
	const r = {
		originalTitle: 'T', title: 'T2', baselineLines: ['- Gramatik'], lines: ['- Grammatik'],
		rejectedHunks: [] as number[], useBaseline: false,
	} as unknown as SectionResult;
	it('wendet abgelehnte Hunks an', () => {
		expect(pickResult(r).lines).toEqual(['- Grammatik']);
		expect(pickResult({ ...r, rejectedHunks: [0] }).lines).toEqual(['- Gramatik']);
		expect(pickResult({ ...r, useBaseline: true }).title).toBe('T');
	});
});

import { rewriteSection } from '../src/pipeline';
import type { ChatMessage, LlmClient } from '../src/types';
import { OPTS } from './helpers';

describe('Zeilen-Review Ende-zu-Ende (Mock-Modell korrigiert Tippfehler und teilt eine Zeile)', () => {
	class Fixer implements LlmClient {
		async chat(m: ChatMessage[]): Promise<string> {
			const input = m[m.length - 1].content.split('\n---\n')[1];
			return 'TITEL: T\n' + input.replace('Gramatik', 'Grammatik').replace('- Satz eins zwei', '- Satz eins\n- zwei');
		}
	}
	const sec = { id: 's1', depth: 2, title: 'T', body: ['- Gramatik hier', '- Satz eins zwei', '- fertig'] };

	it('liefert genau einen inhaltlichen Hunk; Ablehnen stellt den Originalwortlaut wieder her, Aufteilung bleibt', async () => {
		const r = await rewriteSection(sec, new Fixer(), OPTS);
		expect(r.status).toBe('ok');
		const hunks = computeHunks(r.baselineLines, r.lines);
		expect(hunks.map((h) => h.kind)).toEqual(['content', 'format']);
		expect(pickResult(r).lines).toEqual(['- Grammatik hier', '- Satz eins', '- zwei', '- fertig']);
		expect(pickResult({ ...r, rejectedHunks: [0] }).lines).toEqual(['- Gramatik hier', '- Satz eins', '- zwei', '- fertig']);
	});
});

describe('Hunk-Verfeinerung', () => {
	it('trennt benachbarte Änderungen: Tippfehler, Aufteilen, Zusammenführen', () => {
		const b = ['- Gramatik hier', '- Satz eins zwei', '- drei', '- vier', '- fertig'];
		const n = ['- Grammatik hier', '- Satz eins', '- zwei', '- drei vier', '- fertig'];
		const h = computeHunks(b, n);
		expect(h.map((x) => x.kind)).toEqual(['content', 'format', 'format']);
		expect(h.map((x) => [x.b0, x.b1, x.n0, x.n1])).toEqual([[0, 1, 0, 1], [1, 2, 1, 3], [2, 4, 3, 4]]);
		expect(mergeHunks(b, n, h, new Set([0])).slice(0, 2)).toEqual(['- Gramatik hier', '- Satz eins']);
	});
	it('unähnliche Zeilen bleiben ein gemeinsamer inhaltlicher Hunk', () => {
		const h = computeHunks(['- alpha beta', '- x'], ['- ganz anders', '- x']);
		expect(h).toEqual([{ b0: 0, b1: 1, n0: 0, n1: 1, kind: 'content' }]);
	});
});
