import { WorkspaceLeaf } from "obsidian";

export interface NodePosition {
	id: string;
	x: number,
	y: number;
}

export interface GraphData {
	options: any;
	nodePositions: NodePosition[];
}

export interface GraphNode extends NodePosition {
	/** Empty string for markdown notes; also "tag" | "unresolved" | "attachment" */
	type?: string;
}

export interface GraphRenderer {
	idleFrames: number;
	/** Graph View requestAnimationFrame timer */
	renderTimer: number;
	nodes: GraphNode[];
	worker: Worker;
	autoRestored: boolean;
	/** True when this leaf is a filtered "Custom view" opened from another graph */
	customLinkedView?: boolean;
	nodeLookup: Record<string, GraphNode>;
	highlightNode: GraphNode | null;
	/** Must be null while forcing highlight, or the render loop clears it */
	mouseX: number | null;
	mouseY: number | null;
	panX: number;
	panY: number;
	scale: number;
	/** Destination zoom; assigning `scale` alone is overwritten by interpolation toward this */
	targetScale?: number;
	width: number;
	height: number;
	containerEl?: HTMLElement;
	interactiveEl?: HTMLCanvasElement;
	setPan(panX: number, panY: number): void;
	setScale?(scale: number): void;
	changed(): void;
	queueRender(): void;
}

export interface GraphLeaf {
	view: {
		renderer: GraphRenderer;
		dataEngine: {
			controlsEl: HTMLDivElement,
			getOptions(): any,
			setOptions(options: any): void
		}
	};
}

export type CustomLeaf = WorkspaceLeaf & GraphLeaf;

/** Set on a WorkspaceLeaf before its renderer exists, so auto-restore skips it */
export type CustomLinkedLeaf = CustomLeaf & {
	customLinkedViewPending?: boolean;
};

export interface WorkspacesInstance {
	activeWorkspace: string;
	workspaces: {
		[activeWorkspace: string]: any;
	};
}

export interface Workspaces {
	instance: WorkspacesInstance;
}

export interface GraphNodeSuggestion {
	id: string;
	displayName: string;
	pathHint: string;
}
