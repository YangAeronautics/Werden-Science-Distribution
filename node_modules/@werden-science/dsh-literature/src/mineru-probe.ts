import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { ParseError } from './fulltext.ts'
import { cloudMineru, resolveMineruToken } from './mineru.ts'

const sampleText = 'Werden Science parser verification sample'
const normalize = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase()
const containsSample = (text: string) => normalize(text).includes(normalize(sampleText))

function samplePdf() {
  const content = `BT /F1 16 Tf 54 720 Td (${sampleText}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, i) => {
    const offset = pdf.length
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`
    return `${String(offset).padStart(10, '0')} 00000 n \n`
  })
  const start = pdf.length
  return Buffer.from(`${pdf}xref\n0 6\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`)
}

type Receipt = { verified: boolean; degraded: boolean; reason: string | null; checkedAt: number; extractor?: string; blockCount?: number }
export const mineruCredentialFingerprint = (value: string) => createHash('sha256').update(value).digest('hex')
const fingerprint = mineruCredentialFingerprint

export function createMineruProbe(ctx: Context, fetchImpl?: typeof fetch) {
  const lifetime = new AbortController()
  let busy = false
  let last: { credential: string; receipt: Receipt } | undefined
  ctx.effect(() => () => {
    last = undefined
    lifetime.abort()
  })
  async function token() {
    const observed = last
    let value: string | undefined
    try { value = await resolveMineruToken(ctx) }
    catch (cause) {
      if (last === observed) last = undefined
      throw cause
    }
    if (observed && last === observed && (!value || observed.credential !== fingerprint(value))) last = undefined
    return value
  }
  return {
    recordLiveSuccess(
      credentialFingerprint: string,
      details?: { readonly extractor?: string; readonly blockCount?: number },
    ): void {
      if (lifetime.signal.aborted) return
      const fp = credentialFingerprint.trim()
      if (!fp) return
      const extractor = details?.extractor?.trim() || 'mineru-precise'
      const blockCount =
        typeof details?.blockCount === 'number' && Number.isSafeInteger(details.blockCount) && details.blockCount > 0
          ? details.blockCount
          : 1
      last = {
        credential: fp,
        receipt: {
          verified: true,
          degraded: false,
          reason: null,
          checkedAt: Date.now(),
          extractor,
          blockCount,
        },
      }
    },
    async status() {
      if (lifetime.signal.aborted || !last) return undefined
      const value = await token()
      return !lifetime.signal.aborted && value && last?.credential === fingerprint(value) ? { ...last.receipt } : undefined
    },
    async test(signal: AbortSignal): Promise<Receipt> {
      const active = AbortSignal.any([signal, lifetime.signal])
      active.throwIfAborted()
      const failure = (reason: string): Receipt => ({ verified: false, degraded: true, reason, checkedAt: Date.now() })
      if (busy) return failure('MINERU_TEST_BUSY')
      busy = true
      try {
        const value = await token()
        active.throwIfAborted()
        if (!value) return failure('MINERU_NOT_CONFIGURED')
        const deadline = AbortSignal.timeout(120_000)
        let receipt: Receipt
        try {
          const cloudSignal = AbortSignal.any([active, deadline])
          const out = await cloudMineru(samplePdf(), 1, value, true, fetchImpl ?? fetch, cloudSignal)
          cloudSignal.throwIfAborted()
          const sampleBlock = out.blocks.some(({ page, bbox, text }) => page === 1 && bbox !== null &&
            bbox[2]! > bbox[0]! && bbox[3]! > bbox[1]! && containsSample(text))
          receipt = out.extractor === 'mineru-precise' && containsSample(out.markdown) && sampleBlock
            ? { verified: true, degraded: false, reason: null, checkedAt: Date.now(), extractor: out.extractor, blockCount: out.blocks.length }
            : failure('MINERU_INVALID_RESULT')
        } catch (cause) {
          active.throwIfAborted()
          const code = cause instanceof ParseError ? cause.code : 'MINERU_UNAVAILABLE'
          receipt = failure(deadline.aborted ? 'MINERU_TIMEOUT' : code === 'HTTP_UNAVAILABLE' ? 'MINERU_UNAVAILABLE' : code)
        }
        const current = await token()
        active.throwIfAborted()
        if (current !== value) return failure('MINERU_CREDENTIAL_CHANGED')
        last = { credential: fingerprint(value), receipt }
        return { ...receipt }
      } catch (cause) {
        active.throwIfAborted()
        // A credential provider error may include private details. Never forward it to settings.
        if (cause instanceof ParseError && ['MINERU_CREDENTIAL_UNAVAILABLE', 'MINERU_CREDENTIAL_INVALID'].includes(cause.code)) return failure(cause.code)
        throw cause
      } finally { busy = false }
    },
  }
}
