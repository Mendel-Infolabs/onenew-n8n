import { coordinateLimit, startBridge } from './bridge.mjs';
import { previewEdgePath } from './n8n-canvas.mjs';

const byId = id => document.getElementById(id);
const canvas = byId('canvas');
const apply = byId('apply');
const NS = 'http://www.w3.org/2000/svg';
const cardWidth = 178;
const cardHeight = 62;
const types = {
	manualTrigger: { label: 'Manual trigger', icon: 'M13 2L4 14h7l-1 8 10-13h-7z' },
	set: { label: 'Edit fields', icon: 'M8 3H6a2 2 0 0 0-2 2v4a3 3 0 0 1-2 3 3 3 0 0 1 2 3v4a2 2 0 0 0 2 2h2 M16 3h2a2 2 0 0 1 2 2v4a3 3 0 0 0 2 3 3 3 0 0 0-2 3v4a2 2 0 0 1-2 2h-2' },
	noOp: { label: 'No operation', icon: 'M3 12h16m-6-6 6 6-6 6' },
	splitOut: { label: 'Split items', icon: 'M5 12h4c4 0 3-7 8-7h3m-4-3 4 3-4 3 M9 12c4 0 3 7 8 7h3m-4-3 4 3-4 3' },
	limit: { label: 'Limit items', icon: 'M4 5h16M7 11h10M10 17h4' },
};

function svg(tag, attrs, text) {
	const element = document.createElementNS(NS, tag);
	for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
	if (text !== undefined) element.textContent = text;
	return element;
}

function nodeCard(node) {
	const type = node.type.slice('n8n-nodes-base.'.length);
	const { label, icon } = types[type];
	const group = svg('g', { class: 'node', tabindex: '0', role: 'button', 'data-type': type,
		'aria-label': node.name + ', ' + label + '. Use arrow keys to move.', 'aria-pressed': 'false' });
	const x = -cardWidth / 2;
	group.append(svg('title', {}, node.name + ' · ' + label),
		svg('rect', { class: 'ring', x: x - 3, y: -34, width: cardWidth + 6, height: cardHeight + 6, rx: 14 }),
		svg('rect', { class: 'card', x, y: -31, width: cardWidth, height: cardHeight, rx: 11 }),
		svg('rect', { class: 'icon-bg', x: x + 12, y: -16, width: 32, height: 32, rx: 8 }),
		svg('path', { class: 'icon-stroke', d: icon, transform: 'translate(' + (x + 19) + ' -9) scale(.75)' }));
	const name = svg('text', { class: 'node-name', x: x + 54, y: -2 }, node.name);
	group.append(name, svg('text', { class: 'node-type', x: x + 54, y: 15 }, label));
	if (type !== 'manualTrigger') group.append(svg('circle', { class: 'port', cx: x, cy: 0, r: 3.8 }));
	group.append(svg('circle', { class: 'port', cx: -x, cy: 0, r: 3.8 }));
	byId('nodes').append(group);
	// Measure with the actual font. The full name remains in the accessible name and tooltip.
	const chars = [...node.name];
	while (chars.length > 1 && name.getComputedTextLength() > cardWidth - 65) {
		chars.pop();
		name.textContent = chars.join('') + '…';
	}
	return group;
}

