import { createHash, randomBytes } from 'node:crypto'
import {
  credentialKey,
  credentialRef,
  type CredentialProvider,
  type CredentialRecord,
  type GrantRecord,
} from '@deepseek-ai/dsh-credentials'

export const ACCOUNT_SESSION_KEY = credentialKey('werden-account', 'session')
export const ACCOUNT_GATEWAY_KEY = credentialKey('werden-account', 'gateway-token')
export const ACCOUNT_API_KEY_REF = credentialRef('WERDEN_API_KEY')

export const SESSION_GRANT_VERSION = 2
export const GATEWAY_GRANT_VERSION = 2

export interface StoredAccountSession {
  readonly version: number
  readonly sessionToken: string
  readonly deviceIdHash: string
  readonly userId: string
  readonly email: string
  readonly activeOrgId: string
  readonly apiBaseUrl: string
  readonly expiresAt?: string
}

export interface StoredGatewayToken {
  readonly version: number
  readonly key: string
  readonly tokenName: string
  readonly gatewayTokenId: number
  readonly orgId: string
  readonly expiresAt: string
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

export function parseSessionGrant(record: CredentialRecord | undefined): StoredAccountSession | undefined {
  if (!record || record.kind !== 'grant' || !isObject(record.payload)) return undefined
  const p = record.payload
  if (p.version !== SESSION_GRANT_VERSION) return undefined
  const sessionToken = nonEmptyString(p.sessionToken)
  const deviceIdHash = nonEmptyString(p.deviceIdHash)
  const userId = nonEmptyString(p.userId)
  const email = nonEmptyString(p.email)
  const activeOrgId = nonEmptyString(p.activeOrgId)
  const apiBaseUrl = nonEmptyString(p.apiBaseUrl)
  if (!sessionToken || !deviceIdHash || !userId || !email || !activeOrgId || !apiBaseUrl) return undefined
  const expiresAt = nonEmptyString(p.expiresAt)
  return {
    version: SESSION_GRANT_VERSION,
    sessionToken,
    deviceIdHash,
    userId,
    email,
    activeOrgId,
    apiBaseUrl,
    ...(expiresAt ? { expiresAt } : {}),
  }
}

export function parseGatewayTokenGrant(record: CredentialRecord | undefined): StoredGatewayToken | undefined {
  if (!record || record.kind !== 'grant' || !isObject(record.payload)) return undefined
  const p = record.payload
  if (p.version !== GATEWAY_GRANT_VERSION) return undefined
  const key = nonEmptyString(p.key)
  const tokenName = nonEmptyString(p.tokenName)
  const orgId = nonEmptyString(p.orgId)
  const expiresAt = nonEmptyString(p.expiresAt)
  const gatewayTokenId = typeof p.gatewayTokenId === 'number' && Number.isInteger(p.gatewayTokenId) ? p.gatewayTokenId : undefined
  if (!key || !tokenName || !orgId || !expiresAt || gatewayTokenId === undefined) return undefined
  if (Number.isNaN(Date.parse(expiresAt))) return undefined
  return {
    version: GATEWAY_GRANT_VERSION,
    key,
    tokenName,
    gatewayTokenId,
    orgId,
    expiresAt,
  }
}

export function isGatewayTokenFresh(
  grant: StoredGatewayToken,
  nowMs: number,
  renewBeforeMs: number,
  expectedOrgId?: string,
): boolean {
  if (expectedOrgId !== undefined && grant.orgId !== expectedOrgId) return false
  const expMs = Date.parse(grant.expiresAt)
  if (!Number.isFinite(expMs)) return false
  return expMs - nowMs > renewBeforeMs
}

export function generateDeviceIdHash(): string {
  return createHash('sha256').update(randomBytes(32)).digest('hex')
}

export class AccountCredentialStore {
  constructor(private readonly getCredentials: () => CredentialProvider | undefined) {}

  isAvailable(): boolean {
    return this.getCredentials() !== undefined
  }

  async readSession(): Promise<StoredAccountSession | undefined> {
    const provider = this.getCredentials()
    if (!provider) return undefined
    return parseSessionGrant(await provider.readRecord(ACCOUNT_SESSION_KEY))
  }

  async writeSession(session: Omit<StoredAccountSession, 'version'>): Promise<StoredAccountSession> {
    const provider = this.getCredentials()
    if (!provider) {
      throw new Error('DSH credentials service is unavailable; cannot persist account session')
    }
    const stored: StoredAccountSession = { version: SESSION_GRANT_VERSION, ...session }
    await provider.modifyRecord(ACCOUNT_SESSION_KEY, async () => ({
      kind: 'grant',
      payload: stored,
    } satisfies GrantRecord))
    return stored
  }

  async updateActiveOrg(orgId: string): Promise<StoredAccountSession | undefined> {
    const provider = this.getCredentials()
    if (!provider) return undefined
    const updated = await provider.modifyRecord(ACCOUNT_SESSION_KEY, async current => {
      const parsed = parseSessionGrant(current)
      if (!parsed) return undefined
      return {
        kind: 'grant',
        payload: { ...parsed, activeOrgId: orgId },
      } satisfies GrantRecord
    })
    return parseSessionGrant(updated)
  }

  async readGatewayToken(): Promise<StoredGatewayToken | undefined> {
    const provider = this.getCredentials()
    if (!provider) return undefined
    return parseGatewayTokenGrant(await provider.readRecord(ACCOUNT_GATEWAY_KEY))
  }

  /**
   * Cross-process serialized read-decide-replace over `werden-account/gateway-token`.
   * Prevents concurrent DSH windows or subagents from issuing redundant token rotations.
   */
  async ensureGatewayToken(options: {
    nowMs: number
    renewBeforeMs: number
    orgId: string
    forceRefresh?: boolean
    provision: () => Promise<Omit<StoredGatewayToken, 'version'>>
  }): Promise<StoredGatewayToken> {
    const provider = this.getCredentials()
    if (!provider) {
      const fresh = await options.provision()
      return { version: GATEWAY_GRANT_VERSION, ...fresh }
    }
    let resolved: StoredGatewayToken | undefined
    await provider.modifyRecord(ACCOUNT_GATEWAY_KEY, async current => {
      const existing = parseGatewayTokenGrant(current)
      if (
        !options.forceRefresh &&
        existing &&
        isGatewayTokenFresh(existing, options.nowMs, options.renewBeforeMs, options.orgId)
      ) {
        resolved = existing
        return undefined
      }
      const next: StoredGatewayToken = {
        version: GATEWAY_GRANT_VERSION,
        ...(await options.provision()),
      }
      resolved = next
      return {
        kind: 'grant',
        payload: next,
      } satisfies GrantRecord
    })
    if (!resolved) {
      throw new Error('Gateway token provisioning did not produce a valid grant')
    }
    return resolved
  }

  async resolveFallbackApiKey(): Promise<string | undefined> {
    const provider = this.getCredentials()
    if (!provider) return undefined
    const hit = await provider.resolve(ACCOUNT_API_KEY_REF)
    return nonEmptyString(hit?.value)
  }

  async clearGatewayToken(): Promise<void> {
    const provider = this.getCredentials()
    if (!provider) return
    await provider.deleteRecord(ACCOUNT_GATEWAY_KEY)
  }

  async clearAll(): Promise<void> {
    const provider = this.getCredentials()
    if (!provider) return
    await provider.deleteRecord(ACCOUNT_GATEWAY_KEY)
    await provider.deleteRecord(ACCOUNT_SESSION_KEY)
  }
}
