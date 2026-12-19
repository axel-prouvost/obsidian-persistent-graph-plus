import { App, PluginSettingTab, Setting } from 'obsidian';
import {GraphData, NodePosition} from "./types";
import PersistentGraphPlugin from "./main";

export interface PersistentGraphSettings {
	nodePositions: NodePosition[];
	pinnedNodes: string[];
	globalOptions: any;
	workspacesGraphData: {
		[key: string]: GraphData;
	};
	/** Per Obsidian graph-bookmark layouts, keyed by bookmark ctime */
	bookmarkGraphData: {
		[ctime: string]: GraphData;
	};
	automaticallyRestoreNodePositions: boolean;
	enableSaveOptions: boolean;
	enableWorkspaces: boolean;
	enableBookmarkLayouts: boolean;
	timesShowedRestoredNotification: number;
	showSaveNotification: boolean;
	enableGraphSimulationCommands: boolean;
	enableAutoSave: boolean;
	autoSaveIntervalMinutes: number;
	/** Title of the graph bookmark used as source for note "Custom view" overlays */
	customViewBookmarkTitle: string;
	/** Neighbor depth (1–3) for note "Custom view" overlays */
	customViewDefaultDepth: 1 | 2 | 3;
}

export const DEFAULT_SETTINGS: PersistentGraphSettings = {
	nodePositions: [],
	pinnedNodes: [],
	globalOptions: {},
	workspacesGraphData: {},
	bookmarkGraphData: {},
	automaticallyRestoreNodePositions: true,
	enableSaveOptions: false,
	enableWorkspaces: false,
	enableBookmarkLayouts: true,
	timesShowedRestoredNotification: 0,
	showSaveNotification: false,
	enableGraphSimulationCommands: false,
	enableAutoSave: false,
	autoSaveIntervalMinutes: 5,
	customViewBookmarkTitle: '',
	customViewDefaultDepth: 1,
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object' && !Array.isArray(value);
}

function asBoolean(value: unknown, fallback: boolean): boolean {
	return typeof value === 'boolean' ? value : fallback;
}

