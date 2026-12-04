/**
 * Zeilenweises Review: Original (deterministisch formatiert, „Basis“) und KI-Ergebnis werden auf
 * logischen Zeilen (Stichpunkt + zugehörige Block-Zeilen) ausgerichtet. Abweichende Bereiche sind
 * Hunks. Inhaltliche Hunks kann man einzeln ablehnen → dort gilt der Originalwortlaut.
 */
import { compareText, tokenize } from './compare';

export interface Hunk {
	/** Gruppenbereiche [b0,b1) in der Basis und [n0,n1) im neuen Ergebnis. */
	b0: number;
	b1: number;
	n0: number;
	n1: number;
	/** content = andere Wörter, format = nur Aufteilung/Einrückung. */
	kind: 'content' | 'format';
}

const BULLET = /^\t*(?:- |\d+[.)] )/;

export function logicalLines(lines: string[]): string[][] {
	const out: string[][] = [];
	for (const l of lines) {
		if (out.length === 0 || BULLET.test(l)) out.push([l]);
		else out[out.length - 1].push(l);
	}
	return out;
}

const key = (g: string[]) => tokenize(g.join('\n')).map((t) => t.norm).join(' ');

export function computeHunks(base: string[], next: string[]): Hunk[] {
	const bg = logicalLines(base);
	const ng = logicalLines(next);
	const bk = bg.map(key);
	const nk = ng.map(key);
	const n = bk.length;
	const m = nk.length;
	const w = m + 1;
	const dp = new Uint16Array((n + 1) * w);
	for (let i = 1; i <= n; i++) {
		for (let j = 1; j <= m; j++) {
			dp[i * w + j] = bk[i - 1] === nk[j - 1] ? dp[(i - 1) * w + j - 1] + 1 : Math.max(dp[(i - 1) * w + j], dp[i * w + j - 1]);
		}
	}
	const pairs: [number, number][] = [];
	let i = n;
	let j = m;
	while (i > 0 && j > 0) {
		if (bk[i - 1] === nk[j - 1]) {
			pairs.push([i - 1, j - 1]);
			i--;
			j--;
		} else if (dp[(i - 1) * w + j] >= dp[i * w + j - 1]) i--;
		else j--;
	}
	pairs.reverse();

	const hunks: Hunk[] = [];
	let bi = 0;
	let nj = 0;
	const joined = (arr: string[], a: number, b: number) => arr.slice(a, b).join(' ');
	const text = (g: string[][], idx: number) => g[idx].join('\n');

	/** Zerlegt einen zusammenhängenden Änderungsbereich in möglichst kleine, einzeln steuerbare Hunks. */
	const refine = (bs: number, be: number, ns: number, ne: number) => {
		let b = bs;
		let n = ns;
		while (b < be && n < ne) {
			let k = 2;
			// Zeile aufgeteilt: eine Basis-Zeile = mehrere neue Zeilen mit denselben Wörtern
			while (n + k <= ne && joined(nk, n, n + k) !== bk[b]) k++;
			if (n + k <= ne) {
				hunks.push({ b0: b, b1: b + 1, n0: n, n1: n + k, kind: 'format' });
				b += 1;
				n += k;
				continue;
			}
			// Zeilen zusammengeführt
			k = 2;
			while (b + k <= be && joined(bk, b, b + k) !== nk[n]) k++;
			if (b + k <= be) {
				hunks.push({ b0: b, b1: b + k, n0: n, n1: n + 1, kind: 'format' });
				b += k;
				n += 1;
				continue;
			}
			// Zeile ähnlich (z. B. Tippfehler korrigiert)
			if (compareText(text(bg, b), text(ng, n)).score >= 0.7) {
				hunks.push({ b0: b, b1: b + 1, n0: n, n1: n + 1, kind: bk[b] === nk[n] ? 'format' : 'content' });
				b += 1;
				n += 1;
				continue;
			}
			break;
		}
		if (b < be || n < ne) {
			hunks.push({ b0: b, b1: be, n0: n, n1: ne, kind: joined(bk, b, be) === joined(nk, n, ne) ? 'format' : 'content' });
		}
	};

	for (const [pb, pn] of pairs) {
		refine(bi, pb, nj, pn);
		bi = pb + 1;
		nj = pn + 1;
	}
	refine(bi, n, nj, m);
	return hunks;
}

/** Verhindert Einrückungssprünge (> 1 Ebene), die beim Mischen zweier Gliederungen entstehen können. */
export function clampLevels(groups: string[][]): string[][] {
	let prev = -1;
	return groups.map((g) => {
		const level = /^\t*/.exec(g[0])![0].length;
		const target = Math.min(level, prev + 1);
		prev = target;
		if (target === level) return g;
		const d = level - target;
		return g.map((l) => l.slice(d));
	});
}

export function baseText(base: string[], h: Hunk): string {
	return logicalLines(base).slice(h.b0, h.b1).flat().join('\n');
}
export function newText(next: string[], h: Hunk): string {
	return logicalLines(next).slice(h.n0, h.n1).flat().join('\n');
}

/** Ergebnis mit abgelehnten Hunks (dort Basis-Zeilen), Anker stets aus dem neuen Ergebnis. */
export function mergeHunks(base: string[], next: string[], hunks: Hunk[], rejected: Set<number>): string[] {
	const bg = logicalLines(base);
	const ng = logicalLines(next);
	const out: string[][] = [];
	let nj = 0;
	hunks.forEach((h, idx) => {
		for (; nj < h.n0; nj++) out.push(ng[nj]);
		out.push(...(rejected.has(idx) ? bg.slice(h.b0, h.b1) : ng.slice(h.n0, h.n1)));
		nj = h.n1;
	});
	for (; nj < ng.length; nj++) out.push(ng[nj]);
	return clampLevels(out).flat();
}
