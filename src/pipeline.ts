import { compareText } from './compare';
import { hoistUnderEmbeds, normalizeOutline, splitTitle } from './outline';
import { PH_RE, protect, restore, type PlaceholderMap } from './protect';
import { buildMessages, buildTermMessages } from './prompts';
import { parseTermLines, validateTerms } from './glossary';
import { validate } from './validate';
import {
	CancelledError,
	EmptyResponseError,
	type LlmClient,
	type Section,
	type SectionResult,
	type TermSuggestion,
} from './types';

export interface RewriteOptions {
	/** Mindest-Ähnlichkeit zum Original (0–1). */
	threshold: number;
	maxAttempts: number;
	/** Ab dieser Länge werden Abschnitte an Top-Level-Stichpunkten in Teile zerlegt. */
	maxChunkChars: number;
	/** Aktiviert den Glossar-Durchgang (Fachbegriffe vorschlagen). */
	glossary?: { name: string; existing: Set<string>; aliases?: Map<string, string[]>; withDefinition?: Set<string> };
	/** Kleingeschriebene Begriffe, die in der Notiz schon vergeben sind. */
	knownTerms?: Set<string>;
	/** Nur deterministisch formatieren: kein Modellaufruf. */
	/** Bricht Modellanfragen sofort ab. */
	signal?: AbortSignal;
	/** Bisher erzeugte Zeichen der laufenden Modellantwort. */
	onStream?: (chars: number) => void;
	/** Welcher Schritt läuft gerade (Formatierung bzw. Begriffsvorschläge). */
	onStep?: (step: 'format' | 'terms') => void;
	noAi?: boolean;
	/** Nur Begriffe vorschlagen: Text nicht umformatieren. */
	termsOnly?: boolean;
	isCancelled?: () => boolean;
	onAttempt?: (info: { attempt: number; max: number; chunk: number; chunks: number }) => void;
}

type SectionLike = Pick<Section, 'id' | 'depth' | 'title' | 'body'>;

const formatOutline = (text: string, map: PlaceholderMap) => hoistUnderEmbeds(normalizeOutline(text), map);

const hasProse = (lines: string[]) => lines.some((l) => /\p{L}/u.test(l.replace(PH_RE, '')));

const isCancelled = (opts: RewriteOptions) => !!opts.isCancelled?.() || !!opts.signal?.aborted;

export function chunkLines(lines: string[], maxChars: number): string[][] {
	const chunks: string[][] = [];
	let cur: string[] = [];
	let size = 0;
	for (const line of lines) {
		const topLevel = !/^[ \t]/.test(line);
		if (topLevel && size >= maxChars) {
			chunks.push(cur);
			cur = [];
			size = 0;
		}
		cur.push(line);
		size += line.length + 1;
	}
	if (cur.length > 0) chunks.push(cur);
	return chunks;
}

/**
 * Kontextgröße (Tokens) für Ollama. Bewusst konstant: Ändert sich `num_ctx` zwischen zwei Anfragen,
 * lädt Ollama das Modell neu – bei 26–35B-Modellen kostet das jedes Mal Sekunden. Nur bei
 * ungewöhnlich großen Chunks wächst der Wert.
 */
export const BASE_CTX = 16384;
export function estimateCtx(inputChars: number): number {
	const needed = 1400 + (inputChars / 2.5) * 2 + 512;
	return Math.max(BASE_CTX, Math.ceil(needed / 4096) * 4096);
}

interface ChunkOutcome {
	lines: string[];
	title?: string;
	ok: boolean;
	score: number;
	attempts: number;
	problems: string[];
}

async function generateChunk(
	title: string,
	input: string,
	map: PlaceholderMap,
	llm: LlmClient,
	opts: RewriteOptions,
	chunk: number,
	chunks: number,
): Promise<ChunkOutcome> {
	const baseline = formatOutline(input, map);
	let feedback: string[] = [];
	let bestScore = 0;
	let bestProblems: string[] = [];

	for (let attempt = 1; attempt <= opts.maxAttempts; attempt++) {
		if (isCancelled(opts)) throw new CancelledError();
		opts.onStep?.('format');
		opts.onAttempt?.({ attempt, max: opts.maxAttempts, chunk, chunks });

		let raw: string;
		try {
			raw = await llm.chat(buildMessages(title, input, feedback), {
				temperature: attempt === 1 ? 0 : Math.min(0.15 * attempt, 0.5),
				numCtx: estimateCtx(input.length),
				signal: opts.signal,
				onProgress: opts.onStream,
			});
		} catch (e) {
			if (!(e instanceof EmptyResponseError)) throw e;
			feedback = [e.message];
			bestProblems = feedback;
			continue;
		}

		const { title: newTitle, body } = splitTitle(raw);
		const lines = formatOutline(body, map);
		const v = validate(input, lines, map, opts.threshold);
		if (v.ok) return { lines, title: newTitle, ok: true, score: v.score, attempts: attempt, problems: [] };
		if (v.score >= bestScore) {
			bestScore = v.score;
			bestProblems = v.problems;
		}
		feedback = v.problems;
	}
	return { lines: baseline, ok: false, score: bestScore, attempts: opts.maxAttempts, problems: bestProblems };
}

