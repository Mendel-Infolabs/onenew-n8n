import type {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { loopbackJsonRequest, resolveOneMemDbToken } from '../../shared/sovereignAuth';

function parseOptionalJson(raw: string, label: string): Record<string, unknown> {
	const trimmed = String(raw || '').trim();
	if (!trimmed) return {};
	try {
		const parsed = JSON.parse(trimmed);
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			throw new Error(`${label} must be a JSON object.`);
		}
		return parsed as Record<string, unknown>;
	} catch (error) {
		throw new Error(`Invalid ${label}: ${(error as Error).message}`);
	}
}

export class OneMemDb implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'OneNew OneMemDB',
		name: 'oneMemDb',
		icon: 'fa:database',
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + " (" + $parameter["workspaceSlug"] + ")"}}',
		description:
			'Query and update local OneMemDB hybrid retrieval, DEC-14 ontology, DEC-9 durable queues, and DEC-8 SHA-256 hash-chain ledger',
		defaults: {
			name: 'OneNew OneMemDB',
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
						name: 'Hybrid Retrieve',
						value: 'retrieve',
						description: 'Search workspace chunks using OneMemDB hybrid retrieval',
						action: 'Retrieve knowledge from OneMemDB',
					},
					{
						name: 'Index Knowledge Chunk',
						value: 'indexChunk',
						description: 'Index a text chunk and metadata into a OneMemDB workspace',
						action: 'Index a chunk in OneMemDB',
					},
					{
						name: 'Upsert Ontology Concept (DEC-14)',
						value: 'upsertConcept',
						description: 'Create or update a typed concept in the workspace ontology graph',
						action: 'Upsert an ontology concept in OneMemDB',
					},
					{
						name: 'Append Audit Ledger (DEC-8)',
						value: 'appendLedger',
						description: 'Append a tamper-evident SHA-256 hash-chain ledger record',
						action: 'Append an audit ledger entry in OneMemDB',
					},
					{
						name: 'Verify Audit Ledger (DEC-8)',
						value: 'verifyLedger',
						description: 'Cryptographically verify the workspace SHA-256 ledger tip',
						action: 'Verify the audit ledger in OneMemDB',
					},
					{
						name: 'Enqueue Durable Job (DEC-9)',
						value: 'enqueueJob',
						description: 'Enqueue a durable lease-managed job in OneMemDB',
						action: 'Enqueue a durable job in OneMemDB',
					},
				],
				default: 'retrieve',
			},
			{
				displayName: 'Workspace Slug',
				name: 'workspaceSlug',
				type: 'string',
				required: true,
				default: 'sovereign-system',
				description: 'OneMemDB workspace slug (fences storage, ontology, queues, and ledger)',
			},
			{
				displayName: 'Search Query',
				name: 'query',
				type: 'string',
				required: true,
				displayOptions: {
					show: {
						operation: ['retrieve'],
					},
				},
				default: '',
			},
			{
				displayName: 'Top N',
				name: 'topN',
				type: 'number',
				displayOptions: {
					show: {
						operation: ['retrieve'],
					},
				},
				default: 5,
			},
			{
				displayName: 'Chunk ID',
				name: 'chunkId',
				type: 'string',
				required: true,
				displayOptions: {
					show: {
						operation: ['indexChunk'],
					},
				},
				default: '',
			},
			{
				displayName: 'Chunk Text',
				name: 'chunkText',
				type: 'string',
				typeOptions: {
					rows: 4,
				},
				required: true,
				displayOptions: {
					show: {
						operation: ['indexChunk'],
					},
				},
				default: '',
			},
			{
				displayName: 'Concept ID',
				name: 'conceptId',
				type: 'string',
				required: true,
				displayOptions: {
					show: {
						operation: ['upsertConcept'],
					},
				},
				default: '',
			},
			{
				displayName: 'Concept Name',
				name: 'conceptName',
				type: 'string',
				required: true,
				displayOptions: {
					show: {
						operation: ['upsertConcept'],
					},
				},
				default: '',
			},
			{
				displayName: 'Concept Kind',
				name: 'conceptKind',
				type: 'options',
				displayOptions: {
					show: {
						operation: ['upsertConcept'],
					},
				},
				options: [
					{ name: 'Entity', value: 'entity' },
					{ name: 'Domain', value: 'domain' },
					{ name: 'Skill', value: 'skill' },
					{ name: 'Experience', value: 'experience' },
				],
				default: 'entity',
			},
			{
				displayName: 'Concept Summary',
				name: 'conceptSummary',
				type: 'string',
				displayOptions: {
					show: {
						operation: ['upsertConcept'],
					},
				},
				default: '',
			},
			{
				displayName: 'Ledger Actor',
				name: 'actor',
				type: 'string',
				displayOptions: {
					show: {
						operation: ['appendLedger'],
					},
				},
				default: 'sovereign-n8n',
			},
			{
				displayName: 'Ledger Resource',
				name: 'resource',
				type: 'string',
				displayOptions: {
					show: {
						operation: ['appendLedger'],
					},
				},
				default: 'workflow',
			},
			{
				displayName: 'Ledger Action',
				name: 'action',
				type: 'string',
				displayOptions: {
					show: {
						operation: ['appendLedger'],
					},
				},
				default: 'automation.executed',
			},
			{
				displayName: 'Queue Name',
				name: 'queueName',
				type: 'string',
				displayOptions: {
					show: {
						operation: ['enqueueJob'],
					},
				},
				default: 'sovereign-automations',
			},
			{
				displayName: 'Payload / Metadata (JSON)',
				name: 'payloadJson',
				type: 'string',
				typeOptions: {
					rows: 3,
				},
				displayOptions: {
					show: {
						operation: ['indexChunk', 'appendLedger', 'enqueueJob'],
					},
				},
				default: '{}',
			},
			{
				displayName: 'OneMemDB URL',
				name: 'baseUrl',
				type: 'string',
				default: 'http://127.0.0.1:4010',
				description: 'Loopback URL of local OneMemDB',
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const token = resolveOneMemDbToken();

		const ensureWorkspace = async (baseUrl: string, slug: string) => {
			const wsPath = `/api/v1/workspaces/${encodeURIComponent(slug)}`;
			try {
				await loopbackJsonRequest(baseUrl, wsPath, { serviceName: 'OneMemDB', token });
			} catch (err) {
				if (String((err as Error).message).includes('(404)')) {
					await loopbackJsonRequest(baseUrl, '/api/v1/workspaces', {
						serviceName: 'OneMemDB',
						method: 'POST',
						token,
						body: { name: slug, slug, dims: 64 },
					});
				} else {
					throw err;
				}
			}
		};

		for (let i = 0; i < items.length; i++) {
			try {
				const operation = this.getNodeParameter('operation', i) as string;
				const slug = (this.getNodeParameter('workspaceSlug', i) as string).trim();
				const baseUrl = (
					(this.getNodeParameter('baseUrl', i) as string) ||
					process.env.ONEMEMDB_URL ||
					'http://127.0.0.1:4010'
				).trim();
				const wsPath = `/api/v1/workspaces/${encodeURIComponent(slug)}`;
				const wsHeaders = { 'X-OneMem-Workspace': slug };

				if (operation === 'retrieve') {
					const query = this.getNodeParameter('query', i) as string;
					const topN = Math.max(1, Math.min(100, Number(this.getNodeParameter('topN', i)) || 5));
					await ensureWorkspace(baseUrl, slug);
					const resp = await loopbackJsonRequest(baseUrl, `${wsPath}/retrieve`, {
						serviceName: 'OneMemDB',
						method: 'POST',
						token,
						body: {
							query,
							top_n: topN,
							profile: 'balanced',
							include_payload: true,
						},
					});
					returnData.push({
						json: {
							workspaceSlug: slug,
							query,
							count: Array.isArray(resp?.results) ? resp.results.length : 0,
							results: resp?.results ?? [],
						},
						pairedItem: { item: i },
					});
				} else if (operation === 'indexChunk') {
					const chunkId = (this.getNodeParameter('chunkId', i) as string).trim();
					const text = this.getNodeParameter('chunkText', i) as string;
					const metadata = parseOptionalJson(
						this.getNodeParameter('payloadJson', i) as string,
						'Metadata JSON',
					);
					await ensureWorkspace(baseUrl, slug);
					const resp = await loopbackJsonRequest(baseUrl, `${wsPath}/chunks`, {
						serviceName: 'OneMemDB',
						method: 'POST',
						token,
						body: {
							items: [{ id: chunkId, text, metadata }],
						},
					});
					returnData.push({
						json: {
							workspaceSlug: slug,
							chunkId,
							indexed: resp?.indexed ?? 1,
						},
						pairedItem: { item: i },
					});
				} else if (operation === 'upsertConcept') {
					const id = (this.getNodeParameter('conceptId', i) as string).trim();
					const name = (this.getNodeParameter('conceptName', i) as string).trim();
					const kind = this.getNodeParameter('conceptKind', i) as string;
					const summary = (this.getNodeParameter('conceptSummary', i) as string) || '';
					await ensureWorkspace(baseUrl, slug);
					const resp = await loopbackJsonRequest(baseUrl, `${wsPath}/ontology/concepts`, {
						serviceName: 'OneMemDB',
						method: 'POST',
						token,
						body: {
							concepts: [{ id, name, kind, summary }],
						},
					});
					returnData.push({
						json: {
							workspaceSlug: slug,
							concept: { id, name, kind },
							...resp,
						},
						pairedItem: { item: i },
					});
				} else if (operation === 'appendLedger') {
					const actor = (this.getNodeParameter('actor', i) as string) || 'sovereign-n8n';
					const resource = (this.getNodeParameter('resource', i) as string) || 'workflow';
					const action = (this.getNodeParameter('action', i) as string) || 'automation.executed';
					const payloadObj = parseOptionalJson(
						this.getNodeParameter('payloadJson', i) as string,
						'Payload JSON',
					);
					await ensureWorkspace(baseUrl, slug);
					const payloadBase64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64');
					const resp = await loopbackJsonRequest(baseUrl, '/api/v1/ledger', {
						serviceName: 'OneMemDB',
						method: 'POST',
						token,
						headers: wsHeaders,
						body: {
							entry_type: 1,
							actor,
							resource,
							action,
							status: 'ok',
							payload: payloadBase64,
						},
					});
					returnData.push({
						json: {
							workspaceSlug: slug,
							...resp,
						},
						pairedItem: { item: i },
					});
				} else if (operation === 'verifyLedger') {
					await ensureWorkspace(baseUrl, slug);
					const tip = await loopbackJsonRequest(baseUrl, '/api/v1/ledger/tip', {
						serviceName: 'OneMemDB',
						token,
						headers: wsHeaders,
					});
					if (!tip || tip.empty || typeof tip.seq !== 'number') {
						returnData.push({
							json: { workspaceSlug: slug, verified: true, empty: true },
							pairedItem: { item: i },
						});
					} else {
						const verify = await loopbackJsonRequest(baseUrl, '/api/v1/ledger/verify', {
							serviceName: 'OneMemDB',
							method: 'POST',
							token,
							headers: wsHeaders,
							body: { from_seq: 0, to_seq: tip.seq },
						});
						returnData.push({
							json: { workspaceSlug: slug, tipSeq: tip.seq, ...verify },
							pairedItem: { item: i },
						});
					}
				} else if (operation === 'enqueueJob') {
					const queueName = (this.getNodeParameter('queueName', i) as string).trim();
					const payload = parseOptionalJson(
						this.getNodeParameter('payloadJson', i) as string,
						'Payload JSON',
					);
					await ensureWorkspace(baseUrl, slug);
					const resp = await loopbackJsonRequest(
						baseUrl,
						`/api/v1/queues/${encodeURIComponent(queueName)}/jobs`,
						{
							serviceName: 'OneMemDB',
							method: 'POST',
							token,
							headers: wsHeaders,
							body: { payload, priority: 0, max_attempts: 3 },
						},
					);
					returnData.push({
						json: {
							workspaceSlug: slug,
							queueName,
							...resp,
						},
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
