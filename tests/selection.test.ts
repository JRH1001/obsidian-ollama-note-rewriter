import { describe, expect, it } from 'vitest';
import { buildOutput } from '../src/assemble';
import { flatten, parseNote, sectionAtLine, subtreeIds } from '../src/parser';
import { rewriteSections } from '../src/pipeline';
import { EchoLlm, OPTS, fixture } from './helpers';

describe('Abschnitts-Auswahl', () => {
	const src = fixture('Vollstaendige_Induktion.md');
	const parsed = parseNote(src);
	const srcLines = src.split('\n');

	it('findet den Abschnitt unter dem Cursor (inkl. Unterabschnitt) und seinen Teilbaum', () => {
		const at = (needle: string) => srcLines.findIndex((l) => l.includes(needle));
		expect(sectionAtLine(parsed.root, at('Fakultät von n Element'))!.title).toBe('Fakultät:');
		expect(sectionAtLine(parsed.root, at('Beweis d. Dreiecksungleichung'))!.title).toBe('Dreiecksungleichung');
		expect(sectionAtLine(parsed.root, at('# Binomialkoeffizient'))!.title).toBe('Binomialkoeffizient:');
		expect(sectionAtLine(parsed.root, 0)).toBeNull(); // Header
		expect(sectionAtLine(parsed.root, at('Häufig Beweise'))!.depth).toBe(0); // Einleitung
		const bino = parsed.root.children.find((c) => c.title === 'Binomialkoeffizient:')!;
		expect(subtreeIds(bino).size).toBe(2); // sie selbst + "Veralgemeinerung"
		expect(subtreeIds(parsed.root).size).toBe(1);
	});

	it('nicht ausgewählte Abschnitte bleiben Zeichen für Zeichen unverändert', async () => {
		const messy = '#tag\n\n# Eins\nzeile a\n   zeile b\n\n# Zwei\n  - komisch\n     - eingerückt\n## Sub\nx\n\n---\n**Quelle**\n';
		const p = parseNote(messy);
		const eins = flatten(p.root).filter((s) => s.title === 'Eins');
		const res = await rewriteSections(eins, new EchoLlm(), OPTS);
		const out = buildOutput(p, res).text;
		expect(out).toBe('#tag #rewritten\n\n# Eins\n- zeile a\n\t- zeile b\n\n# Zwei\n  - komisch\n     - eingerückt\n## Sub\nx\n\n---\n**Quelle**\n');
	});

	it('Auswahl eines Unterabschnitts formatiert nur diesen', async () => {
		const p = parseNote(src);
		const sub = flatten(p.root).filter((s) => s.title === 'Veralgemeinerung');
		const out = buildOutput(p, await rewriteSections(sub, new EchoLlm(), OPTS)).text;
		const before = srcLines.slice(srcLines.findIndex((l) => l.startsWith('# Fakultät')), srcLines.findIndex((l) => l.includes('Veralgemeinerung')));
		for (const l of before) expect(out).toContain(l);
		expect(out).toContain('- ![[Vollständige Induktion S15-1.png]]\n- Fakultät von n Element in N0'.replace('- ![[', '- ![['));
		expect(out).toContain('\t- ![[Vollständige Induktion S15-4.png]]\n\t- für reelles a(statt natürlichem)');
	});
});
