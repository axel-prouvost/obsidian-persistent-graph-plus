import { setIcon } from 'obsidian';
import { CustomLeaf } from './types';
import { GraphManager } from './graphManager';
import PersistentGraphPlugin from './main';
import { openFindNodeModal } from './findNodeModal';
import { rotateGraph } from './graphRotator';

const ROTATE_STEP_DEG = 15;

export function addGraphButtons(leaf: CustomLeaf, graphManager: GraphManager, plugin: PersistentGraphPlugin) {
	const container = leaf.view.containerEl;
	const viewActions = container.querySelector('.view-actions');
	if (viewActions && !viewActions.querySelector('.persistent-graph-save-btn')) {
		const createBtn = (icon: string, label: string, onClick: () => void, className: string) => {
			const btn = document.createElement('div');
			btn.className = `clickable-icon view-action ${className}`;
			btn.setAttribute('aria-label', label);
			setIcon(btn, icon);
			btn.addEventListener('click', onClick);
			return btn;
		};

		const findBtn = createBtn('search', 'Find node in graph', () =>
			openFindNodeModal(plugin.app, leaf, plugin.nodeFinder), 'persistent-graph-find-btn');
		const restoreBtn = createBtn('rotate-ccw', 'Restore graph positions', () =>
			graphManager.restoreGraphData(graphManager.getGraphData()), 'persistent-graph-restore-btn');
		const saveBtn = createBtn('save', 'Save graph positions', async () =>
			{ graphManager.saveGraphData(); await plugin.saveSettings(); }, 'persistent-graph-save-btn');

		viewActions.prepend(saveBtn, restoreBtn, findBtn);
	}

	addGraphRotateControl(leaf, graphManager);
}

export function addGraphRotateControl(leaf: CustomLeaf, graphManager: GraphManager) {
	const controlsEl = leaf.view?.dataEngine?.controlsEl;
	if (!controlsEl || controlsEl.querySelector('.persistent-graph-rotate-section')) return;

	const section = document.createElement('div');
	section.className = 'tree-item graph-control-section persistent-graph-rotate-section';

	const header = section.createDiv({ cls: 'tree-item-self' });
	header.createDiv({ cls: 'tree-item-inner' }).createEl('header', {
		cls: 'graph-control-section-header',
		text: 'Rotate',
	});

	const body = section.createDiv({ cls: 'tree-item-children persistent-graph-rotate-body' });

	const row = body.createDiv({ cls: 'persistent-graph-rotate-row' });

	const state = { lastAngle: 0 };

	const updateSliderProgress = () => {
		const min = Number(slider.min) || 0;
		const max = Number(slider.max) || 100;
		const value = Number(slider.value) || 0;
		const percent = max === min ? 0 : ((value - min) / (max - min)) * 100;
		slider.style.setProperty('--persistent-graph-rotate-pct', `${percent}%`);
	};

	const setAngleUI = (angle: number) => {
		const normalized = ((angle % 360) + 360) % 360;
		state.lastAngle = normalized;
		slider.value = String(Math.round(normalized));
		valueLabel.setText(`${Math.round(normalized)}°`);
		updateSliderProgress();
	};

	const rotateBy = (degrees: number) => {
		rotateGraph(leaf, degrees, graphManager.pinManager);
		setAngleUI(state.lastAngle + degrees);
	};

	const ccwBtn = row.createEl('button', {
		cls: 'clickable-icon persistent-graph-rotate-ccw',
		attr: { 'aria-label': `Rotate ${ROTATE_STEP_DEG}° counter-clockwise`, type: 'button' },
	});
	setIcon(ccwBtn, 'rotate-ccw');
	ccwBtn.addEventListener('click', () => rotateBy(-ROTATE_STEP_DEG));

	const slider = row.createEl('input', {
		cls: 'persistent-graph-rotate-slider',
		attr: {
			type: 'range',
			min: '0',
			max: '360',
			step: '1',
			value: '0',
			'aria-label': 'Rotate graph',
		},
	});

	const cwBtn = row.createEl('button', {
		cls: 'clickable-icon persistent-graph-rotate-cw',
		attr: { 'aria-label': `Rotate ${ROTATE_STEP_DEG}° clockwise`, type: 'button' },
	});
	setIcon(cwBtn, 'rotate-cw');
	cwBtn.addEventListener('click', () => rotateBy(ROTATE_STEP_DEG));

	const valueLabel = body.createDiv({ cls: 'persistent-graph-rotate-value', text: '0°' });

	slider.addEventListener('input', () => {
		const angle = Number(slider.value) || 0;
		const delta = angle - state.lastAngle;
		// Shortest path for wrapping around 0/360
		let shortest = ((delta + 540) % 360) - 180;
		if (shortest === -180 && delta > 0) shortest = 180;
		if (shortest !== 0) {
			rotateGraph(leaf, shortest, graphManager.pinManager);
		}
		setAngleUI(angle);
	});

	updateSliderProgress();
	controlsEl.appendChild(section);
}

export function removeGraphButtons(leaf: CustomLeaf, graphManager: GraphManager, plugin: PersistentGraphPlugin){
	const container = leaf.view.containerEl;
	const findBtn = container.querySelector('.persistent-graph-find-btn');
	const saveBtn = container.querySelector('.persistent-graph-save-btn');
	const restoreBtn = container.querySelector('.persistent-graph-restore-btn');
	findBtn?.remove();
	saveBtn?.remove();
	restoreBtn?.remove();

	const rotateSection = leaf.view?.dataEngine?.controlsEl?.querySelector('.persistent-graph-rotate-section');
	rotateSection?.remove();
}
