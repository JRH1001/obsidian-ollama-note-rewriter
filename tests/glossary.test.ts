import { describe, expect, it } from 'vitest';
import { assemble, buildOutput } from '../src/assemble';
import { applyTerms, markedTermsInText, parseGlossaryTerms, parseTermLines, planGlossary, termContext, validateTerms } from '../src/glossary';
import { hoistUnderEmbeds, normalizeOutline } from '../src/outline';
import { flatten, parseNote } from '../src/parser';
import { protect, restore } from '../src/protect';
import { rewriteSection, rewriteSections } from '../src/pipeline';
import type { ChatMessage, LlmClient, TermSuggestion } from '../src/types';
import { OPTS } from './helpers';

const term = (t: Partial<TermSuggestion> & { term: string }): TermSuggestion => ({
	kind: 'key', definition: '', grounded: 1, accepted: true, inGlossary: false, hasDefinition: false, ...t,
});
const ctx = (text: string, extra = {}) => ({ text, glossary: 'Glossar', existing: new Set<string>(), known: new Set<string>(), ...extra });

describe('hoistUnderEmbeds', () => {
	it('rückt Text unter Bildern auf Bildebene, tiefere Ebenen folgen', () => {
		const { lines, map } = protect(['- ![[a.png]]', '\t- Bildtext', '\t\t- Detail', '- ![[b.png]] ![[c.png]]', '\t- Text', '- Normal', '\t- Kind']);
		const out = restore(hoistUnderEmbeds(normalizeOutline(lines.join('\n')), map), map);
		expect(out).toEqual(['- ![[a.png]]', '- Bildtext', '\t- Detail', '- ![[b.png]] ![[c.png]]', '- Text', '- Normal', '\t- Kind']);
	});
	it('Bild mit Text im selben Stichpunkt und Block-Platzhalter bleiben Oberpunkte', () => {
		const { lines, map } = protect(['- Text ![[a.png]]', '\t- Kind', '- $$', 'x', '$$', '\t- Kind2']);
		const out = hoistUnderEmbeds(normalizeOutline(lines.join('\n')), map);
		expect(out[1]).toBe('\t- Kind');
		expect(out[3]).toBe('\t- Kind2');
	});
});

describe('Begriffe parsen und verifizieren', () => {
	it('parst das Zeilenformat tolerant', () => {
		expect(parseTermLines('- Fakultät | key | Anzahl.\n**Binomialkoeffizient** | def | A | B\nquatsch ohne pipe\nKEINE')).toEqual([
			{ term: 'Fakultät', kind: 'key', definition: 'Anzahl.' },
			{ term: 'Binomialkoeffizient', kind: 'def', definition: 'A B' },
		]);
	});
	it('verwirft Begriffe, die nicht wörtlich im Text stehen oder ungültige Zeichen haben', () => {
		const text = '- Die Fakultät von n ist die Anzahl\n- siehe [[Notiz]] und $x$';
		const raw = ['Fakultät', 'Fakultäten', 'Notiz', 'a#b', 'Faku|ltät'].map((t) => ({ term: t, kind: 'key' as const, definition: '' }));
		expect(validateTerms(raw, ctx(text)).map((t) => t.term)).toEqual(['Fakultät']);
	});
	it('belegt Definitionen am Text: unbelegte sind standardmäßig nicht akzeptiert', () => {
		const text = '- Fakultät von n ist die Anzahl der Anordnungen von n Elementen';
		const [good, bad] = validateTerms(
			[
				{ term: 'Fakultät', kind: 'key', definition: 'Anzahl der Anordnungen von n Elementen.' },
				{ term: 'Anzahl', kind: 'key', definition: 'Ein Begriff aus der Zahlentheorie über Primzahlen und Körper.' },
			],
			ctx(text),
		);
		expect(good.accepted).toBe(true);
		expect(good.grounded).toBeGreaterThan(0.9);
		expect(bad.accepted).toBe(false);
	});
	it('key ohne Definition ist aus, def ohne Definition an; bekannte/verlinkte/Glossar-Begriffe', () => {
		const text = '- Def. Fakultät und Binomialkoeffizient und **[[Glossar#Beweis|Beweis]]**';
		const out = validateTerms(
			['Fakultät', 'Binomialkoeffizient', 'Beweis'].map((t, i) => ({ term: t, kind: i === 0 ? ('def' as const) : ('key' as const), definition: '' })),
			ctx(text, { existing: new Set(['binomialkoeffizient']) }),
		);
		expect(out.map((t) => [t.term, t.accepted, t.inGlossary])).toEqual([['Fakultät', true, false], ['Binomialkoeffizient', true, true]]);
		expect(validateTerms([{ term: 'Fakultät', kind: 'def', definition: '' }], ctx(text, { known: new Set(['fakultät']) }))).toEqual([]);
	});
});

