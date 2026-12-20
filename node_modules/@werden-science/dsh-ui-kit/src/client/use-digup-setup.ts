import { useCallback, useEffect, useRef, useState } from 'react'
import { request } from './hub-http.ts'

type ImportReceipt = {
  verified: boolean; degraded: boolean; reason: string | null
  packages?: { id: string; state: string; bytes: number; total: number }[]
}
type ProbeReceipt = {
  verified: boolean; degraded: boolean; reason?: string | null; tier?: string; command?: string; embeddingDimensions?: number
}
const importIssues: Record<string, string> = {
  DIGUP_LOCAL_INVALID: '请选择宿主上的本地绝对目录，不支持网络路径或链接。',
  DIGUP_LOCAL_MISSING: '未找到完整的文本和媒体模型，请检查目录与文件名。',
  DIGUP_LOCAL_INTEGRITY: '权重大小或 SHA-256 校验未通过，请核对文件版本。',
  DIGUP_LOCAL_BUSY: '已有下载或导入正在进行，请完成后再试。',
  DIGUP_IMPORT_UNAVAILABLE: '本机检索组件不支持导入权重。',
}
function importFailure(reason: unknown) {
  return typeof reason === 'string' && Object.hasOwn(importIssues, reason)
    ? importIssues[reason]! : '未确认本地权重已导入，请检查目录权限与文件完整性。'
}

/** Workbench lifetime, not settings-tab lifetime. Switching tabs must not cancel a cold worker. */
export function useDigupSetup(enabled: boolean, onSaved?: () => void) {
  const [busy, setBusy] = useState<'probe' | 'import' | null>(null)
  const [feedback, setFeedback] = useState('')
  const [candidate, setCandidate] = useState<string | null>(null)
  const [directory, setDirectory] = useState('')
  const active = useRef<AbortController | null>(null)
  useEffect(() => {
    if (!enabled) { setCandidate(null); setDirectory(''); setBusy(null); setFeedback('') }
    return () => { active.current?.abort(); active.current = null }
  }, [enabled])
  const run = useCallback(async (action: 'probe' | 'import', input: string) => {
    const value = input.trim()
    if (!enabled || !value || active.current) return
    const ac = new AbortController()
    const { signal } = ac
    active.current = ac
    setBusy(action)
    setFeedback(action === 'import' ? '正在校验并导入本地权重，可切换设置页…' : '正在启动 DigUp 并生成测试文本向量，可切换设置页…')
    try {
      if (action === 'import') {
        const result = await request<ImportReceipt>('models/digup/import-local', { directory: value }, signal)
        signal.throwIfAborted()
        const packages = result?.packages
        if (result?.verified !== true || result.degraded !== false || result.reason !== null || !Array.isArray(packages)
          || packages.length !== 2 || !['text', 'media'].every(id => packages.some(row => row?.id === id && row.state === 'ready'
            && Number.isSafeInteger(row.total) && row.total > 0 && row.bytes === row.total))) {
          setFeedback(importFailure(result?.reason)); return
        }
        setFeedback('文本与媒体权重已校验并导入。请继续实测 DigUp，确认能生成向量。')
      } else {
        const result = await request<ProbeReceipt>('models/digup/probe', { command: value }, signal)
        signal.throwIfAborted()
        if (result?.verified === false) {
          setFeedback(`验证失败，路径未保存：${result.reason ?? '未能生成有效的测试文本向量'}`); return
        }
        if (result?.verified !== true || result.degraded !== false || result.reason != null || !['R1', 'R2'].includes(result.tier ?? '')
          || result.embeddingDimensions !== 768 || result.command !== value) {
          setFeedback('无法确认 DigUp 已生成有效的测试向量或已保存路径。'); return
        }
        const saved = await request<{ digupCommand?: string }>('preferences', undefined, signal)
        signal.throwIfAborted()
        if (saved?.digupCommand !== value) {
          setFeedback('DigUp 已生成 768 维文本向量。尚未确认路径已保存。'); return
        }
        setCandidate(value)
        setFeedback(`DigUp 已生成 768 维文本向量（${result.tier}），并读回了保存的路径。`)
      }
      onSaved?.()
    } catch (error) {
      if (!signal.aborted) {
        const code = error instanceof Error && 'code' in error ? error.code : null
        setFeedback(action === 'import' ? importFailure(code) : code === 'DIGUP_PROBE_BUSY'
          ? '上一项 DigUp 验证仍在进行，请等待完成。' : 'DigUp 实测或路径回读失败，请检查程序和权重后重试。')
      }
    } finally {
      if (active.current === ac) { active.current = null; setBusy(null) }
    }
  }, [enabled, onSaved])
  return {
    busy, feedback, candidate, directory, run,
    changeCandidate(value: string) { if (!active.current) { setCandidate(value); setFeedback('') } },
    changeDirectory(value: string) { if (!active.current) { setDirectory(value); setFeedback('') } },
  }
}
