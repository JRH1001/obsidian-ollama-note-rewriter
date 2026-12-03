import { describe, expect, it } from 'vitest';
import { normalizeOutline, splitTitle, stripModelNoise } from '../src/outline';
import { extractGuarded, protect, restore } from '../src/protect';

describe('protect/restore', () => {
	it('ersetzt Einbettungen, Display-Math und Code und stellt sie exakt wieder her', () => {
		const lines = [
			'- Text ![[bild.png]] mehr',
			'\t- $$',
			'\\int_a^b f(x)dx',
			'$$',
			'- ```py',
			'# kein heading',
			'```',
			'- einzeilig $$x^2$$ und `code`',
		];
		const { lines: p, map } = protect(lines);
		expect(p.join('\n')).not.toContain('bild.png');
		expect(p.join('\n')).not.toContain('\\int');
		expect(p).toHaveLength(4);
		const back = restore(normalizeOutline(p.join('\n')), map);
		expect(back.join('\n')).toContain('![[bild.png]]');
		expect(back.join('\n')).toContain('\t- $$\n\t  \\int_a^b f(x)dx\n\t  $$');
		expect(back.join('\n')).toContain('- ```py\n  # kein heading\n  ```');
		expect(back.join('\n')).toContain('$$x^2$$');
		expect(back.join('\n')).toContain('`code`');
	});

	it('schützt Callouts und Tabellen als Block', () => {
		const { lines, map } = protect(['> [!note] x', '> mehr', '| a | b |', '|---|---|']);
		expect(lines).toHaveLength(2);
		expect([...map.values()].every((e) => e.block)).toBe(true);
	});

	it('findet Stufe-B-Ausdrücke', () => {
		const g = extractGuarded('Siehe [[Notiz|Alias]], $x^2$, #tag und https://a.de/x #Mathe [l](u)');
		expect(g).toEqual(
			expect.arrayContaining(['[[Notiz|Alias]]', '$x^2$', '#tag', '#Mathe', 'https://a.de/x', '[l](u)']),
		);
	});
});

describe('outline', () => {
	it('normalisiert Einrückung (Spaces/Tabs gemischt) auf Tabs und Stichpunkte', () => {
		const out = normalizeOutline('Text\n    * a\n        + b\n  c\n1. eins\n\n- ');
		expect(out).toEqual(['- Text', '\t- a', '\t\t- b', '\t- c', '1. eins']);
	});

	it('entfernt <think>, Code-Wrapper und trennt den Titel', () => {
		expect(stripModelNoise('<think>x</think>\n```markdown\n- a\n```')).toBe('- a');
		expect(splitTitle('TITEL: Neu\n---\n- a')).toEqual({ title: 'Neu', body: '- a' });
		expect(splitTitle('- a').title).toBeUndefined();
	});
});
