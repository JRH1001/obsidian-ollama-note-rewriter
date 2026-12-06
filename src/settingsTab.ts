import { Notice, PluginSettingTab, Setting, type App, type TextComponent } from 'obsidian';
import { OllamaClient } from './ollama';
import { MODEL_PRESETS } from './settings';
import type NoteRewriterPlugin from './main';

export class NoteRewriterSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly plugin: NoteRewriterPlugin,
	) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		const s = this.plugin.prefs;
		containerEl.empty();

		new Setting(containerEl)
			.setName('Ollama-URL')
			.setDesc('Adresse des Ollama-Servers.')
			.addText((t) =>
				t.setPlaceholder('http://localhost:11434').setValue(s.ollamaUrl).onChange(async (v) => {
					s.ollamaUrl = v.trim().replace(/\/+$/, '');
					await this.plugin.saveSettings();
				}),
			);

		let modelInput: TextComponent;
		const modelSetting = new Setting(containerEl)
			.setName('Modell')
			.setDesc('Ollama-Modellname (wie in „ollama list“). Presets setzen den Namen.')
			.addText((t) => {
				modelInput = t;
				t.setPlaceholder('gemma4:26b').setValue(s.model).onChange(async (v) => {
					s.model = v.trim();
					await this.plugin.saveSettings();
				});
			});
		for (const p of MODEL_PRESETS) {
			modelSetting.addButton((b) =>
				b.setButtonText(p.label).onClick(async () => {
					s.model = p.value;
					modelInput.setValue(p.value);
					await this.plugin.saveSettings();
				}),
			);
		}

		const installed = containerEl.createDiv({ cls: 'nr-installed' });
		new Setting(containerEl)
			.setName('Verbindung testen')
			.setDesc('Prüft den Server und listet installierte Modelle; ein Klick übernimmt das Modell.')
			.addButton((b) =>
				b.setButtonText('Testen').onClick(async () => {
					installed.empty();
					try {
						const names = await new OllamaClient(s.ollamaUrl, s.model).listModels();
						new Notice(`Verbunden – ${names.length} Modell(e) installiert.`);
						for (const n of names) {
							installed.createEl('button', { text: n }).addEventListener('click', async () => {
								s.model = n;
								modelInput.setValue(n);
								await this.plugin.saveSettings();
							});
						}
					} catch (e) {
						new Notice(e instanceof Error ? e.message : String(e), 8000);
					}
				}),
			);
		containerEl.appendChild(installed);

		new Setting(containerEl)
			.setName('Inhaltstreue (Mindest-Ähnlichkeit)')
			.setDesc(
				'Wie genau das Ergebnis dem Original entsprechen muss. Bei Unterschreitung wird der Abschnitt neu generiert. ' +
					'Höher = strenger.',
			)
			.addSlider((sl) =>
				sl.setLimits(0.85, 1, 0.01).setValue(s.threshold).setDynamicTooltip().onChange(async (v) => {
					s.threshold = v;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName('Maximale Versuche pro Abschnitt')
			.setDesc('Danach wird der Originaltext (nur deterministisch formatiert) übernommen und im Review markiert.')
			.addSlider((sl) =>
				sl.setLimits(1, 5, 1).setValue(s.maxAttempts).setDynamicTooltip().onChange(async (v) => {
					s.maxAttempts = v;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName('Speichern')
			.setDesc('Nach „Übernehmen“: Originalnotiz ersetzen oder als neue Notiz „… (rewritten)“ daneben anlegen.')
			.addDropdown((d) =>
				d
					.addOption('replace', 'Originalnotiz ersetzen')
					.addOption('new', 'Neue Notiz anlegen')
					.setValue(s.saveMode)
					.onChange(async (v) => {
						s.saveMode = v as 'replace' | 'new';
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName('Fachbegriffe & Glossar')
			.setDesc(
				'Zweiter Durchgang: Das Modell schlägt Fachbegriffe vor. Du wählst in einem eigenen Dialog aus; übernommene Begriffe werden ' +
					'beim ersten Vorkommen fett markiert (kein Link) und mit Definition und Quelle ins Glossar eingetragen.',
			)
			.addToggle((t) =>
				t.setValue(s.glossaryEnabled).onChange(async (v) => {
					s.glossaryEnabled = v;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName('Glossar-Notiz')
			.setDesc('Pfad der globalen Glossar-Notiz im Vault. Wird angelegt, falls sie fehlt; bestehende Einträge bleiben unangetastet.')
			.addText((t) =>
				t.setPlaceholder('Glossar.md').setValue(s.glossaryPath).onChange(async (v) => {
					const path = v.trim();
					s.glossaryPath = path === '' ? 'Glossar.md' : /\.md$/i.test(path) ? path : `${path}.md`;
					await this.plugin.saveSettings();
				}),
			);

		new Setting(containerEl)
			.setName('Vor jedem Lauf Optionen anzeigen')
			.setDesc('Zeigt vor dem Start ein Fenster mit Modus, Modell, Inhaltstreue, Versuchen, Glossar und Speichern – nur für diesen Lauf.')
			.addToggle((t) =>
				t.setValue(s.askBeforeRun).onChange(async (v) => {
					s.askBeforeRun = v;
					await this.plugin.saveSettings();
				}),
			);
	}
}