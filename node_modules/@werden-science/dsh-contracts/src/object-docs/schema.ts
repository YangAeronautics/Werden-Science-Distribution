/** Tiny browser-safe codecs. Each declaration supplies both its TypeScript and JSON contract. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue }

export type ToolValueSchema =
  | { readonly type: 'string'; readonly enum?: readonly string[]; readonly const?: string; readonly description?: string; readonly examples?: JsonValue }
  | { readonly type: 'number'; readonly enum?: readonly number[]; readonly const?: number; readonly description?: string; readonly examples?: JsonValue }
  | { readonly type: 'integer'; readonly enum?: readonly number[]; readonly const?: number; readonly description?: string; readonly examples?: JsonValue }
  | { readonly type: 'boolean'; readonly enum?: readonly boolean[]; readonly const?: boolean; readonly description?: string; readonly examples?: JsonValue }
  | { readonly type: 'null'; readonly description?: string; readonly examples?: JsonValue }
  | { readonly type: 'array'; readonly items: ToolValueSchema; readonly description?: string; readonly examples?: JsonValue }
  | { readonly type: 'object'; readonly additionalProperties: boolean; readonly properties?: Readonly<Record<string, ToolValueSchema & { readonly required?: boolean }>>; readonly description?: string; readonly examples?: JsonValue }
  | { readonly oneOf: readonly ToolValueSchema[]; readonly description?: string; readonly examples?: JsonValue }

export class ObjectDocumentError extends TypeError {
  readonly code = 'INVALID_OBJECT_DOCUMENT'
  constructor(path: string, expected: string, message?: string) {
    super(message ?? `${path}: expected ${expected}`)
    this.name = 'ObjectDocumentError'
  }
}
export interface Codec<T> {
  readonly read: (input: unknown, path: string) => T
  readonly schema: ToolValueSchema
}
export type Value<C> = C extends Codec<infer T> ? T : never
export function toToolValueSchema(codec: Codec<unknown>): ToolValueSchema {
  return codec.schema
}
const MAX_COLLECTED_ERRORS = 10
const bad = (path: string, expected: string): never => { throw new ObjectDocumentError(path, expected) }
export const text: Codec<string> = {
  read: (v, p) => typeof v === 'string' ? v : bad(p, 'string'),
  schema: { type: 'string' },
}
export const textOrNum: Codec<string> = {
  read: (v, p) => typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : bad(p, 'string'),
  schema: { oneOf: [{ type: 'string' }, { type: 'number' }] },
}
export const num: Codec<number> = {
  read: (v, p) => typeof v === 'number' && Number.isFinite(v) ? v : bad(p, 'finite number'),
  schema: { type: 'number' },
}
export const bool: Codec<boolean> = {
  read: (v, p) => typeof v === 'boolean' ? v : bad(p, 'boolean'),
  schema: { type: 'boolean' },
}
export const count: Codec<number> = {
  read: (v, p) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : bad(p, 'non-negative integer'),
  schema: { type: 'integer', description: 'non-negative integer' },
}
export const fraction: Codec<number> = {
  read: (v, p) => typeof v === 'number' && v >= 0 && v <= 1 ? v : bad(p, 'number from 0 to 1'),
  schema: { type: 'number', description: 'number from 0 to 1' },
}
export const positive: Codec<number> = {
  read: (v, p) => typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : bad(p, 'positive number'),
  schema: { type: 'number', description: 'positive number' },
}
export const hash: Codec<string> = {
  read: (v, p) => typeof v === 'string' && /^[a-f\d]{64}$/i.test(v) ? v : bad(p, 'SHA-256 hex digest'),
  schema: { type: 'string', description: '64-hex SHA-256 digest' },
}
export function values<const T extends readonly (string | number)[]>(...allowed: T): Codec<T[number]> {
  const strings = allowed.filter((x): x is string => typeof x === 'string')
  const numbers = allowed.filter((x): x is number => typeof x === 'number')
  let schema: ToolValueSchema
  if (strings.length === allowed.length) {
    schema = strings.length === 1 ? { type: 'string', const: strings[0]! } : { type: 'string', enum: [...strings] }
  } else if (numbers.length === allowed.length) {
    schema = numbers.length === 1 ? { type: 'number', const: numbers[0]! } : { type: 'number', enum: [...numbers] }
  } else {
    schema = {
      oneOf: [
        strings.length === 1 ? { type: 'string', const: strings[0]! } : { type: 'string', enum: [...strings] },
        numbers.length === 1 ? { type: 'number', const: numbers[0]! } : { type: 'number', enum: [...numbers] },
      ],
    }
  }
  return {
    read: (v, p) => allowed.some(x => x === v) ? v as T[number] : bad(p, allowed.join(' | ')),
    schema,
  }
}
export function array<T>(item: Codec<T>): Codec<readonly T[]> {
  return {
    read: (v, p) => {
      if (!Array.isArray(v)) return bad(p, 'array')
      const out: T[] = []
      const errors: string[] = []
      for (let i = 0; i < v.length; i++) {
        try { out.push(item.read(v[i], `${p}[${i}]`)) }
        catch (err) {
          if (err instanceof ObjectDocumentError) {
            errors.push(err.message)
            if (errors.length >= MAX_COLLECTED_ERRORS) break
          } else {
            throw err
          }
        }
      }
      if (errors.length === 1) throw new ObjectDocumentError(p, errors[0]!, errors[0])
      if (errors.length > 1) throw new ObjectDocumentError(p, 'valid array items', errors.join('; '))
      return out
    },
    schema: { type: 'array', items: item.schema },
  }
}
function record(v: unknown, p: string): Record<string, unknown> {
  if (v === null || typeof v !== 'object' || (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null)) return bad(p, 'JSON object')
  return v as Record<string, unknown>
}
function describeSchema(schema: ToolValueSchema): string {
  if ('oneOf' in schema) return schema.oneOf.map(describeSchema).join(' | ')
  if ('const' in schema && schema.const !== undefined) return JSON.stringify(schema.const)
  if ('enum' in schema && schema.enum) return schema.enum.map(v => JSON.stringify(v)).join(' | ')
  if (schema.type === 'array') return `${describeSchema(schema.items)}[]`
  if (schema.type === 'object') {
    if (!schema.properties) return 'Record<string, unknown>'
    const fields = Object.entries(schema.properties)
      .map(([k, v]) => `${k}${v.required ? '' : '?'}: ${describeSchema(v)}`)
      .join(', ')
    return `{ ${fields} }`
  }
  return schema.type
}

export function dict<T>(
  entry: Codec<T>,
  meta?: { readonly description?: string; readonly examples?: JsonValue },
): Codec<Readonly<Record<string, T>>> {
  const description = meta?.description ?? `Record<string, ${describeSchema(entry.schema)}>`
  return {
    read: (v, p) => {
      const src = record(v, p), entries: [string, T][] = [], errors: string[] = []
      for (const [k, val] of Object.entries(src)) {
        try { entries.push([k, entry.read(val, `${p}.${k}`)]) }
        catch (err) {
          if (err instanceof ObjectDocumentError) {
            errors.push(err.message)
            if (errors.length >= MAX_COLLECTED_ERRORS) break
          } else {
            throw err
          }
        }
      }
      if (errors.length === 1) throw new ObjectDocumentError(p, errors[0]!, errors[0])
      if (errors.length > 1) throw new ObjectDocumentError(p, 'valid record entries', errors.join('; '))
      return Object.fromEntries(entries)
    },
    schema: {
      type: 'object',
      additionalProperties: true,
      description,
      ...(meta?.examples !== undefined ? { examples: meta.examples } : {}),
    },
  }
}
type Fields = Record<string, Codec<unknown>>
type Shape<F extends Fields> = { readonly [K in keyof F as K extends `${string}?` ? never : K]: Value<F[K]> }
  & { readonly [K in keyof F as K extends `${infer N}?` ? N : never]?: Value<F[K]> }
export function obj<F extends Fields>(fields: F): Codec<Shape<F>> {
  const properties: Record<string, ToolValueSchema & { readonly required?: boolean }> = {}
  const knownKeys: string[] = []
  for (const [name, codec] of Object.entries(fields)) {
    const optional = name.endsWith('?'), key = optional ? name.slice(0, -1) : name
    knownKeys.push(key)
    properties[key] = optional ? codec.schema : { ...codec.schema, required: true }
  }
  const allowedHint = knownKeys.join(', ')
  return {
    read: (v, p) => {
      const src = record(v, p), entries: [string, unknown][] = [], errors: string[] = []
      for (const [name, codec] of Object.entries(fields)) {
        const optional = name.endsWith('?'), key = optional ? name.slice(0, -1) : name
        if (!Object.hasOwn(src, key)) {
          if (optional) continue
          errors.push(`${p}.${key}: expected required field`)
          if (errors.length >= MAX_COLLECTED_ERRORS) break
          continue
        }
        try { entries.push([key, codec.read(src[key], `${p}.${key}`)]) }
        catch (err) {
          if (err instanceof ObjectDocumentError) {
            errors.push(err.message)
            if (errors.length >= MAX_COLLECTED_ERRORS) break
          } else {
            throw err
          }
        }
      }
      if (errors.length < MAX_COLLECTED_ERRORS) {
        for (const key of Object.keys(src)) {
          if (key.endsWith('?') || (!Object.hasOwn(fields, key) && !Object.hasOwn(fields, `${key}?`))) {
            errors.push(`${p}.${key}: expected known field (allowed: ${allowedHint})`)
            if (errors.length >= MAX_COLLECTED_ERRORS) break
          }
        }
      }
      if (errors.length === 1) throw new ObjectDocumentError(p, errors[0]!, errors[0])
      if (errors.length > 1) throw new ObjectDocumentError(p, 'valid JSON object', errors.join('; '))
      return Object.fromEntries(entries) as Shape<F>
    },
    schema: { type: 'object', additionalProperties: false, properties },
  }
}
export const scalar: Codec<string | number | boolean> = {
  read: (v, p) => typeof v === 'string' || typeof v === 'boolean' ? v : num.read(v, p),
  schema: { oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }] },
}
export const metric: Codec<number | string> = {
  read: (v, p) => typeof v === 'string' ? v : num.read(v, p),
  schema: { oneOf: [{ type: 'number' }, { type: 'string' }] },
}