/** Akzeptiert den Titelvorschlag nur, wenn er dem Original inhaltlich entspricht (Tippfehler-Korrektur). */
function acceptTitle(original: string, candidate?: string): string {
	if (!candidate || candidate.trim() === '') return original;
	const t = candidate.replace(/^\**|\**$/g, '').trim();
	return compareText(original, t).score >= 0.8 ? t : original;
}

async function suggestTerms(
	title: string,
	lines: string[],
	llm: LlmClient,
	opts: RewriteOptions,
): Promise<TermSuggestion[]> {
	const g = opts.glossary;
	if (!g) return [];
	if (isCancelled(opts)) throw new CancelledError();
	opts.onStep?.('terms');
	const text = protect(lines).lines.join('\n');
	let raw: string;
	try {
		raw = await llm.chat(buildTermMessages(title, text), { temperature: 0, numCtx: estimateCtx(text.length), signal: opts.signal, onProgress: opts.onStream });
	} catch (e) {
		if (e instanceof EmptyResponseError) return [];
		throw e;
	}
	return validateTerms(parseTermLines(raw), {
		text,
		glossary: g.name,
		existing: g.existing,
		known: opts.knownTerms ?? new Set(),
		aliases: g.aliases,
		withDefinition: g.withDefinition,
	});
}

/** Modus „nur Fachbegriffe“: Text bleibt wie er ist, das Modell schlägt nur Begriffe vor. */
async function suggestSection(sec: SectionLike, llm: LlmClient, opts: RewriteOptions): Promise<SectionResult> {
	const lines = sec.body;
	const prose = lines.length > 0 && hasProse(protect(lines).lines);
	const terms = prose && opts.glossary ? await suggestTerms(sec.depth === 0 ? 'Einleitung' : sec.title, lines, llm, opts) : [];
	return {
		id: sec.id,
		depth: sec.depth,
		originalTitle: sec.title,
		title: sec.title,
		lines,
		baselineLines: lines,
		status: 'ok',
		score: 1,
		attempts: terms.length > 0 ? 1 : 0,
		problems: [],
		useBaseline: false,
		rejectedHunks: [],
		terms,
	};
}

export async function rewriteSection(
	sec: SectionLike,
	llm: LlmClient,
	opts: RewriteOptions,
): Promise<SectionResult> {
	if (opts.termsOnly) return suggestSection(sec, llm, opts);
	const raw = sec.body;
	const { lines: protectedLines, map } = protect(raw);
	const baselineLines = restore(formatOutline(protectedLines.join('\n'), map), map);
	const base = {
		id: sec.id,
		depth: sec.depth,
		originalTitle: sec.title,
		baselineLines,
		useBaseline: false,
		terms: [] as TermSuggestion[],
		rejectedHunks: [] as number[],
	};

	if (raw.length === 0 || opts.noAi || !hasProse(protectedLines)) {
		return { ...base, title: sec.title, lines: baselineLines, status: 'skipped', score: 1, attempts: 0, problems: [] };
	}

	const title = sec.depth === 0 ? 'Einleitung' : sec.title;
	const chunks = chunkLines(protectedLines, opts.maxChunkChars);
	const outLines: string[] = [];
	let newTitle: string | undefined;
	let score = 1;
	let attempts = 0;
	let failed = false;
	const problems: string[] = [];

	for (let c = 0; c < chunks.length; c++) {
		const o = await generateChunk(title, chunks[c].join('\n'), map, llm, opts, c + 1, chunks.length);
		outLines.push(...o.lines);
		if (c === 0) newTitle = o.title;
		score = Math.min(score, o.ok ? o.score : 0);
		attempts = Math.max(attempts, o.attempts);
		if (!o.ok) {
			failed = true;
			problems.push(...(chunks.length > 1 ? o.problems.map((p) => `Teil ${c + 1}/${chunks.length}: ${p}`) : o.problems));
		}
	}

	const lines = restore(outLines, map);
	const finalTitle = sec.depth === 0 || failed ? sec.title : acceptTitle(sec.title, newTitle);
	const terms = !failed && opts.glossary ? await suggestTerms(title, lines, llm, opts) : [];
	return {
		...base,
		terms,
		title: finalTitle,
		lines,
		status: failed ? 'fallback' : 'ok',
		score: failed ? 0 : score,
		attempts,
		problems,
	};
}

export async function rewriteSections(
	sections: SectionLike[],
	llm: LlmClient,
	opts: RewriteOptions,
	onDone?: (index: number, total: number, sec: SectionLike, result: SectionResult) => void,
	onStart?: (index: number, total: number, sec: SectionLike) => void,
): Promise<Map<string, SectionResult>> {
	const results = new Map<string, SectionResult>();
	const known = new Set(opts.knownTerms ?? []);
	for (let i = 0; i < sections.length; i++) {
		if (isCancelled(opts)) throw new CancelledError();
		onStart?.(i, sections.length, sections[i]);
		const r = await rewriteSection(sections[i], llm, { ...opts, knownTerms: known });
		r.terms.filter((t) => t.accepted).forEach((t) => known.add(t.term.toLowerCase()));
		results.set(sections[i].id, r);
		onDone?.(i, sections.length, sections[i], r);
	}
	return results;
}
