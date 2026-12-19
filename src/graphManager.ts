import {Notice, TAbstractFile, TFile} from 'obsidian';
import { CustomLeaf, CustomLinkedLeaf, Workspaces, GraphData, NodePosition } from './types';
import PersistentGraphPlugin from './main';
import {PinManager} from "./pinManager";
import { openCustomViewOverlay } from './customViewOverlay';

export class GraphManager {
	private autoSaveInterval: number | null = null;
	public pinManager: PinManager;
	/** Snapshot of global graph.json options while custom linked views are open */
	private protectedGlobalOptions: any | null = null;
	private nativeSaveOptions: (() => void) | null = null;

	constructor(private plugin: PersistentGraphPlugin) {
		this.pinManager = new PinManager(plugin);
	}

	private get app() {
		return this.plugin.app;
	}

	private get settings() {
		return this.plugin.settings;
	}

	isCustomLinkedView(leaf: CustomLeaf | null | undefined): boolean {
		if (!leaf) return false;
		const customLeaf = leaf as CustomLinkedLeaf;
		return !!(customLeaf.customLinkedViewPending || leaf.view?.renderer?.customLinkedView);
	}

	private getGraphPluginInstance(): any | null {
		return (this.app as any).internalPlugins?.getPluginById?.('graph')?.instance ?? null;
	}

	private cloneOptions(options: any): any {
		return JSON.parse(JSON.stringify(options ?? {}));
	}

	/**
	 * Obsidian persists GraphEngine.setOptions into graph.json via GraphPluginInstance.saveOptions.
	 * Custom linked views must not overwrite the global Ctrl+G graph. While any custom view is open
	 * we keep a snapshot of the true global options and force saveOptions to write that snapshot.
	 */
	private protectGlobalGraphOptions(sourceOptions: any) {
		const inst = this.getGraphPluginInstance();
		if (!inst) return;

		if (!this.protectedGlobalOptions) {
			this.protectedGlobalOptions = this.cloneOptions(sourceOptions);
		}

		if (!this.nativeSaveOptions && typeof inst.saveOptions === 'function') {
			this.nativeSaveOptions = inst.saveOptions.bind(inst);
			inst.saveOptions = () => {
				if (!this.nativeSaveOptions || !this.protectedGlobalOptions) return;
				inst.options = this.cloneOptions(this.protectedGlobalOptions);
				this.nativeSaveOptions();
			};
		}

		inst.options = this.cloneOptions(this.protectedGlobalOptions);
		this.nativeSaveOptions?.();
	}

	/**
	 * Apply options on a custom linked leaf without leaving them as the global graph defaults.
	 * Detaches the engine's options object so later restores of instance.options don't wipe the view.
	 */
	private setCustomViewOptions(leaf: CustomLeaf, customOptions: any, sourceOptions: any) {
		this.protectGlobalGraphOptions(sourceOptions);

		const engine = leaf.view.dataEngine as any;
		engine.setOptions(customOptions);

		// Give this engine its own options object (setOptions may have shared the plugin instance ref)
		const applied = this.cloneOptions(engine.getOptions?.() ?? customOptions);
		engine.options = applied;

		const inst = this.getGraphPluginInstance();
		if (inst && this.protectedGlobalOptions) {
			inst.options = this.cloneOptions(this.protectedGlobalOptions);
			this.nativeSaveOptions?.();
		}
	}

	/** Drop saveOptions patch once no custom linked views remain. */
	releaseGlobalGraphOptionsProtection() {
		const stillOpen = this.app.workspace
			.getLeavesOfType('graph')
			.some((leaf) => this.isCustomLinkedView(leaf as CustomLeaf));
		if (stillOpen) return;
		this.forceReleaseGlobalGraphOptionsProtection();
	}

	/** Restore the native Graph saveOptions even if custom views are still marked open. */
	forceReleaseGlobalGraphOptionsProtection() {
		const inst = this.getGraphPluginInstance();
		if (inst && this.nativeSaveOptions) {
			inst.saveOptions = this.nativeSaveOptions;
			if (this.protectedGlobalOptions) {
				inst.options = this.cloneOptions(this.protectedGlobalOptions);
				this.nativeSaveOptions();
			}
		}
		this.nativeSaveOptions = null;
		this.protectedGlobalOptions = null;
	}

	/**
	 * Helper. Gets the most recently used leaf.
	 * @returns The active graph leaf, null otherwise.
	 */
	getActiveLeaf(): CustomLeaf | null {
		const leaf = this.app.workspace.getMostRecentLeaf();
		return leaf?.view.getViewType() === 'graph' ? leaf as CustomLeaf : null;
	}

	findGraphLeaf(): CustomLeaf | undefined {
		const activeLeaf = this.getActiveLeaf();
		if (activeLeaf) return activeLeaf;

		let graphLeaves = this.app.workspace.getLeavesOfType('graph');
		if (graphLeaves.length != 1) {
			if (graphLeaves.length < 1) {
				new Notice('No graph view open');
			} else {
				new Notice('More than one graph view open, please choose an active one');
			}
			return;
		}
		return graphLeaves[0] as CustomLeaf;
	}

