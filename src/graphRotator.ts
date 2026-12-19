import { Notice } from 'obsidian';
import { CustomLeaf } from './types';
import { PinManager } from './pinManager';

const UNLOCK_DELAY_MS = 500;

/**
 * Rotate all rendered nodes around their centroid by `degrees` (clockwise positive).
 * Uses the same forceNode / wake-worker path as position restore.
 */
export function rotateGraph(leaf: CustomLeaf, degrees: number, pinManager: PinManager) {
	const renderer = leaf.view?.renderer;
	if (!renderer?.nodes?.length || !renderer.worker) {
		new Notice('Graph not ready');
		return;
	}

	if (degrees === 0) return;

	const nodes = renderer.nodes;
	let sumX = 0;
	let sumY = 0;
	for (const node of nodes) {
		sumX += node.x;
		sumY += node.y;
	}
	const cx = sumX / nodes.length;
	const cy = sumY / nodes.length;

	const rad = (degrees * Math.PI) / 180;
	const cos = Math.cos(rad);
	const sin = Math.sin(rad);

	const rotated = nodes.map((node) => {
		const dx = node.x - cx;
		const dy = node.y - cy;
		return {
			id: node.id,
			x: cx + dx * cos - dy * sin,
			y: cy + dx * sin + dy * cos,
		};
	});

	for (const node of rotated) {
		renderer.worker.postMessage({ forceNode: node });
	}

	renderer.worker.postMessage({
		run: true,
		alpha: 0.002,
		alphaTarget: 0,
	});

	window.setTimeout(() => {
		for (const node of rotated) {
			if (pinManager.isPinned(node.id)) continue;
			renderer.worker.postMessage({
				forceNode: { id: node.id, x: null, y: null },
			});
		}
	}, UNLOCK_DELAY_MS);
}
