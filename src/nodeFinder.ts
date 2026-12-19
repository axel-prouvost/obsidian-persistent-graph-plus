import { Notice } from 'obsidian';
import { CustomLeaf, GraphNode, GraphRenderer } from './types';

/** Duration of one on or off phase. Full blink cycle = 2 × this. */
const BLINK_HALF_PERIOD_MS = 1400;
/** Number of complete on→off cycles before the final hold. */
const BLINK_CYCLES = 3;
/** Final highlight hold (full half-period, not cut short). */
const FINAL_HOLD_MS = BLINK_HALF_PERIOD_MS;
/** Let the suggest modal close before highlighting. */
const START_DELAY_MS = 50;

export class NodeFinder {
	private stepTimeout: number | null = null;
	private cancelled = false;

	stopBlink(leaf?: CustomLeaf) {
		this.cancelled = true;
		if (this.stepTimeout !== null) {
			window.clearTimeout(this.stepTimeout);
			this.stepTimeout = null;
		}
		if (leaf?.view?.renderer) {
			this.clearHighlight(leaf.view.renderer);
		}
	}

	private clearHighlight(renderer: GraphRenderer) {
		renderer.highlightNode = null;
		this.requestRedraw(renderer);
	}

	/**
	 * Apply the same visual as a native pointer hover.
	 * Obsidian's render loop clears highlightNode when mouseX/mouseY are set
	 * but not over that node — nulling them keeps the highlight stable.
	 */
	private applyHover(renderer: GraphRenderer, node: GraphNode) {
		renderer.mouseX = null;
		renderer.mouseY = null;
		renderer.highlightNode = node;
		this.requestRedraw(renderer);
	}

	private requestRedraw(renderer: GraphRenderer) {
		if (typeof renderer.changed === 'function') {
			renderer.changed();
		} else if (typeof renderer.queueRender === 'function') {
			renderer.queueRender();
		}
	}

	private wait(ms: number): Promise<void> {
		return new Promise((resolve) => {
			this.stepTimeout = window.setTimeout(() => {
				this.stepTimeout = null;
				resolve();
			}, ms);
		});
	}

	async focusAndBlink(leaf: CustomLeaf, nodeId: string) {
		const renderer = leaf.view.renderer;
		if (!renderer) {
			new Notice('Graph renderer not ready');
			return;
		}

		const node: GraphNode | undefined =
			renderer.nodeLookup?.[nodeId] ??
			renderer.nodes.find((n) => n.id === nodeId);

		if (!node) {
			new Notice('Node not found in the current graph');
			return;
		}

		this.cancelled = false;
		if (this.stepTimeout !== null) {
			window.clearTimeout(this.stepTimeout);
			this.stepTimeout = null;
		}
		this.clearHighlight(renderer);

		// Defer so modal close / focus restore mouse events don't wipe the highlight
		await this.wait(START_DELAY_MS);
		if (this.cancelled) return;

		for (let i = 0; i < BLINK_CYCLES; i++) {
			this.applyHover(renderer, node);
			await this.wait(BLINK_HALF_PERIOD_MS);
			if (this.cancelled) return;

			this.clearHighlight(renderer);
			await this.wait(BLINK_HALF_PERIOD_MS);
			if (this.cancelled) return;
		}

		// Final complete highlight, then clear
		this.applyHover(renderer, node);
		await this.wait(FINAL_HOLD_MS);
		if (this.cancelled) return;

		this.clearHighlight(renderer);
	}
}