	getActiveWorkspaceName() {
		if (!this.settings.enableWorkspaces) {
			return null;
		}
		const workspaces = (this.app as any).internalPlugins.getPluginById('workspaces') as Workspaces;

		return workspaces?.instance.activeWorkspace;
	}

	getGraphData(): GraphData {
		const workspaceName = this.getActiveWorkspaceName();
		if (
			workspaceName &&
			Object.prototype.hasOwnProperty.call(this.settings.workspacesGraphData, workspaceName)
		) {
			return this.settings.workspacesGraphData[workspaceName];
		}
		return {
			nodePositions: this.settings.nodePositions,
			options: this.settings.globalOptions
		};
	}

	saveGraphData() {
		let graphLeaf = this.findGraphLeaf();
		if (!graphLeaf) return;

		if (this.isCustomLinkedView(graphLeaf)) {
			new Notice('Cannot save from a custom linked view — use the main graph instead');
			return;
		}

		// disable workspaces wName = null
		const wName = this.getActiveWorkspaceName();
		const nodes = graphLeaf.view.renderer.nodes.map((node) => {
			return {
				id: node.id,
				x: node.x,
				y: node.y
			};
		});

		const options = !this.settings.enableSaveOptions ? {} : graphLeaf.view.dataEngine.getOptions();

		if (wName) {
			this.settings.workspacesGraphData[wName] = {
				options,
				nodePositions: nodes
			};
			return;
		}

		this.settings.nodePositions = nodes;
		this.settings.globalOptions = options;

		if (this.settings.showSaveNotification) {
			new Notice('Graph data saved successfully!');
		}
	}

	restoreGraphData(saved: GraphData, graphLeaf?: CustomLeaf, keepFixed = false) {
		if (graphLeaf === undefined) {
			graphLeaf = this.findGraphLeaf();
		}
		if (!graphLeaf) return;

		// set nodes
		const nodePositions = Array.isArray(saved?.nodePositions) ? saved.nodePositions : [];
		if (!nodePositions.length) return;
		nodePositions.forEach((node) => {
			if (!node || typeof node.id !== 'string') return;
			if (typeof node.x !== 'number' || typeof node.y !== 'number') return;
			graphLeaf!.view.renderer.worker.postMessage({
				forceNode: node,
			});
		});

		// Obsidian's graph worker ignores forceNode updates after the simulation has
		// cooled down unless it is explicitly woken. A very small alpha is enough
		// to render the fixed coordinates without starting a fresh layout run.
		graphLeaf.view.renderer.worker.postMessage({
			run: true,
			alpha: 0.002,
			alphaTarget: 0,
		});

		// A newly-created graph worker can still be running at full alpha. Keep the
		// restored nodes fixed until that native simulation has cooled (about five
		// seconds), then release all nodes that were not deliberately pinned.
		// Custom linked views keep nodes fixed so relative layout is preserved.
		if (keepFixed || this.isCustomLinkedView(graphLeaf)) {
			return;
		}

		setTimeout(() => {
			void this.releaseRestoredNodes(graphLeaf, nodePositions);
		}, 7000);
	}

	private async releaseRestoredNodes(graphLeaf: CustomLeaf, nodePositions: NodePosition[]) {
		for (let i = 0; i < nodePositions.length; i++) {
			const node = nodePositions[i];

			if (!graphLeaf) return;

			if (!this.pinManager.isPinned(node.id)) {
				graphLeaf.view.renderer.worker.postMessage({
					forceNode: {
						id: node.id,
						x: null,
						y: null
					}
				});
			}
		}

		if (this.settings.timesShowedRestoredNotification < 5 ) {
			new Notice('Automatically restored node positions');
			this.settings.timesShowedRestoredNotification++;
			await this.plugin.saveSettings();
		}
	}

	/** Build undirected adjacency from Obsidian's resolved (+ optional unresolved) links. */
	private buildLinkAdjacency(includeUnresolved: boolean): Map<string, Set<string>> {
		const adj = new Map<string, Set<string>>();

		const addEdge = (a: string, b: string) => {
			if (!adj.has(a)) adj.set(a, new Set());
			if (!adj.has(b)) adj.set(b, new Set());
			adj.get(a)!.add(b);
			adj.get(b)!.add(a);
		};

		for (const [src, targets] of Object.entries(this.app.metadataCache.resolvedLinks)) {
			for (const tgt of Object.keys(targets as Record<string, number>)) {
				addEdge(src, tgt);
			}
		}

		if (includeUnresolved) {
			const unresolved = (this.app.metadataCache as any).unresolvedLinks as
				| Record<string, Record<string, number>>
				| undefined;
			if (unresolved) {
				for (const [src, targets] of Object.entries(unresolved)) {
					for (const tgt of Object.keys(targets)) {
						addEdge(src, tgt);
					}
				}
			}
		}

		return adj;
	}

