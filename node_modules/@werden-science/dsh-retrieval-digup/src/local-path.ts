import { execFile } from 'node:child_process'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { join, parse, sep } from 'node:path'
import { promisify } from 'node:util'
import { HarnessError } from '@deepseek-ai/dsh-error'

export type LocalImportFailure = 'DIGUP_LOCAL_INVALID' | 'DIGUP_LOCAL_MISSING' | 'DIGUP_LOCAL_INTEGRITY' | 'DIGUP_LOCAL_BUSY' | 'DIGUP_LOCAL_FAILED'
export class LocalImportError extends HarnessError {
  declare readonly code: LocalImportFailure
  constructor(code: LocalImportFailure, cause?: unknown) { super(code, code, {cause}) }
}

export const localPathKey = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path
const exec = promisify(execFile)
const winDevice = /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i

function absoluteParts(input: string) {
  if (typeof input !== 'string' || /[\x00-\x1f]/.test(input)) throw new LocalImportError('DIGUP_LOCAL_INVALID')
  const windows = process.platform === 'win32'
  const path = windows ? input.replaceAll('/', '\\') : input
  if (windows ? !/^[a-z]:\\/i.test(path) : !path.startsWith('/') || path.startsWith('//')) throw new LocalImportError('DIGUP_LOCAL_INVALID')
  const root = parse(path).root
  const parts = path.slice(root.length).split(sep).filter(Boolean)
  if (parts.some(part => part === '.' || part === '..' || (windows && (/[<>:"|?*]|[ .]$/.test(part) || winDevice.test(part))))) {
    throw new LocalImportError('DIGUP_LOCAL_INVALID')
  }
  return {root, parts}
}

function contains(root: string, path: string) {
  return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)
}

// Only filesystems known to keep file I/O local are accepted; unknown/FUSE/network filesystems fail closed.
const linuxLocal = new Set(['ext2','ext3','ext4','xfs','btrfs','f2fs','jfs','zfs','bcachefs','nilfs2','vfat','exfat','ntfs3','iso9660','udf','tmpfs','ramfs','overlay'])
const macLocal = new Set(['apfs','hfs','msdos','exfat','ntfs','udf','cd9660','ufs'])
const unescapeMount = (path: string) => path.replace(/\\([0-7]{3})/g, (_, octal: string) => String.fromCharCode(Number.parseInt(octal, 8)))

async function unixLocal(path: string, signal: AbortSignal) {
  type Mount = {path: string; local: boolean}
  let mounts: Mount[]
  if (process.platform === 'linux') {
    const listing = await readFile('/proc/self/mountinfo', {encoding:'utf8', signal})
    mounts = listing.trimEnd().split('\n').map(line => {
      const [fields, fs] = line.split(' - ')
      const mount = fields?.split(' ')[4]
      if (!mount || !fs) throw new LocalImportError('DIGUP_LOCAL_INVALID')
      return {path:unescapeMount(mount),local:linuxLocal.has(fs.split(' ')[0]!)}
    })
  } else if (process.platform === 'darwin') {
    const {stdout} = await exec('/sbin/mount', [], {signal,timeout:5000,maxBuffer:1024*1024})
    mounts = stdout.trimEnd().split('\n').map(line => {
      // Refuse ambiguous display names rather than accidentally matching a parent local mount.
      const chunks = line.split(' on ')
      const match = chunks.length === 2 && /^(\/.*) \(([^()]*)\)$/.exec(chunks[1]!)
      if (!match || match[1]!.includes(' (') || match[1]!.includes('\\')) throw new LocalImportError('DIGUP_LOCAL_INVALID')
      const options = match[2]!.split(', ')
      return {path:match[1]!,local:macLocal.has(options[0]!) && options.includes('local')}
    })
  } else throw new LocalImportError('DIGUP_LOCAL_INVALID')
  // Each ancestor must stay local: even reaching a nested local mount may traverse a remote parent.
  const key = (value: string) => process.platform === 'darwin' ? value.normalize('NFD').toLowerCase() : value
  const ancestors = mounts.filter(mount => contains(key(mount.path),key(path)))
  if (!ancestors.length || ancestors.some(mount => !mount.local)) throw new LocalImportError('DIGUP_LOCAL_INVALID')
}

// Check drive mapping and all reparse points, including ones Node's lstat may not classify as links.
// Paths are data in one environment variable, never part of the PowerShell program.
const windowsCheck = String.raw`
$ErrorActionPreference = 'Stop'
$paths = $env:WERDEN_DIGUP_LOCAL_PATHS.Split([char]10)
$drive = [System.IO.DriveInfo]::new([System.IO.Path]::GetPathRoot($paths[0]))
if ($drive.DriveType -notin @('Fixed','Removable','CDRom','Ram')) { exit 10 }
foreach ($path in $paths) {
  try { $attr = [System.IO.File]::GetAttributes($path) }
  catch {
    if ($_.Exception.InnerException -is [System.IO.FileNotFoundException] -or $_.Exception.InnerException -is [System.IO.DirectoryNotFoundException]) { continue }
    throw
  }
  if ($attr -band [System.IO.FileAttributes]::ReparsePoint) { exit 10 }
}
exit 0
`

async function checkLocal(path: string, ancestors: string[], signal: AbortSignal) {
  if (process.platform !== 'win32') return unixLocal(path,signal)
  const systemRoot = process.env.SystemRoot
  if (!systemRoot) throw new LocalImportError('DIGUP_LOCAL_INVALID')
  absoluteParts(systemRoot)
  try {
    await exec(join(systemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoProfile','-NonInteractive','-Command',windowsCheck],
      {signal,timeout:10000,maxBuffer:32*1024,windowsHide:true,env:{SystemRoot:systemRoot,windir:systemRoot,WERDEN_DIGUP_LOCAL_PATHS:ancestors.join('\n')}})
  } catch (cause) {
    signal.throwIfAborted()
    if ((cause as {code?:unknown}).code === 10) throw new LocalImportError('DIGUP_LOCAL_INVALID', cause)
    throw cause
  }
}

export async function localDirectory(input: string, signal: AbortSignal, allowMissing = false, names: readonly string[] = []): Promise<string> {
  signal.throwIfAborted()
  const {root,parts} = absoluteParts(input)
  const ancestors = [root]
  for (const part of parts) ancestors.push(join(ancestors.at(-1)!,part))
  const path = ancestors.at(-1)!
  const filePaths = names.map(name => join(path,name))
  if (process.platform === 'win32') await checkLocal(path,[...ancestors,...filePaths],signal)
  else for (const candidate of [path,...filePaths]) await checkLocal(candidate,[candidate],signal)
  for (const ancestor of ancestors) {
    signal.throwIfAborted()
    try {
      if (!(await lstat(ancestor)).isDirectory() || localPathKey(await realpath(ancestor)) !== localPathKey(ancestor)) {
        throw new LocalImportError('DIGUP_LOCAL_INVALID')
      }
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause
      if (!allowMissing) throw new LocalImportError('DIGUP_LOCAL_MISSING', cause)
      return path
    }
  }
  return path
}

export async function requireCanonicalPath(path: string) {
  if (localPathKey(await realpath(path)) !== localPathKey(path)) throw new LocalImportError('DIGUP_LOCAL_INVALID')
}

export const overlapsLocalPath = (left: string, right: string) =>
  contains(localPathKey(left),localPathKey(right)) || contains(localPathKey(right),localPathKey(left))
