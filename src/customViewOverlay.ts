import { MarkdownView, Notice, setIcon, WorkspaceLeaf } from 'obsidian';
import PersistentGraphPlugin from './main';
import { CustomLeaf, CustomLinkedLeaf } from './types';

const OVERLAY_CLASS = 'persistent-graph-note-overlay';
const SOURCE_LEAF_CLASS = 'persistent-graph-overlay-source-leaf';
const MIN_OVERLAY_SIZE = 180;
const OVERLAY_MARGIN = 12;

interface OverlayState {
	hostEl: HTMLElement;
	panelEl: HTMLElement;
	graphLeaf: WorkspaceLeaf;
	markdownLeaf: WorkspaceLeaf;
	originId: string;
	depth: 1 | 2 | 3;
	/** When true, freeze nodes at the source graph's relative positions */
	preserveRelativeLayout: boolean;
	workspaceLeafEl: HTMLElement | null;
	tabHeaderEl: HTMLElement | null;
	cleanupInteract?: () => void;
}

/** One overlay per markdown leaf — switching tabs keeps each note's view */
const overlaysByMarkdownLeaf = new Map<WorkspaceLeaf, OverlayState>();

function findMarkdownLeafForPath(plugin: PersistentGraphPlugin, originId: string): WorkspaceLeaf | null {
	// Prefer the active note tab when it matches (multi-tab safe)
	const active = plugin.app.workspace.getActiveViewOfType(MarkdownView);
	if (active?.file?.path === originId) {
		return active.leaf;
	}

	const leaves = plugin.app.workspace.getLeavesOfType('markdown');
	for (const leaf of leaves) {
		const view = leaf.view as MarkdownView;
		if (view?.file?.path === originId) {
			return leaf;
		}
	}
	return null;
}

function ensureRelativeHost(containerEl: HTMLElement): HTMLElement {
	const host =
		(containerEl.querySelector('.view-content') as HTMLElement | null) ?? containerEl;
	host.classList.add('persistent-graph-note-overlay-host');
	return host;
}

/**
 * Create a graph leaf that stays in the workspace (needed for the worker)
 * but is visually hidden so only the reparented overlay content shows.
 */
async function createHiddenGraphLeaf(plugin: PersistentGraphPlugin): Promise<CustomLinkedLeaf> {
	const leaf = (plugin.app.workspace.getRightLeaf(true) ??
		plugin.app.workspace.getLeaf('tab')) as CustomLinkedLeaf;

	leaf.customLinkedViewPending = true;
	await leaf.setViewState({ type: 'graph', active: false });

	const workspaceLeafEl =
		(leaf.view.containerEl.closest('.workspace-leaf') as HTMLElement | null) ??
		leaf.view.containerEl;
	workspaceLeafEl.classList.add(SOURCE_LEAF_CLASS);
	const tabHeaderEl = (leaf as any).tabHeaderEl as HTMLElement | undefined;
	tabHeaderEl?.classList?.add?.(SOURCE_LEAF_CLASS);

	return leaf;
}

/**
 * Grow/shrink the graph framebuffer with the overlay body.
 * Obsidian leaves fixed px sizes on containers after the first layout; those must be
 * cleared or the canvas stays at the original size (black borders).
 * Prefer renderer.onResize() — do not rewrite interactiveEl.width/height attributes.
 */
function syncOverlayGraphSize(graphLeaf: WorkspaceLeaf, viewContent: HTMLElement) {
	try {
		const renderer = (graphLeaf as CustomLeaf).view?.renderer as any;
		if (!renderer) return;

		const measureEl = (viewContent.parentElement as HTMLElement | null) ?? viewContent;
		const rect = measureEl.getBoundingClientRect();
		const width = Math.round(rect.width);
		const height = Math.round(rect.height);
		if (width < 40 || height < 40) return;

		fillOverlayGraphElement(viewContent);

		const containers = [renderer.containerEl, renderer.interactiveEl].filter(
			(el): el is HTMLElement => !!el && typeof el.getBoundingClientRect === 'function'
		);
		for (const el of containers) {
			fillOverlayGraphElement(el);
		}

		for (const canvas of Array.from(viewContent.querySelectorAll('canvas'))) {
			fillOverlayGraphElement(canvas);
		}

		renderer.width = width;
		renderer.height = height;

		try {
			renderer.onResize?.();
		} catch {
			// ignore
		}

		// onResize may re-read a stale host; re-assert the visible size
		renderer.width = width;
		renderer.height = height;
		renderer.changed?.();
		renderer.queueRender?.();
	} catch {
		// ignore
	}
}

