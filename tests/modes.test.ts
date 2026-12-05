import { describe, expect, it } from 'vitest';
import { assemble, buildTermsOnly } from '../src/assemble';
import { applyTerms } from '../src/glossary';
import { linkInNote } from '../src/glossaryScan';
import { flatten, parseNote } from '../src/parser';
import { rewriteSections } from '../src/pipeline';
import type { ChatMessage, LlmClient, TermSuggestion } from '../src/types';
import { EchoLlm, OPTS, fixture, roundtrip } from './helpers';

const NO_LLM: LlmClient = { chat: () => Promise.reject(new Error('KI darf nicht aufgerufen werden')) };
const gl = { name: 'Glossar', existing: new Set<string>() };

describe('Modus „nur formatieren (ohne KI)“', () => {
	it('ruft nie ein Modell auf und liefert dasselbe Ergebnis wie ein Modell, das nichts ändert', async () => {
		for (const f of ['Vollstaendige_Induktion.md', 'Integrale.md']) {
			const src = fixture(f);
			const parsed = parseNote(src);
			const res = await rewriteSections(flatten(parsed.root), NO_LLM, { ...OPTS, noAi: true });
			expect([...res.values()].every((r) => r.status === 'skipped' && r.terms.length === 0)).toBe(true);
			expect(assemble(parsed, res)).toBe(await roundtrip(src, new EchoLlm()));
		}
	});
	it('ist idempotent und setzt Tag, Hierarchie und Bild-Ebene', async () => {
		const parsed = parseNote(fixture('Vollstaendige_Induktion.md'));
		const once = assemble(parsed, await rewriteSections(flatten(parsed.root), NO_LLM, { ...OPTS, noAi: true }));
		const p2 = parseNote(once);
		expect(assemble(p2, await rewriteSections(flatten(p2.root), NO_LLM, { ...OPTS, noAi: true }))).toBe(once);
		expect(once).toContain('#rewritten');
		expect(once).toContain('\t- ![[Vollständige Induktion S15-4.png]]\n\t- für reelles a(statt natürlichem)');
	});
});

class Terms implements LlmClient {
	calls = 0;
	constructor(private out: string) {}
	async chat(m: ChatMessage[]): Promise<string> {
		this.calls++;
		if (!m[0].content.includes('Glossar')) throw new Error('Formatierung darf in diesem Modus nicht laufen');
		return this.out;
	}
}

describe('Modus „nur Fachbegriffe & Glossar“', () => {
	const note =
		'#tag\r\n\r\n# Fakultät:\r\n  - Die Fakultät von n ist die Anzahl der Anordnungen von n Elementen\r\n        unordentlich   eingerückt\r\n\r\n| Begriff | Wert |\r\n|---|---|\r\n| Fakultät | 1 |\r\n```py\r\nFakultät = 1\r\n```\r\n## Sub\r\nFakultäten sind toll\r\n\r\n---\r\n**Quelle:** x\r\n';

	it('verändert den Text ausschließlich an den Begriffen (Einrückung, Tabellen, Code, CRLF, Zeilenzahl)', async () => {
		const parsed = parseNote(note);
		const llm = new Terms('Fakultät | key | Anzahl der Anordnungen von n Elementen.');
		const res = await rewriteSections(flatten(parsed.root), llm, { ...OPTS, termsOnly: true, glossary: gl });
		const out = buildTermsOnly(note, parsed, res, {});
		expect(out.text).toBe(note.replace('  - Die Fakultät', '  - Die **Fakultät**'));
		expect(out.text.split('\r\n')).toHaveLength(note.split('\r\n').length);
		expect(out.text).not.toContain('#rewritten');
		expect(out.text).not.toContain('[[Glossar');
		expect(out.applied).toEqual([{ term: 'Fakultät', definition: 'Anzahl der Anordnungen von n Elementen.', section: 'Fakultät:' }]);
	});

	it('ohne akzeptierte Begriffe ist der Text byte-identisch; abgewählte Begriffe ändern nichts', async () => {
		const parsed = parseNote(note);
		const res = await rewriteSections(flatten(parsed.root), new Terms('Fakultät | key | Anzahl der Anordnungen von n Elementen.'), { ...OPTS, termsOnly: true, glossary: gl });
		res.forEach((r) => r.terms.forEach((t) => (t.accepted = false)));
		expect(buildTermsOnly(note, parsed, res, {}).text).toBe(note);
	});

	it('funktioniert auf den echten Beispielnotizen: Diff besteht nur aus Fettdruck', async () => {
		const src = fixture('Vollstaendige_Induktion.md');
		const parsed = parseNote(src);
		const llm = new Terms('Binomialkoeffizient | def |\nFakultät | key | Anzahl der Anordnungen von n Elementen.\nPascalsches Dreieck | def |');
		const res = await rewriteSections(flatten(parsed.root), llm, { ...OPTS, termsOnly: true, glossary: gl });
		const out = buildTermsOnly(src, parsed, res, {}).text;
		expect(out.replace(/\*\*/g, '')).toBe(src.replace(/\*\*/g, '')); // nur Fettdruck-Unterschiede
		expect(out).toContain('**Binomialkoeffizient**');
		expect(out).not.toContain('[[Glossar');
	});
});

describe('Tabellen und Blöcke bleiben unberührt', () => {
	const t = (term: string): TermSuggestion => ({ term, kind: 'key', definition: '', grounded: 1, accepted: true, inGlossary: false, hasDefinition: false });
	it('applyTerms (preserve) schont Tabellen und nicht eingerückte Code-/Math-Blöcke', () => {
		const lines = ['| Fakultät | 1 |', '|---|---|', '```', 'Fakultät', '```', '$$', 'Fakultät', '$$', 'Die Fakultät'];
		const r = applyTerms(lines, [t('Fakultät')], undefined, { preserve: true });
		expect(r.lines).toEqual([...lines.slice(0, 8), 'Die **Fakultät**']);
	});
	it('Glossar-Scan verlinkt nie in Tabellenzeilen', () => {
		const note = '| Fakultät | x |\n|---|---|\nText mit Fakultät\n';
		expect(linkInNote(note, [{ term: 'Fakultät', forms: ['Fakultät'] }], 'Glossar').text).toBe(
			'| Fakultät | x |\n|---|---|\nText mit [[Glossar#Fakultät|Fakultät]]\n',
		);
	});
});
