import { Notice } from 'obsidian';
import PersistentGraphPlugin from './main';
import { CustomLeaf, GraphData, NodePosition } from './types';

interface GraphBookmarkItem {
	type: 'graph';
	ctime: number;
	title?: string;
	options?: any;
}

/**
 * Ties Obsidian graph bookmarks to per-bookmark node layouts.
 * Obsidian already stores filters/groups in the bookmark; we store positions in plugin data.
 */
export class BookmarkManager {
	private knownGraphBookmarkKeys = new Set<string>();
	private lastOptionsHash = new Map<string, string>();
	private patched = false;
	private originals: {
		addItem?: (...args: any[]) => any;
		removeItem?: (...args: any[]) => any;
		openBookmark?: (...args: any[]) => any;
		openBookmarkInLeaf?: (...args: any[]) => any;
		_onItemsChanged?: (...args: any[]) => any;
	} = {};
	/** Set before openBookmark so auto-restore uses this layout instead of the global one */
	pendingBookmarkKey: string | null = null;

	constructor(private plugin: PersistentGraphPlugin) {}

	private get app() {
		return this.plugin.app;
	}

	private get settings() {
		return this.plugin.settings;
	}

	private getBookmarksInstance(): any | null {
		return (this.app as any).internalPlugins?.getPluginById?.('bookmarks')?.instance ?? null;
	}

	private bookmarkKey(item: { ctime: number }): string {
		return String(item.ctime);
	}

	private listGraphBookmarks(): GraphBookmarkItem[] {
		const instance = this.getBookmarksInstance();
		if (!instance?.getBookmarks) return [];
		return (instance.getBookmarks() as any[]).filter((b) => b?.type === 'graph');
	}

	/** Distinct titles of graph bookmarks, sorted. */
	listGraphBookmarkTitles(): string[] {
		const titles = new Set<string>();
		for (const b of this.listGraphBookmarks()) {
			const title = (b.title ?? '').trim();
			if (title) titles.add(title);
		}
		return [...titles].sort((a, b) => a.localeCompare(b));
	}

	findGraphBookmarkByTitle(title: string): GraphBookmarkItem | null {
		const needle = title.trim();
		if (!needle) return null;
		return this.listGraphBookmarks().find((b) => (b.title ?? '').trim() === needle) ?? null;
	}

	/**
	 * Resolve options + positions for a named graph bookmark.
	 * Options: plugin snapshot for that bookmark, else the bookmark's own options.
	 * Positions: per-bookmark layout if saved, else the plugin's global nodePositions.
	 * Positions may be empty: the overlay can still open with a normal force layout.
	 */
	getSourceGraphDataByTitle(title: string): GraphData | null {
		const item = this.findGraphBookmarkByTitle(title);
		if (!item) return null;

		const key = this.bookmarkKey(item);
		const stored = this.getBookmarkGraphData(key);
		const nodePositions =
			stored?.nodePositions?.length
				? stored.nodePositions
				: (this.settings.nodePositions ?? []);

		const options =
			stored?.options && Object.keys(stored.options).length > 0
				? { ...stored.options }
				: { ...(item.options ?? {}) };

		return { options, nodePositions };
	}