	/**
	 * Structural toggles from graph options (attachments / existing files).
	 * Search queries are intentionally NOT re-applied here: membership for custom
	 * views is driven by the link neighborhood + path allow-list.
	 */
	private passesStructuralGraphFilter(id: string, options: any): boolean {
		if (id === '') return false;

		const hideUnresolved = options?.hideUnresolved !== false;
		const showAttachments = !!options?.showAttachments;
		const file = this.app.vault.getAbstractFileByPath(id);

		if (!file) {
			return !hideUnresolved;
		}
		if (file instanceof TFile && file.extension !== 'md' && !showAttachments) {
			return false;
		}
		return true;
	}

	/**
	 * Collect note paths within `depth` hops of origin (undirected: outlinks + backlinks).
	 * When `allowedIds` is set, only walk through those nodes so the result stays a
	 * connected neighborhood (avoids isolated notes whose path went through a hidden hop).
	 */
	collectLinkedNodeIds(
		originId: string,
		depth: number,
		allowedIds?: Set<string>,
		options?: any
	): string[] {
		const includeUnresolved = options?.hideUnresolved === false;
		const adj = this.buildLinkAdjacency(includeUnresolved);

		const canVisit = (id: string) => {
			if (allowedIds && id !== originId && !allowedIds.has(id)) return false;
			if (options && id !== originId && !this.passesStructuralGraphFilter(id, options)) {
				return false;
			}
			return true;
		};

		const visited = new Set<string>([originId]);
		let frontier = [originId];

		for (let d = 0; d < depth; d++) {
			const next: string[] = [];
			for (const node of frontier) {
				const neighbors = adj.get(node);
				if (!neighbors) continue;
				for (const neighbor of neighbors) {
					if (visited.has(neighbor) || !canVisit(neighbor)) continue;
					visited.add(neighbor);
					next.push(neighbor);
				}
			}
			frontier = next;
			if (frontier.length === 0) break;
		}

		return [...visited];
	}

	/**
	 * Guarantee every direct (depth-1) neighbor that passes structural filters is
	 * included — even when it was missing from the saved/live layout snapshot.
	 * Layout visibility alone is too stale: notes linked after the last save (or
	 * not rendered when positions were captured) would otherwise vanish from the
	 * local overlay while still appearing on the full public graph.
	 */
	private ensureDirectNeighbors(
		originId: string,
		nodeIds: string[],
		options: any
	): string[] {
		const includeUnresolved = options?.hideUnresolved === false;
		const adj = this.buildLinkAdjacency(includeUnresolved);
		const neighbors = adj.get(originId);
		if (!neighbors?.size) return nodeIds;

		const set = new Set(nodeIds);
		for (const neighbor of neighbors) {
			if (this.passesStructuralGraphFilter(neighbor, options)) {
				set.add(neighbor);
			}
		}
		if (!set.has(originId)) set.add(originId);
		return [...set];
	}

	/**
	 * Assign coordinates to linked nodes that have no saved position, placing them
	 * on a ring around the origin so restore/fit still works.
	 */
	private ensurePositionsForNodeIds(
		originId: string,
		nodeIds: string[],
		existing: NodePosition[]
	): NodePosition[] {
		const byId = new Map(existing.map((n) => [n.id, n]));
		const origin = byId.get(originId);
		const ox = origin?.x ?? 0;
		const oy = origin?.y ?? 0;

		const knownOffsets: number[] = [];
		for (const n of existing) {
			if (n.id === originId) continue;
			const dx = n.x - ox;
			const dy = n.y - oy;
			const dist = Math.hypot(dx, dy);
			if (dist > 1) knownOffsets.push(dist);
		}
		knownOffsets.sort((a, b) => a - b);
		const radius =
			knownOffsets.length > 0
				? knownOffsets[Math.floor(knownOffsets.length * 0.5)]
				: 120;

		const missing = nodeIds.filter((id) => !byId.has(id));
		if (missing.length === 0) {
			return nodeIds
				.map((id) => byId.get(id))
				.filter((n): n is NodePosition => !!n);
		}

		// Spread new nodes evenly; offset so they don't stack on an existing neighbor at angle 0
		const angleOffset = 0.35;
		missing.forEach((id, i) => {
			const angle = angleOffset + (2 * Math.PI * i) / missing.length;
			byId.set(id, {
				id,
				x: ox + Math.cos(angle) * radius,
				y: oy + Math.sin(angle) * radius,
			});
		});

		if (!byId.has(originId)) {
			byId.set(originId, { id: originId, x: ox, y: oy });
		}

		return nodeIds
			.map((id) => byId.get(id))
			.filter((n): n is NodePosition => !!n);
	}

	private buildPathSearchQuery(nodeIds: string[]): string {
		return nodeIds
			.map((id) => `path:"${id.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`)
			.join(' OR ');
	}

	/** Visible node ids currently rendered in a live graph leaf. */
	private visibleIdsFromLeaf(sourceLeaf: CustomLeaf): Set<string> {
		return new Set(sourceLeaf.view.renderer.nodes.map((n) => n.id));
	}

	/** Visible node ids from a saved layout (bookmark / global GraphData). */
	private visibleIdsFromGraphData(source: GraphData): Set<string> {
		return new Set((source.nodePositions ?? []).map((n) => n.id));
	}

