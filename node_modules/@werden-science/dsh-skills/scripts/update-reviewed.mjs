// Maintainer-only: updating the lock is an explicit review decision. Default is a dry run.
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkedPath } from './import-reviewed.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const lock = new URL('./reviewed-files.json', import.meta.url)
const manifest = JSON.parse(readFileSync(lock, 'utf8'))
const old = new Map(manifest.files.map(row => [row.path, row]))
const changed = new Set()
function walk(dir) {
  return readdirSync(join(root, dir), {withFileTypes:true}).flatMap(entry => {
    const path = checkedPath(`${dir}/${entry.name}`)
    if (entry.isDirectory()) return walk(path)
    if (!entry.isFile()) throw new Error(`Unsupported asset: ${path}`)
    const raw = readFileSync(join(root,path))
    const text = new TextDecoder('utf-8',{fatal:true}).decode(raw).replace(/\r\n/g,'\n')
    if (raw.length >= 2*1024*1024 || text.includes('\0')) throw new Error(`Unsupported asset: ${path}`)
    const sha256 = createHash('sha256').update(text).digest('hex')
    const prior = old.get(path)
    if (prior?.sha256 === sha256) return [prior]
    changed.add(path)
    // Only retain an unambiguous exact byte match, never guess provenance from a name.
    const sources = new Set(manifest.files.filter(row => row.sha256 === sha256 && row.sourcePath).map(row => row.sourcePath))
    const [sourcePath] = sources
    return [{path, sha256, ...(sources.size === 1 ? {sourcePath} : {})}]
  })
}
const files = walk('skills').sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
const paths = new Set(files.map(row => row.path))
for (const path of old.keys()) if (!paths.has(path)) changed.add(path)
const approved = process.argv.slice(2)
if (!approved.length) {
  console.log([...changed].sort().join('\n'))
} else {
  // A concurrent asset edit between the dry run and approval changes the candidate digest.
  const payload = JSON.stringify({...manifest, files}, null, 2) + '\n'
  const digest = createHash('sha256').update(payload).digest('hex')
  if (approved.length === 1 && approved[0] === '--fingerprint') console.log(digest)
  else if (approved.length === 2 && approved[0] === '--approve' && approved[1] === digest) writeFileSync(lock, payload)
  else throw new Error('Approval mismatch. Review changed paths and use --fingerprint before --approve <digest>.')
}