interface PanelGeometry {
	left: number;
	top: number;
	width: number;
	height: number;
}

/** Switch from CSS right/bottom anchoring to explicit left/top + width/height. */
function pinPanelGeometry(panel: HTMLElement, hostEl: HTMLElement) {
	const hostRect = hostEl.getBoundingClientRect();
	const panelRect = panel.getBoundingClientRect();
	const geo: PanelGeometry = {
		left: panelRect.left - hostRect.left,
		top: panelRect.top - hostRect.top,
		width: panelRect.width,
		height: panelRect.height,
	};
	applyPanelGeometry(panel, geo);
	return { ...geo, hostWidth: hostRect.width, hostHeight: hostRect.height };
}

function fillOverlayGraphElement(el: HTMLElement) {
	el.addClass('persistent-graph-fill');
	// Clear leftover inline pixel sizes from Obsidian so the fill class can apply.
	el.style.width = '';
	el.style.height = '';
}

function applyPanelGeometry(panel: HTMLElement, geo: PanelGeometry) {
	panel.addClass('is-placed');
	panel.style.left = `${geo.left}px`;
	panel.style.top = `${geo.top}px`;
	panel.style.width = `${geo.width}px`;
	panel.style.height = `${geo.height}px`;
}

function readPanelGeometry(panel: HTMLElement, hostEl: HTMLElement): PanelGeometry {
	const hostRect = hostEl.getBoundingClientRect();
	const panelRect = panel.getBoundingClientRect();
	return {
		left: panelRect.left - hostRect.left,
		top: panelRect.top - hostRect.top,
		width: panelRect.width,
		height: panelRect.height,
	};
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(Math.max(value, min), max);
}

type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