	private snapshotNodePositions(sourceLeaf: CustomLeaf, nodeIds: string[]): NodePosition[] {
		const lookup = sourceLeaf.view.renderer.nodeLookup;
		const positions: NodePosition[] = [];

		for (const id of nodeIds) {
			const node = lookup?.[id] ?? sourceLeaf.view.renderer.nodes.find((n) => n.id === id);
			if (node && typeof node.x === 'number' && typeof node.y === 'number') {
				positions.push({ id: node.id, x: node.x, y: node.y });
			}
		}

		return positions;
	}

	private pickPositionsFromGraphData(source: GraphData, nodeIds: string[]): NodePosition[] {
		const byId = new Map((source.nodePositions ?? []).map((n) => [n.id, n]));
		const positions: NodePosition[] = [];
		for (const id of nodeIds) {
			const node = byId.get(id);
			if (node && typeof node.x === 'number' && typeof node.y === 'number') {
				positions.push({ id: node.id, x: node.x, y: node.y });
			}
		}
		return positions;
	}

	/**
	 * Prefer the visible DOM size (overlay body / view-content). The host graph leaf
	 * is often `display:none`, so view.onResize() would report 0×0.
	 * Do NOT touch interactiveEl.width/height — that resets the hit canvas and kills interaction.
	 */
	private syncRendererSizeFromDom(leaf: CustomLeaf): { width: number; height: number } {
		const renderer = leaf.view.renderer as any;
		const candidates: (HTMLElement | null | undefined)[] = [
			renderer?.containerEl,
			leaf.view.containerEl?.querySelector?.('.view-content') as HTMLElement | null,
			leaf.view.containerEl,
		];

		let width = 0;
		let height = 0;
		for (const el of candidates) {
			if (!el || typeof el.getBoundingClientRect !== 'function') continue;
			const rect = el.getBoundingClientRect();
			if (rect.width >= 40 && rect.height >= 40) {
				width = rect.width;
				height = rect.height;
				break;
			}
		}

		if (width < 40 || height < 40) {
			width = Math.max(width, renderer.width || 0, 360);
			height = Math.max(height, renderer.height || 0, 240);
		}

		renderer.width = width;
		renderer.height = height;

		// Let Obsidian/Pixi sync buffers from the CSS-sized container (safe path)
		try {
			renderer.onResize?.();
		} catch {
			// ignore
		}

		return {
			width: renderer.width || width,
			height: renderer.height || height,
		};
	}

	/** Prefer live worker coordinates after restore; fall back to saved layout. */
	private resolveLivePositions(
		leaf: CustomLeaf,
		nodePositions: NodePosition[],
		originId: string
	): { origin: NodePosition; positions: NodePosition[] } | null {
		const renderer = leaf.view.renderer;
		if (!renderer) return null;

		const positions: NodePosition[] = [];
		for (const saved of nodePositions) {
			const live =
				renderer.nodeLookup?.[saved.id] ??
				renderer.nodes.find((n) => n.id === saved.id);
			if (live && typeof live.x === 'number' && typeof live.y === 'number') {
				positions.push({ id: saved.id, x: live.x, y: live.y });
			} else {
				positions.push(saved);
			}
		}

		const liveOrigin =
			renderer.nodeLookup?.[originId] ??
			renderer.nodes.find((n) => n.id === originId);
		let origin: NodePosition | undefined;
		if (liveOrigin && typeof liveOrigin.x === 'number' && typeof liveOrigin.y === 'number') {
			origin = { id: originId, x: liveOrigin.x, y: liveOrigin.y };
			if (!positions.some((p) => p.id === originId)) {
				positions.push(origin);
			}
		} else {
			origin = positions.find((n) => n.id === originId);
		}

		if (!origin || !positions.length) return null;
		return { origin, positions };
	}

	/**
	 * Extent used for zoom: bias toward the dense neighborhood (85th percentile)
	 * so a single far outlier does not collapse the view, while still respecting
	 * at least ~55% of the true max so most nodes stay on-screen.
	 */
	private computeSpreadExtents(
		positions: NodePosition[],
		origin: NodePosition
	): { maxDx: number; maxDy: number } {
		const dxs: number[] = [];
		const dys: number[] = [];
		for (const n of positions) {
			if (n.id === origin.id) continue;
			dxs.push(Math.abs(n.x - origin.x));
			dys.push(Math.abs(n.y - origin.y));
		}
		if (!dxs.length) return { maxDx: 0, maxDy: 0 };

		const pct = (arr: number[], p: number) => {
			const sorted = [...arr].sort((a, b) => a - b);
			const i = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
			return sorted[i];
		};

		const hardMaxDx = pct(dxs, 1);
		const hardMaxDy = pct(dys, 1);
		return {
			maxDx: Math.max(pct(dxs, 0.85), hardMaxDx * 0.55),
			maxDy: Math.max(pct(dys, 0.85), hardMaxDy * 0.55),
		};
	}

