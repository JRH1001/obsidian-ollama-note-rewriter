import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assemble } from '../src/assemble';
import { flatten, parseNote } from '../src/parser';
import { rewriteSections, type RewriteOptions } from '../src/pipeline';
import type { ChatMessage, LlmClient } from '../src/types';

export const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8');

export const OPTS: RewriteOptions = { threshold: 0.97, maxAttempts: 3, maxChunkChars: 6000 };

/** Mock-LLM: gibt den Abschnitt unverändert zurück (nur Struktur wird normalisiert). */
export class EchoLlm implements LlmClient {
	calls = 0;
	async chat(messages: ChatMessage[]): Promise<string> {
		this.calls++;
		return messages[messages.length - 1].content.split('\n\nACHTUNG')[0];
	}
}

export async function roundtrip(text: string, llm: LlmClient = new EchoLlm()): Promise<string> {
	const parsed = parseNote(text);
	const results = await rewriteSections(flatten(parsed.root), llm, OPTS);
	return assemble(parsed, results);
}
