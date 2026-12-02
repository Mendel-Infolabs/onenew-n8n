import { readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const canvas = read('src/features/workflows/canvas/canvas.utils.ts');
const preview = read('src/experiments/instanceAiWorkflowPreviewSuggestions/components/WorkflowPreviewCanvas.vue');

function extractFunction(source, name) {
	const start = new RegExp('^(?:export )?function ' + name + '\\(', 'm').exec(source);
	if (!start) throw new Error('Missing upstream function ' + name);
	const end = /^\}$/m.exec(source.slice(start.index));
	if (!end) throw new Error('Missing function end for ' + name);
	return source.slice(start.index, start.index + end.index + 1);
}

const geometry = ['NODE_HALF_WIDTH', 'EDGE_CURVE_OFFSET', 'NODE_LABEL_OFFSET'].map((name) => {
	const line = preview.match(new RegExp('^const ' + name + ' = \\d+;', 'm'));
	if (!line) throw new Error('Missing upstream constant ' + name);
	return line[0];
});
const source = [
	"const CanvasConnectionMode = { Input: 'inputs', Output: 'outputs' };",
	"const NodeConnectionTypes = { Main: 'main' };",
	...geometry,
	...['createCanvasConnectionHandleString', 'createCanvasConnectionId', 'mapLegacyConnectionsToCanvasConnections'].map((name) => extractFunction(canvas, name)),
	'export function previewEdgePath(nodes, connection) {',
	'const props = {workflow: {nodes}};',
	extractFunction(preview, 'getEdgePath'),
	'return getEdgePath(connection);',
	'}',
].join('\n');
const output = '// Generated from n8n editor sources by scripts/onenew-draft/generate.mjs.\n' +
	stripTypeScriptTypes(source, { mode: 'transform' }).trimEnd() + '\n';
const target = new URL('public/onenew-draft/n8n-canvas.mjs', root);
if (process.argv.includes('--check')) {
	if (readFileSync(target, 'utf8') !== output) throw new Error('Regenerate n8n-canvas.mjs');
} else {
	writeFileSync(target, output);
}
