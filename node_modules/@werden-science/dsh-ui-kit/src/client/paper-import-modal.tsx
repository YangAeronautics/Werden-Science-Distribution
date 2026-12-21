"use client"

import * as React from "react"
import { CheckCircle2Icon, FileTextIcon, Loader2Icon, Trash2Icon, UploadIcon, XIcon } from "lucide-react"
import { cn } from "./registry/lib/utils.ts"
import { Button } from "./registry/ui/button.tsx"
import type {
  ResearchAutoOrganizeStatus,
  ResearchSkin,
} from "./registry/blocks/agent-ui/research-workbench/research-types.ts"
import { AGENT_UI_CSS_VARS } from "./theme-vars.generated.ts"

export interface PaperImportFileInput {
  readonly filename: string
  readonly pdfBase64: string
}

export interface PaperImportItemOutcome {
  readonly input: string
  readonly ok: boolean
  readonly paperId?: string
  readonly title?: string
  readonly hasPdf: boolean
  readonly error?: string
}

export interface PaperImportSubmitPayload {
  readonly files: readonly PaperImportFileInput[]
  readonly identifiers: readonly string[]
}

export interface PaperImportSubmitResult {
  readonly importedCount: number
  readonly pdfSavedCount: number
  readonly results: readonly PaperImportItemOutcome[]
  readonly autoOrganize?: ResearchAutoOrganizeStatus
}

export interface PaperImportModalProps {
  readonly open: boolean
  readonly skin?: ResearchSkin
  readonly colorMode?: "light" | "dark"
  readonly onClose: () => void
  readonly onSubmit: (payload: PaperImportSubmitPayload) => Promise<PaperImportSubmitResult>
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  const parts: string[] = []
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, offset + chunkSize)
    parts.push(String.fromCharCode(...slice))
  }
  return btoa(parts.join(""))
}

