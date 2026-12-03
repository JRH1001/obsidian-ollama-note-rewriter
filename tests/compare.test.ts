import { describe, expect, it } from 'vitest';
import { compareText } from '../src/compare';

const s = (a: string, b: string) => compareText(a, b).score;

describe('compareText', () => {
	it('ignoriert Formatierung (Bullets, Tabs, Fett, Satzzeichen, Groß/Klein)', () => {
		expect(s('Anzahl n elemente: anordnen.\nzweite zeile', '- **Anzahl** n Elemente anordnen\n\t- Zweite Zeile')).toBe(1);
	});
	it('lässt Tippfehler-Korrekturen zu', () => {
		expect(s('Veralgemeinerung der Gramatik', 'Verallgemeinerung der Grammatik')).toBe(1);
	});
	it('erkennt Weglassungen, Ergänzungen, Umstellungen und geänderte Zahlen', () => {
		const base = 'für reelles a und natürliches k gilt (α 0) = 1 und mehr text hier';
		expect(s(base, 'für reelles a und natürliches k gilt (α 0) = 1 und mehr text')).toBeLessThan(1);
		expect(s(base, base + ' dazu')).toBeLessThan(1);
		expect(s(base, 'mehr text hier und für reelles a und natürliches k gilt (α 0) = 1')).toBeLessThan(0.9);
		expect(s('k = 0: 1', 'k = 0: 2')).toBeLessThan(1);
	});
	it('behandelt Symbole strikt (-> ≠ →)', () => {
		expect(s('a -> b', 'a → b')).toBeLessThan(1);
	});
	it('berichtet fehlende und zusätzliche Wörter', () => {
		const r = compareText('alpha beta gamma', 'alpha gamma delta');
		expect(r.missing).toEqual(['beta']);
		expect(r.extra).toEqual(['delta']);
	});
	it('leere Texte', () => {
		expect(s('', '')).toBe(1);
		expect(s('a', '')).toBe(0);
	});
});
