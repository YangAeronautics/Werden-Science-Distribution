import Schema from '@deepseek-ai/schemastery'
import { storageError } from './blob-log.ts'

export interface Config {
  enabled: boolean
  analysisEnabled: boolean
  captureEnabled: boolean
  captureReasoning: boolean
  toolPayloadBytes: number
  retentionDays: number
  maxDiskMb: number
}

const limits = { toolPayloadBytes: [1024, 16 * 1024], retentionDays: [1, 3650], maxDiskMb: [1, 32768] } as const

export type InsightsSettings = Readonly<Omit<Config, 'enabled' | 'analysisEnabled'> & { enabled: true }>
export type InsightsSettingsPatch = Partial<Pick<Config, 'captureEnabled' | 'captureReasoning' | keyof typeof limits>>

export const defaults: Readonly<Config> = Object.freeze({
  enabled: true, analysisEnabled: false, captureEnabled: true, captureReasoning: true, toolPayloadBytes: 16 * 1024, retentionDays: 90, maxDiskMb: 512,
})

/** Validate without coercion, both at the service boundary and when reopening private overrides. */
export function validateSettingsPatch(input: unknown): InsightsSettingsPatch {
  const invalid = () => storageError('INSIGHTS_INVALID_SETTINGS', 'Invalid insights capture settings')
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid()
  const patch: InsightsSettingsPatch = {}
  for (const [key, value] of Object.entries(input)) {
    if (key === 'captureEnabled' || key === 'captureReasoning') {
      if (typeof value !== 'boolean') throw invalid()
      patch[key] = value
    } else if (key === 'toolPayloadBytes' || key === 'retentionDays' || key === 'maxDiskMb') {
      const [min, max] = limits[key]
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) throw invalid()
      patch[key] = value
    } else throw invalid()
  }
  return patch
}

export const Config: Schema<Config> = Schema.object({
  analysisEnabled: Schema.boolean().default(false).description('Allow background model reviews of bounded local research telemetry.'),
  enabled: Schema.boolean().default(defaults.enabled).description('Activate the local insights plugin; when disabled, no service or storage is opened.'),
  captureEnabled: Schema.boolean().default(defaults.captureEnabled).description('Capture traces of bound Werden research sessions. Pausing does not remove previously captured traces.'),
  captureReasoning: Schema.boolean().default(defaults.captureReasoning).description('Keep host-visible reasoning blocks, not private provider state. Applies to new capture only.'),
  toolPayloadBytes: Schema.natural().min(limits.toolPayloadBytes[0]).max(limits.toolPayloadBytes[1]).default(defaults.toolPayloadBytes).description('Redacted tool payload budget per step in UTF-8 bytes, split between head and tail.'),
  retentionDays: Schema.natural().min(limits.retentionDays[0]).max(limits.retentionDays[1]).default(defaults.retentionDays).description('Age limit for unpinned traces.'),
  maxDiskMb: Schema.natural().min(limits.maxDiskMb[0]).max(limits.maxDiskMb[1]).default(defaults.maxDiskMb).description('Local insights storage target in MiB; pinned traces are not automatically deleted.'),
})
