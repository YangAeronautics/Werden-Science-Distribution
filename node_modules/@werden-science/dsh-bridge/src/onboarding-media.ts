import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

export const ONBOARDING_MEDIA_CODES = Object.freeze([
  'G01', 'G02', 'G03', 'G04', 'G05', 'G06', 'G07', 'G08', 'G09',
  'G10a', 'G10b', 'G10c', 'G10d',
  'G11', 'G12', 'G13', 'G14', 'G15', 'G16', 'G17',
] as const)

interface OnboardingMediaEntry {
  readonly file: string
  readonly contentType: string
}

const ENTRIES: Record<string, OnboardingMediaEntry> = {}
for (const code of ONBOARDING_MEDIA_CODES) {
  ENTRIES[`${code}.gif`] = { file: `${code}.gif`, contentType: 'image/gif' }
  ENTRIES[`${code}-poster.png`] = { file: `${code}-poster.png`, contentType: 'image/png' }
}

/** Static allowlist of bundled first-run onboarding GIF & poster assets (no caller-supplied paths). */
export const ONBOARDING_MEDIA_ASSETS: Readonly<Record<string, OnboardingMediaEntry>> = Object.freeze(ENTRIES)

const ONBOARDING_DIR = fileURLToPath(new URL('../assets/onboarding/', import.meta.url))

export function resolveOnboardingMediaPath(fileName: string): { path: string; contentType: string } | null {
  if (!Object.hasOwn(ONBOARDING_MEDIA_ASSETS, fileName)) return null
  const entry = ONBOARDING_MEDIA_ASSETS[fileName]!
  return {
    path: join(ONBOARDING_DIR, entry.file),
    contentType: entry.contentType,
  }
}

/**
 * Serve a whitelisted first-run onboarding GIF or PNG poster over the same-origin `/werden/api` prefix.
 * Returns true if the route was handled (`onboarding-media/:file`), false otherwise.
 */
export async function serveOnboardingMedia(
  route: string,
  req: IncomingMessage,
  res: ServerResponse,
  signal: AbortSignal,
): Promise<boolean> {
  const match = /^onboarding-media\/([^/]+)$/.exec(route)
  if (!match) return false

  const fileName = match[1]!
  const asset = resolveOnboardingMediaPath(fileName)
  if (!asset) {
    if (!res.destroyed && !res.writableEnded) {
      res
        .writeHead(404, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        })
        .end(JSON.stringify({ code: 'ONBOARDING_MEDIA_NOT_FOUND', message: `未找到首启演示素材：${fileName}` }))
    }
    return true
  }

  let size: number
  try {
    const info = await stat(asset.path)
    if (!info.isFile() || info.size <= 0) throw new Error('EMPTY_ASSET')
    size = info.size
  } catch (error) {
    if (!res.destroyed && !res.writableEnded) {
      res
        .writeHead(404, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        })
        .end(JSON.stringify({ code: 'ONBOARDING_MEDIA_MISSING', message: `首启演示文件缺失：${String(error)}` }))
    }
    return true
  }

  signal.throwIfAborted()
  const headers: Record<string, string | number> = {
    'Content-Type': asset.contentType,
    'Content-Length': size,
    'Cache-Control': 'private, max-age=3600, no-transform',
    'X-Content-Type-Options': 'nosniff',
  }

  if (req.method === 'HEAD') {
    if (!res.destroyed && !res.writableEnded) {
      res.writeHead(200, headers).end()
    }
    return true
  }

  if (res.destroyed || res.writableEnded) return true
  res.writeHead(200, headers)

  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(asset.path)
    const onAbort = () => {
      stream.destroy()
      resolve()
    }
    signal.addEventListener('abort', onAbort, { once: true })
    stream.once('error', err => {
      signal.removeEventListener('abort', onAbort)
      if (!res.destroyed && !res.writableEnded) res.destroy()
      reject(err)
    })
    res.once('close', () => {
      signal.removeEventListener('abort', onAbort)
      stream.destroy()
      resolve()
    })
    res.once('finish', () => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    })
    stream.pipe(res)
  })
  return true
}
