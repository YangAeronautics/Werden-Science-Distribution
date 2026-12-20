import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'

export const INTAKE_MAX_BYTES = 1024 * 1024
export const INTAKE_MAX_ROWS = 1000
export type IntakeFormat = 'bibtex' | 'apa' | 'doi' | 'txt' | 'tsv' | 'csv' | 'xlsx'
export interface IntakeRow { row: number; doi?: string; title?: string; error?: string }
interface Options { maxRows?: number; python?: string; signal?: AbortSignal }
const script = fileURLToPath(new URL('../python/intake.py', import.meta.url))

/** Parse bytes only: the caller owns import-root authorization and bounded file reads. */
export async function parseIntake(format: IntakeFormat, data: string | Uint8Array, options: Options = {}): Promise<IntakeRow[]> {
  const {signal, maxRows = INTAKE_MAX_ROWS} = options
  signal?.throwIfAborted()
  if (!Number.isSafeInteger(maxRows) || maxRows < 1 || maxRows > INTAKE_MAX_ROWS ||
      (typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength) > INTAKE_MAX_BYTES) {
    throw new ToolArgsError(['INTAKE_LIMIT'])
  }
  if (format === 'xlsx' && typeof data === 'string') throw new ToolArgsError(['XLSX_REQUIRES_BYTES'])
  const raw = await new Promise<string>((resolve, reject) => {
    const child = execFile(options.python ?? (process.platform === 'win32' ? 'python' : 'python3'),
      ['-I', '-S', '-B', script, format, String(maxRows)], {
        signal, timeout: 15_000, maxBuffer: 4 * INTAKE_MAX_BYTES, windowsHide: true, encoding: 'utf8',
      }, (error, stdout) => {
        if (signal?.aborted) reject(signal.reason)
        else if (error) reject(new ToolArgsError(['INTAKE_PYTHON_FAILED: check the configured Python interpreter']))
        else resolve(stdout)
      })
    // Missing/terminated interpreters can close the pipe before all input is written.
    child.stdin?.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE' && !signal?.aborted) reject(error)
    })
    child.stdin?.end(data)
  })
  const reply = JSON.parse(raw) as { rows?: IntakeRow[]; error?: string }
  if (!Array.isArray(reply.rows)) throw new ToolArgsError([reply.error || 'INVALID_MANIFEST'])
  return reply.rows
}
