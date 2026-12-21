import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Rights holder confirmed public MIT distribution of the original avatar assets on 2026-12-20. */
export const RESEARCH_AGENT_AVATAR_LICENSE =
  '自有原创设计资产（MIT License；Copyright (c) 2026 Werden Science Contributors）'

export const RESEARCH_AGENT_AVATAR_IDS = Object.freeze([
  'coordinator',
  'literature-search',
  'paper-reading',
  'experiment-design',
  'data-analysis',
  'academic-writing',
  'peer-review',
  'ideation',
  'math-reasoning',
  'code-development',
  'evidence-verification',
  'knowledge-curation',
  'chart-visualization',
  'project-planning',
  'presentation',
  'academic-translation',
] as const)

const AVATAR_ID_SET = new Set<string>(RESEARCH_AGENT_AVATAR_IDS)

/** Map requested size directory (including 512w srcSet) onto packaged PNG sizes (32/64/128/256). */
const PACKAGED_SIZE: Readonly<Record<string, string>> = Object.freeze({
  '32': '32',
  '64': '64',
  '128': '128',
  '256': '256',
  '512': '256',
})

const AVATARS_DIR = fileURLToPath(new URL('../assets/research-agent-avatars/png/', import.meta.url))
const AVATAR_BUFFER_CACHE = new Map<string, Buffer>()

export function resolveResearchAgentAvatarPath(sizeDir: string, fileName: string): { path: string; contentType: string } | null {
  if (!Object.hasOwn(PACKAGED_SIZE, sizeDir)) return null
  const match = /^([a-z0-9-]+)\.png$/.exec(fileName)
  if (!match) return null
  const id = match[1]!
  if (!AVATAR_ID_SET.has(id)) return null
  return {
    path: join(AVATARS_DIR, PACKAGED_SIZE[sizeDir]!, `${id}.png`),
    contentType: 'image/png',
  }
}

/**
 * Serve allowlisted research agent avatar PNGs over `/werden/api/research-agent-avatars/:size/:id.png`.
 * Returns true if the route was handled, false otherwise.
 */
export async function serveResearchAgentAvatar(
  route: string,
  req: IncomingMessage,
  res: ServerResponse,
  signal: AbortSignal,
): Promise<boolean> {
  const match = /^research-agent-avatars\/([^/]+)\/([^/]+)$/.exec(route)
  if (!match) return false

  const [, sizeDir, fileName] = match
  const asset = resolveResearchAgentAvatarPath(sizeDir!, fileName!)
  if (!asset) {
    if (!res.destroyed && !res.writableEnded) {
      res
        .writeHead(404, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        })
        .end(JSON.stringify({ code: 'RESEARCH_AGENT_AVATAR_NOT_FOUND', message: `未找到科研智能体头像：${sizeDir}/${fileName}` }))
    }
    return true
  }

  let buf = AVATAR_BUFFER_CACHE.get(asset.path)
  if (!buf) {
    try {
      const data = await readFile(asset.path)
      if (data.byteLength <= 0) throw new Error('EMPTY_ASSET')
      buf = data
      AVATAR_BUFFER_CACHE.set(asset.path, buf)
    } catch (error) {
      if (!res.destroyed && !res.writableEnded) {
        res
          .writeHead(404, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          })
          .end(JSON.stringify({ code: 'RESEARCH_AGENT_AVATAR_MISSING', message: `头像文件缺失：${String(error)}` }))
      }
      return true
    }
  }

  signal.throwIfAborted()
  const headers: Record<string, string | number> = {
    'Content-Type': asset.contentType,
    'Content-Length': buf.byteLength,
    'Cache-Control': 'private, max-age=86400, no-transform',
    'X-Content-Type-Options': 'nosniff',
  }

  if (req.method === 'HEAD') {
    if (!res.destroyed && !res.writableEnded) res.writeHead(200, headers).end()
    return true
  }

  if (res.destroyed || res.writableEnded) return true
  res.writeHead(200, headers).end(buf)
  return true
}
