import { describe, expect, it } from 'vitest';
import { flatten, parseNote } from '../src/parser';
import { fixture, roundtrip } from './helpers';

describe('assemble (Format wie in den Beispielnotizen)', () => {
	it('Vollständige Induktion: Struktur, Tag, Footer', async () => {
		const out = await roundtrip(fixture('Vollstaendige_Induktion.md'));
		const lines = out.split('\n');
		expect(lines[0]).toBe('#1_semester #höhere_mathematik_i #zusammenfassung %%folder-auto-tagger%%');
		expect(out).toContain('#Zusammenfassung #Mitschrift #rewritten');
		expect(out).toContain('\n# Fakultät:\n- ![[Vollständige Induktion S15-1.png]]\n');
		expect(out).toContain('\n- ## Veralgemeinerung\n\t- ![[Vollständige Induktion S15-4.png]]\n\t- für reelles a(statt natürlichem) und natürlichem k\n');
		expect(out).toContain('\n- ## Dreiecksungleichung\n\t- Dreiecksungleichung: |x + y| ≤ |x| + |y|\n');
		expect(out.trimEnd().endsWith('S. 12–19')).toBe(true);
		expect(out).toContain('\n---\n**Quelle:**');
		expect(out.match(/#rewritten/g)).toHaveLength(1);
	});

	it('Integrale: h3 liegt eine Ebene tiefer als h2, Mehrzeilen-Math bleibt intakt', async () => {
		const out = await roundtrip(fixture('Integrale.md'));
		expect(out).toContain('\n- ## Substitionsregel:\n');
		expect(out).toContain('\n\t- ### Notation:\n\t\t- $$\n');
		expect(out).toContain('\t\t  \\int_{a}^{b}f(g(t))g\'(t)dt =_{dx = g\'(t)dt}^{x=g(t)} \\int_{g(a)}^{g(b)} f(x) dx\n\t\t  $$');
		expect(out).toContain('![[Pasted image 20261102164408.png]]');
	});

	it('ist idempotent: erneutes Umformatieren ändert nichts mehr', async () => {
		for (const f of ['Vollstaendige_Induktion.md', 'Integrale.md']) {
			const once = await roundtrip(fixture(f));
			const twice = await roundtrip(once);
			expect(twice).toBe(once);
		}
	});

	it('bewahrt den Inhalt: gleiche Wortfolge vor und nach dem Umformatieren', async () => {
		const words = (t: string) => t.replace(/[-\t#>*]+/g, ' ').split(/\s+/).filter(Boolean).sort();
		for (const f of ['Vollstaendige_Induktion.md', 'Integrale.md']) {
			const src = fixture(f);
			const out = await roundtrip(src);
			const strip = (t: string) => t.replace(/#rewritten/g, '');
			expect(words(strip(out))).toEqual(words(src));
		}
	});

	it('nutzt bei Frontmatter keinen Inline-Tag', async () => {
		const out = await roundtrip('---\ntags: [a]\n---\n# T\n- x\n');
		expect(out).not.toContain('#rewritten');
		expect(out.startsWith('---\ntags: [a]\n---\n\n# T\n- x\n')).toBe(true);
	});

	it('Notiz ohne Tags bekommt eine Tag-Zeile', async () => {
		expect(await roundtrip('# T\n- x\n')).toBe('#rewritten\n\n# T\n- x\n');
	});

	it('Parser-Baum bleibt nach dem Umformatieren gleich', async () => {
		const src = fixture('Integrale.md');
		const shape = (t: string) => flatten(parseNote(t).root).map((s) => [s.depth, s.title]);
		expect(shape(await roundtrip(src))).toEqual(shape(src));
	});
});

describe('Struktur bleibt erhalten', () => {
	it('bereits sauber formatierte Notiz ändert sich nur in der Einrückung unter Bildern', async () => {
		const src = fixture('Vollstaendige_Induktion.md');
		const out = (await roundtrip(src)).replace(' #rewritten', '');
		const norm = (t: string) => t.split('\n').map((l) => l.trim().replace(/^-\s+/, '- '));
		expect(norm(out)).toEqual(norm(src.replace('-  nicht konstruktiv', '- nicht konstruktiv')));
	});

	it('Bildtext steht auf derselben Ebene wie das Bild', async () => {
		const out = await roundtrip(fixture('Vollstaendige_Induktion.md'));
		expect(out).toContain(
			'- ## Veralgemeinerung\n\t- ![[Vollständige Induktion S15-4.png]]\n\t- für reelles a(statt natürlichem) und natürlichem k\n\t- für k = 0: (α 0) = 1\n\t- ![[Vollständige Induktion S16-5.png]]\n\t- für natürliches k (mit 0) und reellem a\n',
		);
		// generell: nach einem Bild-Stichpunkt folgt nie eine tiefere Zeile
		const lines = out.split('\n');
		lines.forEach((l, i) => {
			const m = /^(\t*)- !\[\[.*\]\]$/.exec(l);
			if (m && lines[i + 1]) expect(/^(\t*)/.exec(lines[i + 1])![1].length).toBeLessThanOrEqual(m[1].length);
		});
	});

	it('Einrückung der ersten Zeile eines Abschnitts geht nicht verloren (Integrale: Stammfunktion)', async () => {
		const out = await roundtrip(fixture('Integrale.md'));
		expect(out).toContain('- ## Stammfunktion\n\t- I ⊂ R ein Intervall\n\t- f ∶ I → R eine Funktion\n\t- F ist **Stammfunktion**');
		expect(out).toContain('\t\t- differenzierbar und\n\t\t- alle x ∈ I F′(x) = f(x)\n\t- Schreibweise:\n\t\t- $$\n\t\t  F(x)= \\int f(x) dx\n\t\t  $$');
	});
});