	/**
	 * Center on the origin note and zoom to spread the subgraph across the panel.
	 * Uses live coordinates after forceNode restore.
	 */
	private fitViewToOrigin(leaf: CustomLeaf, nodePositions: NodePosition[], originId: string) {
		if (!nodePositions.length || !leaf.view.renderer) return;

		const renderer = leaf.view.renderer;
		const { width, height } = this.syncRendererSizeFromDom(leaf);
		const resolved = this.resolveLivePositions(leaf, nodePositions, originId);
		if (!resolved) return;

		const { origin, positions } = resolved;
		const { maxDx, maxDy } = this.computeSpreadExtents(positions, origin);

		// Tight margins so the mini-overlay is filled rather than letterboxed
		const padX = Math.max(10, width * 0.03);
		const padY = Math.max(10, height * 0.03);
		const availW = Math.max(1, width / 2 - padX);
		const availH = Math.max(1, height / 2 - padY);

		/** Zoom past bare fit so neighbors sit farther apart on screen */
		const SPREAD_BOOST = 1.4;
		/** Comfortable zoom when only the origin (or nearly collocated nodes) is present */
		const SOLO_SCALE = 2.2;

		let scale = SOLO_SCALE;
		if (maxDx > 0 || maxDy > 0) {
			const scaleX = maxDx > 0 ? availW / maxDx : Number.POSITIVE_INFINITY;
			const scaleY = maxDy > 0 ? availH / maxDy : Number.POSITIVE_INFINITY;
			scale = Math.min(scaleX, scaleY) * SPREAD_BOOST;
			scale = Math.max(0.08, Math.min(scale, 8));
		}

		// Snap zoom immediately so setPan is not fighting scale interpolation / zoomCenter
		if (typeof renderer.setScale === 'function') {
			renderer.setScale(scale);
		}
		renderer.scale = scale;
		if (typeof (renderer as any).targetScale === 'number') {
			(renderer as any).targetScale = scale;
		}
		(renderer as any).zoomCenterX = width / 2;
		(renderer as any).zoomCenterY = height / 2;
		(renderer as any).panvX = 0;
		(renderer as any).panvY = 0;

		renderer.setPan(
			width / 2 - origin.x * scale,
			height / 2 - origin.y * scale
		);
		renderer.changed();
		renderer.queueRender?.();
	}

	private waitForRenderer(leaf: CustomLeaf, attempts = 0): Promise<boolean> {
		return new Promise((resolve) => {
			if (leaf.view?.renderer?.worker) {
				resolve(true);
				return;
			}
			if (attempts > 50) {
				resolve(false);
				return;
			}
			setTimeout(() => {
				this.waitForRenderer(leaf, attempts + 1).then(resolve);
			}, 100);
		});
	}

	/**
	 * Center/zoom on the origin note only after forceNode positions are live in the renderer.
	 */
	private fitCustomViewAfterRestore(leaf: CustomLeaf, nodePositions: NodePosition[], originId: string) {
		const originSaved = nodePositions.find((n) => n.id === originId);
		let attempts = 0;

		const runFit = () => {
			if (!leaf?.view?.renderer) return;
			attempts++;

			const live =
				leaf.view.renderer.nodeLookup?.[originId] ??
				leaf.view.renderer.nodes.find((n) => n.id === originId);

			const originReady = !!live && typeof live.x === 'number';
			const placed =
				originReady &&
				(!originSaved ||
					(Math.abs(live!.x - originSaved.x) < 2 && Math.abs(live!.y - originSaved.y) < 2));

			if ((placed || attempts >= 15) && originReady) {
				this.fitViewToOrigin(leaf, nodePositions, originId);
				// One follow-up after layout/paint settles
				setTimeout(() => this.fitViewToOrigin(leaf, nodePositions, originId), 150);
				return;
			}

			setTimeout(runFit, 100);
		};

		setTimeout(runFit, 250);
	}

	/** Snapshot currently rendered node coordinates (physics layout or restored). */
	private snapshotLiveNodePositions(leaf: CustomLeaf): NodePosition[] {
		const nodes = leaf.view?.renderer?.nodes ?? [];
		const positions: NodePosition[] = [];
		for (const node of nodes) {
			if (typeof node.x === 'number' && typeof node.y === 'number') {
				positions.push({ id: node.id, x: node.x, y: node.y });
			}
		}
		return positions;
	}

	/**
	 * Center/zoom on the origin using live coordinates while the native
	 * force simulation is still free to move nodes.
	 */
	private fitCustomViewLive(leaf: CustomLeaf, originId: string) {
		let attempts = 0;

		const runFit = () => {
			if (!leaf?.view?.renderer) return;
			attempts++;

			const live =
				leaf.view.renderer.nodeLookup?.[originId] ??
				leaf.view.renderer.nodes.find((n) => n.id === originId);
			const originReady = !!live && typeof live.x === 'number';

			if (originReady || attempts >= 15) {
				const positions = this.snapshotLiveNodePositions(leaf);
				if (positions.length) {
					this.fitViewToOrigin(leaf, positions, originId);
					// Follow the layout as forces spread the neighborhood
					setTimeout(() => {
						const later = this.snapshotLiveNodePositions(leaf);
						if (later.length) this.fitViewToOrigin(leaf, later, originId);
					}, 800);
				}
				return;
			}

			setTimeout(runFit, 100);
		};

		setTimeout(runFit, 250);
	}

