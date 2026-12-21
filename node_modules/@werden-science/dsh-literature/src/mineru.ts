import { basename } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { inflateRawSync } from 'node:zlib'
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { normalizeBearerToken } from '@werden-science/dsh-contracts'
import { boundedBody, ParseError } from './fulltext.ts'

const key = credentialRef('MINERU_API_KEY')

/** All cloud callers resolve the same H37 reference anew, never a private environment fallback. */
export async function resolveMineruToken(ctx: Context) {
  let value: string | undefined
  try { value = (await ctx.get('credentials')?.resolve(key))?.value }
  catch (cause) { throw new ParseError('MINERU_CREDENTIAL_UNAVAILABLE', '无法读取 MinerU 凭据', cause) }
  return mineruToken(value)
}

function mineruToken(value: string | undefined) {
  const token = normalizeBearerToken(value)
  if (token === null) throw new ParseError('MINERU_CREDENTIAL_INVALID', '请只填写一个 MinerU API Token，不含引号、换行或重复的 Bearer 前缀。')
  return token
}

export interface Block {
  text: string
  page: number | null
  bbox: number[] | null
  kind: string
}
export interface Extraction {
  blocks: Block[]
  quality: 'layout' | 'text-only'
  markdown: string
  contentList: unknown
  images: Map<string, Buffer>
  extractor: string
}
const cap = 128 * 1024 * 1024
const bad = (message: string, cause?: unknown) =>
  new ParseError('MINERU_INVALID_RESULT', message, cause)
const strings = (v: unknown): string =>
  typeof v === 'string'
    ? v
    : Array.isArray(v)
      ? v.filter((x) => typeof x === 'string').join('\n')
      : ''
export function stripOcrDescenderSubTags(raw: string): string {
  return raw
    .replace(/<(?:sub|sup)>([a-z]{1,3})<\/(?:sub|sup)>(?=[a-z])/g, '$1')
    .replace(/([a-z]{2,})<(?:sub|sup)>([gpqyj])<\/(?:sub|sup)>(?![A-Za-z0-9])/g, '$1$2')
}

