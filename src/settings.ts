export interface RewriterSettings {
	ollamaUrl: string;
	model: string;
	/** Mindest-Ähnlichkeit zum Original (0–1). */
	threshold: number;
	maxAttempts: number;
	saveMode: 'replace' | 'new';
	/** Fachbegriffe vorschlagen (Fettdruck + Glossar-Link). */
	glossaryEnabled: boolean;
	glossaryPath: string;
	/** Vor jedem Lauf das Optionsfenster zeigen. */
	askBeforeRun: boolean;
}

export const DEFAULT_SETTINGS: RewriterSettings = {
	ollamaUrl: 'http://localhost:11434',
	model: 'gemma4:26b',
	threshold: 0.97,
	maxAttempts: 3,
	saveMode: 'replace',
	glossaryEnabled: true,
	glossaryPath: 'Glossar.md',
	askBeforeRun: true,
};

export const MODEL_PRESETS = [
	{ label: 'Gemma 4 26B-A4B', value: 'gemma4:26b' },
	{ label: 'Qwen3.5 35B-A3B', value: 'qwen3.5:35b-a3b' },
];

export const MAX_CHUNK_CHARS = 6000;
