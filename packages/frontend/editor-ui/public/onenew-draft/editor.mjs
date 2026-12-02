import { coordinateLimit, startBridge } from './bridge.mjs';
import { previewEdgePath } from './n8n-canvas.mjs';

const canvas = document.getElementById('canvas');
const status = document.getElementById('status');
const fit = document.getElementById('fit');
const apply = document.getElementById('apply');
const ns = 'http://www.w3.org/2000/svg';
const typeLabels = { manualTrigger: 'Manual Trigger', noOp: 'No Operation', set: 'Edit Fields', splitOut: 'Split Out', limit: 'Limit' };

function svg(tag, attributes = {}, text) {
	const element = document.createElementNS(ns, tag);
	for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
	if (text !== undefined) element.textContent = text;
	return element;
}

function render(nodes, edges, returnLayout) {
	const nodeElements = new Map();
	const edgeElements = edges.map(() => svg('path'));
	document.getElementById('edges').append(...edgeElements);
	const baseline = nodes.map(({ position }) => ({ ...position }));
	let drag;

	function draw() {
		for (const node of nodes) {
			nodeElements.get(node.id).setAttribute('transform', 'translate(' + node.position.x + ' ' + node.position.y + ')');
		}
		edges.forEach((edge, index) => edgeElements[index].setAttribute('d', previewEdgePath(nodes, edge)));
		apply.disabled = nodes.every(({ position }, i) => position.x === baseline[i].x && position.y === baseline[i].y);
	}
	function fitGraph() {
		const xs = nodes.map((node) => node.position.x);
		const ys = nodes.map((node) => node.position.y);
		const xmin = Math.min(...xs), ymin = Math.min(...ys);
		canvas.setAttribute('viewBox', [xmin - 95, ymin - 80, Math.max(...xs) - xmin + 190, Math.max(...ys) - ymin + 160].join(' '));
	}
	function point(event) {
		return new DOMPoint(event.clientX, event.clientY).matrixTransform(canvas.getScreenCTM().inverse());
	}
	function move(node, x, y) {
		const bounded = (v) => Math.max(-coordinateLimit, Math.min(coordinateLimit, Math.round(v)));
		node.position = { x: bounded(x), y: bounded(y) };
		draw();
	}
	for (const node of nodes) {
		const type = typeLabels[node.type.slice('n8n-nodes-base.'.length)];
		const element = svg('g', { tabindex: '0', role: 'group', 'aria-label': node.name + ', ' + type + '. Use arrow keys to move.' });
		const name = [...node.name];
		element.append(svg('title', {}, node.name + ' — ' + type), svg('rect', { x: -48, y: -38, width: 96, height: 50, rx: 8 }),
			svg('text', { x: 0, y: -16, 'text-anchor': 'middle' }, name.length > 11 ? name.slice(0, 10).join('') + '…' : node.name),
			svg('text', { x: 0, y: 0, class: 'type', 'text-anchor': 'middle' }, type));
		element.addEventListener('keydown', (event) => {
			const deltas = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
			const delta = deltas[event.key];
			if (!delta) return;
			event.preventDefault();
			const step = event.shiftKey ? 1 : 16;
			move(node, node.position.x + delta[0] * step, node.position.y + delta[1] * step);
		});
		element.addEventListener('pointerdown', (event) => {
			if (event.button !== 0 || drag) return;
			element.focus();
			element.setPointerCapture(event.pointerId);
			drag = { pointerId: event.pointerId, node, position: { ...node.position }, start: point(event) };
		});
		nodeElements.set(node.id, element);
		document.getElementById('nodes').append(element);
	}
	canvas.addEventListener('pointermove', (event) => {
		if (event.pointerId !== drag?.pointerId) return;
		const p = point(event);
		move(drag.node, drag.position.x + p.x - drag.start.x, drag.position.y + p.y - drag.start.y);
	});
	canvas.addEventListener('pointerup', (event) => { if (event.pointerId === drag?.pointerId) drag = undefined; });
	canvas.addEventListener('pointercancel', (event) => {
		if (event.pointerId !== drag?.pointerId) return;
		move(drag.node, drag.position.x, drag.position.y);
		drag = undefined;
	});
	fitGraph();
	draw();
	fit.disabled = false;
	fit.addEventListener('click', fitGraph);
	apply.addEventListener('click', returnLayout);
	status.textContent = 'Drag a node or use its arrow keys to adjust the draft.';
}

startBridge(window, render, () => { status.textContent = 'Open a supported inactive draft from OneNew.'; });