export function layout(
  content: string,
  markdown: string,
  images: Map<string, Buffer>,
  extractor: string,
): Extraction {
  let raw: unknown
  try { raw = JSON.parse(content) }
  catch (cause) { throw bad('无效的 content_list JSON', cause) }
  if (!Array.isArray(raw) || raw.length > 100000)
    throw bad('无效的 content_list')
  const blocks: Block[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') throw bad('无效的版面块')
    const kind = typeof item.type === 'string' ? item.type : 'text'
    const text = stripOcrDescenderSubTags([
      item.text,
      item.image_caption,
      item.image_footnote,
      item.table_caption,
      item.table_body,
      item.table_footnote,
      item.list_items,
    ]
      .map(strings)
      .filter(Boolean)
      .join('\n'))
      .trim()
    if (!text) continue
    const page =
      Number.isSafeInteger(item.page_idx) && item.page_idx >= 0
        ? item.page_idx + 1
        : null
    const box = item.bbox
    const bbox =
      page !== null &&
      Array.isArray(box) &&
      box.length === 4 &&
      box.every(Number.isFinite) &&
      box[2] >= box[0] &&
      box[3] >= box[1]
        ? box
        : null
    blocks.push({ kind, text, page, bbox })
  }
  if (!blocks.length) throw bad('未发现可引用版面块')
  return {
    quality: 'layout',
    blocks,
    markdown,
    images,
    contentList: raw,
    extractor,
  }
}
// Only materialize regular known files. Bound actual inflated bytes, not just ZIP metadata.
export function readZip(zip: Buffer) {
  const files = new Map<string, Buffer>(),
    names = new Set<string>()
  let end = zip.length - 22
  for (
    ;
    end >= Math.max(0, zip.length - 65557) &&
    zip.readUInt32LE(end) !== 0x06054b50;
    end--
  ) {
    /* seek end record */
  }
  if (end < 0 || end + 22 > zip.length || zip.readUInt32LE(end) !== 0x06054b50)
    throw bad('无效 ZIP')
  let p = zip.readUInt32LE(end + 16),
    total = 0
  const count = zip.readUInt16LE(end + 10)
  if (count > 4096) throw bad('ZIP 条目过多')
  for (let i = 0; i < count; i++) {
    if (p + 46 > end || zip.readUInt32LE(p) !== 0x02014b50)
      throw bad('ZIP 目录损坏')
    const n = zip.readUInt16LE(p + 28),
      size = zip.readUInt32LE(p + 20),
      raw = zip.readUInt32LE(p + 24),
      method = zip.readUInt16LE(p + 10),
      local = zip.readUInt32LE(p + 42),
      name = zip.toString('utf8', p + 46, p + 46 + n)
    p += 46 + n + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32)
    if (
      !name ||
      /[\\:\x00-\x1f]/.test(name) ||
      name.startsWith('/') ||
      name.split('/').some((c) => c === '..' || c === '.') ||
      names.has(name.toLowerCase())
    )
      throw bad('ZIP 含不安全路径或重复条目')
    names.add(name.toLowerCase())
    if (
      !/(?:^|\/)(?:full\.md|[^/]*content_list\.json|images\/[\w-]+\.(?:png|jpe?g|webp))$/i.test(
        name,
      )
    )
      continue
    if (
      total + raw > cap ||
      local + 30 > end ||
      zip.readUInt32LE(local) !== 0x04034b50
    )
      throw bad('ZIP 过大或损坏')
    const start =
      local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
    if (start + size > end) throw bad('ZIP 数据越界')
    const data = zip.subarray(start, start + size)
    const bytes =
      method === 0
        ? data
        : method === 8
          ? inflateRawSync(data, { maxOutputLength: Math.max(raw, 1) })
          : null
    if (!bytes || bytes.length !== raw) throw bad('ZIP 数据损坏')
    total += raw
    files.set(name, bytes)
  }
  return extractFiles(files, 'mineru-precise')
}
function extractFiles(files: Map<string, Buffer>, extractor: string) {
  const lists = [...files.keys()].filter((k) =>
    /(^|\/)[^/]*content_list\.json$/.test(k),
  )
  if (lists.length !== 1) throw bad('需唯一 content_list.json')
  const key = lists[0]!,
    dir = key.slice(0, key.lastIndexOf('/') + 1),
    images = new Map<string, Buffer>()
  for (const [name, data] of files)
    if (
      name.startsWith(dir + 'images/') &&
      /^[\w-]+\.(png|jpe?g|webp)$/i.test(name.slice(dir.length + 7))
    )
      images.set(basename(name), data)
  const md = files.get(dir + 'full.md') ?? files.get(dir + 'source.md')
  const out = layout(
    files.get(key)!.toString(),
    md?.toString() ?? '',
    images,
    extractor,
  )
  if (!md) out.markdown = out.blocks.map((b) => b.text).join('\n\n')
  return out
}
function signed(value: unknown, purpose: 'upload' | 'download') {
  const u = typeof value === 'string' ? URL.parse(value) : null
  if (
    !u ||
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    u.port ||
    !(/(^|\.)(mineru\.net|aliyuncs\.com|myqcloud\.com)$/.test(u.hostname) ||
      (purpose === 'download' && u.hostname === 'cdn-mineru.openxlab.org.cn'))
  )
    throw bad('无效的文件服务地址')
  return u.href
}
export async function cloudMineru(
  bytes: Buffer,
  pages: number,
  token: string | undefined,
  allow: boolean,
  request: typeof fetch,
  signal: AbortSignal,
): Promise<Extraction> {
  if (!allow) throw new ParseError('CLOUD_UPLOAD_DISABLED', '管理员未启用云端上传')
  const credential = mineruToken(token)
  if (!credential) throw new ParseError('MINERU_NOT_CONFIGURED', '未配置 MinerU API Key')
  if (pages > 200)
    throw new ParseError('MINERU_LIMIT', '超过 MinerU 页数或大小上限')
  const base = 'https://mineru.net',
    prefix = '/api/v4',
    headers: Record<string, string> = { 'content-type': 'application/json', authorization: `Bearer ${credential}` }
  async function send(url: string, init: RequestInit, retryRead: boolean): Promise<Response> {
    // Creation and upload mutate one job. Retry only idempotent reads.
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted()
      let res: Response
      try {
        res = await request(url, { ...init, redirect: 'error', signal })
      } catch (err) {
        signal.throwIfAborted()
        if (err instanceof ParseError) throw err
        if (!retryRead || attempt >= 2 || !(err instanceof TypeError)) {
          throw new ParseError('MINERU_UNAVAILABLE', '无法连接 MinerU 文件或任务服务')
        }
        await sleep(500 * (attempt + 1), undefined, { signal })
        continue
      }
      if (!retryRead || attempt >= 2 || ![408, 502, 503, 504].includes(res.status)) return res
      await res.body?.cancel()
      await sleep(500 * (attempt + 1), undefined, { signal })
    }
  }
  async function api(path: string, body?: unknown) {
    const res = await send(base + path, {
      method: body ? 'POST' : 'GET',
      headers,
      ...(body ? { body: JSON.stringify(body) } : {}),
    }, !body)
    if (res.status === 401 || res.status === 403 || res.status === 429) {
      await res.body?.cancel()
      throw res.status === 429
        ? new ParseError('MINERU_QUOTA', 'MinerU 额度不足')
        : new ParseError('MINERU_AUTH', 'MinerU 拒绝当前凭据，请检查 API Token 有效期和解析权限后重新验证。')
    }
    const text = (await boundedBody(res, 1024 * 1024, signal)).toString()
    let json
    try { json = JSON.parse(text) }
    catch { throw bad('MinerU 返回了无效 JSON') }
    if (json?.code !== 0 || !json.data) throw bad('MinerU 请求未成功')
    return json.data
  }
  const info = await api(prefix + '/file-urls/batch', { files: [{ name: 'source.pdf' }], model_version: 'vlm' })
  const id = info.batch_id
  if (typeof id !== 'string' || !/^[\w-]+$/.test(id)) throw bad('缺少任务 ID')
  const put = await send(
    signed(info.file_urls?.[0], 'upload'),
    { method: 'PUT', body: new Uint8Array(bytes) },
    false,
  )
  await put.body?.cancel()
  if (put.status === 413) throw new ParseError('MINERU_FILE_TOO_LARGE', 'PDF 超出 MinerU 云端单文件体积上限')
  if (!put.ok) throw bad('PDF 上传未完成')
  for (let i = 0; i < 60; i++) {
    if (i) await sleep(1500, undefined, { signal })
    const data = await api(
      prefix + '/extract-results/batch/' + id,
    )
    const result = data.extract_result?.[0]
    if (result?.state === 'failed') throw bad('MinerU 解析失败')
    if (result?.state !== 'done') continue
    const payload = await boundedBody(
      await send(signed(result.full_zip_url, 'download'), {}, true),
      cap,
      signal,
    )
    return readZip(payload)
  }
  throw new ParseError('MINERU_TIMEOUT', 'MinerU 未在期限内返回')
}
