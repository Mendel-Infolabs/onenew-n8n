import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import {
	loopbackJsonRequest,
	resolveOneMemDbToken,
	resolveProfileDir,
} from '../../shared/sovereignAuth';

interface SovereignOpsState {
	tasks: Array<Record<string, unknown>>;
	approvals: Array<Record<string, unknown>>;
	memories: Array<Record<string, unknown>>;
}

function resolveOpsStateFile(): string {
	const storageDir = process.env.STORAGE_DIR?.trim()
		? path.resolve(process.env.STORAGE_DIR.trim())
		: path.join(resolveProfileDir(), 'storage');
	const opsDir = path.join(storageDir, 'sovereign-ops');
	mkdirSync(opsDir, { recursive: true, mode: 0o700 });
	return path.join(opsDir, 'ops-state.json');
}

function readOpsState(): SovereignOpsState {
	const file = resolveOpsStateFile();
	if (!existsSync(file)) {
		return { tasks: [], approvals: [], memories: [] };
	}
	try {
		const parsed = JSON.parse(readFileSync(file, 'utf8'));
		return {
			tasks: Array.isArray(parsed?.tasks) ? parsed.tasks : [],
			approvals: Array.isArray(parsed?.approvals) ? parsed.approvals : [],
			memories: Array.isArray(parsed?.memories) ? parsed.memories : [],
		};
	} catch {
		return { tasks: [], approvals: [], memories: [] };
	}
}

function writeOpsState(state: SovereignOpsState): void {
	const file = resolveOpsStateFile();
	const tmp = `${file}.tmp.${process.pid}`;
	writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
	renameSync(tmp, file);
}

