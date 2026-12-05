/**
 * Fachbegriffe & Glossar. Das Modell macht nur VORSCHLÄGE; Fettdruck und Glossar-Einträge
 * (Definition + Quelle als Stichpunkte) setzt ausschließlich dieser Code – deterministisch und nur an Stellen, die verifiziert sind.
 */
import { tokEq, tokenize } from './compare';
import { holdLines, unhold } from './hold';
import { stripModelNoise } from './outline';
import { GUARDED_PATTERNS, protect, restore } from './protect';
import type { TermSuggestion } from './types';

export const MAX_TERMS = 8;
/** Nur Zeichen, die in Obsidian-Überschriften-Links unproblematisch sind. */
const TERM_OK = /^[\p{L}\p{N}][\p{L}\p{N} \-'’()]{1,59}$/u;

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Einfache deutsche Beugungsendungen; nur für Formen ab 4 Zeichen, sonst gäbe es zu viele Fehltreffer. */
const SUFFIX = '(?:e|en|em|er|es|s|n)?';
function formsSource(forms: string[]): string {
	const uniq = [...new Set(forms.filter((f) => f.length >= 2))].sort((a, b) => b.length - a.length);
	return uniq.map((f) => escapeRe(f) + (f.length >= 4 ? SUFFIX : '')).join('|');
}
/** Wort (inkl. Beugung/Alias) mit Wortgrenzen; Gruppe 1 = tatsächliche Schreibweise im Text. */
export const plainRe = (forms: string[]) => new RegExp(`(?<![\\p{L}\\p{N}])(${formsSource(forms)})(?![\\p{L}\\p{N}])`, 'u');
export const boldRe = (forms: string[]) => new RegExp(`\\*\\*(${formsSource(forms)})\\*\\*`, 'u');

export interface RawTerm {
	term: string;
	kind: 'def' | 'key';
	definition: string;
}

/** Zeilenformat: `BEGRIFF | def|key | DEFINITION` (robuster als JSON bei lokalen Modellen). */
export function parseTermLines(raw: string): RawTerm[] {
	const out: RawTerm[] = [];
	for (const line of stripModelNoise(raw).split('\n')) {
		const l = line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim();
		if (!l || /^KEINE\b/i.test(l)) continue;
		const parts = l.split('|').map((p) => p.trim());
		if (parts.length < 2 || !/^(def|key)/i.test(parts[1])) continue;
		out.push({
			term: parts[0].replace(/^[*_`"„“]+|[*_`"“”]+$/g, '').trim(),
			kind: /^def/i.test(parts[1]) ? 'def' : 'key',
			definition: parts.slice(2).join(' ').replace(/\s+/g, ' ').trim(),
		});
	}
	return out;
}

/** Ersetzt alles, was nicht verändert werden darf, durch Marker ⟦Gn⟧ (Platzhalter, Fett, Math, Links, Tags …). */
export function mask(text: string): { masked: string; unmask: (s: string) => string } {
	const store: string[] = [];
	const add = (s: string) => `⟦G${store.push(s) - 1}⟧`;
	let t = text;
	for (const re of [/⟦[PH]\d+⟧/g, /\*\*[^*\n]+\*\*/g, ...GUARDED_PATTERNS]) t = t.replace(re, add);
	return { masked: t, unmask: (s) => s.replace(/⟦G(\d+)⟧/g, (_, i) => store[Number(i)]) };
}

function findTerm(text: string, forms: string[]): boolean {
	return boldRe(forms).test(text) || plainRe(forms).test(mask(text).masked);
}

function groundedness(definition: string, text: string): number {
	const d = tokenize(definition).map((t) => t.norm).filter((n) => n.length > 2);
	if (d.length === 0) return 0;
	const t = tokenize(text).map((x) => x.norm);
	const hit = d.filter((w) => t.some((x) => tokEq(w, x))).length;
	return hit / d.length;
}

export interface TermContext {
	/** Abschnittstext (mit Platzhaltern), gegen den verifiziert wird. */
	text: string;
	glossary: string;
	/** Kleingeschriebene Begriffe, die das Glossar bereits kennt. */
	existing: Set<string>;
	/** Kleingeschriebene Begriffe, die in der Notiz schon vergeben sind. */
	known: Set<string>;
	/** Aliase bestehender Glossar-Einträge (Schlüssel: kleingeschriebener Begriff). */
	aliases?: Map<string, string[]>;
	/** Kleingeschriebene Begriffe, deren Glossar-Eintrag bereits eine Definition hat. */
	withDefinition?: Set<string>;
}

export function validateTerms(raw: RawTerm[], ctx: TermContext): TermSuggestion[] {
	const out: TermSuggestion[] = [];
	const seen = new Set<string>();
	const lowerText = ctx.text.toLowerCase();
	for (const r of raw) {
		const key = r.term.toLowerCase();
		if (!TERM_OK.test(r.term) || !/\p{L}/u.test(r.term)) continue;
		if (seen.has(key) || ctx.known.has(key)) continue;
		if (lowerText.includes(`[[${ctx.glossary.toLowerCase()}#${key}|`)) continue; // schon verlinkt (Notizen älterer Versionen)
		const forms = [r.term, ...(ctx.aliases?.get(key) ?? [])];
		if (!findTerm(ctx.text, forms)) continue; // muss wörtlich im Text stehen
		const inGlossary = ctx.existing.has(key);
		if (inGlossary && boldRe(forms).test(ctx.text)) continue; // schon fett markiert und im Glossar: nichts zu tun
		seen.add(key);

		const definition = r.definition.replace(/[|\n]/g, ' ').replace(/^["„“]+|["“”]+$/g, '').slice(0, 250).trim();
		const grounded = definition ? groundedness(definition, ctx.text) : 0;
		const accepted = inGlossary || (definition ? grounded >= 0.6 : r.kind === 'def');
		out.push({ term: r.term, kind: r.kind, definition, grounded, accepted, inGlossary, hasDefinition: ctx.withDefinition?.has(key) ?? false });
		if (out.length >= MAX_TERMS) break;
	}
	return out;
}

/**
 * Markiert akzeptierte Begriffe fett (`**Schreibweise**`, kein Link) – nur das erste Vorkommen,
 * auch in gebeugter Form oder als Alias (z. B. „Fakultäten“ → Eintrag „Fakultät“). Bereits fetter
 * Text bleibt wie er ist und zählt als angewendet.
 */
export function applyTerms(
	lines: string[],
	terms: TermSuggestion[],
	aliases?: Map<string, string[]>,
	opts: { preserve?: boolean } = {},
): { lines: string[]; applied: TermSuggestion[] } {
	const accepted = terms.filter((t) => t.accepted);
	if (accepted.length === 0) return { lines, applied: [] };

	// preserve: Originaltext nicht umformatieren (nur Begriffe ersetzen); Blöcke und Tabellen bleiben unberührt
	const hold = opts.preserve ? holdLines(lines, { frontmatter: false, headings: false }) : { lines, held: [] as string[] };
	const { lines: pl, map } = protect(hold.lines, { blocks: !opts.preserve });
	let text = pl.join('\n');
	const applied: TermSuggestion[] = [];
	for (const t of accepted) {
		const forms = [t.term, ...(aliases?.get(t.term.toLowerCase()) ?? [])];
		if (boldRe(forms).test(text)) {
			applied.push(t); // schon fett: nichts zu tun
			continue;
		}
		const { masked, unmask } = mask(text);
		const m = plainRe(forms).exec(masked);
		if (!m) continue;
		text = unmask(`${masked.slice(0, m.index)}**${m[1]}**${masked.slice(m.index + m[0].length)}`);
		applied.push(t);
	}
	return { lines: restore(text.split('\n'), map).map((l) => unhold(l, hold.held)), applied };
}

export interface GlossaryEntry {
	term: string;
	definition: string;
	section: string;
}

const H2 = /^##\s+(.+?)\s*$/;

export interface GlossaryDef {
	term: string;
	aliases: string[];
	definition: string;
}

const DEF_BULLET = /^[-*]\s*Definition:\s*(.*)$/i;

/** `- Definition: …` als Stichpunkt; ältere Einträge haben die Definition als einfache Zeile unter der Überschrift. */
function definitionOf(block: string[]): string {
	for (const l of block) {
		const m = DEF_BULLET.exec(l);
		if (m && m[1].trim() !== '') return m[1].trim();
	}
	return block.find((l) => l.trim() !== '' && !/^[-*]\s/.test(l))?.trim() ?? '';
}

/** Liest `## Begriff`-Einträge; Aliase stehen in einer Zeile `- Aliase: a, b`. */
export function parseGlossary(text: string): Map<string, GlossaryDef> {
	const out = new Map<string, GlossaryDef>();
	const lines = text.replace(/\r\n?/g, '\n').split('\n');
	for (let i = 0; i < lines.length; i++) {
		const m = H2.exec(lines[i]);
		if (!m) continue;
		let end = i + 1;
		while (end < lines.length && !/^#{1,2}\s/.test(lines[end])) end++;
		const block = lines.slice(i + 1, end);
		const aliasLine = block.map((l) => /^[-*]\s*Aliase?:\s*(.+)$/i.exec(l)).find(Boolean);
		out.set(m[1].toLowerCase(), {
			term: m[1],
			aliases: aliasLine ? aliasLine[1].split(/[,;]/).map((a) => a.trim()).filter(Boolean) : [],
			definition: definitionOf(block),
		});
	}
	return out;
}

export const parseGlossaryTerms = (text: string): Set<string> => new Set(parseGlossary(text).keys());

/** Begriffe, die in der Notiz bereits auf dieses Glossar verlinkt sind (kleingeschrieben). */
export function linkedTermsInText(text: string, glossary: string): Set<string> {
	const out = new Set<string>();
	const re = new RegExp(`\\[\\[${escapeRe(glossary)}#([^|\\]]+)(?:\\|[^\\]]*)?\\]\\]`, 'gi');
	for (const m of text.matchAll(re)) out.add(m[1].trim().toLowerCase());
	return out;
}

/** Begriffe des Glossars, die in der Notiz bereits fett markiert sind (kleingeschrieben). */
export function markedTermsInText(text: string, entries: Map<string, GlossaryDef>): Set<string> {
	const out = new Set<string>();
	for (const [key, e] of entries) if (boldRe([e.term, ...e.aliases]).test(text)) out.add(key);
	return out;
}

/** Erste Zeile, in der der Begriff vorkommt – nur zur Anzeige im Auswahldialog. */
export function termContext(lines: string[], forms: string[]): string {
	const plain = plainRe(forms);
	const bold = boldRe(forms);
	const hit = lines.find((l) => bold.test(l) || plain.test(l));
	return hit ? hit.trim().replace(/^(?:[-*+]|\d+[.)])\s+/, '').slice(0, 220) : '';
}

/**
 * Fügt neue Einträge an (`## Begriff`, `- Definition: …`, `- Quelle: [[Notiz]] · Abschnitt`). Bei vorhandenen
 * Einträgen bleibt die bestehende Definition unangetastet; fehlt sie, wird sie als Stichpunkt ergänzt,
 * dazu die Quelle, falls sie noch nicht dasteht.
 */
export function planGlossary(
	existing: string,
	source: string,
	entries: GlossaryEntry[],
): { text: string; added: string[]; updated: string[] } {
	let lines = existing.replace(/\r\n?/g, '\n').split('\n');
	if (existing.trim() === '') lines = ['# Glossar'];
	const added: string[] = [];
	const updated: string[] = [];

	for (const e of entries) {
		const src = `- Quelle: [[${source}]]${e.section ? ` · ${e.section}` : ''}`;
		const def = e.definition.trim() ? `- Definition: ${e.definition.trim()}` : '';
		const idx = lines.findIndex((l) => H2.exec(l)?.[1].toLowerCase() === e.term.toLowerCase());
		if (idx >= 0) {
			let end = idx + 1;
			while (end < lines.length && !/^#{1,2}\s/.test(lines[end])) end++;
			let changed = false;
			if (def && definitionOf(lines.slice(idx + 1, end)) === '') {
				lines.splice(idx + 1, 0, def);
				end++;
				changed = true;
			}
			if (!lines.slice(idx, end).some((l) => l.includes(`[[${source}]]`))) {
				let last = end - 1;
				while (last > idx && lines[last].trim() === '') last--;
				lines.splice(last + 1, 0, src);
				changed = true;
			}
			if (changed) updated.push(e.term);
		} else {
			while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
			lines.push('', `## ${e.term}`, ...(def ? [def] : []), src);
			added.push(e.term);
		}
	}
	return { text: lines.join('\n').replace(/\s+$/, '') + '\n', added, updated };
}
