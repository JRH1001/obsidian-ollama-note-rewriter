export interface Section {
	id: string;
	/** 0 = Text vor der ersten Überschrift, 1 = h1, 2 = h2 … (normalisiert nach Baumtiefe). */
	depth: number;
	title: string;
	/** Rohzeilen des Abschnitts ohne Unterabschnitte. */
	body: string[];
	/** Originalzeilen inkl. Überschriftszeile und Leerzeilen (für unveränderte Ausgabe nicht gewählter Abschnitte). */
	raw: string[];
	/** Absolute Zeilennummer (0-basiert) der Überschrift bzw. der ersten Zeile. */
	line: number;
	/** Letzte eigene Zeile (ohne Unterabschnitte). */
	endLine: number;
	children: Section[];
}

export interface ParsedNote {
	/** Frontmatter + Tag-Zeilen am Dateianfang, unverändert. */
	header: string[];
	hasFrontmatter: boolean;
	/** depth 0: Text vor der ersten Überschrift, children = h1-Abschnitte. */
	root: Section;
	/** Abschließender Block ab der letzten `---`-Zeile (z. B. Quellenangabe), unverändert. */
	footer: string[];
}

export interface TermSuggestion {
	term: string;
	/** def = im Text ausdrücklich eingeführt/definiert, key = zentraler Fachbegriff. */
	kind: 'def' | 'key';
	definition: string;
	/** Anteil der Definitionswörter, die im Abschnittstext belegt sind (0–1). */
	grounded: number;
	accepted: boolean;
	inGlossary: boolean;
	/** Der Glossar-Eintrag hat bereits eine Definition (wird nicht überschrieben). */
	hasDefinition: boolean;
}

/** full = KI formatiert (+ Glossar), format = nur deterministisch formatieren (ohne KI), terms = nur Fachbegriffe & Glossar. */
export type RewriteMode = 'full' | 'format' | 'terms';

export type SectionStatus = 'ok' | 'fallback' | 'skipped';

export interface SectionResult {
	id: string;
	depth: number;
	originalTitle: string;
	/** Neuer (tippfehlerkorrigierter) Titel. */
	title: string;
	/** Neuer Inhalt als physische Zeilen, Einrückung relativ zum Abschnitt (Ebene 0 = kein Tab). */
	lines: string[];
	/** Rein deterministisch formatierter Originaltext (Fallback / „Original behalten“). */
	baselineLines: string[];
	status: SectionStatus;
	/** Ähnlichkeit zum Original in [0, 1] (min aus Recall und Precision). */
	score: number;
	attempts: number;
	problems: string[];
	useBaseline: boolean;
	/** Indizes abgelehnter Hunks (siehe hunks.ts): dort gilt der Originalwortlaut. */
	rejectedHunks: number[];
	/** Vorschläge für Fettdruck + Glossar-Link (nur bei status 'ok'). */
	terms: TermSuggestion[];
}

export interface ChatMessage {
	role: 'system' | 'user' | 'assistant';
	content: string;
}

export interface ChatOptions {
	temperature: number;
	numCtx: number;
	/** Bricht die laufende Anfrage sofort ab (→ CancelledError). */
	signal?: AbortSignal;
	/** Fortschritt beim Streamen: bisher erzeugte Zeichen. */
	onProgress?: (chars: number) => void;
}

export interface LlmClient {
	chat(messages: ChatMessage[], options: ChatOptions): Promise<string>;
}

export class EmptyResponseError extends Error {
	constructor(message = 'Das Modell hat eine leere Antwort geliefert.') {
		super(message);
		this.name = 'EmptyResponseError';
	}
}

export class CancelledError extends Error {
	constructor() {
		super('Abgebrochen');
		this.name = 'CancelledError';
	}
}
