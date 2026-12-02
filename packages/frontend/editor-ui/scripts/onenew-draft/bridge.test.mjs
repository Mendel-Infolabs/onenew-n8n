import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { MessageChannel } from 'node:worker_threads';
import { parseScope, projectDraft, startBridge } from '../../public/onenew-draft/bridge.mjs';
import { previewEdgePath } from '../../public/onenew-draft/n8n-canvas.mjs';

const scope = { workspaceSlug: 'team', flowId: 'flow-1', session: randomUUID() };
const workflow = {
	active: false, name: 'Review', settings: {},
	nodes: [
		{ id: 'a', name: 'Start', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, parameters: {}, position: [0, 0] },
		{ id: 'b', name: 'Review', type: 'n8n-nodes-base.noOp', typeVersion: 1, parameters: {}, position: [220, 40] },
	],
	connections: { Start: { main: [[{ node: 'Review', type: 'main', index: 0 }]] } },
};
function harness() {
	const messages = [];
	const origin = 'https://one.example';
	const parent = { postMessage: (msg, target) => { assert.equal(target, origin); messages.push(msg); } };
	const listeners = new Map();
	const frame = { parent, location: { origin, hash: '#' + new URLSearchParams(scope) },
		addEventListener: (type, handler) => listeners.set(type, handler),
		removeEventListener: (type) => listeners.delete(type) };
	const load = { ...scope, channel: 'onenew.n8n.draft.v1', type: 'load', workflow, readOnly: false };
	const { port1, port2 } = new MessageChannel();
	const emit = (data = load, source = parent, sourceOrigin = origin, ports = [port2]) =>
		listeners.get('message')?.({ data, source, origin: sourceOrigin, ports });
	return { messages, frame, load, emit, parent, origin, privatePort: port1,
		close() { port1.close(); port2.close(); } };
}
test('uses upstream n8n handles and edge geometry', () => {
	const { nodes, edges } = projectDraft(workflow);
	assert.equal(edges[0].id, '[a/outputs/main/0][b/inputs/main/0]');
	assert.equal(previewEdgePath(nodes, edges[0]), 'M 48 -13 C 97.6 -13, 122.4 27, 172 27');
});
test('only the verified parent transfers a port; window layout and duplicate loads cannot mutate the canvas', async t => {
	const h = harness();
	t.after(h.close);
	let canvas;
	startBridge(h.frame, (nodes, edges, apply) => { canvas = { nodes, edges, apply }; }, assert.fail);
	h.emit(h.load, {});
	h.emit(h.load, h.parent, 'https://elsewhere.example');
	h.emit(h.load, h.parent, h.origin, []);
	for (const key of ['workspaceSlug', 'flowId', 'session', 'channel', 'type']) h.emit({ ...h.load, [key]: 'different' });
	assert.equal(canvas, undefined);
	const loaded = once(h.privatePort, 'message');
	h.emit();
	assert.equal((await loaded)[0].type, 'loaded');
	h.emit();
	canvas.nodes[1].position.x += 16;
	const response = once(h.privatePort, 'message');
	canvas.apply();
	assert.deepEqual((await response)[0], { channel: h.load.channel, ...scope, type: 'layout',
		positions: [{ id: 'a', position: [0, 0] }, { id: 'b', position: [236, 40] }] });
	assert.deepEqual(h.messages.map(m => m.type), ['ready']);
	assert.equal(workflow.nodes[1].position[0], 220);
});

test('read-only selection and approval use the private scoped port; window input is ignored', async t => {
	const h = harness();
	t.after(h.close);
	const selected = [], modes = [], received = [];
	h.privatePort.on('message', value => received.push(value.type));
	let choose, apply, onMode;
	startBridge(h.frame, (_nodes, _edges, applyLayout, onSelect, readOnly) => {
		assert.equal(readOnly, true);
		choose = onSelect; apply = applyLayout;
		return Object.assign(id => selected.push(id), { setReadOnly: value => { modes.push(value); onMode?.(); } });
	}, assert.fail);
	const loaded = once(h.privatePort, 'message');
	h.emit({ ...h.load, readOnly: true });
	await loaded;
	const command = { channel: h.load.channel, ...scope, type: 'select', nodeId: 'b' };
	h.emit(command);
	h.privatePort.postMessage({ ...command, nodeId: 'missing' });
	h.privatePort.postMessage({ ...command, flowId: 'other' });
	h.privatePort.postMessage(command);
	h.privatePort.postMessage({ ...command, type: 'mode', readOnly: 'unlocked' });
	apply();
	choose('missing');
	const selection = once(h.privatePort, 'message');
	choose('a');
	assert.equal((await selection)[0].nodeId, 'a');
	const changed = new Promise(resolve => onMode = resolve);
	h.privatePort.postMessage({ ...command, type: 'mode', readOnly: false });
	await changed;
	assert.deepEqual(selected, ['b']);
	assert.deepEqual(modes, [false]);
	const layout = once(h.privatePort, 'message');
	apply();
	assert.equal((await layout)[0].type, 'layout');
	assert.deepEqual(received, ['loaded', 'selection', 'layout']);
});
test('rejects active, unsupported, ambiguous and excessive data', async t => {
	for (const mutate of [
		(w) => { w.active = true; },
		(w) => { w.nodes[0].type = 'n8n-nodes-base.code'; },
		(w) => { w.nodes[0].credentials = {}; },
		(w) => { w.nodes[1].id = w.nodes[0].id; },
		(w) => { w.nodes[1].name = w.nodes[0].name; },
		(w) => { w.nodes[0].position[0] = Infinity; },
		(w) => { w.connections.Start.main[0][0].node = 'Missing'; },
		(w) => { w.name = 'X'.repeat(65537); },
	]) {
		const copy = structuredClone(workflow);
		mutate(copy);
		assert.throws(() => projectDraft(copy));
	}
	const { frame, emit, load, privatePort, close } = harness();
	t.after(close);
	let error = false;
	startBridge(frame, assert.fail, () => { error = true; });
	const response = once(privatePort, 'message');
	emit({ ...load, workflow: { ...workflow, active: true } });
	assert.equal(error, true);
	assert.equal((await response)[0].code, 'INVALID_DRAFT');
});
test('requires a single fresh session and real parent', t => {
	const { frame, messages, close } = harness();
	t.after(close);
	assert.equal(parseScope(frame.location.hash + '&flowId=duplicate'), null);
	assert.equal(parseScope('#workspaceSlug=a&flowId=b&session=c'), null);
	frame.parent = frame;
	let blocked = false;
	startBridge(frame, assert.fail, () => { blocked = true; });
	assert.equal(blocked, true);
	assert.deepEqual(messages, []);
});