	install() {
		if (!this.settings.enableBookmarkLayouts) return;

		const instance = this.getBookmarksInstance();
		if (!instance || this.patched) {
			// Still sync known keys even if already patched
			this.knownGraphBookmarkKeys = new Set(this.listGraphBookmarks().map((b) => this.bookmarkKey(b)));
			this.pruneStaleEntries();
			return;
		}

		const existing = this.listGraphBookmarks();
		this.knownGraphBookmarkKeys = new Set(existing.map((b) => this.bookmarkKey(b)));
		for (const b of existing) {
			this.lastOptionsHash.set(this.bookmarkKey(b), this.optionsHash(b));
		}
		this.pruneStaleEntries();

		const originalAddItem = instance.addItem?.bind(instance);
		if (originalAddItem) {
			this.originals.addItem = originalAddItem;
			instance.addItem = (item: any, parent?: any) => {
				originalAddItem(item, parent);
				if (item?.type === 'graph' && this.settings.enableBookmarkLayouts) {
					const key = this.bookmarkKey(item);
					this.capturePositionsForBookmark(key, null, true);
					this.knownGraphBookmarkKeys.add(key);
					this.lastOptionsHash.set(key, this.optionsHash(item));
				}
			};
		}

		const originalRemoveItem = instance.removeItem?.bind(instance);
		if (originalRemoveItem) {
			this.originals.removeItem = originalRemoveItem;
			instance.removeItem = (item: any) => {
				if (item?.type === 'graph') {
					const key = this.bookmarkKey(item);
					this.deleteBookmarkLayout(key);
					this.knownGraphBookmarkKeys.delete(key);
				}
				originalRemoveItem(item);
			};
		}

		const originalOpenBookmark = instance.openBookmark?.bind(instance);
		if (originalOpenBookmark) {
			this.originals.openBookmark = originalOpenBookmark;
			instance.openBookmark = async (item: any, newLeaf?: any, newLeaf2?: any) => {
				if (item?.type === 'graph' && this.settings.enableBookmarkLayouts) {
					this.pendingBookmarkKey = this.bookmarkKey(item);
				}
				try {
					return await originalOpenBookmark(item, newLeaf, newLeaf2);
				} finally {
					if (item?.type === 'graph' && this.settings.enableBookmarkLayouts) {
						// Fallback if layout-change already consumed the pending key without restoring
						window.setTimeout(() => {
							if (this.pendingBookmarkKey === this.bookmarkKey(item)) {
								void this.restoreBookmarkIntoActiveGraph(this.bookmarkKey(item));
								this.pendingBookmarkKey = null;
							}
						}, 800);
					}
				}
			};
		}

		const originalOpenBookmarkInLeaf = instance.openBookmarkInLeaf?.bind(instance);
		if (originalOpenBookmarkInLeaf) {
			this.originals.openBookmarkInLeaf = originalOpenBookmarkInLeaf;
			instance.openBookmarkInLeaf = async (item: any, leaf: any, newLeaf?: any) => {
				if (item?.type === 'graph' && this.settings.enableBookmarkLayouts) {
					this.pendingBookmarkKey = this.bookmarkKey(item);
				}
				return await originalOpenBookmarkInLeaf(item, leaf, newLeaf);
			};
		}

		// Catch edits / bulk changes (title, options) that bypass addItem
		const originalOnItemsChanged = instance._onItemsChanged?.bind(instance);
		if (originalOnItemsChanged) {
			this.originals._onItemsChanged = originalOnItemsChanged;
			instance._onItemsChanged = (shouldSave: boolean) => {
				originalOnItemsChanged(shouldSave);
				if (this.settings.enableBookmarkLayouts) {
					this.syncFromBookmarkList();
				}
			};
		}

		this.patched = true;
	}

	uninstall() {
		const instance = this.getBookmarksInstance();
		if (!instance || !this.patched) return;

		if (this.originals.addItem) instance.addItem = this.originals.addItem;
		if (this.originals.removeItem) instance.removeItem = this.originals.removeItem;
		if (this.originals.openBookmark) instance.openBookmark = this.originals.openBookmark;
		if (this.originals.openBookmarkInLeaf) instance.openBookmarkInLeaf = this.originals.openBookmarkInLeaf;
		if (this.originals._onItemsChanged) instance._onItemsChanged = this.originals._onItemsChanged;

		this.originals = {};
		this.patched = false;
		this.pendingBookmarkKey = null;
	}

	consumePendingBookmarkKey(): string | null {
		const key = this.pendingBookmarkKey;
		this.pendingBookmarkKey = null;
		return key;
	}

	getBookmarkGraphData(key: string): GraphData | null {
		return this.settings.bookmarkGraphData?.[key] ?? null;
	}

	private ensureStore() {
		if (!this.settings.bookmarkGraphData) {
			this.settings.bookmarkGraphData = {};
		}
	}

