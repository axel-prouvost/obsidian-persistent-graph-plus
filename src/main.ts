import {MarkdownView, Plugin, TAbstractFile, TFile} from 'obsidian';
import { CustomLeaf } from './types';
import { PersistentGraphSettings, PersistentGraphSettingTab, sanitizeSettings } from './settings';
import { GraphManager } from './graphManager';
import { BookmarkManager } from './bookmarkManager';
import {addGraphButtons, removeGraphButtons} from './ui';
import { openFindNodeModal } from './findNodeModal';
import { NodeFinder } from './nodeFinder';
import { closeCustomViewOverlay, syncCustomViewOverlayOnLayoutChange } from './customViewOverlay';

export default class PersistentGraphPlugin extends Plugin {
	settings: PersistentGraphSettings;
	graphManager: GraphManager;
	bookmarkManager: BookmarkManager;
	nodeFinder: NodeFinder;

	onLayoutChange() {

		// Without this, opening obsidian with the plugin already enabled won't show the buttons
		const graphLeaves = this.app.workspace.getLeavesOfType('graph');
		graphLeaves.forEach(leaf => {
			addGraphButtons(leaf as CustomLeaf, this.graphManager, this);
			this.graphManager.pinManager.patchWorker(leaf as CustomLeaf);
		});

		// Restore every graph leaf, not just the one in the root split,
		// so that graphs docked in a sidebar are restored too
		graphLeaves.forEach(leaf => this.autoRestoreLeaf(leaf as CustomLeaf));

		// If the last custom linked view was closed, stop redirecting graph.json saves
		this.graphManager.releaseGlobalGraphOptionsProtection();
		syncCustomViewOverlayOnLayoutChange(this);
	}

	autoRestoreLeaf(leaf: CustomLeaf) {
		// Deferred (background) leaves have no renderer yet; they will be
		// picked up once they load and the layout changes again
		if (leaf.isDeferred || !leaf.view.renderer || leaf.view.renderer.autoRestored) {
			return;
		}

		// Custom linked views apply their own filter/positions; skip global restore
		if (this.graphManager.isCustomLinkedView(leaf)) {
			return;
		}

		leaf.view.renderer.autoRestored = true;

		// Graph opened from an Obsidian bookmark: restore that bookmark's layout only
		const bookmarkKey = this.bookmarkManager.consumePendingBookmarkKey();
		if (bookmarkKey) {
			const bookmarkData = this.bookmarkManager.getBookmarkGraphData(bookmarkKey);
			if (bookmarkData?.nodePositions?.length) {
				setTimeout(() => this.graphManager.awaitRenderLoadedWithData(leaf, bookmarkData, true), 600);
				return;
			}
		}

		// avoid rerender
		const { options } = this.graphManager.getGraphData();
		let initOptions = {};
		if (options && options.hasOwnProperty('search')) {
			initOptions = options;
		}
		leaf.view.dataEngine.setOptions({
			...initOptions,
			'collapse-filter': false,
		});

		// We can't restore node positions right away
		// because not all nodes have been created yet.
		// So we wait for the node count to stabilize
		// over 600s.
		setTimeout(() => this.graphManager.awaitRenderLoaded(leaf), 600);
	}

