import { HarnessError } from '@deepseek-ai/dsh-error'
import { defineTool, ToolArgsError, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import {
  WORKING_DOC_KINDS,
  workingDocAddress,
  type SessionBinding,
  type WorkingDocKind,
} from '@werden-science/dsh-contracts'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { turnProvenance } from './turn-provenance.ts'

const str = { type: 'string' } as const
const req = { ...str, required: true } as const
const integer = { type: 'integer' } as const
const flag = { type: 'boolean' } as const
const kind = { ...str, enum: WORKING_DOC_KINDS } as const
const jsonOut = {
  schema: { type: 'object', additionalProperties: true },
  render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value) }],
} as const
const invalid = (message: string): never => { throw new ToolArgsError([message]) }
const deny = (): never => { throw new HarnessError('需要当前受管会话和已授权的课题', 'DOC_SCOPE_DENIED') }
type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
const jsonObject = (row: object): Record<string, Json> => JSON.parse(JSON.stringify(row)) as Record<string, Json>
type DocBinding = Pick<SessionBinding, 'sessionId' | 'topicId' | 'presetId'>

function scope(ws: WerdenWorkspaceService, b: DocBinding, exec: ToolRunContext) {
  exec.signal.throwIfAborted()
  const live = exec.agent?.id === b.sessionId && ws.getBinding(b.sessionId)
  if (!live || live.state === 'pending' || live.presetId !== b.presetId || live.topicId !== b.topicId) deny()
}

function originOf(b: DocBinding, exec: ToolRunContext) {
  const p = turnProvenance({ ...b, title: '' }, exec)
  return { sessionId: b.sessionId, presetId: b.presetId, turn: p.turnSeq }
}

function card(meta: { readonly docId: string; readonly kind: WorkingDocKind; readonly title: string }, present: boolean) {
  if (!present) return { deliverable: false, title: meta.title }
  return {
    kind: 'artifact' as const,
    deliverable: true,
    deliverableKind: meta.kind === 'file' ? 'file' : 'note',
    address: workingDocAddress(meta.docId),
    docId: meta.docId,
    title: meta.title,
  }
}

