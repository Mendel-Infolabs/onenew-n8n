import { Logger } from '@n8n/backend-common';
import { ApiKeyRepository } from '@n8n/db';
import { Service } from '@n8n/di';
import { getApiKeyScopesForRole } from '@n8n/permissions';
import { chmod, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { OwnershipService } from '@/services/ownership.service';
import { API_KEY_AUDIENCE, PublicApiKeyService } from '@/services/public-api-key.service';

export const SOVEREIGN_API_KEY_LABEL = 'OneNew Desktop';

@Service()
export class SovereignBootstrapService {
	constructor(
		private readonly logger: Logger,
		private readonly ownershipService: OwnershipService,
		private readonly publicApiKeyService: PublicApiKeyService,
		private readonly apiKeyRepository: ApiKeyRepository,
	) {}

	resolveBootstrapKeyFile(): string | null {
		const explicit = process.env.ONENEW_N8N_API_KEY_FILE?.trim();
		if (explicit) return explicit;

		if (
			process.env.ONENEW_SOVEREIGN_N8N !== 'false' &&
			process.env.N8N_INSTANCE_OWNER_MANAGED_BY_ENV === 'true' &&
			process.env.N8N_USER_FOLDER?.trim()
		) {
			const cleanFolder = process.env.N8N_USER_FOLDER.trim().replace(/[\\/]+$/, '');
			if (path.isAbsolute(cleanFolder)) {
				return `${cleanFolder}.api-key`;
			}
		}
		return null;
	}

	async bootstrapOwnerApiKey(): Promise<'kept' | 'created' | 'skipped'> {
		const keyFile = this.resolveBootstrapKeyFile();
		if (!keyFile) return 'skipped';

		try {
			const hasOwner = await this.ownershipService.hasInstanceOwner();
			if (!hasOwner) {
				this.logger.debug('Skipping Sovereign API key bootstrap: instance owner is not claimed yet');
				return 'skipped';
			}

			const owner = await this.ownershipService.getInstanceOwner();
			const scopes = getApiKeyScopesForRole(owner);
			const nowSec = Math.floor(Date.now() / 1000);

			const existingKey = await readFile(keyFile, 'utf8').then(
				(raw) => raw.trim(),
				() => '',
			);

			if (existingKey) {
				const existingRecord = await this.apiKeyRepository.findOne({
					where: {
						apiKey: existingKey,
						userId: owner.id,
						audience: API_KEY_AUDIENCE,
					},
				});
				const exp = this.publicApiKeyService.getApiKeyExpiration(existingKey);
				const notExpired = exp === null || exp > nowSec + 60;
				const hasScopes =
					Boolean(existingRecord) &&
					Array.isArray(existingRecord?.scopes) &&
					scopes.every((scope) => existingRecord.scopes.includes(scope));

				if (existingRecord && notExpired && hasScopes) {
					await chmod(keyFile, 0o600).catch(() => {});
					await rm(`${keyFile}.failed`, { force: true }).catch(() => {});
					this.logger.info('Sovereign OneNew Desktop API key verified');
					return 'kept';
				}
			}

			const staleKeys = await this.apiKeyRepository.find({
				where: {
					userId: owner.id,
					label: SOVEREIGN_API_KEY_LABEL,
					audience: API_KEY_AUDIENCE,
				},
			});
			for (const stale of staleKeys) {
				await this.apiKeyRepository.delete({ id: stale.id });
			}

			const created = await this.publicApiKeyService.createPublicApiKeyForUser(owner, {
				label: SOVEREIGN_API_KEY_LABEL,
				expiresAt: null,
				scopes,
			});

			const tmpFile = `${keyFile}.tmp.${process.pid}`;
			await writeFile(tmpFile, created.apiKey, { mode: 0o600 });
			await rename(tmpFile, keyFile);
			await rm(`${keyFile}.failed`, { force: true }).catch(() => {});

			this.logger.info('Sovereign OneNew Desktop API key provisioned');
			return 'created';
		} catch (error) {
			this.logger.warn(
				`Sovereign API key bootstrap could not pre-seed key file (${(error as Error).message}); supervisor sign-in fallback remains active`,
			);
			return 'skipped';
		}
	}
}
