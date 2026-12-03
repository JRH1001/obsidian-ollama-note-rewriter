import { describe, expect, it } from 'vitest';
import { flatten, parseNote } from '../src/parser';
import { fixture } from './helpers';

describe('parseNote', () => {
	it('trennt Header (Tags/Kommentar), Einleitung, Abschnitte und Footer', () => {
		const p = parseNote(fixture('Vollstaendige_Induktion.md'));
		expect(p.header[0]).toContain('#1_semester');
		expect(p.header[0]).toContain('%%folder-auto-tagger%%');
		expect(p.header.some((l) => l.startsWith('#Zusammenfassung'))).toBe(true);
		expect(p.hasFrontmatter).toBe(false);
		expect(p.root.body[0]).toBe('- Häufig Beweise für Aussagen, die von einer ganzen Zahl abhängen.');
		expect(p.root.children.map((c) => c.title)).toEqual([
			'Prinzip der vollständigen Induktion',
			'Fakultät:',
			'Binomialkoeffizient:',
			'Pascalsches Dreieck',
			'Binomialsatz',
			'Bernoulli-Ungleichung',
			'Absolutbetrag',
		]);
		expect(p.footer.join('\n')).toContain('**Quelle:**');
		expect(p.footer[0]).toBe('---');
	});

	it('erkennt Überschriften als Stichpunkt (`- ## Titel`) und baut den Baum', () => {
		const p = parseNote(fixture('Integrale.md'));
		const def = p.root.children.find((c) => c.title === 'Definition:')!;
		expect(def.children.map((c) => [c.depth, c.title])).toEqual([
			[2, 'Stammfunktion'],
			[2, 'Hinweise:'],
			[2, 'Identitätssatz für differenzierbare Funktionen:'],
			[2, '1. Hauptsatz d. Differenzial- und Integralrechnung:'],
			[2, '2. Hauptsatz der Differenzial- und Intergralrechnung:'],
			[2, 'Umkehrung:'],
			[2, 'Notation:'],
		]);
		const her = p.root.children.find((c) => c.title === 'Herleitung:')!;
		const subst = her.children.find((c) => c.title === 'Substitionsregel:')!;
		expect(subst.children.map((c) => [c.depth, c.title])).toEqual([
			[3, 'Notation:'],
			[3, 'Bemerkung:'],
			[3, 'Beweis:'],
		]);
	});

	it('ignoriert # in Code-Fences und $$-Blöcken', () => {
		const p = parseNote('# A\n```py\n# kein Titel\n```\n$$\n# auch nicht\n$$\n## B\ntext');
		expect(p.root.children[0].children.map((c) => c.title)).toEqual(['B']);
		expect(p.root.children[0].body).toHaveLength(6);
	});

	it('normalisiert übersprungene Ebenen nach Baumtiefe', () => {
		const p = parseNote('# A\n#### D\nx');
		expect(p.root.children[0].children[0].depth).toBe(2);
	});

	it('behandelt Frontmatter als Header und lässt `---` mitten im Text im Body', () => {
		const p = parseNote('---\ntags: [a]\n---\n# T\ntext\n---\n' + Array.from({ length: 10 }, (_, i) => `zeile ${i}`).join('\n') + '\n');
		expect(p.hasFrontmatter).toBe(true);
		expect(p.header).toEqual(['---', 'tags: [a]', '---']);
		expect(p.footer).toEqual([]);
	});

	it('flatten liefert Dokumentreihenfolge', () => {
		const p = parseNote('# A\n## B\n# C');
		expect(flatten(p.root).map((s) => s.title)).toEqual(['A', 'B', 'C']);
	});
});
