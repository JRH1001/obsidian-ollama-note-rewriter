/**
 * Inhaltsvergleich unabhängig von Formatierung: Beide Texte werden in normalisierte Wort-Tokens
 * zerlegt (Markdown-Zeichen, Satzzeichen, Klammern, Groß-/Kleinschreibung ignoriert) und per LCS
 * ausgerichtet. Tippfehler-Korrekturen zählen als Treffer (Fuzzy), Zahlen/Symbole nur exakt.
 */

export interface Tok {
	norm: string;
	start: number;
	end: number;
}

const SPLIT = /[^\s()[\]{}.,;:!?"„“”‚‘’«»]+/gu;
const SKIP = /^(?:-+|\++|\*+|•|#+|>+|_+|=+|~+)$/;
const WORDLIKE = /^[\p{L}'-]+$/u;

export function tokenize(text: string): Tok[] {
	const out: Tok[] = [];
	for (const m of text.matchAll(SPLIT)) {
		const norm = m[0]
			.normalize('NFC')
			.toLowerCase()
			.replace(/[\u2212\u2013\u2014]/g, '-')
			.replace(/^[*_~=`'>]+|[*_~=`']+$/g, '');
		if (!norm || SKIP.test(norm)) continue;
		const start = m.index as number;
		out.push({ norm, start, end: start + m[0].length });
	}
	return out;
}

function lev(a: string, b: string): number {
	let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		const cur = [i];
		for (let j = 1; j <= b.length; j++) {
			cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
		}
		prev = cur;
	}
	return prev[b.length];
}

export function tokEq(a: string, b: string): boolean {
	if (a === b) return true;
	if (!WORDLIKE.test(a) || !WORDLIKE.test(b)) return false;
	const m = Math.min(a.length, b.length);
	const tol = m >= 9 ? 2 : m >= 4 ? 1 : 0;
	if (tol === 0 || Math.abs(a.length - b.length) > tol) return false;
	return lev(a, b) <= tol;
}

export interface Alignment {
	aMatch: boolean[];
	bMatch: boolean[];
	lcs: number;
}

const MAX_CELLS = 25_000_000;

export function alignTokens(a: Tok[], b: Tok[]): Alignment {
	const n = a.length;
	const m = b.length;
	const aMatch = new Array<boolean>(n).fill(false);
	const bMatch = new Array<boolean>(m).fill(false);

	if (n * m > MAX_CELLS || n > 65000 || m > 65000) {
		// Sehr große Eingaben: reihenfolgeunabhängiger Wortvergleich statt LCS.
		const counts = new Map<string, number[]>();
		b.forEach((t, j) => counts.set(t.norm, [...(counts.get(t.norm) ?? []), j]));
		let lcs = 0;
		a.forEach((t, i) => {
			const js = counts.get(t.norm);
			const j = js?.pop();
			if (j !== undefined) {
				aMatch[i] = true;
				bMatch[j] = true;
				lcs++;
			}
		});
		return { aMatch, bMatch, lcs };
	}

	const w = m + 1;
	const dp = new Uint16Array((n + 1) * w);
	for (let i = 1; i <= n; i++) {
		for (let j = 1; j <= m; j++) {
			dp[i * w + j] = tokEq(a[i - 1].norm, b[j - 1].norm)
				? dp[(i - 1) * w + j - 1] + 1
				: Math.max(dp[(i - 1) * w + j], dp[i * w + j - 1]);
		}
	}
	let i = n;
	let j = m;
	while (i > 0 && j > 0) {
		if (tokEq(a[i - 1].norm, b[j - 1].norm)) {
			aMatch[i - 1] = true;
			bMatch[j - 1] = true;
			i--;
			j--;
		} else if (dp[(i - 1) * w + j] >= dp[i * w + j - 1]) i--;
		else j--;
	}
	return { aMatch, bMatch, lcs: dp[n * w + m] };
}

export interface CompareResult {
	recall: number;
	precision: number;
	/** min(recall, precision): die schlechtere Richtung entscheidet. */
	score: number;
	missing: string[];
	extra: string[];
	aTokens: Tok[];
	bTokens: Tok[];
	aMatch: boolean[];
	bMatch: boolean[];
}

export function compareText(original: string, candidate: string): CompareResult {
	const aTokens = tokenize(original);
	const bTokens = tokenize(candidate);
	const { aMatch, bMatch, lcs } = alignTokens(aTokens, bTokens);
	const recall = aTokens.length === 0 ? 1 : lcs / aTokens.length;
	const precision = bTokens.length === 0 ? (aTokens.length === 0 ? 1 : 0) : lcs / bTokens.length;
	const pick = (text: string, toks: Tok[], match: boolean[]) =>
		toks.filter((_, i) => !match[i]).map((t) => text.slice(t.start, t.end));
	return {
		recall,
		precision,
		score: Math.min(recall, precision),
		missing: pick(original, aTokens, aMatch),
		extra: pick(candidate, bTokens, bMatch),
		aTokens,
		bTokens,
		aMatch,
		bMatch,
	};
}
