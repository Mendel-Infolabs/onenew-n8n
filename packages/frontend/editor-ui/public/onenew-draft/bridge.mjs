import { mapLegacyConnectionsToCanvasConnections } from './n8n-canvas.mjs';

const channel = 'onenew.n8n.draft.v1';
const nodeTypes = new Map([
	['n8n-nodes-base.manualTrigger', 1], ['n8n-nodes-base.noOp', 1],
	['n8n-nodes-base.set', 3.4], ['n8n-nodes-base.splitOut', 1], ['n8n-nodes-base.limit', 1],
]);
export const coordinateLimit = 1_000_000;
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const label = (value) => typeof value === 'string' && value.trim() !== '' && value.length <= 256;
const coordinate = (value) => Number.isFinite(value) && Math.abs(value) <= coordinateLimit;

export function parseScope(hash) {
	const query = new URLSearchParams(hash.replace(/^#/, ''));
	const scope = {};
	for (const key of ['workspaceSlug', 'flowId', 'session']) {
		const value = query.get(key);
		if (query.getAll(key).length !== 1 || !label(value)) return null;
		scope[key] = value;
	}
	if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(scope.session)) return null;
	return scope;
}

export function projectDraft(workflow) {
	if (!record(workflow) || workflow.active !== false || !Array.isArray(workflow.nodes) ||
		workflow.nodes.length < 1 || workflow.nodes.length > 100 || !record(workflow.connections) ||
		new TextEncoder().encode(JSON.stringify(workflow)).length > 65536) throw new Error('INVALID_DRAFT');

	const ids = new Set(), names = new Set();
	const nodes = workflow.nodes.map((node) => {
		if (!record(node) || !label(node.id) || !label(node.name) || ids.has(node.id) || names.has(node.name) ||
			!nodeTypes.has(node.type) || nodeTypes.get(node.type) !== node.typeVersion || Object.hasOwn(node, 'credentials') ||
			!Array.isArray(node.position) || node.position.length !== 2 || !node.position.every(coordinate)) throw new Error('INVALID_NODE');
		ids.add(node.id);
		names.add(node.name);
		return { id: node.id, name: node.name, type: node.type, position: { x: node.position[0], y: node.position[1] } };
	});
	for (const [from, ports] of Object.entries(workflow.connections)) {
		if (!names.has(from) || !record(ports) || Object.keys(ports).some((key) => key !== 'main') ||
			!Array.isArray(ports.main) || !ports.main.every((targets) => Array.isArray(targets) &&
				targets.every((to) => record(to) && to.type === 'main' && to.index === 0 && names.has(to.node)))) throw new Error('INVALID_CONNECTION');
	}
	return { nodes, edges: mapLegacyConnectionsToCanvasConnections(workflow.connections, nodes) };
}

export function startBridge(frame, render, showError) {
	const scope = parseScope(frame.location.hash);
	const origin = frame.location.origin;
	const parent = frame.parent;
	if (!scope || parent === frame || !/^https?:\/\//.test(origin)) {
		showError();
		return;
	}

	// Only the verified parent's first load may transfer the private session port.
	// WebKit may report another WindowProxy for later user-initiated window messages.
	const scoped = data => record(data) && data.channel === channel &&
		Object.keys(scope).every(key => data[key] === scope[key]);
	function receive(event) {
		const data = event.data;
		if (event.source !== parent || event.origin !== origin || !scoped(data) ||
			data.type !== 'load' || event.ports?.length !== 1 || typeof data.readOnly !== 'boolean') return;

		frame.removeEventListener('message', receive);
		const [port] = event.ports;
		const send = (type, values = {}) => port.postMessage({ channel, ...scope, type, ...values });
		try {
			const { nodes, edges } = projectDraft(data.workflow);
			const ids = new Set(nodes.map(node => node.id));
			let readOnly = data.readOnly;
			const apply = () => {
				if (!readOnly) send('layout', {
					positions: nodes.map(({ id, position: { x, y } }) => ({ id, position: [x, y] })),
				});
			};
			const choose = id => { if (ids.has(id)) send('selection', { nodeId: id }); };
			const select = render(nodes, edges, apply, choose, readOnly);
			port.onmessage = ({ data: command }) => {
				if (!scoped(command)) return;
				if (command.type === 'select' && ids.has(command.nodeId)) select?.(command.nodeId);
				if (command.type === 'mode' && typeof command.readOnly === 'boolean') {
					readOnly = command.readOnly;
					select?.setReadOnly?.(readOnly);
				}
			};
			frame.addEventListener('pagehide', () => port.close(), { once: true });
			send('loaded');
		} catch {
			showError();
			send('error', { code: 'INVALID_DRAFT' });
			port.close();
		}
	}
	frame.addEventListener('message', receive);
	parent.postMessage({ channel, ...scope, type: 'ready' }, origin);
}