describe('applyTerms (Markieren = fett, kein Link)', () => {
	it('macht nur das erste Vorkommen fett, mit Wortgrenzen', () => {
		const r = applyTerms(['- Die Fakultät von n', '- Fakultäten und Fakultät'], [term({ term: 'Fakultät' })]);
		expect(r.lines).toEqual(['- Die **Fakultät** von n', '- Fakultäten und Fakultät']);
	});
	it('berührt keine Formeln, Links, Tags, Code, Einbettungen oder vorhandenes Fett', () => {
		const lines = ['- $Fakultät$ `Fakultät` [[Fakultät]] #Fakultät ![[Fakultät.png]] **Fakultät-fett** [a](Fakultät)', '- ```py', '  Fakultät', '  ```'];
		const r = applyTerms(lines, [term({ term: 'Fakultät' })]);
		expect(r.lines).toEqual(lines);
		expect(r.applied).toEqual([]);
	});
	it('bereits fetter Begriff bleibt unverändert und zählt als angewendet', () => {
		const lines = ['- F ist **Stammfunktion** von f'];
		const r = applyTerms(lines, [term({ term: 'Stammfunktion' })]);
		expect(r.lines).toEqual(lines);
		expect(r.applied).toHaveLength(1);
	});
	it('überspringt abgelehnte Begriffe und lässt Blöcke (Math/Code) intakt', () => {
		const lines = ['- Satz', '\t- $$', '\t  Satz=1', '\t  $$', '- Der Satz gilt'];
		expect(applyTerms(lines, [term({ term: 'Satz', accepted: false })]).lines).toEqual(lines);
		const r2 = applyTerms(lines, [term({ term: 'Satz' })]);
		expect(r2.lines.slice(1, 4)).toEqual(lines.slice(1, 4));
		expect(r2.lines[0]).toBe('- **Satz**');
	});
});

