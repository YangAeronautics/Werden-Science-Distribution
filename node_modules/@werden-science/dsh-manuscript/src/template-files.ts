import { lstat, readdir, readFile } from 'node:fs/promises'
import { Agent, get } from 'node:https'
import { join } from 'node:path'
import { crc32, inflateRawSync } from 'node:zlib'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { fail } from './common.ts'

const limit = 32 * 1024 * 1024
const allowed = /\.(?:tex|sty|cls|bst|bib|clo|def|cfg|bbx|cbx|pdf|png|jpg|jpeg|eps)$/i
const invalid = (): never => fail('模板压缩包损坏、路径不安全或超过大小限制', 'INVALID_TEMPLATE_ARCHIVE')

function checkPath(name: string) {
  if (!name || /[\\:\x00-\x1f]/.test(name) || name.replace(/\/$/, '').split('/').some(part => !part || /[. ]$/.test(part))) invalid()
}

export function readTemplateZip(zip: Buffer) {
  const files = new Map<string, Buffer>()
  const seen = new Set<string>()
  let end = zip.length - 22
  while (end >= Math.max(0, zip.length - 65557) && zip.readUInt32LE(end) !== 0x06054b50) end--
  if (end < Math.max(0, zip.length - 65557) || zip.length > limit || end + 22 + zip.readUInt16LE(end + 20) !== zip.length) invalid()
  let cursor = zip.readUInt32LE(end + 16), total = 0
  const count = zip.readUInt16LE(end + 10)
  if (count > 1024 || cursor + zip.readUInt32LE(end + 12) !== end) invalid()
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > end || zip.readUInt32LE(cursor) !== 0x02014b50) invalid()
    const local = zip.readUInt32LE(cursor + 42), method = zip.readUInt16LE(cursor + 10)
    const compressed = zip.readUInt32LE(cursor + 20), size = zip.readUInt32LE(cursor + 24)
    const length = zip.readUInt16LE(cursor + 28), checksum = zip.readUInt32LE(cursor + 16)
    const name = zip.toString('utf8', cursor + 46, cursor + 46 + length)
    checkPath(name)
    if (seen.has(name.toLowerCase()) || (zip.readUInt16LE(cursor + 40) & 0xf000) === 0xa000 ||
        zip.readUInt16LE(cursor + 8) & 1 || ![0, 8].includes(method) || (total += size) > limit ||
        local + 30 > end || zip.readUInt32LE(local) !== 0x04034b50 || zip.readUInt16LE(local + 26) !== length ||
        zip.toString('utf8', local + 30, local + 30 + length) !== name) invalid()
    seen.add(name.toLowerCase())
    cursor += 46 + length + zip.readUInt16LE(cursor + 30) + zip.readUInt16LE(cursor + 32)
    const offset = local + 30 + length + zip.readUInt16LE(local + 28)
    if (offset + compressed > zip.readUInt32LE(end + 16) || cursor > end) invalid()
    if (!allowed.test(name) || name.split('/').some(part => part.startsWith('.') || part === '__MACOSX')) continue
    const data = zip.subarray(offset, offset + compressed)
    let bytes: Buffer
    try { bytes = method === 0 ? data : inflateRawSync(data, { maxOutputLength: Math.max(1, size) }) }
    catch (cause) { throw new HarnessError('无法解压模板', 'INVALID_TEMPLATE_ARCHIVE', { cause }) }
    if (bytes.length !== size || crc32(bytes) !== checksum) invalid()
    files.set(name, bytes)
  }
  if (cursor !== end) invalid()
  return files
}

async function localFiles(path: string, signal: AbortSignal) {
  const root = await lstat(path)
  if (root.isFile() && root.nlink === 1 && root.size <= limit && /\.zip$/i.test(path)) return readTemplateZip(await readFile(path, { signal }))
  if (!root.isDirectory()) fail('请选择模板目录或 ZIP 文件', 'INVALID_TEMPLATE_PATH')
  const files = new Map<string, Buffer>()
  let total = 0, count = 0
  async function visit(prefix: string) {
    for (const leaf of await readdir(join(path, prefix))) {
      signal.throwIfAborted()
      if (leaf.startsWith('.')) continue
      const name = prefix + leaf
      checkPath(name)
      const file = join(path, name), stat = await lstat(file)
      if (++count > 1024 || name.split('/').length > 8 || stat.isSymbolicLink()) invalid()
      if (stat.isDirectory()) await visit(`${name}/`)
      else if (allowed.test(name)) {
        if (!stat.isFile() || stat.nlink !== 1 || (total += stat.size) > limit) invalid()
        files.set(name, await readFile(file, { signal }))
      }
    }
  }
  await visit('')
  return files
}

async function bounded(stream: AsyncIterable<Uint8Array>) {
  const chunks: Uint8Array[] = []
  let total = 0
  for await (const chunk of stream) {
    if ((total += chunk.byteLength) > limit) invalid()
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function download(url: string, signal: AbortSignal, fetcher?: typeof fetch) {
  if (fetcher) {
    const response = await fetcher(url, { signal })
    if (!response.ok || !response.body) fail(`模板下载失败 HTTP ${response.status}`, 'TEMPLATE_DOWNLOAD_FAILED')
    return bounded(response.body)
  }
  const proxy = process.env.https_proxy || process.env.HTTPS_PROXY || process.env.http_proxy || process.env.HTTP_PROXY
  const agent = new Agent({ proxyEnv: { ...process.env, ...(proxy && { HTTPS_PROXY: proxy }) } })
  try {
    let target = new URL(url)
    for (let hop = 0; hop < 4; hop++) {
      if (target.protocol !== 'https:' || !['github.com', 'codeload.github.com'].includes(target.host)) invalid()
      const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
        get(target, { signal, agent }, resolve).on('error', reject)
      })
      if (response.statusCode === 200) return await bounded(response)
      response.destroy()
      if (!response.headers.location || ![301, 302, 303, 307, 308].includes(response.statusCode ?? 0)) break
      target = new URL(response.headers.location, target)
    }
    fail('无法下载官方模板，请改用本地 ZIP', 'TEMPLATE_DOWNLOAD_FAILED')
  } finally { agent.destroy() }
}

export async function templateFiles(source: { localPath?: string; sourceUrl?: string; fetch?: typeof fetch }, signal: AbortSignal) {
  try {
    const files = source.localPath ? await localFiles(source.localPath, signal)
      : readTemplateZip(await download(source.sourceUrl!, AbortSignal.any([signal, AbortSignal.timeout(45_000)]), source.fetch))
    const roots = [...files.keys()].filter(name => /(^|\/)main\.tex$/.test(name))
    const entry = files.has('main.tex') ? 'main.tex' : roots.length === 1 ? roots[0] : undefined
    if (!entry) fail('模板必须有唯一的 main.tex 入口', 'INVALID_TEMPLATE')
    const prefix = entry.slice(0, -8)
    const result = new Map<string, Buffer>()
    for (const [name, bytes] of files) if (name.startsWith(prefix)) result.set(name.slice(prefix.length), bytes)
    return result
  } catch (cause) {
    signal.throwIfAborted()
    if (cause instanceof HarnessError) throw cause
    throw new HarnessError('模板读取失败，请检查本地路径、代理或改用离线模板', 'TEMPLATE_READ_FAILED', { cause })
  }
}
