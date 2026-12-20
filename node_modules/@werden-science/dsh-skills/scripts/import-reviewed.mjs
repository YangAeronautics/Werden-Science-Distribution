// Maintainer-only offline rebuild. Reads fixed Git objects, never runs upstream code.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const manifest = JSON.parse(readFileSync(new URL('./reviewed-files.json', import.meta.url), 'utf8'))
if (manifest.schema !== 1 || !/^[0-9a-f]{40}$/.test(manifest.commit) || !Array.isArray(manifest.files)) throw new Error('Invalid reviewed-files manifest')
const normalize = text => text.replace(/\r\n/g, '\n')
const digest = text => createHash('sha256').update(text).digest('hex')
export function checkedPath(path) {
  if (typeof path !== 'string' || isAbsolute(path) || !/^[\w./-]+$/.test(path) || path.split('/').some(p => ['', '.', '..'].includes(p))) throw new Error(`Unsafe manifest path: ${path}`)
  return path
}
export function verifiedText(raw, expected, path) {
  const text = normalize(new TextDecoder('utf-8', {fatal:true}).decode(raw))
  if (raw.length >= 2 * 1024 * 1024 || text.includes('\0') || digest(text) !== expected) throw new Error(`Review required: ${path}`)
  return text
}
/** Returns nothing until ALL approved inputs verify. The destination must not exist. */
export function rebuild(upstream, destination) {
  const out = resolve(destination)
  const seen = new Set()
  const rows = manifest.files.map(({path, sourcePath, sha256}) => {
    checkedPath(path)
    if (!path.startsWith('skills/') || seen.has(path.toLowerCase())) throw new Error(`Invalid output: ${path}`)
    seen.add(path.toLowerCase())
    if (sourcePath !== undefined && !checkedPath(sourcePath).startsWith('backend/cli/skills/')) throw new Error(`Invalid upstream source: ${sourcePath}`)
    const raw = sourcePath
      ? execFileSync('git', ['-C', resolve(upstream), 'show', `${manifest.commit}:${sourcePath}`], {maxBuffer: 2*1024*1024})
      : readFileSync(join(root, path))
    return [path, verifiedText(raw, sha256, path)]
  })
  if (!statSync(dirname(out)).isDirectory()) throw new Error('Destination parent must exist')
  mkdirSync(out) // EEXIST is a hard error, including existing symbolic links.
  for (const [path, text] of rows) {
    const target = join(out, path)
    mkdirSync(dirname(target), {recursive:true})
    writeFileSync(target, text, {flag:'wx'})
  }
  return rows.length
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.length !== 4) throw new Error('Usage: node import-reviewed.mjs <local-openscience-git-repo> <new-output-directory>')
  console.log(`Rebuilt ${rebuild(process.argv[2], process.argv[3])} reviewed files`)
}