describe('planGlossary (Definition und Quelle als Stichpunkte)', () => {
	const e = [{ term: 'Fakultät', definition: 'Anzahl der Anordnungen.', section: 'Fakultät:' }];
	it('legt Glossar mit Definition und Quelle als Stichpunkte an', () => {
		const p = planGlossary('', 'Induktion', e);
		expect(p.text).toBe('# Glossar\n\n## Fakultät\n- Definition: Anzahl der Anordnungen.\n- Quelle: [[Induktion]] · Fakultät:\n');
		expect(p.added).toEqual(['Fakultät']);
	});
	it('ohne Definition entsteht nur die Quelle', () => {
		expect(planGlossary('', 'N', [{ term: 'X', definition: '', section: '' }]).text).toBe('# Glossar\n\n## X\n- Quelle: [[N]]\n');
	});
	it('bestehende Definition bleibt; nur die Quelle wird ergänzt; zweiter Lauf ändert nichts', () => {
		const base = '# Glossar\n\n## Fakultät\n- Definition: Alt.\n- Quelle: [[Alt]]\n\n## Zeta\nx\n';
		const p = planGlossary(base, 'Neu', e);
		expect(p.text).toBe('# Glossar\n\n## Fakultät\n- Definition: Alt.\n- Quelle: [[Alt]]\n- Quelle: [[Neu]] · Fakultät:\n\n## Zeta\nx\n');
		expect(p.updated).toEqual(['Fakultät']);
		expect(planGlossary(p.text, 'Neu', e)).toMatchObject({ text: p.text, added: [], updated: [] });
		expect([...parseGlossaryTerms(p.text)]).toEqual(['fakultät', 'zeta']);
	});
	it('fehlt bei einem bestehenden Eintrag die Definition, wird sie als Stichpunkt ergänzt', () => {
		const base = '# Glossar\n\n## Fakultät\n- Aliase: n-Fakultät\n- Quelle: [[Alt]]\n';
		const p = planGlossary(base, 'Alt', e);
		expect(p.text).toBe('# Glossar\n\n## Fakultät\n- Definition: Anzahl der Anordnungen.\n- Aliase: n-Fakultät\n- Quelle: [[Alt]]\n');
		expect(p.updated).toEqual(['Fakultät']);
		// einfache Definitionszeile aus älteren Versionen zählt als vorhanden
		expect(planGlossary('# G\n\n## Fakultät\nAlt einfach.\n', 'Alt', [{ ...e[0], section: '' }]).text).toBe('# G\n\n## Fakultät\nAlt einfach.\n- Quelle: [[Alt]]\n');
	});
});

class Scripted implements LlmClient {
	termCalls = 0;
	constructor(private terms: string) {}
	async chat(messages: ChatMessage[]): Promise<string> {
		const last = messages[messages.length - 1].content;
		if (messages[0].content.includes('Glossar')) {
			this.termCalls++;
			return this.terms;
		}
		return last.split('\n\nACHTUNG')[0];
	}
}

describe('Glossar-Durchgang in der Pipeline', () => {
	const gl = { name: 'Glossar', existing: new Set<string>() };
	const sec = { id: 's1', depth: 1, title: 'Fakultät', body: ['- Fakultät von n ist die Anzahl der Anordnungen von n Elementen'] };

	it('liefert verifizierte Vorschläge, ohne den Inhalt zu verändern', async () => {
		const llm = new Scripted('Fakultät | key | Anzahl der Anordnungen von n Elementen.\nErfunden | key | blah');
		const r = await rewriteSection(sec, llm, { ...OPTS, glossary: gl });
		expect(r.terms.map((t) => t.term)).toEqual(['Fakultät']);
		expect(r.lines).toEqual(['- Fakultät von n ist die Anzahl der Anordnungen von n Elementen']);
	});
	it('ohne Glossar-Option keine zweite Anfrage', async () => {
		const llm = new Scripted('Fakultät | key |');
		await rewriteSection(sec, llm, OPTS);
		expect(llm.termCalls).toBe(0);
	});
	it('jeder Begriff nur einmal pro Notiz (erster Abschnitt gewinnt)', async () => {
		const llm = new Scripted('Fakultät | def | Anzahl der Anordnungen von n Elementen.');
		const s2 = { ...sec, id: 's2' };
		const res = await rewriteSections([sec, s2], llm, { ...OPTS, glossary: gl });
		expect(res.get('s1')!.terms).toHaveLength(1);
		expect(res.get('s2')!.terms).toHaveLength(0);
	});
	it('Ausgabe: Begriff fett markiert, nur akzeptierte und angewendete landen im Glossar', async () => {
		const parsed = parseNote('# Fakultät\n- Fakultät von n ist die Anzahl der Anordnungen von n Elementen\n');
		const llm = new Scripted('Fakultät | key | Anzahl der Anordnungen von n Elementen.');
		const res = await rewriteSections(flatten(parsed.root), llm, { ...OPTS, glossary: gl });
		const withTerms = buildOutput(parsed, res, { markTerms: true });
		expect(withTerms.text).toContain('- **Fakultät** von n ist');
		expect(withTerms.text).not.toContain('[[');
		expect(withTerms.applied).toEqual([{ term: 'Fakultät', definition: 'Anzahl der Anordnungen von n Elementen.', section: 'Fakultät' }]);
		res.get('s1')!.terms[0].accepted = false;
		expect(buildOutput(parsed, res, { markTerms: true }).applied).toEqual([]);
		expect(assemble(parsed, res)).not.toContain('**Fakultät**');
	});
	it('zweiter Lauf: bereits fett markierter Begriff, der im Glossar steht, wird nicht erneut vorgeschlagen (idempotent)', async () => {
		const parsed = parseNote('# Fakultät\n- **Fakultät** von n ist die Anzahl\n');
		const llm = new Scripted('Fakultät | key | Anzahl.');
		const res = await rewriteSections(flatten(parsed.root), llm, { ...OPTS, glossary: { ...gl, existing: new Set(['fakultät']) } });
		expect(res.get('s1')!.terms).toEqual([]);
		expect(buildOutput(parsed, res, { markTerms: true }).text).toContain('- **Fakultät** von n ist die Anzahl\n');
	});
	it('fett markiert, aber noch nicht im Glossar: wird vorgeschlagen (Eintrag fehlt noch), Text bleibt', async () => {
		const parsed = parseNote('# Fakultät\n- **Fakultät** von n ist die Anzahl der Anordnungen\n');
		const llm = new Scripted('Fakultät | key | Anzahl der Anordnungen.');
		const res = await rewriteSections(flatten(parsed.root), llm, { ...OPTS, glossary: gl });
		const out = buildOutput(parsed, res, { markTerms: true });
		expect(res.get('s1')!.terms).toHaveLength(1);
		expect(out.text).toContain('- **Fakultät** von n ist die Anzahl der Anordnungen\n');
		expect(out.applied.map((a) => a.term)).toEqual(['Fakultät']);
	});
});

