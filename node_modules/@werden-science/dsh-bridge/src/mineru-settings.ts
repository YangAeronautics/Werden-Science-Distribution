import type { CredentialInfo } from '@deepseek-ai/dsh-credentials'

// DSH rc.5 dsh-credentials-local/src/index.ts:582–584,638–656. Other providers
// can supply arbitrary strings; neither those strings nor `masked` are safe for the wire.
export function mineruSource(source?: string) {
  if (source === 'file' || source === 'env' || source === 'project-env' || source === 'user-env') return source
  return undefined
}

export function mineruPresence(info: CredentialInfo) {
  const source = info.configured ? mineruSource(info.source) : undefined
  return {
    configured: info.configured === true,
    ...(info.configured ? { maskedHint: '••••••••' } : {}),
    ...(source ? { source } : {}),
    ...(typeof info.writable === 'boolean' ? { writable: info.writable } : {}),
  }
}

export function mineruSourceHint(source?: string) {
  switch (mineruSource(source)) {
    case 'file': return '当前使用 DSH 已保存的密钥，优先于环境变量。清除后可能回退到环境凭据。'
    case 'env': return '当前使用启动环境中的 MINERU_API_KEY；修改环境后请重启 DSH，或直接保存新密钥。'
    case 'project-env': return '当前使用项目环境中的 MINERU_API_KEY；可在 DSH 保存新密钥覆盖。'
    case 'user-env': return '当前使用用户环境中的 MINERU_API_KEY；可在 DSH 保存新密钥覆盖。'
    default: return 'DSH 已保存的密钥优先于环境中的 MINERU_API_KEY。'
  }
}

const guidance = {
  MINERU_AUTH: 'MinerU 拒绝了当前凭据。请检查 MinerU API Token 的有效期和解析权限，必要时重新申请并保存，再验证测试 PDF。',
  MINERU_CREDENTIAL_INVALID: '请只填写一个 MinerU API Token，不含引号、换行或重复的 Bearer 前缀。',
  MINERU_CREDENTIAL_UNAVAILABLE: '无法读取 DSH 凭据，请检查宿主凭据服务后重试。',
  MINERU_CREDENTIAL_CHANGED: '验证期间密钥已变更，请使用当前密钥重新验证。',
  MINERU_NOT_CONFIGURED: '请在文献解析设置中保存 MinerU API Token，再验证测试 PDF。',
  MINERU_QUOTA: '请检查 MinerU 解析额度和请求频率，稍后重试。',
  MINERU_TEST_BUSY: '已有云端验证在进行，请等待完成。',
  MINERU_TIMEOUT: '云端解析超时，请稍后重试。',
  MINERU_UNAVAILABLE: '无法连接 MinerU 服务，请检查网络后重试。',
  MINERU_INVALID_RESULT: '云端未返回有效的测试 PDF 版面，请稍后重试。',
  MINERU_LIMIT: '文件超出 MinerU 页数或大小上限。',
}

export function mineruFailure(reason: unknown) {
  if (typeof reason === 'string' && Object.hasOwn(guidance, reason)) {
    return { reason, detail: guidance[reason as keyof typeof guidance] }
  }
  return { reason: 'MINERU_TEST_FAILED', detail: '未取得云端版面解析结果。' }
}

/** Whitelist the receipt, never forward plugin diagnostics, raw server text or URLs. */
export function mineruReceipt(input: unknown) {
  const value = input as Record<string, unknown> | null
  if (!value || typeof value.checkedAt !== 'number' || !Number.isSafeInteger(value.checkedAt)
    || value.checkedAt < 0 || value.checkedAt > 8.64e15) return undefined
  const { checkedAt, blockCount } = value
  if (value.verified === true && value.degraded === false && value.reason === null
    && value.extractor === 'mineru-precise' && typeof blockCount === 'number' && Number.isSafeInteger(blockCount) && blockCount > 0) {
    return { verified: true as const, degraded: false, reason: null, checkedAt, extractor: 'mineru-precise', blockCount }
  }
  return { verified: false as const, degraded: true, checkedAt, ...mineruFailure(value.reason) }
}
