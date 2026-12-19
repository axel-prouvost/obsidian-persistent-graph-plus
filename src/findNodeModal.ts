import { App, FuzzyMatch, FuzzySuggestModal, Notice } from 'obsidian';
import { CustomLeaf, GraphNodeSuggestion } from './types';
import { NodeFinder } from './nodeFinder';

function toSuggestion(id: string): GraphNodeSuggestion {
	const basename = id.split('/').pop() ?? id;
	const displayName = basename.endsWith('.md')
		? basename.slice(0, -3)
		: basename;
	return {
		id,
		displayName,
		pathHint: id,
	};
}

export class FindNodeModal extends FuzzySuggestModal<GraphNodeSuggestion> {
	constructor(
		app: App,
		private leaf: CustomLeaf,
		private nodeFinder: NodeFinder
	) {
		super(app);
		this.setPlaceholder('Find node in graph…');
	}

	getItems(): GraphNodeSuggestion[] {
		const nodes = this.leaf.view.renderer?.nodes ?? [];
		return nodes.map((node) => toSuggestion(node.id));
	}

	getItemText(item: GraphNodeSuggestion): string {
		return `${item.displayName} ${item.pathHint}`;
	}

	renderSuggestion(match: FuzzyMatch<GraphNodeSuggestion>, el: HTMLElement) {
		const suggestion = match.item;
		el.createDiv({ text: suggestion.displayName, cls: 'suggestion-title' });
		if (suggestion.pathHint !== suggestion.displayName) {
			el.createDiv({ text: suggestion.pathHint, cls: 'suggestion-note' });
		}
	}

	onChooseItem(item: GraphNodeSuggestion): void {
		if (!item?.id) {
			new Notice('No node selected');
			return;
		}
		this.nodeFinder.focusAndBlink(this.leaf, item.id);
	}
}

export function openFindNodeModal(
	app: App,
	leaf: CustomLeaf | undefined,
	nodeFinder: NodeFinder
) {
	if (!leaf?.view?.renderer) {
		new Notice('No graph view open');
		return;
	}
	new FindNodeModal(app, leaf, nodeFinder).open();
}