export class SovereignOps implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'OneNew Sovereign Ops',
		name: 'sovereignOps',
		icon: 'fa:shield-alt',
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"]}}',
		description:
			'Check Sovereign stack health, enqueue Focus Desk owner approvals, or capture Sovereign tasks in OneNew Desktop',
		defaults: {
			name: 'OneNew Sovereign Ops',
		},
		inputs: ['main'],
		outputs: ['main'],
		usableAsTool: true,
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Stack Health Probe',
						value: 'stackHealth',
						description: 'Verify live loopback status of Triune, OneMemDB, OneNew API, and Sovereign n8n',
						action: 'Probe Sovereign stack health',
					},
					{
						name: 'Queue Focus Desk Approval',
						value: 'queueFocusApproval',
						description: 'Create a pending owner approval card in OneNew Focus Desk with DEC-8 ledger audit',
						action: 'Queue a Focus Desk owner approval',
					},
					{
						name: 'Capture Sovereign Backlog Item',
						value: 'captureBacklog',
						description: 'Capture an actionable item into the OneNew Tasks board from an automation',
						action: 'Capture a Sovereign backlog item',
					},
				],
				default: 'stackHealth',
			},
			{
				displayName: 'Workspace ID',
				name: 'workspaceId',
				type: 'number',
				displayOptions: {
					show: {
						operation: ['queueFocusApproval', 'captureBacklog'],
					},
				},
				default: 1,
			},
			{
				displayName: 'Workspace Slug',
				name: 'workspaceSlug',
				type: 'string',
				displayOptions: {
					show: {
						operation: ['queueFocusApproval', 'captureBacklog'],
					},
				},
				default: 'onenew',
			},
			{
				displayName: 'Title',
				name: 'title',
				type: 'string',
				required: true,
				displayOptions: {
					show: {
						operation: ['queueFocusApproval', 'captureBacklog'],
					},
				},
				default: '',
			},
			{
				displayName: 'Summary / Context',
				name: 'summary',
				type: 'string',
				typeOptions: {
					rows: 3,
				},
				displayOptions: {
					show: {
						operation: ['queueFocusApproval', 'captureBacklog'],
					},
				},
				default: '',
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const oneMemToken = resolveOneMemDbToken();

		for (let i = 0; i < items.length; i++) {
			try {
				const operation = this.getNodeParameter('operation', i) as string;

				if (operation === 'stackHealth') {
					const n8nPort = process.env.N8N_PORT || '5678';
					const [triune, onememdb, onenewApi, sovereignN8n] = await Promise.all([
						loopbackJsonRequest('http://127.0.0.1:18120', '/healthz', {
							serviceName: 'Triune Gateway',
							timeoutMs: 5_000,
						}).catch((e) => ({ ok: false, error: (e as Error).message })),
						loopbackJsonRequest('http://127.0.0.1:4010', '/healthz', {
							serviceName: 'OneMemDB',
							timeoutMs: 5_000,
						}).catch((e) => ({ ok: false, error: (e as Error).message })),
						loopbackJsonRequest('http://127.0.0.1:3000', '/api/ping', {
							serviceName: 'OneNew API',
							timeoutMs: 5_000,
						}).catch((e) => ({ ok: false, error: (e as Error).message })),
						loopbackJsonRequest(`http://127.0.0.1:${n8nPort}`, '/healthz/sovereign', {
							serviceName: 'Sovereign n8n',
							timeoutMs: 5_000,
						}).catch((e) => ({ ok: false, error: (e as Error).message })),
					]);

					returnData.push({
						json: {
							healthy:
								triune?.ok !== false &&
								onememdb?.ok !== false &&
								onenewApi?.online === true &&
								sovereignN8n?.sovereign === true,
							services: {
								triune,
								onememdb,
								onenewApi,
								sovereignN8n,
							},
						},
						pairedItem: { item: i },
					});
				} else if (operation === 'queueFocusApproval') {
					const workspaceId = Number(this.getNodeParameter('workspaceId', i)) || 1;
					const workspaceSlug = (this.getNodeParameter('workspaceSlug', i) as string).trim() || 'onenew';
					const title = (this.getNodeParameter('title', i) as string).trim();
					const summary = (this.getNodeParameter('summary', i) as string) || '';
					const now = new Date().toISOString();
					const id = `apr_flow_${randomUUID().slice(0, 10)}`;

					let ledgerSeq: number | null = null;
					if (oneMemToken) {
						const ledger = await loopbackJsonRequest('http://127.0.0.1:4010', '/api/v1/ledger', {
							serviceName: 'OneMemDB',
							method: 'POST',
							token: oneMemToken,
							headers: { 'X-OneMem-Workspace': 'sovereign-system' },
							body: {
								entry_type: 2,
								actor: 'sovereign-n8n',
								resource: id,
								action: 'focus.approval.queued',
								status: 'pending',
								payload: Buffer.from(JSON.stringify({ title, workspaceSlug }), 'utf8').toString('base64'),
							},
						}).catch(() => null);
						ledgerSeq = typeof ledger?.seq === 'number' ? ledger.seq : null;
					}

					const approval = {
						id,
						kind: 'automation_gate',
						status: 'pending',
						workspaceId,
						workspaceSlug,
						workspaceName: workspaceSlug,
						title,
						context: summary || 'Queued by Sovereign n8n automation workflow.',
						agent: 'Sovereign n8n',
						createdAt: now,
						ledgerSeq,
						primaryLabel: 'Approve',
						secondaryLabel: 'Dismiss',
					};

					const state = readOpsState();
					state.approvals.unshift(approval);
					writeOpsState(state);

					returnData.push({
						json: { queued: true, approval },
						pairedItem: { item: i },
					});
				} else if (operation === 'captureBacklog') {
					const workspaceId = Number(this.getNodeParameter('workspaceId', i)) || 1;
					const workspaceSlug = (this.getNodeParameter('workspaceSlug', i) as string).trim() || 'onenew';
					const title = (this.getNodeParameter('title', i) as string).trim();
					const summary = (this.getNodeParameter('summary', i) as string) || '';
					const now = new Date().toISOString();
					const id = `itm_flow_${randomUUID().slice(0, 10)}`;

					const item = {
						id,
						itemType: 'action',
						workspaceId,
						workspaceSlug,
						workspaceName: workspaceSlug,
						title,
						brief: summary,
						status: 'open',
						createdAt: now,
						updatedAt: now,
						source: 'sovereign-n8n',
						priority: { level: 'medium' },
						transitions: ['done', 'dismissed', 'promoted'],
					};

					const state = readOpsState();
					state.tasks.unshift(item);
					writeOpsState(state);

					returnData.push({
						json: { captured: true, item },
						pairedItem: { item: i },
					});
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: { error: (error as Error).message },
						pairedItem: { item: i },
					});
					continue;
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}

		return [returnData];
	}
}