	private applyCustomViewLayout(
		leaf: CustomLeaf,
		saved: GraphData,
		originId: string,
		preserveRelativeLayout: boolean
	) {
		if (preserveRelativeLayout) {
			this.restoreGraphData(saved, leaf, true);
			this.fitCustomViewAfterRestore(leaf, saved.nodePositions, originId);
			return;
		}

		// Normal graph: leave nodes unfixed so Obsidian's forces run.
		// Wake the worker in case the newly created engine already cooled.
		try {
			leaf.view.renderer.worker.postMessage({
				run: true,
				alpha: 1,
				alphaTarget: 0,
			});
		} catch {
			// ignore
		}
		this.fitCustomViewLive(leaf, originId);
	}

	private awaitCustomViewReady(
		leaf: CustomLeaf,
		saved: GraphData,
		originId: string,
		preserveRelativeLayout: boolean,
		nodeCount = 0,
		iterations = 0,
		totalIterations = 0
	) {
		if (!leaf?.view?.renderer) return;
		if (totalIterations > 30) {
			// Apply what we can even if the count never fully stabilized
			this.applyCustomViewLayout(leaf, saved, originId, preserveRelativeLayout);
			this.protectGlobalGraphOptions(saved.options);
			return;
		}

		const currentNodeCount = leaf.view.renderer.nodes.length;
		if (currentNodeCount === nodeCount && currentNodeCount > 0) {
			if (iterations >= 3) {
				this.applyCustomViewLayout(leaf, saved, originId, preserveRelativeLayout);
				// Zoom/pan must not leak into graph.json either
				this.protectGlobalGraphOptions(saved.options);
			} else {
				setTimeout(() => {
					this.awaitCustomViewReady(
						leaf,
						saved,
						originId,
						preserveRelativeLayout,
						currentNodeCount,
						iterations + 1,
						totalIterations + 1
					);
				}, 200);
			}
		} else {
			setTimeout(() => {
				this.awaitCustomViewReady(
					leaf,
					saved,
					originId,
					preserveRelativeLayout,
					currentNodeCount,
					0,
					totalIterations + 1
				);
			}, 200);
		}
	}

	/** Human-readable node label for tab titles (basename without .md when possible). */
	private getNodeDisplayName(originId: string): string | null {
		const file = this.app.vault.getAbstractFileByPath(originId);
		if (file instanceof TFile) {
			return file.basename;
		}
		const basename = originId.split('/').pop() ?? originId;
		if (!basename) return null;
		return basename.endsWith('.md') ? basename.slice(0, -3) : basename;
	}

	/** Rename the leaf tab to "Graph {node}" when a display name is available. */
	private setCustomLinkedViewTabTitle(leaf: CustomLeaf, originId: string) {
		const name = this.getNodeDisplayName(originId);
		if (!name) return;

		const title = `Graph ${name}`;
		const view = leaf.view as any;
		view.getDisplayText = () => title;

		const leafAny = leaf as any;
		if (typeof leafAny.updateHeader === 'function') {
			leafAny.updateHeader();
		}
		leafAny.tabHeaderInnerTitleEl?.setText?.(title);
		view.titleEl?.setText?.(title);
	}

	/**
	 * Build filtered options + positions for a custom linked view from saved/live GraphData.
	 * Search is an exact path allow-list only (no source folder/query AND) so Obsidian
	 * cannot pull in extra notes that then appear isolated.
	 * Direct neighbors missing from the layout snapshot are still included and placed.
	 */
	private buildCustomLinkedViewPayload(
		originId: string,
		depth: number,
		source: GraphData,
		nodeIds: string[]
	): { sourceOptions: any; search: string; nodePositions: NodePosition[] } | null {
		const sourceOptions = this.cloneOptions(source.options || {});
		const expandedIds = this.ensureDirectNeighbors(originId, nodeIds, sourceOptions);

		if (expandedIds.length === 0) {
			new Notice('No linked notes found for this node');
			return null;
		}

		const fromSource = this.pickPositionsFromGraphData(
			{ options: sourceOptions, nodePositions: source.nodePositions ?? [] },
			expandedIds
		);
		const nodePositions = this.ensurePositionsForNodeIds(originId, expandedIds, fromSource);
		const search = this.buildPathSearchQuery(expandedIds);
		return { sourceOptions, search, nodePositions };
	}