function render(nodes, edges, returnLayout, onSelect, initiallyReadOnly = false) {
	const baseline = nodes.map(node => ({ ...node.position }));
	const groups = new Map(nodes.map(node => [node.id, nodeCard(node)]));
	const paths = edges.map(() => svg('path', {}));
	byId('edges').append(...paths);
	let readOnly = initiallyReadOnly;
	let selected;
	let drag;
	let zoom = 1;
	let center = { x: 0, y: 0 };
	let userZoomed = false;

	function select(id, notify = false) {
		if (!groups.has(id) || selected === id) return;
		selected = id;
		for (const [key, group] of groups) {
			group.classList.toggle('is-selected', key === id);
			group.setAttribute('aria-pressed', String(key === id));
		}
		if (notify) onSelect?.(id);
	}
	function draw() {
		for (const node of nodes) groups.get(node.id).setAttribute('transform', 'translate(' + node.position.x + ' ' + node.position.y + ')');
		// The upstream preview geometry uses 96-unit cards with ports 13 units above center.
		// Map our card ports into that coordinate system before asking n8n for the curve.
		const positions = new Map(nodes.map(node => [node.id, node.position]));
		edges.forEach((edge, i) => {
			const source = positions.get(edge.source), target = positions.get(edge.target);
			const offset = cardWidth / 2 - 48;
			paths[i].setAttribute('d', previewEdgePath([
				{ id: edge.source, position: { x: source.x + offset, y: source.y + 13 } },
				{ id: edge.target, position: { x: target.x - offset, y: target.y + 13 } },
			], edge));
		});
		const dirty = nodes.some((node, i) => node.position.x !== baseline[i].x || node.position.y !== baseline[i].y);
		apply.disabled = readOnly || !dirty;
		byId('status').textContent = readOnly ? 'Review this proposal to edit its steps.' :
			dirty ? 'Layout changed. Apply it to the draft.' : 'Drag a step to move it. Arrow keys also work.';
	}
	function updateView() {
		if (!canvas.clientWidth || !canvas.clientHeight) return;
		const width = canvas.clientWidth / zoom;
		const height = canvas.clientHeight / zoom;
		canvas.setAttribute('viewBox', [center.x - width / 2, center.y - height / 2, width, height].join(' '));
		byId('scale').value = Math.round(zoom * 100) + '%';
		byId('out').disabled = zoom <= .04;
		byId('in').disabled = zoom >= 2;
	}
	function fit() {
		const xs = nodes.map(node => node.position.x);
		const ys = nodes.map(node => node.position.y);
		const xmin = Math.min(...xs), xmax = Math.max(...xs);
		const ymin = Math.min(...ys), ymax = Math.max(...ys);
		center = { x: (xmin + xmax) / 2, y: (ymin + ymax) / 2 };
		zoom = Math.max(.0001, Math.min(1.15, canvas.clientWidth / (xmax - xmin + cardWidth + 60),
			canvas.clientHeight / (ymax - ymin + cardHeight + 40)));
		userZoomed = false;
		updateView();
	}
	function shiftZoom(factor) {
		zoom = Math.max(.04, Math.min(2, zoom * factor));
		userZoomed = true;
		updateView();
	}
	function point(event) {
		return new DOMPoint(event.clientX, event.clientY).matrixTransform(canvas.getScreenCTM().inverse());
	}
	function move(node, x, y) {
		const clamp = v => Math.max(-coordinateLimit, Math.min(coordinateLimit, Math.round(v)));
		node.position = { x: clamp(x), y: clamp(y) };
		draw();
	}
	for (const node of nodes) {
		const group = groups.get(node.id);
		group.addEventListener('focus', () => select(node.id, true));
		group.addEventListener('keydown', event => {
			if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(node.id, true); return; }
			if (readOnly) return;
			const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
			if (!delta) return;
			event.preventDefault();
			const step = event.shiftKey ? 1 : 16;
			move(node, node.position.x + delta[0] * step, node.position.y + delta[1] * step);
		});
		group.addEventListener('pointerdown', event => {
			if (event.button !== 0 || drag) return;
			group.focus();
			select(node.id, true);
			if (readOnly) return;
			group.setPointerCapture(event.pointerId);
			drag = { pointerId: event.pointerId, node, position: { ...node.position }, start: point(event) };
		});
	}
	canvas.addEventListener('pointermove', event => {
		if (!drag || drag.pointerId !== event.pointerId || readOnly) return;
		const p = point(event);
		move(drag.node, drag.position.x + p.x - drag.start.x, drag.position.y + p.y - drag.start.y);
	});
	canvas.addEventListener('pointerup', event => { if (drag?.pointerId === event.pointerId) drag = undefined; });
	canvas.addEventListener('pointercancel', event => {
		if (drag?.pointerId !== event.pointerId) return;
		move(drag.node, drag.position.x, drag.position.y);
		drag = undefined;
	});
	byId('summary').textContent = nodes.length + (nodes.length === 1 ? ' step' : ' steps');
	byId('fit').disabled = false;
	byId('fit').addEventListener('click', fit);
	byId('in').addEventListener('click', () => shiftZoom(1.25));
	byId('out').addEventListener('click', () => shiftZoom(.8));
	apply.addEventListener('click', () => { if (!readOnly && !apply.disabled) returnLayout(); });
	const observer = new ResizeObserver(() => { if (userZoomed) updateView(); else fit(); });
	observer.observe(canvas);
	window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
	select.setReadOnly = value => {
		readOnly = Boolean(value);
		document.body.classList.toggle('readonly', readOnly);
		draw();
	};
	select(nodes[0].id);
	select.setReadOnly(readOnly);
	fit();
	return select;
}

startBridge(window, render, () => { byId('status').textContent = 'Open a supported inactive draft from OneNew.'; });
