import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

export function assertLoopbackUrl(rawUrl: string, serviceName: string): string {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl);
	} catch {
		throw new Error(`${serviceName} URL is invalid: ${rawUrl}`);
	}
	if (!['http:', 'https:'].includes(parsed.protocol)) {
		throw new Error(`${serviceName} URL must use http or https.`);
	}
	if (!LOOPBACK_HOSTS.has(parsed.hostname)) {
		throw new Error(
			`${serviceName} is restricted to local loopback (127.0.0.1 / localhost); refused non-local host "${parsed.hostname}".`,
		);
	}
	return parsed.href.replace(/\/+$/, '');
}

export function resolveProfileDir(): string {
	if (process.env.ONENEW_PROFILE_DIR?.trim()) {
		return path.resolve(process.env.ONENEW_PROFILE_DIR.trim());
	}
	if (process.env.N8N_USER_FOLDER?.trim()) {
		const userFolder = path.resolve(process.env.N8N_USER_FOLDER.trim());
		if (path.basename(userFolder) === 'n8n') {
			return path.dirname(userFolder);
		}
	}
	const sovereignProfile = path.join(os.homedir(), '.onenew-sovereign', 'profile');
	if (existsSync(sovereignProfile)) {
		return sovereignProfile;
	}
	return path.join(os.homedir(), '.onenew-local');
}

export function resolveTriuneToken(): string {
	if (process.env.ONENEW_MODEL_API_KEY?.trim()) {
		return process.env.ONENEW_MODEL_API_KEY.trim();
	}
	const candidates = [
		process.env.ONENEW_MODEL_AUTH_FILE?.trim(),
		path.join(resolveProfileDir(), 'models', 'auth.json'),
		path.join(os.homedir(), '.onenew-sovereign', 'profile', 'models', 'auth.json'),
	].filter((item): item is string => Boolean(item));

	for (const authFile of candidates) {
		try {
			if (!existsSync(authFile)) continue;
			const parsed = JSON.parse(readFileSync(authFile, 'utf8')) as {
				principals?: Array<{ tokens?: Array<string | { token?: string }> }>;
			};
			const firstPrincipal = parsed?.principals?.[0];
			const rawToken = firstPrincipal?.tokens?.[0];
			const token = typeof rawToken === 'string' ? rawToken : rawToken?.token;
			if (token?.trim()) return token.trim();
		} catch {
			// Continue to next candidate
		}
	}
	return '';
}

export function resolveOneMemDbToken(): string {
	if (process.env.ONEMEMDB_API_KEY?.trim()) {
		return process.env.ONEMEMDB_API_KEY.trim();
	}
	const candidates = [
		process.env.ONEMEMDB_TOKEN_FILE?.trim(),
		path.join(resolveProfileDir(), 'onememdb.admin-token'),
		path.join(os.homedir(), '.onenew-sovereign', 'profile', 'onememdb.admin-token'),
	].filter((item): item is string => Boolean(item));

	for (const tokenFile of candidates) {
		try {
			if (!existsSync(tokenFile)) continue;
			const token = readFileSync(tokenFile, 'utf8').trim();
			if (token) return token;
		} catch {
			// Continue to next candidate
		}
	}
	return '';
}

export async function loopbackJsonRequest(
	baseUrl: string,
	endpointPath: string,
	{
		serviceName,
		method = 'GET',
		token,
		headers = {},
		body,
		timeoutMs = 60_000,
	}: {
		serviceName: string;
		method?: string;
		token?: string;
		headers?: Record<string, string>;
		body?: unknown;
		timeoutMs?: number;
	},
): Promise<any> {
	const cleanBase = assertLoopbackUrl(baseUrl, serviceName);
	const fullUrl = `${cleanBase}${endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`}`;
	const requestHeaders: Record<string, string> = {
		Accept: 'application/json',
		...headers,
	};
	if (token) {
		requestHeaders.Authorization = `Bearer ${token}`;
	}
	if (body !== undefined) {
		requestHeaders['Content-Type'] = 'application/json';
	}

	const response = await fetch(fullUrl, {
		method,
		redirect: 'error',
		headers: requestHeaders,
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
		signal: AbortSignal.timeout(timeoutMs),
	});

	const rawText = await response.text();
	let parsed: any = null;
	if (rawText) {
		try {
			parsed = JSON.parse(rawText);
		} catch {
			parsed = { raw: rawText.slice(0, 1000) };
		}
	}

	if (!response.ok) {
		const detail =
			parsed?.error?.message ||
			parsed?.message ||
			(typeof parsed?.error === 'string' ? parsed.error : '') ||
			`HTTP ${response.status}`;
		throw new Error(`${serviceName} request failed (${response.status}): ${String(detail).slice(0, 400)}`);
	}
	return parsed;
}