	/**
	 * Apply custom linked-view options/positions on an already-created graph leaf.
	 */
	async applyCustomLinkedView(
		leaf: CustomLeaf,
		originId: string,
		sourceOptions: any,
		search: string,
		nodePositions: NodePosition[],
		opts?: { setTabTitle?: boolean; preserveRelativeLayout?: boolean }
	): Promise<boolean> {
		const customLeaf = leaf as CustomLinkedLeaf;
		const ready = await this.waitForRenderer(leaf);
		if (!ready || !leaf.view?.renderer) {
			delete customLeaf.customLinkedViewPending;
			this.releaseGlobalGraphOptionsProtection();
			new Notice('Failed to open custom linked view');
			return false;
		}

		leaf.view.renderer.customLinkedView = true;
		leaf.view.renderer.autoRestored = true;
		delete customLeaf.customLinkedViewPending;

		if (opts?.setTabTitle !== false) {
			this.setCustomLinkedViewTabTitle(leaf, originId);
		}

		this.pinManager.patchWorker(leaf);

		this.setCustomViewOptions(leaf, {
			...sourceOptions,
			search,
			showTags: sourceOptions.showTags,
			showAttachments: sourceOptions.showAttachments,
			hideUnresolved: sourceOptions.hideUnresolved,
			// Path allow-list already defines membership; orphans would show stray matches
			showOrphans: false,
			'collapse-filter': false,
			// Slider min on Affichage → Seuil d'effacement du texte (−3 … 1)
			textFadeMultiplier: -3,
		}, sourceOptions);

		const preserveRelativeLayout = opts?.preserveRelativeLayout !== false;

		setTimeout(() => {
			this.awaitCustomViewReady(leaf, {
				options: sourceOptions,
				nodePositions,
			}, originId, preserveRelativeLayout);
		}, 600);

		return true;
	}

	/**
	 * Open a filtered global graph tab that keeps groups/colors and relative positions
	 * from the source graph for the origin note and its neighbors up to `depth`.
	 */
	async openCustomLinkedView(sourceLeaf: CustomLeaf, originId: string, depth: number) {
		const sourceOptions = this.cloneOptions(sourceLeaf.view.dataEngine.getOptions() || {});
		const visible = this.visibleIdsFromLeaf(sourceLeaf);
		// Layout nodes + every direct neighbor (even if not currently rendered)
		const allowed = new Set(
			this.ensureDirectNeighbors(originId, [...visible], sourceOptions)
		);
		const nodeIds = this.collectLinkedNodeIds(originId, depth, allowed, sourceOptions);
		const livePositions = this.snapshotNodePositions(sourceLeaf, nodeIds);
		const payload = this.buildCustomLinkedViewPayload(
			originId,
			depth,
			{ options: sourceOptions, nodePositions: livePositions },
			nodeIds
		);
		if (!payload) return;

		const leaf = this.app.workspace.getLeaf('tab') as CustomLinkedLeaf;
		leaf.customLinkedViewPending = true;

		await leaf.setViewState({ type: 'graph', active: true });

		await this.applyCustomLinkedView(
			leaf,
			originId,
			payload.sourceOptions,
			payload.search,
			payload.nodePositions,
			{ preserveRelativeLayout: true }
		);
	}

	/**
	 * From a markdown note: open a bottom-right overlay using the configured graph bookmark
	 * as source (filters, colors, distances). Relative positions from that bookmark are optional.
	 * `depthOverride` lets the overlay UI change depth without touching plugin settings.
	 * By default the overlay uses a normal force-directed layout.
	 */
	async openNoteCustomViewOverlay(
		originId: string,
		depthOverride?: 1 | 2 | 3,
		preserveRelativeLayout = false
	) {
		const title = (this.settings.customViewBookmarkTitle ?? '').trim();
		if (!title) {
			new Notice('Configure a graph bookmark in the plugin settings');
			return;
		}

		const bookmark = this.plugin.bookmarkManager.findGraphBookmarkByTitle(title);
		if (!bookmark) {
			new Notice(`Graph bookmark not found: "${title}"`);
			return;
		}

		const source = this.plugin.bookmarkManager.getSourceGraphDataByTitle(title);
		if (!source) {
			new Notice(`Graph bookmark not found: "${title}"`);
			return;
		}

		let useRelativeLayout = preserveRelativeLayout;
		if (useRelativeLayout && !(source.nodePositions?.length)) {
			new Notice(`No saved positions for "${title}" (bookmark or global graph). Save the graph first.`);
			useRelativeLayout = false;
		}

		const raw = depthOverride ?? this.settings.customViewDefaultDepth ?? 1;
		const depth: 1 | 2 | 3 = raw === 2 || raw === 3 ? raw : 1;
		const visible = this.visibleIdsFromGraphData(source);
		// Layout snapshot + every direct neighbor (linked after last save still appear).
		// Without a saved layout, walk the live graph with the bookmark's structural filters.
		const allowed = visible.size
			? new Set(this.ensureDirectNeighbors(originId, [...visible], source.options))
			: undefined;
		const nodeIds = this.collectLinkedNodeIds(originId, depth, allowed, source.options);
		const payload = this.buildCustomLinkedViewPayload(originId, depth, source, nodeIds);
		if (!payload) return;

		await openCustomViewOverlay(
			this.plugin,
			originId,
			depth,
			async (leaf) => {
				await this.applyCustomLinkedView(
					leaf,
					originId,
					payload.sourceOptions,
					payload.search,
					payload.nodePositions,
					{ setTabTitle: false, preserveRelativeLayout: useRelativeLayout }
				);
			},
			useRelativeLayout
		);
	}

	freedWorkspacesData() {
		if (!this.settings.enableWorkspaces) {
			return;
		}
		const workspaces = (this.app as any).internalPlugins.getPluginById('workspaces') as Workspaces;
		const workspacesNames = Object.keys(workspaces?.instance.workspaces || {});
		if (!workspacesNames) {
			return;
		}
		const saveNames = Object.keys(this.settings.workspacesGraphData);
		saveNames.forEach(name => {
			if (workspacesNames.includes(name)) {
				return;
			}

			delete this.settings.workspacesGraphData[name];
		});
		this.plugin.saveSettings();
	}