function asFiniteNumber(value: unknown, fallback: number): number {
	return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function sanitizeNodePositions(value: unknown): NodePosition[] {
	if (!Array.isArray(value)) return [];
	const positions: NodePosition[] = [];
	for (const item of value) {
		if (!isPlainObject(item)) continue;
		if (typeof item.id !== 'string' || !item.id) continue;
		if (typeof item.x !== 'number' || !Number.isFinite(item.x)) continue;
		if (typeof item.y !== 'number' || !Number.isFinite(item.y)) continue;
		positions.push({ id: item.id, x: item.x, y: item.y });
	}
	return positions;
}

function sanitizePinnedNodes(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return value.filter((id): id is string => typeof id === 'string' && id.length > 0);
}

function sanitizeOptions(value: unknown): Record<string, unknown> {
	return isPlainObject(value) ? { ...value } : {};
}

function sanitizeGraphDataMap(value: unknown): { [key: string]: GraphData } {
	const result: { [key: string]: GraphData } = {};
	if (!isPlainObject(value)) return result;
	for (const [key, entry] of Object.entries(value)) {
		if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
		if (!isPlainObject(entry)) continue;
		result[key] = {
			nodePositions: sanitizeNodePositions(entry.nodePositions),
			options: sanitizeOptions(entry.options),
		};
	}
	return result;
}

function sanitizeDepth(value: unknown): 1 | 2 | 3 {
	return value === 2 || value === 3 ? value : 1;
}

function sanitizeIntervalMinutes(value: unknown): number {
	const minutes = asFiniteNumber(value, DEFAULT_SETTINGS.autoSaveIntervalMinutes);
	return Math.min(60, Math.max(1, Math.round(minutes)));
}

/** Coerce persisted plugin data into a safe settings object. */
export function sanitizeSettings(raw: unknown): PersistentGraphSettings {
	const data = isPlainObject(raw) ? raw : {};
	return {
		nodePositions: sanitizeNodePositions(data.nodePositions),
		pinnedNodes: sanitizePinnedNodes(data.pinnedNodes),
		globalOptions: sanitizeOptions(data.globalOptions),
		workspacesGraphData: sanitizeGraphDataMap(data.workspacesGraphData),
		bookmarkGraphData: sanitizeGraphDataMap(data.bookmarkGraphData),
		automaticallyRestoreNodePositions: asBoolean(
			data.automaticallyRestoreNodePositions,
			DEFAULT_SETTINGS.automaticallyRestoreNodePositions
		),
		enableSaveOptions: asBoolean(data.enableSaveOptions, DEFAULT_SETTINGS.enableSaveOptions),
		enableWorkspaces: asBoolean(data.enableWorkspaces, DEFAULT_SETTINGS.enableWorkspaces),
		enableBookmarkLayouts: asBoolean(
			data.enableBookmarkLayouts,
			DEFAULT_SETTINGS.enableBookmarkLayouts
		),
		timesShowedRestoredNotification: Math.max(
			0,
			Math.round(
				asFiniteNumber(
					data.timesShowedRestoredNotification,
					DEFAULT_SETTINGS.timesShowedRestoredNotification
				)
			)
		),
		showSaveNotification: asBoolean(
			data.showSaveNotification,
			DEFAULT_SETTINGS.showSaveNotification
		),
		enableGraphSimulationCommands: asBoolean(
			data.enableGraphSimulationCommands,
			DEFAULT_SETTINGS.enableGraphSimulationCommands
		),
		enableAutoSave: asBoolean(data.enableAutoSave, DEFAULT_SETTINGS.enableAutoSave),
		autoSaveIntervalMinutes: sanitizeIntervalMinutes(data.autoSaveIntervalMinutes),
		customViewBookmarkTitle:
			typeof data.customViewBookmarkTitle === 'string' ? data.customViewBookmarkTitle : '',
		customViewDefaultDepth: sanitizeDepth(data.customViewDefaultDepth),
	};
}

export class PersistentGraphSettingTab extends PluginSettingTab {
	plugin: PersistentGraphPlugin;

	constructor(app: App, plugin: PersistentGraphPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;

		containerEl.empty();

		containerEl.createEl('h2', { text: 'Persistent Graph Plus' });

		this.UIAutomaticallyRestoreNodePositions();
		this.UIEnableSaveOptions();
		this.UIEnableWorkspaces();
		this.UIEnableBookmarkLayouts();
		this.UIShowSaveNotification();
		this.UIEnableAutoSave();
		this.UIEnableGraphSimulationCommands();
		this.UICustomViewFromNote();
	}

	UIAutomaticallyRestoreNodePositions() {
		const { containerEl } = this;

		new Setting(containerEl)
			.setName('Automatically restore node positions')
			.setDesc('Restore node positions every time a graph view is opened')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.automaticallyRestoreNodePositions)
					.onChange((value) => {
						this.plugin.settings.automaticallyRestoreNodePositions = value;
						this.plugin.saveSettings();
					})
			);
	}

	UIEnableSaveOptions() {
		const { containerEl } = this;

		new Setting(containerEl)
			.setName('Save the filtered configuration')
			.setDesc('Filters, Groups, Display, Forces')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.enableSaveOptions)
					.onChange((value) => {
						this.plugin.settings.enableSaveOptions = value;
						this.plugin.saveSettings();
					})
			);
	}

	UIEnableWorkspaces() {
		const { containerEl } = this;
		// Save graph layout separately for each workspace
		new Setting(containerEl)
			.setName('Save graph layout separately for each workspace')
			.setDesc('Use workspace name as storage key')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.enableWorkspaces)
					.onChange((value) => {
						this.plugin.settings.enableWorkspaces = value;
						this.plugin.saveSettings();
					})
			);
	}

	UIEnableBookmarkLayouts() {
		const { containerEl } = this;

		new Setting(containerEl)
			.setName('Save layouts with graph bookmarks')
			.setDesc('When you bookmark a graph tab, also store node positions and restore them when reopening that bookmark')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.enableBookmarkLayouts)
					.onChange((value) => {
						this.plugin.settings.enableBookmarkLayouts = value;
						this.plugin.saveSettings();
						if (value) {
							this.plugin.bookmarkManager.install();
						}
					})
			);
	}

	UIShowSaveNotification() {
		const { containerEl } = this;

		new Setting(containerEl)
			.setName('Show notification on save')
			.setDesc('Display a notice when saving the graph')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.showSaveNotification)
					.onChange((value) => {
						this.plugin.settings.showSaveNotification = value;
						this.plugin.saveSettings();
					})
			);
	}

	UIEnableAutoSave() {
		const { containerEl } = this;

		new Setting(containerEl)
			.setName('Enable Auto Save')
			.setDesc('Automatically save graph changes')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.enableAutoSave)
					.onChange((value) => {
						this.plugin.settings.enableAutoSave = value;
						this.plugin.saveSettings();
						if (value) {
							this.plugin.graphManager.startAutoSave();
						} else {
							this.plugin.graphManager.stopAutoSave();
						}
						this.display();
					})
			);

		if (this.plugin.settings.enableAutoSave) {
			new Setting(containerEl)
				.setName('Auto Save Interval')
				.setDesc('Interval in minutes to auto save the graph')
				.addSlider((slider) =>
					slider
						.setLimits(1, 60, 1)
						.setValue(this.plugin.settings.autoSaveIntervalMinutes)
						.setDynamicTooltip()
						.onChange((value) => {
							this.plugin.settings.autoSaveIntervalMinutes = value;
							this.plugin.saveSettings();
							if (this.plugin.settings.enableAutoSave) {
								this.plugin.graphManager.startAutoSave();
							}
						})
				);
		}
	}

	UIEnableGraphSimulationCommands() {
		const { containerEl } = this;

		new Setting(containerEl)
			.setName('Enable graph simulation commands')
			.setDesc('Controls whether "Run graph simulation" and "Stop graph simulation" commands are available.\n ' +
				     'Requires restart.')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.enableGraphSimulationCommands)
					.onChange((value) => {
						this.plugin.settings.enableGraphSimulationCommands = value;
						this.plugin.saveSettings();
					})
			);
	}

	UICustomViewFromNote() {
		const { containerEl } = this;

		containerEl.createEl('h3', { text: 'Custom view (from a note)' });

		const bookmarkTitles = this.plugin.bookmarkManager.listGraphBookmarkTitles();
		const currentTitle = this.plugin.settings.customViewBookmarkTitle;
		const options: Record<string, string> = { '': '— None —' };
		for (const title of bookmarkTitles) {
			options[title] = title;
		}
		if (currentTitle && !(currentTitle in options)) {
			options[currentTitle] = `${currentTitle} (missing)`;
		}

		new Setting(containerEl)
			.setName('Source graph bookmark')
			.setDesc('Graph bookmark whose filters, colors, and forces are reused. Relative positions stay optional in the view.')
			.addDropdown((dropdown) => {
				dropdown.addOptions(options);
				dropdown.setValue(currentTitle in options ? currentTitle : '');
				dropdown.onChange((value) => {
					this.plugin.settings.customViewBookmarkTitle = value;
					this.plugin.saveSettings();
				});
			});

		new Setting(containerEl)
			.setName('Default depth')
			.setDesc('Number of link hops included in the view opened from a note')
			.addDropdown((dropdown) => {
				dropdown.addOptions({
					'1': '1',
					'2': '2',
					'3': '3',
				});
				dropdown.setValue(String(this.plugin.settings.customViewDefaultDepth ?? 1));
				dropdown.onChange((value) => {
					const depth = Number(value);
					this.plugin.settings.customViewDefaultDepth =
						depth === 2 || depth === 3 ? depth : 1;
					this.plugin.saveSettings();
				});
			});
	}
}