/** The three model-facing working-document tools: upload, search/read, manage. */
export function docTools(ws: WerdenWorkspaceService, b: DocBinding) {
  const store = ws.workingDocs
  return [
    defineTool({
      name: 'werden_doc_upload',
      description: '把长内容保存为课题内的过程文档（推导、笔记、日志、STATE、结论卡），或登记工作区里已有的文件。'
        + '保存后跨会话、跨分身可读，可用于对抗上下文压缩；保存不会创建画布对象，也不需要审批。',
      parameters: {
        title: { ...req, description: '≤160 字的标题' },
        kind: { ...kind, description: '文档类型；登记文件时为 file，正文默认 note' },
        content: { ...str, description: '文档正文（Markdown/纯文本）。与 sourcePath 二选一。' },
        sourcePath: { ...str, description: '工作区（数据根）相对路径，登记已有文件用。' },
        scope: { ...str, description: 'state 类必填：同一份活页的分组键，如 math:<boardId>' },
        filename: { ...str, description: '可选文件名；不填按 kind 自动生成' },
        expectedRevision: { ...integer, description: '覆盖已有文档时必填，取自上次读取/上传返回值' },
        docId: { ...str, description: '可选：覆盖已有文档时传入' },
        objectId: { ...str, description: '可选：本文档讨论/来源的正式 Object' },
        present: { ...flag, description: 'true 时在本回合末尾出一张可点开的卡片（默认 false）' },
      },
      output: { ...jsonOut, presentationMeta: (args: Record<string, unknown>, value: Record<string, unknown>) =>
        card(value as never, args.present === true) },
      async execute(a, exec) {
        scope(ws, b, exec)
        if (a.content !== undefined && a.sourcePath !== undefined) invalid('content 与 sourcePath 只能二选一')
        if (a.content === undefined && a.sourcePath === undefined) invalid('需要 content 或 sourcePath')
        if (a.docId !== undefined && a.expectedRevision === undefined) invalid('覆盖已有文档需要 expectedRevision')
        if (a.docId !== undefined && a.content === undefined) invalid('覆盖已有文档只能提交 content')
        if (a.expectedRevision !== undefined && a.docId === undefined) invalid('expectedRevision 只在覆盖已有文档时使用')
        const origin = originOf(b, exec)
        if (a.sourcePath !== undefined) {
          if (a.kind !== undefined && a.kind !== 'file') invalid('登记已有文件时 kind 只能是 file')
          return jsonObject(store.registerFile({
            topicId: b.topicId, sourcePath: a.sourcePath, title: a.title, origin,
            ...(a.filename ? { filename: a.filename } : {}),
            ...(a.objectId ? { linkedObjectId: a.objectId } : {}),
          }))
        }
        const docKind = (a.kind ?? 'note') as WorkingDocKind
        const content = a.content ?? invalid('需要 content 或 sourcePath')
        const saved = store.create({
          topicId: b.topicId, kind: docKind, title: a.title, text: content, origin,
          ...(a.filename ? { filename: a.filename } : {}),
          ...(a.scope ? { scope: a.scope } : {}),
          ...(a.docId ? { docId: a.docId, expectedRevision: a.expectedRevision } : {}),
          ...(a.objectId ? { linkedObjectId: a.objectId } : {}),
        })
        return jsonObject(saved)
      },
    }),
    defineTool({
      name: 'werden_doc_search',
      description: '读取或查找本课题的过程文档：不传参数列出目录；传 docId 读取正文（可按行范围）；传 query 做全文检索。',
      parameters: {
        docId: { ...str, description: '读取指定过程文档' },
        offset: { ...integer, description: '起始行（1 起）' },
        limit: { ...integer, description: '最多返回行数，默认 200，上限 1000' },
        query: { ...str, description: '全文检索词（≥3 字符走索引，否则回退子串匹配）' },
        kind: { ...kind, description: '只列/检索某类文档' },
        includeArchived: { ...flag, description: '包含已归档文档' },
        limitHits: { ...integer, description: '列表/检索最多条数，默认 30，上限 100' },
      },
      output: jsonOut,
      async execute(a, exec) {
        scope(ws, b, exec)
        if (a.docId !== undefined) {
          if (a.query !== undefined) invalid('docId 与 query 不能同时使用')
          const read = store.read(a.docId, b.topicId, {
            ...(a.offset !== undefined ? { offset: a.offset } : {}),
            ...(a.limit !== undefined ? { limit: a.limit } : {}),
          })
          return jsonObject({ mode: 'read', ...read })
        }
        if (a.query !== undefined && a.query.trim()) {
          return jsonObject({
            mode: 'search',
            ...store.search({
              topicId: b.topicId, query: a.query,
              ...(a.kind ? { kind: a.kind } : {}),
              ...(a.includeArchived !== undefined ? { includeArchived: a.includeArchived } : {}),
              ...(a.limitHits !== undefined ? { limit: a.limitHits } : {}),
            }),
          })
        }
        return jsonObject({
          mode: 'list',
          docs: store.list({
            topicId: b.topicId,
            ...(a.kind ? { kind: a.kind } : {}),
            ...(a.includeArchived !== undefined ? { includeArchived: a.includeArchived } : {}),
            ...(a.limitHits !== undefined ? { limit: a.limitHits } : {}),
          }),
        })
      },
    }),
    defineTool({
      name: 'werden_doc_manage',
      description: '管理本课题过程文档的元数据：关联/解除正式 Object、置顶、改名、归档。不改正文，不创建画布对象。',
      parameters: {
        action: { ...req, enum: ['link_object', 'unlink_object', 'pin', 'unpin', 'rename', 'archive', 'restore'] },
        docId: req,
        objectId: str,
        title: str,
        expectedRevision: { ...integer, required: true },
      },
      output: jsonOut,
      async execute(a, exec) {
        scope(ws, b, exec)
        const revision = a.expectedRevision
        if (!Number.isSafeInteger(revision)) invalid('需要当前修订号 expectedRevision')
        switch (a.action) {
          case 'link_object':
            const objectId = a.objectId ?? invalid('link_object 需要 objectId')
            return jsonObject(store.update(a.docId, b.topicId, { linkedObjectId: objectId }, revision))
          case 'unlink_object':
            return jsonObject(store.update(a.docId, b.topicId, { linkedObjectId: null }, revision))
          case 'pin':
            return jsonObject(store.update(a.docId, b.topicId, { pinned: true }, revision))
          case 'unpin':
            return jsonObject(store.update(a.docId, b.topicId, { pinned: false }, revision))
          case 'rename': {
            const title = a.title?.trim() ?? invalid('rename 需要新标题')
            return jsonObject(store.update(a.docId, b.topicId, { title }, revision))
          }
          case 'archive':
            return jsonObject(store.update(a.docId, b.topicId, { state: 'archived' }, revision))
          case 'restore':
            return jsonObject(store.update(a.docId, b.topicId, { state: 'active' }, revision))
          default:
            return invalid('未知管理动作')
        }
      },
    }),
  ]
}
