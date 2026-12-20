import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

interface SkillEffectAsset {
  readonly file: string
  readonly contentType: string
}

/** Static whitelist of bundled skill activation visual effects (no caller-supplied paths). */
export const SKILL_EFFECT_ASSETS: Readonly<Record<string, SkillEffectAsset>> = Object.freeze({
  'paper-whale': {
    file: 'whale-ingest-fx.mp4',
    contentType: 'video/mp4',
  },
  'whale-ingest': {
    file: 'whale-ingest-fx.mp4',
    contentType: 'video/mp4',
  },
})

const ASSETS_DIR = fileURLToPath(new URL('../assets/', import.meta.url))

export function resolveSkillEffectAssetPath(effectId: string): { path: string; contentType: string } | null {
  if (!Object.hasOwn(SKILL_EFFECT_ASSETS, effectId)) return null
  const entry = SKILL_EFFECT_ASSETS[effectId]!
  return {
    path: join(ASSETS_DIR, entry.file),
    contentType: entry.contentType,
  }
}

function parseSingleByteRange(header: string | undefined, size: number): { start: number; end: number } | 'invalid' | null {
  if (!header) return null
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim())
  if (!match) return 'invalid'
  const [, rawStart, rawEnd] = match
  if (!rawStart && !rawEnd) return 'invalid'
  if (!rawStart) {
    const suffix = Number(rawEnd)
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'invalid'
    const start = Math.max(0, size - suffix)
    return { start, end: size - 1 }
  }
  const start = Number(rawStart)
  const end = rawEnd ? Math.min(size - 1, Number(rawEnd)) : size - 1
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) {
    return 'invalid'
  }
  return { start, end }
}

/**
 * Serve a whitelisted skill activation effect media file with HTTP Range support (`200`/`206`).
 * Returns true if the route was handled, false if it does not match `skill-effects/:id`.
 */
export async function serveSkillEffect(
  route: string,
  req: IncomingMessage,
  res: ServerResponse,
  signal: AbortSignal,
): Promise<boolean> {
  const match = /^skill-effects\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(route)
  if (!match) return false

  const effectId = match[1]!
  const asset = resolveSkillEffectAssetPath(effectId)
  if (!asset) {
    if (!res.destroyed && !res.writableEnded) {
      res
        .writeHead(404, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        })
        .end(JSON.stringify({ code: 'SKILL_EFFECT_NOT_FOUND', message: `未找到技能特效素材：${effectId}` }))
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
        .end(JSON.stringify({ code: 'SKILL_EFFECT_MISSING', message: `技能特效文件缺失：${String(error)}` }))
    }
    return true
  }

  signal.throwIfAborted()
  const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined
  const parsedRange = parseSingleByteRange(rangeHeader, size)
  if (parsedRange === 'invalid') {
    if (!res.destroyed && !res.writableEnded) {
      res
        .writeHead(416, {
          'Content-Range': `bytes */${size}`,
          'Accept-Ranges': 'bytes',
          'X-Content-Type-Options': 'nosniff',
        })
        .end()
    }
    return true
  }

  const start = parsedRange ? parsedRange.start : 0
  const end = parsedRange ? parsedRange.end : size - 1
  const length = end - start + 1
  const headers: Record<string, string | number> = {
    'Content-Type': asset.contentType,
    'Content-Length': length,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  }
  if (parsedRange) {
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`
  }

  if (req.method === 'HEAD') {
    if (!res.destroyed && !res.writableEnded) {
      res.writeHead(parsedRange ? 206 : 200, headers).end()
    }
    return true
  }

  if (res.destroyed || res.writableEnded) return true
  res.writeHead(parsedRange ? 206 : 200, headers)

  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(asset.path, { start, end })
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
