import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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
	const load = { ...scope, channel: 'onenew.n8n.draft.v1', type: 'load', workflow };
	const emit = (data = load, source = parent, sourceOrigin = origin) =>
		listeners.get('message')?.({ data, source, origin: sourceOrigin });
	return { messages, frame, load, emit, parent };
}
test('uses upstream n8n handles and edge geometry', () => {
	const { nodes, edges } = projectDraft(workflow);
	assert.equal(edges[0].id, '[a/outputs/main/0][b/inputs/main/0]');
	assert.equal(previewEdgePath(nodes, edges[0]), 'M 48 -13 C 97.6 -13, 122.4 27, 172 27');
});
test('requires the scoped parent, accepts one inactive load, and returns only an explicit layout', () => {
	const { frame, emit, load, messages, parent } = harness();
	let canvas;
	startBridge(frame, (nodes, edges, send) => { canvas = { nodes, edges, send }; }, assert.fail);
	emit(load, {});
	emit(load, parent, 'https://elsewhere.example');
	for (const key of ['workspaceSlug', 'flowId', 'session', 'channel', 'type']) emit({ ...load, [key]: 'different' });
	assert.deepEqual(messages.map((m) => m.type), ['ready']);
	emit();
	emit();
	assert.deepEqual(messages.map((m) => m.type), ['ready', 'loaded']);
	canvas.nodes[1].position.x += 16;
	canvas.send();
	assert.deepEqual(messages[2], { channel: load.channel, ...scope, type: 'layout',
		positions: [{ id: 'a', position: [0, 0] }, { id: 'b', position: [236, 40] }] });
	assert.equal(workflow.nodes[1].position[0], 220);
});
test('rejects active, unsupported, ambiguous and excessive data', () => {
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
	const { frame, emit, load, messages } = harness();
	let error = false;
	startBridge(frame, assert.fail, () => { error = true; });
	emit({ ...load, workflow: { ...workflow, active: true } });
	assert.equal(error, true);
	assert.equal(messages.at(-1).code, 'INVALID_DRAFT');
});
test('requires a single fresh session and real parent', () => {
	const { frame, messages } = harness();
	assert.equal(parseScope(frame.location.hash + '&flowId=duplicate'), null);
	assert.equal(parseScope('#workspaceSlug=a&flowId=b&session=c'), null);
	frame.parent = frame;
	let blocked = false;
	startBridge(frame, assert.fail, () => { blocked = true; });
	assert.equal(blocked, true);
	assert.deepEqual(messages, []);
});
