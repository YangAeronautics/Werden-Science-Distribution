import { readFile } from 'node:fs/promises'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'

// Use the exact pinned manifest that the Python institutional route checks as well.
const manifest = new URL('../python/institutional/webvpn-schools.json', import.meta.url)
async function directory(signal: AbortSignal) {
  const data: unknown = JSON.parse(await readFile(manifest, { encoding: 'utf8', signal }))
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new ToolArgsError(['INVALID_SCHOOL_DIRECTORY'])
  return Object.entries(data).map(([schoolId, host]) => {
    if (typeof host !== 'string' || !/^(?:[a-z\d-]+\.)+edu\.cn$/.test(host)) throw new ToolArgsError(['INVALID_SCHOOL_DIRECTORY'])
    return { schoolId, entryUrl: `https://${host}/` }
  })
}
export async function searchSchools(query: string, offset: number, signal: AbortSignal) {
  if (query.length > 80 || !Number.isSafeInteger(offset) || offset < 0) throw new ToolArgsError(['INVALID_SCHOOL_QUERY'])
  const needle = query.trim().toLowerCase()
  const hits = (await directory(signal)).filter(row => row.schoolId.includes(needle) || row.entryUrl.includes(needle))
  return { schools: hits.slice(offset, offset + 25), total: hits.length, offset, nextOffset: offset + 25 < hits.length ? offset + 25 : -1 }
}
export async function selectedSchool(schoolId: string, signal: AbortSignal) {
  const hit = (await directory(signal)).find(row => row.schoolId === schoolId)
  if (!hit) throw new ToolArgsError(['UNKNOWN_SCHOOL: 从 schools 结果选择确切 schoolId'])
  return { method: 'webvpn' as const, entryUrl: hit.entryUrl }
}
