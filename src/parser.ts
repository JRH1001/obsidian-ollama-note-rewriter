import type { ParsedNote, Section } from './types';

const FENCE_OPEN = /^[ \t]*(?:[-*+][ \t]+)?(```|~~~)/;
/** Erkennt `# Titel` ebenso wie `- ## Titel` / `\t- ### Titel` (bereits formatierte Notizen). */
export const HEADING = /^[ \t]*(?:[-*+][ \t]+)?(#{1,6})[ \t]+(\S.*?)[ \t]*$/;
const TAG_TOKEN = /^#[\p{L}\p{N}_/-]+$/u;

/** Markiert Zeilen in Code-Fences und `$$`-Blöcken – dort gibt es keine Überschriften. */
export function protectedMask(lines: string[]): boolean[] {
	const mask = new Array<boolean>(lines.length).fill(false);
	let fence: string | null = null;
	let math = false;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (fence) {
			mask[i] = true;
			if (line.trim().startsWith(fence)) fence = null;
			continue;
		}
		if (math) {
			mask[i] = true;
			if (line.includes('$$')) math = false;
			continue;
		}
		const f = FENCE_OPEN.exec(line);
		if (f) {
			mask[i] = true;
			const first = line.indexOf(f[1]);
			// Einzeiliges ```code``` öffnet keinen Block.
			if (line.indexOf(f[1], first + 3) === -1) fence = f[1];
			continue;
		}
		if ((line.match(/\$\$/g) ?? []).length % 2 === 1) {
			mask[i] = true;
			math = true;
		}
	}
	return mask;
}

export function trimBlank(lines: string[]): string[] {
	let start = 0;
	let end = lines.length;
	while (start < end && lines[start].trim() === '') start++;
	while (end > start && lines[end - 1].trim() === '') end--;
	return lines.slice(start, end);
}

function isTagOnlyLine(line: string): boolean {
	const stripped = line.replace(/%%.*?%%/g, ' ').trim();
	if (stripped === '') return line.includes('%%');
	return stripped.split(/\s+/).every((t) => TAG_TOKEN.test(t));
}

function splitFooter(lines: string[]): { body: string[]; footer: string[] } {
	const mask = protectedMask(lines);
	let idx = -1;
	for (let i = lines.length - 1; i >= 0; i--) {
		if (!mask[i] && /^-{3,}\s*$/.test(lines[i])) {
			idx = i;
			break;
		}
	}
	if (idx < 0) return { body: lines, footer: [] };
	const tail = lines.slice(idx);
	const nonBlank = tail.filter((l) => l.trim() !== '').length;
	if (nonBlank > 8 || tail.some((l) => HEADING.test(l))) return { body: lines, footer: [] };
	return { body: lines.slice(0, idx), footer: trimBlank(tail) };
}

export function parseNote(text: string): ParsedNote {
	const lines = text.replace(/\r\n?/g, '\n').split('\n');
	const header: string[] = [];
	let i = 0;
	let hasFrontmatter = false;

	if (lines[0]?.trim() === '---') {
		for (let j = 1; j < lines.length; j++) {
			const t = lines[j].trim();
			if (t === '---' || t === '...') {
				header.push(...lines.slice(0, j + 1));
				i = j + 1;
				hasFrontmatter = true;
				break;
			}
		}
	}

	// Tag-/Kommentar-Zeilen direkt nach dem Frontmatter (bzw. am Dateianfang)
	let headerEnd = i;
	for (let j = i; j < lines.length; j++) {
		if (lines[j].trim() === '') continue;
		if (isTagOnlyLine(lines[j])) {
			headerEnd = j + 1;
			continue;
		}
		break;
	}
	header.push(...lines.slice(i, headerEnd));
	i = headerEnd;

	const { body, footer } = splitFooter(lines.slice(i));
	const mask = protectedMask(body);

	const root: Section = { id: 's0', depth: 0, title: '', body: [], children: [] };
	const stack: { sec: Section; level: number }[] = [{ sec: root, level: 0 }];
	let counter = 0;

	for (let k = 0; k < body.length; k++) {
		const line = body[k];
		const m = mask[k] ? null : HEADING.exec(line);
		if (m) {
			const level = m[1].length;
			while (stack.length > 1 && stack[stack.length - 1].level >= level) stack.pop();
			const parent = stack[stack.length - 1].sec;
			const sec: Section = {
				id: `s${++counter}`,
				depth: parent.depth + 1,
				title: m[2],
				body: [],
				children: [],
			};
			parent.children.push(sec);
			stack.push({ sec, level });
			continue;
		}
		stack[stack.length - 1].sec.body.push(line);
	}

	const trimAll = (s: Section) => {
		s.body = trimBlank(s.body);
		s.children.forEach(trimAll);
	};
	trimAll(root);

	return { header, hasFrontmatter, root, footer };
}

/** Tiefensuche in Dokumentreihenfolge; die Einleitung (depth 0) nur, wenn sie Inhalt hat. */
export function flatten(root: Section): Section[] {
	const out: Section[] = [];
	const walk = (s: Section) => {
		if (s.depth > 0 || s.body.length > 0) out.push(s);
		s.children.forEach(walk);
	};
	walk(root);
	return out;
}