import { linkedTermsInText, parseGlossary } from '../src/glossary';
import { findUnlinked, linkInNote } from '../src/glossaryScan';

describe('Beugungen, Aliase, Definitionen im Glossar', () => {
	it('findet gebeugte Formen und behält die Schreibweise', () => {
		const r = applyTerms(['- Die Binomialkoeffizienten sind wichtig'], [term({ term: 'Binomialkoeffizient' })]);
		expect(r.lines).toEqual(['- Die **Binomialkoeffizienten** sind wichtig']);
	});
	it('kurze Begriffe (< 4 Zeichen) werden nicht gebeugt gematcht', () => {
		expect(applyTerms(['- Ringe'], [term({ term: 'Rin' })]).applied).toEqual([]);
		expect(applyTerms(['- Das Mal'], [term({ term: 'Mal' })]).applied).toHaveLength(1);
	});
	it('nutzt Aliase aus dem Glossar, auch beim Verifizieren', () => {
		const aliases = new Map([['fakultät', ['n-Fakultät']]]);
		const v = validateTerms([{ term: 'Fakultät', kind: 'key', definition: '' }], ctx('- die n-Fakultät ist', { aliases, existing: new Set(['fakultät']) }));
		expect(v).toHaveLength(1);
		expect(applyTerms(['- die n-Fakultät ist'], [term({ term: 'Fakultät' })], aliases).lines).toEqual(['- die **n-Fakultät** ist']);
	});
	it('parseGlossary liest Definition (Stichpunkt oder alte Zeile) und Aliase; linkedTermsInText findet Altlinks', () => {
		const g = parseGlossary('# Glossar\n\n## Fakultät\n- Definition: Anzahl der Anordnungen.\n- Aliase: n-Fakultät; Faktorielle\n- Quelle: [[A]]\n\n## Zeta\n\n## Alt\nEinfache Zeile.\n');
		expect(g.get('fakultät')).toEqual({ term: 'Fakultät', aliases: ['n-Fakultät', 'Faktorielle'], definition: 'Anzahl der Anordnungen.' });
		expect(g.get('zeta')!.definition).toBe('');
		expect(g.get('alt')!.definition).toBe('Einfache Zeile.');
		expect([...linkedTermsInText('a **[[Glossar#Fakultät|F]]** und [[glossar#Zeta]] und [[Andere#X|y]]', 'Glossar')]).toEqual(['fakultät', 'zeta']);
	});
	it('markedTermsInText erkennt fett markierte Glossar-Begriffe (auch gebeugt/Alias)', () => {
		const g = parseGlossary('## Fakultät\n- Aliase: n-Fakultät\n\n## Zeta\n\n## Beweis\n');
		expect([...markedTermsInText('**Fakultäten** und Zeta und **n-Fakultät**; ein **Beweis**', g)].sort()).toEqual(['beweis', 'fakultät']);
	});
	it('hasDefinition wird aus dem Glossar übernommen; Kontextzeile für den Auswahldialog', () => {
		const text = '- Die Fakultät von n';
		const [t] = validateTerms([{ term: 'Fakultät', kind: 'key', definition: '' }], ctx(text, { existing: new Set(['fakultät']), withDefinition: new Set(['fakultät']) }));
		expect([t.inGlossary, t.hasDefinition]).toEqual([true, true]);
		expect(termContext(['- x', '- Die Fakultäten von n'], ['Fakultät'])).toBe('Die Fakultäten von n');
	});
});

