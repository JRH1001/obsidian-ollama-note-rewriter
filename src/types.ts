export interface Section {
	id: string;
	/** 0 = Text vor der ersten Überschrift, 1 = h1, 2 = h2 … (normalisiert nach Baumtiefe). */
	depth: number;
	title: string;
	/** Rohzeilen des Abschnitts ohne Unterabschnitte. */
	body: string[];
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
}

export interface ChatMessage {
	role: 'system' | 'user' | 'assistant';
	content: string;
}

export interface ChatOptions {
	temperature: number;
	numCtx: number;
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