const RESIZE_DIRS: ResizeDir[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

/**
 * Resize from any edge or corner, keeping the opposite side(s) fixed
 * like a classic Obsidian workspace pane / window.
 */
function resizePanelFromHandle(
	start: PanelGeometry,
	dir: ResizeDir,
	dx: number,
	dy: number,
	hostWidth: number,
	hostHeight: number
): PanelGeometry {
	const minLeft = OVERLAY_MARGIN;
	const minTop = OVERLAY_MARGIN;
	const maxRight = Math.max(minLeft + MIN_OVERLAY_SIZE, hostWidth - OVERLAY_MARGIN);
	const maxBottom = Math.max(minTop + MIN_OVERLAY_SIZE, hostHeight - OVERLAY_MARGIN);

	let left = start.left;
	let top = start.top;
	let width = start.width;
	let height = start.height;
	const right = start.left + start.width;
	const bottom = start.top + start.height;

	const fromWest = dir === 'w' || dir === 'nw' || dir === 'sw';
	const fromEast = dir === 'e' || dir === 'ne' || dir === 'se';
	const fromNorth = dir === 'n' || dir === 'nw' || dir === 'ne';
	const fromSouth = dir === 's' || dir === 'sw' || dir === 'se';

	if (fromEast) {
		width = clamp(start.width + dx, MIN_OVERLAY_SIZE, Math.max(MIN_OVERLAY_SIZE, maxRight - start.left));
	}
	if (fromWest) {
		left = clamp(start.left + dx, minLeft, right - MIN_OVERLAY_SIZE);
		width = right - left;
	}
	if (fromSouth) {
		height = clamp(start.height + dy, MIN_OVERLAY_SIZE, Math.max(MIN_OVERLAY_SIZE, maxBottom - start.top));
	}
	if (fromNorth) {
		top = clamp(start.top + dy, minTop, bottom - MIN_OVERLAY_SIZE);
		height = bottom - top;
	}

	return { left, top, width, height };
}

function enablePanelInteract(
	panel: HTMLElement,
	hostEl: HTMLElement,
	header: HTMLElement,
	onSizeChange: () => void
): () => void {
	const resizeHandles = RESIZE_DIRS.map((dir) =>
		panel.createDiv({
			cls: `persistent-graph-note-overlay-resize persistent-graph-note-overlay-resize-${dir}`,
			attr: {
				'aria-label': 'Resize',
				role: 'separator',
				'aria-orientation': dir === 'e' || dir === 'w' ? 'vertical' : 'horizontal',
			},
		})
	);

	let active: 'drag' | 'resize' | null = null;
	let resizeDir: ResizeDir | null = null;
	let captureEl: HTMLElement | null = null;
	let startX = 0;
	let startY = 0;
	let startLeft = 0;
	let startTop = 0;
	let startWidth = 0;
	let startHeight = 0;
	let hostWidth = 0;
	let hostHeight = 0;
	let sizeRaf = 0;

	const scheduleSizeChange = () => {
		if (sizeRaf) return;
		sizeRaf = requestAnimationFrame(() => {
			sizeRaf = 0;
			onSizeChange();
		});
	};

	const onPointerMove = (e: PointerEvent) => {
		if (!active) return;
		e.preventDefault();

		const dx = e.clientX - startX;
		const dy = e.clientY - startY;

		if (active === 'drag') {
			const maxLeft = Math.max(OVERLAY_MARGIN, hostWidth - startWidth - OVERLAY_MARGIN);
			const maxTop = Math.max(OVERLAY_MARGIN, hostHeight - startHeight - OVERLAY_MARGIN);
			const left = clamp(startLeft + dx, OVERLAY_MARGIN, maxLeft);
			const top = clamp(startTop + dy, OVERLAY_MARGIN, maxTop);
			panel.style.left = `${left}px`;
			panel.style.top = `${top}px`;
			return;
		}

		if (!resizeDir) return;
		applyPanelGeometry(
			panel,
			resizePanelFromHandle(
				{ left: startLeft, top: startTop, width: startWidth, height: startHeight },
				resizeDir,
				dx,
				dy,
				hostWidth,
				hostHeight
			)
		);
		scheduleSizeChange();
	};

	const endInteract = (e: PointerEvent) => {
		if (!active) return;
		const mode = active;
		active = null;
		resizeDir = null;
		panel.classList.remove('is-dragging', 'is-resizing');
		delete panel.dataset.resizeDir;
		try {
			captureEl?.releasePointerCapture?.(e.pointerId);
		} catch {
			// ignore
		}
		captureEl = null;
		document.removeEventListener('pointermove', onPointerMove, true);
		document.removeEventListener('pointerup', endInteract, true);
		document.removeEventListener('pointercancel', endInteract, true);
		if (mode === 'resize') {
			if (sizeRaf) {
				cancelAnimationFrame(sizeRaf);
				sizeRaf = 0;
			}
			onSizeChange();
		}
	};

	const beginInteract = (mode: 'drag' | 'resize', e: PointerEvent, dir?: ResizeDir) => {
		if (e.button !== 0) return;
		e.preventDefault();
		e.stopPropagation();

		const geo = pinPanelGeometry(panel, hostEl);
		active = mode;
		resizeDir = dir ?? null;
		startX = e.clientX;
		startY = e.clientY;
		startLeft = geo.left;
		startTop = geo.top;
		startWidth = geo.width;
		startHeight = geo.height;
		hostWidth = geo.hostWidth;
		hostHeight = geo.hostHeight;

		panel.classList.add(mode === 'drag' ? 'is-dragging' : 'is-resizing');
		if (dir) {
			panel.dataset.resizeDir = dir;
		}
		captureEl = e.currentTarget as HTMLElement;
		captureEl.setPointerCapture?.(e.pointerId);
		// Capture phase: survive graph canvas / Obsidian handlers that stop bubbling
		document.addEventListener('pointermove', onPointerMove, true);
		document.addEventListener('pointerup', endInteract, true);
		document.addEventListener('pointercancel', endInteract, true);
	};

	const onHeaderPointerDown = (e: PointerEvent) => {
		const target = e.target as HTMLElement | null;
		if (target?.closest('button, .persistent-graph-note-overlay-resize')) return;
		beginInteract('drag', e);
	};

	const resizeListeners = resizeHandles.map((handle, index) => {
		const dir = RESIZE_DIRS[index];
		const fn = (e: PointerEvent) => beginInteract('resize', e, dir);
		handle.addEventListener('pointerdown', fn);
		return { handle, fn };
	});

	header.addEventListener('pointerdown', onHeaderPointerDown);

	return () => {
		active = null;
		resizeDir = null;
		if (sizeRaf) {
			cancelAnimationFrame(sizeRaf);
			sizeRaf = 0;
		}
		header.removeEventListener('pointerdown', onHeaderPointerDown);
		for (const { handle, fn } of resizeListeners) {
			handle.removeEventListener('pointerdown', fn);
			handle.remove();
		}
		document.removeEventListener('pointermove', onPointerMove, true);
		document.removeEventListener('pointerup', endInteract, true);
		document.removeEventListener('pointercancel', endInteract, true);
		delete panel.dataset.resizeDir;
		panel.classList.remove('is-dragging', 'is-resizing');
	};
}

function buildPanel(
	title: string,
	depth: 1 | 2 | 3,
	preserveRelativeLayout: boolean,
	onDepthChange: (depth: 1 | 2 | 3) => void,
	onLayoutToggle: () => void,
	onClose: () => void
): { panel: HTMLElement; body: HTMLElement; header: HTMLElement } {
	const panel = document.createElement('div');
	panel.className = OVERLAY_CLASS;
	panel.setAttribute('role', 'dialog');
	panel.setAttribute('aria-label', 'Custom view');

	const header = panel.createDiv({ cls: 'persistent-graph-note-overlay-header' });
	header.createDiv({
		cls: 'persistent-graph-note-overlay-title',
		text: title,
	});

	const controls = header.createDiv({ cls: 'persistent-graph-note-overlay-controls' });

	const depthGroup = controls.createDiv({
		cls: 'persistent-graph-note-overlay-depth',
		attr: { role: 'group', 'aria-label': 'Depth' },
	});
	for (const d of [1, 2, 3] as const) {
		const btn = depthGroup.createEl('button', {
			cls: 'persistent-graph-note-overlay-depth-btn' + (d === depth ? ' is-active' : ''),
			text: String(d),
			attr: {
				type: 'button',
				'aria-label': `Depth ${d}`,
				'aria-pressed': d === depth ? 'true' : 'false',
			},
		});
		btn.addEventListener('click', (e) => {
			e.preventDefault();
			e.stopPropagation();
			if (d !== depth) onDepthChange(d);
		});
	}

	const layoutLabel = preserveRelativeLayout
		? 'Reference graph positions (on)'
		: 'Reference graph positions';
	const layoutBtn = controls.createEl('button', {
		cls:
			'persistent-graph-note-overlay-layout-btn' +
			(preserveRelativeLayout ? ' is-active' : ''),
		attr: {
			type: 'button',
			'aria-label': layoutLabel,
			'aria-pressed': preserveRelativeLayout ? 'true' : 'false',
			title: layoutLabel,
		},
	});
	setIcon(layoutBtn, 'move');
	layoutBtn.addEventListener('click', (e) => {
		e.preventDefault();
		e.stopPropagation();
		onLayoutToggle();
	});

	const closeBtn = header.createEl('button', {
		cls: 'clickable-icon persistent-graph-note-overlay-close',
		attr: { type: 'button', 'aria-label': 'Close' },
	});
	setIcon(closeBtn, 'x');
	closeBtn.addEventListener('click', (e) => {
		e.preventDefault();
		e.stopPropagation();
		onClose();
	});

	const body = panel.createDiv({ cls: 'persistent-graph-note-overlay-body' });
	return { panel, body, header };
}

function destroyOverlayState(plugin: PersistentGraphPlugin, state: OverlayState) {
	const { panelEl, graphLeaf, hostEl, workspaceLeafEl, tabHeaderEl, markdownLeaf, cleanupInteract } =
		state;
	overlaysByMarkdownLeaf.delete(markdownLeaf);

	cleanupInteract?.();
	panelEl.remove();
	if (![...overlaysByMarkdownLeaf.values()].some((o) => o.hostEl === hostEl)) {
		hostEl.classList.remove('persistent-graph-note-overlay-host');
	}
	workspaceLeafEl?.classList.remove(SOURCE_LEAF_CLASS);
	tabHeaderEl?.classList.remove(SOURCE_LEAF_CLASS);

	try {
		graphLeaf.detach();
	} catch {
		// Leaf may already be gone
	}

	plugin.graphManager.releaseGlobalGraphOptionsProtection();
}

/** Close the overlay attached to a specific markdown leaf (or all if omitted). */
export function closeCustomViewOverlay(plugin: PersistentGraphPlugin, markdownLeaf?: WorkspaceLeaf) {
	if (markdownLeaf) {
		const state = overlaysByMarkdownLeaf.get(markdownLeaf);
		if (state) destroyOverlayState(plugin, state);
		return;
	}

	for (const state of [...overlaysByMarkdownLeaf.values()]) {
		destroyOverlayState(plugin, state);
	}
}

/**
 * Open (or replace on this note tab only) a bottom-right custom graph overlay.
 * Other note tabs keep their own overlays.
 */
export async function openCustomViewOverlay(
	plugin: PersistentGraphPlugin,
	originId: string,
	depth: 1 | 2 | 3,
	applyView: (leaf: CustomLeaf) => Promise<void>,
	preserveRelativeLayout = false
): Promise<void> {
	const markdownLeaf = findMarkdownLeafForPath(plugin, originId);
	if (!markdownLeaf) {
		new Notice('Open the note to show the custom view');
		return;
	}

	// Keep drag/resize placement when only depth (or content) is refreshed
	const previous = overlaysByMarkdownLeaf.get(markdownLeaf);
	const preservedGeometry =
		previous && previous.originId === originId
			? readPanelGeometry(previous.panelEl, previous.hostEl)
			: null;

	// Replace only this tab's overlay — leave other notes alone
	closeCustomViewOverlay(plugin, markdownLeaf);

	const hostEl = ensureRelativeHost(markdownLeaf.view.containerEl);
	const displayName =
		(markdownLeaf.view as MarkdownView).file?.basename ??
		originId.split('/').pop()?.replace(/\.md$/i, '') ??
		originId;

	const { panel, body, header } = buildPanel(
		`Graph ${displayName}`,
		depth,
		preserveRelativeLayout,
		(nextDepth) => {
			void plugin.graphManager.openNoteCustomViewOverlay(
				originId,
				nextDepth,
				preserveRelativeLayout
			);
		},
		() => {
			void plugin.graphManager.openNoteCustomViewOverlay(
				originId,
				depth,
				!preserveRelativeLayout
			);
		},
		() => closeCustomViewOverlay(plugin, markdownLeaf)
	);
	hostEl.appendChild(panel);
	if (preservedGeometry) {
		applyPanelGeometry(panel, preservedGeometry);
	}

	let graphLeaf: CustomLinkedLeaf;
	try {
		graphLeaf = await createHiddenGraphLeaf(plugin);
	} catch {
		panel.remove();
		if (!overlaysByMarkdownLeaf.size) {
			hostEl.classList.remove('persistent-graph-note-overlay-host');
		}
		new Notice('Failed to open custom linked view');
		return;
	}

	const workspaceLeafEl =
		(graphLeaf.view.containerEl.closest('.workspace-leaf') as HTMLElement | null) ??
		graphLeaf.view.containerEl;

	const viewContent = graphLeaf.view.containerEl.querySelector('.view-content') as HTMLElement | null;
	if (!viewContent) {
		panel.remove();
		if (!overlaysByMarkdownLeaf.size) {
			hostEl.classList.remove('persistent-graph-note-overlay-host');
		}
		workspaceLeafEl.classList.remove(SOURCE_LEAF_CLASS);
		try {
			graphLeaf.detach();
		} catch { /* ignore */ }
		new Notice('Failed to open custom linked view');
		return;
	}

	viewContent.classList.add('persistent-graph-note-overlay-graph');
	body.appendChild(viewContent);

	const cleanupInteract = enablePanelInteract(panel, hostEl, header, () => {
		syncOverlayGraphSize(graphLeaf, viewContent);
	});

	overlaysByMarkdownLeaf.set(markdownLeaf, {
		hostEl,
		panelEl: panel,
		graphLeaf,
		markdownLeaf,
		originId,
		depth,
		preserveRelativeLayout,
		workspaceLeafEl,
		tabHeaderEl: ((graphLeaf as any).tabHeaderEl as HTMLElement | undefined) ?? null,
		cleanupInteract,
	});

	await applyView(graphLeaf as CustomLeaf);

	// Do not call view.onResize(): the workspace leaf is display:none and reports 0×0.
	requestAnimationFrame(() => {
		syncOverlayGraphSize(graphLeaf, viewContent);
	});
}

/** Drop overlays whose markdown/graph leaf vanished, or whose note file changed in-tab */
export function syncCustomViewOverlayOnLayoutChange(plugin: PersistentGraphPlugin) {
	if (!overlaysByMarkdownLeaf.size) return;

	const mdLeaves = new Set(plugin.app.workspace.getLeavesOfType('markdown'));
	const graphLeaves = new Set(plugin.app.workspace.getLeavesOfType('graph'));

	for (const state of [...overlaysByMarkdownLeaf.values()]) {
		const { markdownLeaf, graphLeaf, originId } = state;

		if (!mdLeaves.has(markdownLeaf) || !graphLeaves.has(graphLeaf)) {
			destroyOverlayState(plugin, state);
			continue;
		}

		const view = markdownLeaf.view as MarkdownView;
		if (view?.file && view.file.path !== originId) {
			destroyOverlayState(plugin, state);
		}
	}
}