	runGraphSimulation() {
		let graphLeaf = this.findGraphLeaf();
		if (!graphLeaf) return;
		graphLeaf.view.renderer.worker.postMessage({
			run: true,
			alpha: 1,
			alphaTarget: 1
		});
	}

	stopGraphSimulation() {
		let graphLeaf = this.findGraphLeaf();
		if (!graphLeaf) return;
		graphLeaf.view.renderer.worker.postMessage({
			run: true,
			alpha: 0,
			alphaTarget: 0
		});
	}

	awaitRenderLoaded(activeLeaf: CustomLeaf) {
		this.awaitRenderLoadedWithData(activeLeaf, this.getGraphData(), false);
	}

	/** Wait for the graph to finish loading, then restore the given layout (global or bookmark). */
	awaitRenderLoadedWithData(activeLeaf: CustomLeaf, saved: GraphData, forceRestore = false) {
		window.requestAnimationFrame(() => {
			if (activeLeaf.view.containerEl.querySelector('.mod-search-setting')?.classList?.contains('is-loading')) {
				this.awaitRenderLoadedWithData(activeLeaf, saved, forceRestore);
				return;
			}
			this.restoreOnceNodeCountStable(activeLeaf, saved, forceRestore, 0, 0, 0);
		});
	}

	async restoreOnceNodeCountStable(
		leaf: CustomLeaf,
		saved: GraphData,
		forceRestore: boolean,
		nodeCount: number,
		iterations: number,
		totalIterations: number
	) {
		if (!leaf || !leaf.view || !leaf.view.renderer) {
			return;
		}
		// Custom linked views manage their own restore path
		if (this.isCustomLinkedView(leaf)) {
			return;
		}
		// If we took too long, bail, we don't want to have this go forever
		if (totalIterations > 20) {
			return;
		}

		// Bookmark restores always run; global restore respects the setting
		if (!forceRestore && !this.settings.automaticallyRestoreNodePositions) {
			return;
		}

		const currentNodeCount = leaf.view.renderer.nodes.length;

		if (currentNodeCount === nodeCount) {
			if (iterations >= 3) {
				this.restoreGraphData(saved, leaf);
			} else {
				setTimeout(() => {
					this.restoreOnceNodeCountStable(leaf, saved, forceRestore, currentNodeCount, iterations + 1, totalIterations + 1);
				}, 200);
			}
		} else {
			setTimeout(() => {
				this.restoreOnceNodeCountStable(leaf, saved, forceRestore, currentNodeCount, 0, totalIterations + 1);
			}, 200);
		}
	}

	startAutoSave() {
		// avoid overlapping
		this.stopAutoSave();

		const minutes = Math.min(60, Math.max(1, this.settings.autoSaveIntervalMinutes || 5));
		this.autoSaveInterval = window.setInterval(() => {
			void this.autoSaveTick();
		}, minutes * 60000);
	}

	private async autoSaveTick() {
		this.saveGraphData();
		await this.plugin.saveSettings();
	}

	stopAutoSave() {
		if (this.autoSaveInterval !== null) {
			window.clearInterval(this.autoSaveInterval);
			this.autoSaveInterval = null;
		}
	}

	// O(n)
	// Updates ALL node ids when a folder/file is renamed, preventing their position from being lost.
	// This might be taxing for bigger graphs but it's the only solution I can think of.
	handleRename(file: TAbstractFile, oldPath: string) {
		let changed = false;

		// {
		//       "id": "Home/Books/Clean Code.md",
		//       "x": 399.21533203125,
		//       "y": 650.1447143554688
		//     },
		const updateNodeIds = (nodes: any[]) => {
			nodes.forEach(node => {
				if (node.id === oldPath) { // Exact match
					node.id = file.path;
					changed = true;
				}
				else if (node.id.startsWith(oldPath + '/')) { // Prefix
					node.id = file.path + node.id.substring(oldPath.length);
					changed = true;
				}
			});
		};

		// Update global
		if (this.settings.nodePositions) {
			updateNodeIds(this.settings.nodePositions);
		}

		// Update workspaces.
		if (this.settings.workspacesGraphData) {
			Object.values(this.settings.workspacesGraphData).forEach(data => {
				if (data.nodePositions) {
					updateNodeIds(data.nodePositions);
				}
			});
		}

		if (this.plugin.bookmarkManager.handleRename(file.path, oldPath)) changed = true;

		//"pinnedNodes": [
		//     "Home/Languages/Languages.md",
		//     "create a link.md",
		//     "Home/Languages/Chinese/HSK1/Presenting myself.md",
		//     "Home/Languages/Chinese/HSK1/HSK1.md",
		//     "Home/Languages/Chinese/Chinese.md"
		//   ],
		if (this.pinManager.handleRename(file.path, oldPath)) changed = true;

		if (changed) {
			this.plugin.saveSettings();
		}
	}
}
