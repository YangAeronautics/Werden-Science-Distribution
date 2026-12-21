import { lstatSync, readFileSync } from 'node:fs'
import { objectFile, objectFileOptions, objectFiles } from './object-paths.ts'
import type { ObjectKind } from '@werden-science/dsh-contracts'

const extensions = /\.(?:md|markdown|txt|tex|bib|csv|tsv|json|svg|py|r)$/i
export const primaryFile: Readonly<Record<ObjectKind, string>> = {
  survey: 'report.md', idea: 'idea.md', experiment: 'plan.md', dataset: 'data.csv',
  figure: 'figure.svg', table: 'table.json', proof: 'proof.md', manuscript: 'main.tex', patent: 'patent.md', deck: 'deck.md',
}
const preferredFiles: Readonly<Record<ObjectKind, readonly string[]>> = {
  survey: ['report.md'],
  idea: ['idea.md'],
  experiment: ['report.md', 'summary.md', 'results.md', 'plan.md', 'protocol.md'],
  dataset: ['data.csv'],
  figure: ['figure.svg'],
  table: ['table.json', 'table.tex', 'table.csv'],
  proof: ['proof.md'],
  manuscript: ['main.tex'],
  patent: ['patent.md'],
  deck: ['deck.md'],
}

export function readDeliverableContent(
  kind: ObjectKind, sources: readonly { path: string; version: number }[], allFiles: boolean,
) {
  const files = new Map<string, { name: string; text: string; version: number }>()
  const preferred = preferredFiles[kind]
  const primary = preferred[0]!
  let bytes = 0
  for (const source of sources) {
    const names = objectFiles(source.path, false, objectFileOptions(kind))
    const head = preferred.filter(name => names.includes(name))
    const ordered = head.length ? [...head, ...names.filter(name => !head.includes(name))] : names
    for (const name of ordered) {
      if (kind === 'experiment' && name.toLowerCase() === 'report-layout.json') continue
      if (!extensions.test(name) || files.has(name) || (kind === 'survey' && name !== primary)) continue
      const path = objectFile(source.path, name)
      const stat = lstatSync(path)
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 2 * 1024 * 1024) continue
      if (bytes + stat.size > 16 * 1024 * 1024) break
      const text = readFileSync(path, 'utf8')
      if (text.includes('\0')) continue
      const file = { name, text, version: source.version }
      if (!allFiles) return [file]
      files.set(name, file)
      bytes += stat.size
    }
  }
  return [...files.values()]
}