describe('Glossar prüfen (Notiz-Scanner)', () => {
	const items = [{ term: 'Fakultät', forms: ['Fakultät', 'n-Fakultät'] }, { term: 'Beweis', forms: ['Beweis'] }];
	const note = '---\ntitle: Fakultät\n---\n# Fakultät und Beweis\nDie Fakultäten sind `Beweis` oder $Beweis$.\nSpäter: Beweis und Fakultät. #Beweis\n```py\nFakultät\n```\n';

	it('findet nur unverlinkte Vorkommen im Fließtext und liefert Kontext', () => {
		const occ = findUnlinked(note, items, 'Glossar');
		expect(occ.map((o) => [o.term, o.surface, o.line])).toEqual([['Fakultät', 'Fakultäten', 5], ['Beweis', 'Beweis', 6]]);
		expect(occ[0].context).toContain('[[Glossar#Fakultät|Fakultäten]]');
	});
	it('verlinkt nur das erste Vorkommen, schont Frontmatter, Überschriften, Code, Math und Tags', () => {
		const r = linkInNote(note, items, 'Glossar');
		expect(r.text).toBe(note.replace('Die Fakultäten', 'Die [[Glossar#Fakultät|Fakultäten]]').replace('Später: Beweis', 'Später: [[Glossar#Beweis|Beweis]]'));
	});
	it('überspringt Begriffe, die in der Notiz schon verlinkt sind; `only` begrenzt die Auswahl', () => {
		const linked = 'Ein [[Glossar#Beweis|Beweis]] und eine Fakultät und noch ein Beweis';
		expect(linkInNote(linked, items, 'Glossar').text).toBe('Ein [[Glossar#Beweis|Beweis]] und eine [[Glossar#Fakultät|Fakultät]] und noch ein Beweis');
		expect(linkInNote('Fakultät Beweis', items, 'Glossar', new Set(['beweis'])).text).toBe('Fakultät [[Glossar#Beweis|Beweis]]');
	});
	it('lässt Notizen ohne Treffer unverändert und erhält CRLF', () => {
		expect(linkInNote('nichts hier', items, 'Glossar')).toEqual({ text: 'nichts hier', linked: [] });
		expect(linkInNote('a\r\nFakultät\r\n', items, 'Glossar').text).toBe('a\r\n[[Glossar#Fakultät|Fakultät]]\r\n');
	});
});
