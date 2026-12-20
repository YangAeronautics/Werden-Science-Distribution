import { useEffect, useRef, useState } from 'react'
import { request } from './hub-http.ts'

export interface SkillFileEntry { path: string; size: number }
export interface SkillMetaInfo { author?: string; license?: string; version?: string; category?: string; summary?: string; role?: string }
export interface SkillDialogState {
  id: string
  name: string
  description: string
  group: string
  meta?: SkillMetaInfo
  files: SkillFileEntry[]
}

/**
 * Loads one skill's file tree and one file body for the detail dialog.
 * The dialog itself is a synced Agent-UI block; this hook only owns data.
 */
export function useSkillDialog() {
  const [state, setState] = useState<SkillDialogState | null>(null)
  const [activePath, setActivePath] = useState('intro')
  const [content, setContent] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const lifetime = useRef<AbortController | null>(null)

  useEffect(() => () => lifetime.current?.abort(), [])

  async function open(id: string) {
    lifetime.current?.abort()
    const controller = new AbortController()
    lifetime.current = controller
    setState(null)
    setActivePath('intro')
    setContent(null)
    setLoading(true)
    try {
      const detail = await request<SkillDialogState>('catalog/skill-files', { id }, controller.signal)
      if (!controller.signal.aborted) setState(detail)
    } catch (_reason) {
      if (!controller.signal.aborted) setState(null)
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  async function select(path: string) {
    if (!state) return
    setActivePath(path)
    setContent(null)
    if (path === 'intro') return
    const controller = new AbortController()
    lifetime.current?.abort()
    lifetime.current = controller
    setLoading(true)
    try {
      const file = await request<{ text: string }>('catalog/skill-file', { id: state.id, path }, controller.signal)
      if (!controller.signal.aborted) setContent(file.text)
    } catch (_reason) {
      if (!controller.signal.aborted) setContent('无法读取该文件。')
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  function close() {
    lifetime.current?.abort()
    setState(null)
    setActivePath('intro')
    setContent(null)
  }

  return { state, activePath, content, loading, open, select, close }
}