	async onload() {
		await this.loadSettings();
		if (!this.settings.bookmarkGraphData) {
			this.settings.bookmarkGraphData = {};
		}
		this.graphManager = new GraphManager(this);
		this.bookmarkManager = new BookmarkManager(this);
		this.nodeFinder = new NodeFinder();
		this.bookmarkManager.install();

		// init
		const graphLeaves = this.app.workspace.getLeavesOfType('graph');
		graphLeaves.forEach(leaf => {
			addGraphButtons(leaf as CustomLeaf, this.graphManager, this);
			this.graphManager.pinManager.patchWorker(leaf as CustomLeaf);
		});


		//////////////////////////// Events

		// Node pinning + custom linked view (from graph) / note overlay
		this.registerEvent(
			this.app.workspace.on('file-menu', (menu, file) => {
				const nodeId = file.path;
				const graphLeaf = this.graphManager.getActiveLeaf();

				if (graphLeaf) {
					const isPinned = this.graphManager.pinManager.isPinned(nodeId);

					menu.addItem((item) => {
						item
							.setTitle(isPinned ? 'Unpin node' : 'Pin node')
							.setIcon(isPinned ? 'pin-off' : 'pin')
							.onClick(async () => {
								if (isPinned) {
									await this.graphManager.pinManager.unpinNode(nodeId, graphLeaf);
								} else {
									await this.graphManager.pinManager.pinNode(nodeId, graphLeaf);
								}
							});
					});

					menu.addItem((item) => {
						item.setTitle('Custom view').setIcon('waypoints');
						const depthSub = item.setSubmenu();
						for (const depth of [1, 2, 3] as const) {
							depthSub.addItem((depthItem) => {
								depthItem
									.setTitle(`Depth ${depth}`)
									.onClick(() => {
										void this.graphManager.openCustomLinkedView(graphLeaf, nodeId, depth);
									});
							});
						}
					});
					return;
				}

				// From a note (markdown file): single item using settings (bookmark + depth)
				if (file instanceof TFile && file.extension === 'md') {
					menu.addItem((item) => {
						item
							.setTitle('Custom view')
							.setIcon('waypoints')
							.onClick(() => {
								void this.graphManager.openNoteCustomViewOverlay(nodeId);
							});
					});
				}
			})
		);

		// active-leaf-change works for the most part, but doesn't fire
		// when going from 'No file is open', so we have to use layout-change
		this.registerEvent(
			this.app.workspace.on('layout-change', this.onLayoutChange.bind(this))
		);

		// A deferred sidebar graph loads when its tab is first shown,
		// which makes it the active leaf
		this.registerEvent(
			this.app.workspace.on('active-leaf-change', (leaf) => {
				if (leaf?.view.getViewType() === 'graph') {
					this.autoRestoreLeaf(leaf as CustomLeaf);
				}
			})
		);

		this.registerEvent(
			this.app.metadataCache.on('resolved', this.graphManager.freedWorkspacesData.bind(this.graphManager))
		);

		// File/Folder renaming. This prevents node positions being lost when they (or their parent folder) are renamed.
		this.registerEvent(
			this.app.vault.on('rename', (file: TAbstractFile, oldPath: string) => {
				this.graphManager.handleRename(file, oldPath);
			})
		);

		if (this.settings.enableAutoSave) {
			this.graphManager.startAutoSave();
		}

		//////////////////////////// Commands

		this.addCommand({
			id: 'save-node-positions',
			name: 'Save graph node positions',
			callback: async () => {
				this.graphManager.saveGraphData();
				await this.saveSettings();
			}
		});

		this.addCommand({
			id: 'restore-node-positions',
			name: 'Restore graph node positions',
			callback: () => {
				this.graphManager.restoreGraphData(this.graphManager.getGraphData());
			}
		});

		this.addCommand({
			id: 'find-node-in-graph',
			name: 'Find node in graph',
			hotkeys: [{ modifiers: ['Mod'], key: 'Y' }],
			callback: () => {
				openFindNodeModal(this.app, this.graphManager.findGraphLeaf(), this.nodeFinder);
			}
		});

		this.addCommand({
			id: 'open-note-custom-view',
			name: 'Open custom view for current note',
			hotkeys: [{ modifiers: ['Mod', 'Shift'], key: 'Y' }],
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveViewOfType(MarkdownView)?.file;
				if (!file) return false;
				if (!checking) {
					void this.graphManager.openNoteCustomViewOverlay(file.path);
				}
				return true;
			},
		});

		if (this.settings.enableGraphSimulationCommands) {
			this.addCommand({
				id: 'run-graph-simulation',
				name: 'Run graph simulation',
				callback: () => {
					this.graphManager.runGraphSimulation();
				}
			});

			this.addCommand({
				id: 'stop-graph-simulation',
				name: 'Stop graph simulation',
				callback: () => {
					this.graphManager.stopGraphSimulation();
				}
			});
		}

		this.addSettingTab(new PersistentGraphSettingTab(this.app, this));
	}

	onunload() {
		if (this.settings.enableAutoSave) {
			this.graphManager.stopAutoSave();
		}

		this.nodeFinder.stopBlink();
		closeCustomViewOverlay(this);
		this.graphManager.forceReleaseGlobalGraphOptionsProtection();
		this.bookmarkManager.uninstall();

		const graphLeaves = this.app.workspace.getLeavesOfType('graph');
		graphLeaves.forEach(leaf => {
			removeGraphButtons(leaf as CustomLeaf, this.graphManager, this);
			this.graphManager.pinManager.unpatchWorker(leaf as CustomLeaf);
		});
	}

	async loadSettings() {
		this.settings = sanitizeSettings(await this.loadData());
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}
