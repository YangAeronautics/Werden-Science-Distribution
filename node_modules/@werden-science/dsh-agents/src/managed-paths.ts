import { lstatSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve } from 'node:path'

const protectedPath = /^(?:(?:\.werden|assets|versions)(?:\/|$)|objects(?:$|\/[^/]+(?:$|\/(?:\.[^/]*|object\.json|versions|assets|draft)(?:\/|$))))/i

function managedTarget(raw: string, root: string, cwd: string): boolean {
  const target = raw.trim().replace(/^(['"])(.*)\1$/, '$2').replaceAll('\\', '/')
  if (!target) return false
  const absolute = resolve(cwd, target)
  const local = relative(root, absolute).replaceAll('\\', '/')
  if (local === '..' || local.startsWith('../') || isAbsolute(local)) {
    return !isAbsolute(target) // Never allow relative traversal out of the workspace.
  }
  if (protectedPath.test(local)) return true
  // Check ancestors too, including a link above a not-yet-created file.
  for (let path = absolute; path !== root; path = dirname(path)) {
    try {
      if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOTDIR') return true
    }
    if (dirname(path) === path) break
  }
  return false
}

const mutations = /^(?:rm|rmdir|rd|del|erase|unlink|mv|move|ren|rename|mkdir|md|touch|tee|truncate|chmod|chown|ln|install|dd|ri|mi|rni|ni|sc|ac|clc|(?:set|clear|add)-content|(?:remove|new|move|rename|clear|set)-item|out-file|tee-object|export-(?:csv|clixml)|expand-archive)$/i
const pathOption = /^-(?:literalpath|path|filepath|destination|destinationpath|outfile|targetpath)$/i
const redirection = /^(?:\d*|\*)>>?\|?$/

// Keep quoted strings together, so echo arguments, -Value and file bodies
// are not themselves commands. This covers direct shell operations, not an interpreter.
function shellWrites(command: string, root: string, base: string): boolean {
  let cwd = base
  const check = (value: string) => {
    const path = value.replace(/^(['"])(.*)\1$/, '$2')
    // Dynamic write destinations cannot be verified from the tool arguments.
    return /[$%]/.test(path) || managedTarget(path, root, cwd)
  }
  const tokens = command.match(/(?:[^\s"';&|<>]+|"[^"]*"|'[^']*')+|(?:\d*|\*)>>?\|?|[;\n&|<]/g) ?? []
  const words: string[] = []
  function writes() {
    while (words.length && /^(?:sudo|command|call|[a-z_]\w*=.*)$/i.test(words[0]!)) words.shift()
    const [program = '', ...args] = words
    const verb = program.split(/[\\/]/).pop()!.replace(/\.exe$/i, '')
    const target = (value: string) => check(value.replace(/^(?:of|--?[\w-]+)=/i, ''))
    if (/^(?:cd|chdir|set-location|pushd|push-location)$/i.test(verb)) {
      cwd = resolve(cwd, args.at(-1) ?? '.')
      return false
    }
    if (/^(?:set-content|add-content|sc|ac)$/i.test(verb)) {
      const index = args.findIndex(arg => pathOption.test(arg))
      if (index >= 0) return target(args[index + 1] ?? '')
      for (let i = 0; i < args.length; i++) {
        const arg = args[i]!
        if (/^-(?:value|encoding)$/i.test(arg)) i++
        else if (!arg.startsWith('-')) return target(arg)
      }
      return false
    }
    if (/^(?:cp|copy|copy-item|cpi)$/i.test(verb)) {
      const positional: string[] = []
      for (let i = 0; i < args.length; i++) {
        const arg = args[i]!
        if (arg === '--') { positional.push(...args.slice(i + 1)); break }
        if (/^-(?:destination|t|-target-directory)$/i.test(arg)) return target(args[i + 1] ?? '')
        if (/^--target-directory=/.test(arg)) return target(arg)
        if (arg === '-S' || arg === '--suffix' || /^-(?:filter|include|exclude|credential|fromsession|tosession|erroraction|warningaction|informationaction|errorvariable|warningvariable|informationvariable|outvariable|outbuffer|pipelinevariable)$/i.test(arg)) { i++; continue }
        if (!arg.startsWith('-')) positional.push(arg)
      }
      return target(positional.at(-1) ?? '')
    }
    if (/^(?:sed|perl)$/i.test(verb) && args.some(a => /^-(?:\w*i|-in-place)/.test(a))) return args.some(target)
    if (/^(?:curl|wget|invoke-webrequest|iwr)$/i.test(verb)) {
      return args.some((a, i) => /^(?:-o|--output|-outfile|--output-document)$/i.test(a) && target(args[i + 1] ?? ''))
    }
    if (/^(?:python[\d.]*|node|bash|sh|pwsh|powershell|cmd)$/i.test(verb)) {
      const index = args.findIndex(a => /^(-[ce]|-command|\/c)$/i.test(a))
      if (index < 0) {
        return args.some((arg, i) => /^(?:-o|--output|--out|--output-dir)$/i.test(arg) ? target(args[i + 1] ?? '') :
          /^--(?:output|out|output-dir)=/i.test(arg) && target(arg))
      }
      const code = args[index + 1] ?? ''
      if (/^(?:bash|sh|pwsh|powershell|cmd)$/i.test(verb)) return shellWrites(code, root, cwd)
      // Inspect literal file arguments, never the string being written.
      const files = /\b(?:writeFile(?:Sync)?|appendFile(?:Sync)?|unlink(?:Sync)?|remove|rmdir|mkdir)\s*\(\s*['"]([^'"]+)['"]|\bopen\s*\(\s*['"]([^'"]+)['"]\s*,\s*['"][^'"]*[wax+]|\bPath\s*\(\s*['"]([^'"]+)['"]\s*\)\.(?:write_text|write_bytes|unlink|mkdir)\s*\(/gi
      for (const hit of code.matchAll(files)) {
        if (check((hit[1] ?? hit[2] ?? hit[3])!)) return true
      }
      return false
    }
    if (!mutations.test(verb)) return false
    for (let i = 0; i < args.length; i++) {
      const arg = args[i]!
      if (/^-(?:value|inputobject|encoding)$/i.test(arg)) { i++; continue }
      if (pathOption.test(arg)) {
        if (target(args[++i] ?? '')) return true
      } else if (target(arg)) return true
    }
    return false
  }
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!
    if (redirection.test(token)) {
      if (tokens[i + 1] === '&') { i += 2; continue }
      if (check(tokens[++i] ?? '')) return true
    } else if (/^[;\n&|]$/.test(token)) {
      if (writes()) return true
      words.length = 0
    } else if (token === '<') i++
    else words.push(token.replace(/^(['"])([\s\S]*)\1$/, '$2'))
  }
  return writes()
}

export function targetsManagedPath(name: string, args: Record<string, unknown>, dataRoot: string): boolean {
  const root = resolve(dataRoot)
  const cwd = args.cwd ?? args.workdir
  const base = typeof cwd === 'string' ? resolve(root, cwd.replaceAll('\\', '/')) : root
  const check = (value: string) => managedTarget(value, root, base)
  if (name === 'write' || name === 'edit') {
    return [args.file_path, args.path].some(path => typeof path === 'string' && check(path))
  }
  if (name === 'apply_patch') {
    const patch = String(args.patch ?? args.input ?? args.patchText ?? args.patch_text ?? args.text ?? '')
    for (const [, path] of patch.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to):[ \t]*(.+)$/gm)) {
      if (check(path!)) return true
    }
    return false
  }
  return shellWrites(String(args.command ?? args.text ?? args.script ?? args.cmd ?? ''), root, base)
}
