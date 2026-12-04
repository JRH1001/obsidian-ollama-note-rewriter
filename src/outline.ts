import { PH_RE, type PlaceholderMap } from './protect';

/** Bereinigt Modellausgabe und erzwingt das Zielformat: Stichpunkte, ein Tab pro Ebene. */

const LINE = /^([ \t]*)(?:([-*+])(?:[ \t]+|$)|(\d+[.)])(?:[ \t]+|$))?(.*?)[ \t]*$/;

export function stripModelNoise(raw: string): string {
	let t = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<\|channel>[\s\S]*?<channel\|>/g, '');
	const closing = t.search(/<\/think>/i);
	if (closing >= 0) t = t.slice(closing + '</think>'.length);
	// Nur Leerzeilen am Rand entfernen – die Einrückung der ersten Zeile muss erhalten bleiben.
	t = t.replace(/^(?:[ \t]*\n)+/, '').trimEnd();
	const wrapped = /^```(?:markdown|md|text)?[ \t]*\n([\s\S]*?)\n```[ \t]*$/.exec(t.trim());
	return wrapped ? wrapped[1] : t;
}

/** Trennt `TITEL: …` von den Stichpunkten. */
export function splitTitle(raw: string): { title?: string; body: string } {
	const lines = stripModelNoise(raw).split('\n');
	const first = lines.findIndex((l) => l.trim() !== '');
	if (first < 0) return { body: '' };
	const m = /^\s*(?:[-*]\s+)?\**(?:TITEL|Titel|TITLE)\**\s*:\s*\**(.*?)\**\s*$/.exec(lines[first]);
	if (!m) return { body: lines.join('\n') };
	let rest = lines.slice(first + 1);
	const next = rest.findIndex((l) => l.trim() !== '');
	if (next >= 0 && /^\s*-{3,}\s*$/.test(rest[next])) rest = rest.slice(next + 1);
	return { title: m[1].trim().replace(/^#+\s*/, ''), body: rest.join('\n') };
}

const widthOf = (indent: string) => [...indent].reduce((w, c) => w + (c === '\t' ? 4 : 1), 0);

export function normalizeOutline(raw: string): string[] {
	const out: string[] = [];
	const stack: number[] = [];
	for (const line of stripModelNoise(raw).split('\n')) {
		const m = LINE.exec(line) as RegExpExecArray;
		const content = m[4];
		if (content === '') continue;
		const w = widthOf(m[1]);
		while (stack.length > 0 && stack[stack.length - 1] > w) stack.pop();
		if (stack.length === 0 || stack[stack.length - 1] < w) stack.push(w);
		const level = stack.length - 1;
		const marker = m[3] ? `${m[3]} ` : '- ';
		out.push('\t'.repeat(level) + marker + content);
	}
	return out;
}

/**
 * Bild/Einbettung und der zugehörige Text stehen auf derselben Ebene: Unterpunkte eines reinen
 * Einbettungs-Stichpunkts (`- ![[bild.png]]`) rücken eine Ebene nach links; tiefere Ebenen folgen.
 */
export function hoistUnderEmbeds(lines: string[], map: PlaceholderMap): string[] {
	const isEmbed = (content: string): boolean => {
		const ids = content.match(PH_RE);
		if (!ids || content.replace(PH_RE, '').trim() !== '') return false;
		return ids.every((id) => {
			const e = map.get(id);
			return !!e && !e.block && e.raw.startsWith('![');
		});
	};
	const stack: { level: number; embed: boolean }[] = [];
	return lines.map((line) => {
		const m = /^(\t*)((?:- |\d+[.)] ))(.*)$/.exec(line);
		if (!m) return line;
		const level = m[1].length;
		while (stack.length > 0 && stack[stack.length - 1].level >= level) stack.pop();
		const up = stack.filter((x) => x.embed).length;
		stack.push({ level, embed: isEmbed(m[3]) });
		return '\t'.repeat(level - up) + m[2] + m[3];
	});
}