function parseIdentifierLines(raw: string): string[] {
  return [...new Set(raw.split(/[\r\n,;，；]+/).map(s => s.trim()).filter(Boolean))]
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

export function PaperImportModal({
  open,
  skin = "studio",
  colorMode = "light",
  onClose,
  onSubmit,
}: PaperImportModalProps) {
  const [selectedFiles, setSelectedFiles] = React.useState<File[]>([])
  const [identifiersText, setIdentifiersText] = React.useState("")
  const [dragging, setDragging] = React.useState(false)
  const [submitting, setSubmitting] = React.useState(false)
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null)
  const [outcomes, setOutcomes] = React.useState<readonly PaperImportItemOutcome[] | null>(null)
  const fileInputRef = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    if (!open) {
      setSelectedFiles([])
      setIdentifiersText("")
      setDragging(false)
      setSubmitting(false)
      setErrorMsg(null)
      setOutcomes(null)
    }
  }, [open])

  React.useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) onClose()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [open, submitting, onClose])

  const themeVarsStyle = React.useMemo(() => {
    const vars = AGENT_UI_CSS_VARS[skin]?.[colorMode] ?? AGENT_UI_CSS_VARS.studio.light
    return Object.fromEntries(Object.entries(vars).map(([k, v]) => [`--${k}`, v])) as React.CSSProperties
  }, [skin, colorMode])

  if (!open) return null

  const appendPdfFiles = (incoming: FileList | File[]) => {
    const list = Array.from(incoming).filter(f => f.name.toLowerCase().endsWith(".pdf") || f.type === "application/pdf")
    if (list.length === 0) {
      setErrorMsg("请选择 .pdf 格式的文献文件")
      return
    }
    setErrorMsg(null)
    setOutcomes(null)
    setSelectedFiles(prev => {
      const existingNames = new Set(prev.map(p => `${p.name}:${p.size}`))
      const additions = list.filter(f => !existingNames.has(`${f.name}:${f.size}`))
      return [...prev, ...additions]
    })
  }

  const identifiers = parseIdentifierLines(identifiersText)
  const canSubmit = !submitting && (selectedFiles.length > 0 || identifiers.length > 0)

  const handleConfirm = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!canSubmit) return
    setSubmitting(true)
    setErrorMsg(null)
    setOutcomes(null)
    try {
      const encodedFiles: PaperImportFileInput[] = []
      for (const file of selectedFiles) {
        const buf = await file.arrayBuffer()
        encodedFiles.push({ filename: file.name, pdfBase64: arrayBufferToBase64(buf) })
      }
      const res = await onSubmit({ files: encodedFiles, identifiers })
      const hasIssue = res.results.some(r => !r.ok || Boolean(r.error))
      if (!hasIssue && res.importedCount > 0) {
        onClose()
        return
      }
      setOutcomes(res.results)
      if (res.importedCount > 0) {
        setSelectedFiles([])
        setIdentifiersText("")
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      data-werden-ui
      data-slot="paper-import-modal"
      role="dialog"
      aria-modal="true"
      aria-label="导入文献"
      style={themeVarsStyle}
      className={cn(
        "pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-background/75 p-4 text-foreground backdrop-blur-xs",
        colorMode === "dark" && "dark",
      )}
      onClick={e => {
        if (e.target === e.currentTarget && !submitting) onClose()
      }}
    >
      <form
        onSubmit={e => void handleConfirm(e)}
        className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-lg"
      >
        <div className="flex items-center justify-between border-b border-border/70 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold">导入文献至论文库</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              上传 PDF 或输入 arXiv / DOI，后台将自动提取图表、OCR 文字框、中文翻译与实验指标
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="关闭导入弹窗"
            disabled={submitting}
            onClick={onClose}
          >
            <XIcon className="size-4" aria-hidden />
          </Button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-medium">上传本地 PDF（支持多选 / 拖拽，单文件 ≤ 64 MB）</span>
              {selectedFiles.length > 0 ? (
                <span className="text-muted-foreground">已选 {selectedFiles.length} 篇</span>
              ) : null}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              multiple
              hidden
              data-slot="paper-import-file-input"
              onChange={e => {
                if (e.currentTarget.files?.length) appendPdfFiles(e.currentTarget.files)
                e.currentTarget.value = ""
              }}
            />
            <div
              data-slot="paper-import-dropzone"
              onDragOver={e => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={e => {
                e.preventDefault()
                setDragging(false)
                if (e.dataTransfer.files?.length) appendPdfFiles(e.dataTransfer.files)
              }}
              onClick={() => fileInputRef.current?.click()}
              className={cn(
                "flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed px-4 py-5 text-center transition-colors",
                dragging
                  ? "border-primary bg-primary/10"
                  : "border-border/80 bg-muted/35 hover:border-primary/60 hover:bg-muted/60",
              )}
            >
              <UploadIcon className="size-4 text-muted-foreground" aria-hidden />
              <span className="font-medium">点击选择 PDF 文件，或将论文拖拽至此处</span>
              <span className="text-muted-foreground">自动从 PDF 首页识别标题、作者、年份与 arXiv / DOI</span>
            </div>

            {selectedFiles.length > 0 ? (
              <ul className="mt-2 max-h-28 space-y-1 overflow-y-auto">
                {selectedFiles.map((file, idx) => (
                  <li
                    key={`${file.name}-${file.size}`}
                    className="flex items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/30 px-2.5 py-1.5"
                  >
                    <span className="flex min-w-0 items-center gap-1.5 truncate">
                      <FileTextIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
                      <span className="truncate">{file.name}</span>
                      <span className="shrink-0 text-muted-foreground">({formatFileSize(file.size)})</span>
                    </span>
                    <button
                      type="button"
                      aria-label={`移除 ${file.name}`}
                      disabled={submitting}
                      onClick={() => setSelectedFiles(prev => prev.filter((_, i) => i !== idx))}
                      className="shrink-0 cursor-pointer text-muted-foreground hover:text-foreground"
                    >
                      <Trash2Icon className="size-3.5" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <div>
            <label htmlFor="werden-paper-identifiers" className="mb-1.5 block font-medium">
              或按 arXiv 号 / 链接 / DOI 批量导入（每行一条，arXiv 自动下载全文 PDF）
            </label>
            <textarea
              id="werden-paper-identifiers"
              rows={3}
              data-slot="paper-import-identifiers"
              value={identifiersText}
              disabled={submitting}
              onChange={e => {
                setIdentifiersText(e.currentTarget.value)
                setOutcomes(null)
              }}
              placeholder={"例如：\n2308.04079\nhttps://arxiv.org/abs/2403.17888\n10.1145/3592433"}
              className="w-full rounded-lg border border-border/80 bg-background px-3 py-2 text-xs outline-none transition-colors placeholder:text-muted-foreground focus:ring-2 focus:ring-ring/40"
            />
          </div>

          {errorMsg ? (
            <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-destructive">
              {errorMsg}
            </p>
          ) : null}

          {outcomes && outcomes.length > 0 ? (
            <ul data-slot="paper-import-results" className="space-y-1.5 rounded-lg border border-border/70 bg-muted/30 p-2.5">
              {outcomes.map((item, idx) => (
                <li key={`${item.input}-${idx}`} className="flex items-start gap-2">
                  <CheckCircle2Icon
                    className={cn("mt-0.5 size-3.5 shrink-0", item.ok ? "text-primary" : "text-destructive")}
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{item.title || item.input}</div>
                    {item.error ? (
                      <div className="text-muted-foreground">{item.error}</div>
                    ) : (
                      <div className="text-muted-foreground">
                        {item.hasPdf ? "已保存 PDF 并加入三库自动整理队列" : "已导入题录（待上传 PDF 全文）"}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border/70 bg-muted/20 px-5 py-3">
          <Button type="button" variant="outline" size="sm" disabled={submitting} onClick={onClose}>
            {outcomes ? "完成" : "取消"}
          </Button>
          <Button
            type="submit"
            size="sm"
            data-slot="paper-import-submit"
            disabled={!canSubmit}
          >
            {submitting ? <Loader2Icon className="size-3.5 animate-spin" aria-hidden /> : <UploadIcon className="size-3.5" aria-hidden />}
            {submitting ? "正在导入…" : "开始导入并自动整理"}
          </Button>
        </div>
      </form>
    </div>
  )
}