	private capturePositionsFromLeaf(leaf: CustomLeaf): NodePosition[] {
		if (!leaf?.view?.renderer?.nodes) return [];
		return leaf.view.renderer.nodes.map((node) => ({
			id: node.id,
			x: node.x,
			y: node.y,
		}));
	}

	capturePositionsForBookmark(key: string, leaf?: CustomLeaf | null, notify = false) {
		if (!this.settings.enableBookmarkLayouts) return;

		const graphLeaf = leaf ?? this.plugin.graphManager.getActiveLeaf();
		if (!graphLeaf || this.plugin.graphManager.isCustomLinkedView(graphLeaf)) {
			return;
		}

		const nodePositions = this.capturePositionsFromLeaf(graphLeaf);
		if (nodePositions.length === 0) return;

		this.ensureStore();
		const options = graphLeaf.view.dataEngine.getOptions?.() ?? {};
		this.settings.bookmarkGraphData[key] = {
			nodePositions,
			options: { ...options },
		};
		void this.plugin.saveSettings();

		if (notify && this.settings.showSaveNotification) {
			new Notice('Graph layout saved for bookmark');
		}
	}

	private deleteBookmarkLayout(key: string) {
		if (!this.settings.bookmarkGraphData?.[key]) return;
		delete this.settings.bookmarkGraphData[key];
		void this.plugin.saveSettings();
	}

	private pruneStaleEntries() {
		if (!this.settings.bookmarkGraphData) return;
		let changed = false;
		for (const key of Object.keys(this.settings.bookmarkGraphData)) {
			if (!this.knownGraphBookmarkKeys.has(key)) {
				delete this.settings.bookmarkGraphData[key];
				changed = true;
			}
		}
		if (changed) void this.plugin.saveSettings();
	}

	private optionsHash(item: GraphBookmarkItem): string {
		try {
			return JSON.stringify(item.options ?? {});
		} catch {
			return '';
		}
	}

	private syncFromBookmarkList() {
		const bookmarks = this.listGraphBookmarks();
		const keys = new Set(bookmarks.map((b) => this.bookmarkKey(b)));

		for (const b of bookmarks) {
			const key = this.bookmarkKey(b);
			const hash = this.optionsHash(b);
			const isNew = !this.knownGraphBookmarkKeys.has(key);
			const optionsChanged = this.lastOptionsHash.get(key) !== hash;
			// Skip while a bookmark is opening — the new leaf may not have positions yet
			if ((isNew || optionsChanged) && !this.pendingBookmarkKey) {
				this.capturePositionsForBookmark(key);
			}
			this.lastOptionsHash.set(key, hash);
		}

		for (const key of [...this.knownGraphBookmarkKeys]) {
			if (!keys.has(key)) {
				this.deleteBookmarkLayout(key);
				this.lastOptionsHash.delete(key);
			}
		}

		this.knownGraphBookmarkKeys = keys;
		this.pruneStaleEntries();
	}

	async restoreBookmarkIntoActiveGraph(key: string) {
		const data = this.getBookmarkGraphData(key);
		if (!data?.nodePositions?.length) return;

		const leaf = this.plugin.graphManager.getActiveLeaf();
		if (!leaf || this.plugin.graphManager.isCustomLinkedView(leaf)) return;

		this.plugin.graphManager.awaitRenderLoadedWithData(leaf, data, true);
	}

	/** Update node ids inside all bookmark layouts after a vault rename */
	handleRename(newPath: string, oldPath: string): boolean {
		if (!this.settings.bookmarkGraphData) return false;
		let changed = false;

		for (const data of Object.values(this.settings.bookmarkGraphData)) {
			if (!data.nodePositions) continue;
			for (const node of data.nodePositions) {
				if (node.id === oldPath) {
					node.id = newPath;
					changed = true;
				} else if (node.id.startsWith(oldPath + '/')) {
					node.id = newPath + node.id.substring(oldPath.length);
					changed = true;
				}
			}
		}

		return changed;
	}
}
