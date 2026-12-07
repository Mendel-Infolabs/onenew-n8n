import type {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import { loopbackJsonRequest, resolveTriuneToken } from '../../shared/sovereignAuth';

function splitReasoning(content: string): { text: string; reasoning: string } {
	const reasoningBlocks: string[] = [];
	const cleaned = String(content || '')
		.replace(/<think>([\s\S]*?)<\/think>/gi, (_match, inner) => {
			const trimmed = String(inner || '').trim();
			if (trimmed) reasoningBlocks.push(trimmed);
			return '';
		})
		.trim();
	return {
		text: cleaned,
		reasoning: reasoningBlocks.join('\n\n'),
	};
}

function parseJsonBlock(text: string): unknown {
	const trimmed = text.trim();
	const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
	const candidate = (fenced ? fenced[1] : trimmed).trim();
	try {
		return JSON.parse(candidate);
	} catch {
		const startObj = candidate.indexOf('{');
		const endObj = candidate.lastIndexOf('}');
		if (startObj !== -1 && endObj > startObj) {
			return JSON.parse(candidate.slice(startObj, endObj + 1));
		}
		throw new Error('Triune response did not contain valid JSON.');
	}
}

export class TriuneAi implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'OneNew Triune AI',
		name: 'triuneAi',
		icon: 'fa:microchip',
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["model"]}}',
		description:
			'Run 100% local Sovereign inference against Triune (Bonsai-2-2B & Maple-Preview) via the loopback model-gateway',
		defaults: {
			name: 'OneNew Triune AI',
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
						name: 'Chat Completion',
						value: 'chat',
						description: 'Generate a local completion with Triune models',
						action: 'Generate a local chat completion',
					},
					{
						name: 'Extract Structured JSON',
						value: 'extractJson',
						description: 'Extract structured JSON object from text locally',
						action: 'Extract structured JSON locally',
					},
					{
						name: 'List Local Models',
						value: 'models',
						description: 'Inspect live local Triune model-gateway health and loaded models',
						action: 'List local Triune models',
					},
				],
				default: 'chat',
			},
			{
				displayName: 'Model',
				name: 'model',
				type: 'options',
				displayOptions: {
					show: {
						operation: ['chat', 'extractJson'],
					},
				},
				options: [
					{
						name: 'Auto Router (Triune Gateway)',
						value: 'auto',
						description: 'Automatically route between Bonsai-2-2B and Maple-Preview',
					},
					{
						name: 'Ternary Bonsai-2 2B (Fast Low-Latency)',
						value: 'bonsai2-2b',
						description: 'Fast ternary 2B model for quick classification and extraction',
					},
					{
						name: 'Maple Preview (Deep Reasoning & Synthesis)',
						value: 'maple-preview',
						description: 'Deep reasoning model for coding, analysis, and complex workflows',
					},
				],
				default: 'auto',
			},
			{
				displayName: 'System Prompt',
				name: 'systemPrompt',
				type: 'string',
				typeOptions: {
					rows: 3,
				},
				displayOptions: {
					show: {
						operation: ['chat', 'extractJson'],
					},
				},
				default: 'You are Triune, the local sovereign AI engine inside OneNew Desktop. Be concise and accurate.',
			},
			{
				displayName: 'Prompt',
				name: 'prompt',
				type: 'string',
				typeOptions: {
					rows: 5,
				},
				required: true,
				displayOptions: {
					show: {
						operation: ['chat', 'extractJson'],
					},
				},
				default: '',
				description: 'User prompt or input text to process locally',
			},
			{
				displayName: 'Max Tokens',
				name: 'maxTokens',
				type: 'number',
				displayOptions: {
					show: {
						operation: ['chat', 'extractJson'],
					},
				},
				default: 512,
			},
			{
				displayName: 'Temperature',
				name: 'temperature',
				type: 'number',
				typeOptions: {
					minValue: 0,
					maxValue: 2,
					numberPrecision: 2,
				},
				displayOptions: {
					show: {
						operation: ['chat', 'extractJson'],
					},
				},
				default: 0.2,
			},
			{
				displayName: 'Gateway URL',
				name: 'gatewayUrl',
				type: 'string',
				default: 'http://127.0.0.1:18120',
				description: 'Loopback URL of the local OneNew Triune model-gateway',
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const token = resolveTriuneToken();

		for (let i = 0; i < items.length; i++) {
			try {
				const operation = this.getNodeParameter('operation', i) as string;
				const gatewayUrl = (
					(this.getNodeParameter('gatewayUrl', i) as string) ||
					process.env.ONENEW_MODEL_GATEWAY_URL ||
					'http://127.0.0.1:18120'
				).trim();

				if (operation === 'models') {
					const [health, modelsResp] = await Promise.all([
						loopbackJsonRequest(gatewayUrl, '/healthz', {
							serviceName: 'Triune Gateway',
							timeoutMs: 10_000,
						}).catch(() => ({ ok: false })),
						loopbackJsonRequest(gatewayUrl, '/v1/models', {
							serviceName: 'Triune Gateway',
							token,
							timeoutMs: 10_000,
						}),
					]);
					returnData.push({
						json: {
							gatewayUrl,
							health,
							models: modelsResp?.data ?? [],
						},
						pairedItem: { item: i },
					});
					continue;
				}

				const model = this.getNodeParameter('model', i) as string;
				const systemPrompt = (this.getNodeParameter('systemPrompt', i) as string) || '';
				const prompt = this.getNodeParameter('prompt', i) as string;
				const maxTokens = Number(this.getNodeParameter('maxTokens', i)) || 512;
				const temperature = Number(this.getNodeParameter('temperature', i) ?? 0.2);

				const effectiveSystem =
					operation === 'extractJson'
						? `${systemPrompt}\nRespond ONLY with a valid JSON object and no markdown prose.`
						: systemPrompt;

				const messages: Array<{ role: string; content: string }> = [];
				if (effectiveSystem.trim()) {
					messages.push({ role: 'system', content: effectiveSystem.trim() });
				}
				messages.push({ role: 'user', content: prompt });

				const completion = await loopbackJsonRequest(gatewayUrl, '/v1/chat/completions', {
					serviceName: 'Triune Gateway',
					method: 'POST',
					token,
					timeoutMs: 120_000,
					body: {
						model,
						messages,
						max_tokens: maxTokens,
						temperature,
						stream: false,
					},
				});

				const choice = completion?.choices?.[0] ?? {};
				const rawContent = String(choice?.message?.content ?? '');
				const { text, reasoning } = splitReasoning(rawContent);

				if (operation === 'extractJson') {
					const extracted = parseJsonBlock(text);
					returnData.push({
						json: {
							extracted,
							text,
							...(reasoning ? { reasoning } : {}),
							model: completion?.model ?? model,
							usage: completion?.usage ?? null,
						},
						pairedItem: { item: i },
					});
				} else {
					returnData.push({
						json: {
							text,
							...(reasoning ? { reasoning } : {}),
							model: completion?.model ?? model,
							finishReason: choice?.finish_reason ?? null,
							usage: completion?.usage ?? null,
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
