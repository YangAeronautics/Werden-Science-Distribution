import { lstat, readFile, realpath } from 'node:fs/promises'
import { basename, extname, join, relative, sep } from 'node:path'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'
import { FigureStudioError } from './errors.ts'

export const DEFAULT_IMAGE_GEN_MODEL = 'gpt-image-2.5-sunburst'
export const DEFAULT_IMAGE_GEN_ENDPOINT = 'https://api.openai.com/v1'
export const DEFAULT_IMAGE_GEN_USER_AGENT = 'werden-figure-studio/0.1'

const IMAGE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}

export interface ResolvedMaterialImage {
  readonly materialId: string
  readonly anchorId: string
  readonly title: string
  readonly figureTaxonomy: string
  readonly summaryTagZh: string
  readonly caption: string
  readonly paperTitle: string
  readonly paperId: string
  readonly imageName: string
  readonly imagePath: string
  readonly relativePath: string
  readonly mimeType: string
  readonly sizeBytes: number
  readonly bytes: Buffer
}

export interface ConceptImageGenerationRequest {
  readonly endpoint: string
  readonly apiKey: string
  readonly model: string
  readonly prompt: string
  readonly size?: string
  readonly quality?: string
  readonly referenceImages?: readonly {
    readonly filename: string
    readonly mimeType: string
    readonly bytes: Buffer
  }[]
  readonly userAgent?: string
  readonly signal?: AbortSignal
  readonly fetchImpl?: typeof fetch
}

export interface ConceptImageGenerationResponse {
  readonly bytes: Buffer
  readonly mimeType: string
  readonly endpointUsed: 'images/generations' | 'images/edits'
  readonly model: string
  readonly revisedPrompt: string
}

export interface BuildScientificConceptPromptInput {
  readonly prompt: string
  readonly singleClaim?: string
  readonly aspectRatio?: string
  readonly journalLabel?: string
  readonly paletteName?: string
  readonly referenceSummaries?: readonly {
    readonly materialId: string
    readonly figureTaxonomy: string
    readonly summary: string
  }[]
}

export function normalizeImagesBaseUrl(rawEndpoint?: string): string {
  const trimmed = (rawEndpoint ?? '').trim() || DEFAULT_IMAGE_GEN_ENDPOINT
  const withoutTrailing = trimmed.replace(/\/+$/, '')
  if (/\/v1$/i.test(withoutTrailing)) return withoutTrailing
  if (/\/v\d+$/i.test(withoutTrailing)) return withoutTrailing
  return `${withoutTrailing}/v1`
}

export function buildScientificConceptPrompt(input: BuildScientificConceptPromptInput): string {
  const lines: string[] = [input.prompt.trim()]
  if (input.singleClaim?.trim()) {
    lines.push(`Core scientific claim to communicate visually: ${input.singleClaim.trim()}`)
  }
  if (input.referenceSummaries && input.referenceSummaries.length > 0) {
    const refs = input.referenceSummaries
      .map(ref => `- [${ref.materialId} | ${ref.figureTaxonomy}] ${ref.summary}`)
      .join('\n')
    lines.push(
      'Reference material guidance (borrow ONLY layout grammar, visual hierarchy, color harmony, and iconography style; NEVER copy source text, numbers, logos, or experimental data):',
      refs,
    )
  }
  const constraints: string[] = [
    'Publication-grade scientific schematic/concept illustration designed for clean vector decomposition.',
    'Background: pure solid white (#FFFFFF), generous clean margins, zero watermarks, zero decorative borders or stock-photo clutter.',
    'Style: crisp flat/semi-flat vector-ready geometry, distinct non-overlapping rounded modules, clear directional arrows, sharp high-contrast edges, restrained academic color palette.',
    'Typography: concise, legible sans-serif labels with exact spelling; avoid tiny unreadable micro-text or crowded overlapping captions.',
  ]
  if (input.aspectRatio?.trim()) {
    constraints.push(`Canvas aspect ratio: ${input.aspectRatio.trim()} (compose cleanly inside this aspect frame).`)
  }
  if (input.journalLabel?.trim()) {
    constraints.push(`Target publication aesthetic: ${input.journalLabel.trim()}.`)
  }
  if (input.paletteName?.trim()) {
    constraints.push(`Preferred color palette family: ${input.paletteName.trim()} (colorblind-safe, neutral grays for secondary baselines).`)
  }
  lines.push('', 'Hard visual & vector-readiness constraints:', ...constraints.map(c => `- ${c}`))
  return lines.join('\n')
}

export async function resolveMaterialReferenceImage(
  ws: WerdenWorkspaceService,
  materialId: string,
  signal?: AbortSignal,
): Promise<ResolvedMaterialImage> {
  signal?.throwIfAborted()
  const id = materialId.trim()
  if (!id || !/^[\w.-]{1,128}$/.test(id)) {
    throw new FigureStudioError(`无效的图表素材编号：${materialId}`, 'INVALID_MATERIAL_ID')
  }
  const item = ws.materialGallery.get(id)
  if (!item) {
    throw new FigureStudioError(`未在素材库中找到参考图表素材：${id}`, 'INSPIRATION_MATERIAL_NOT_FOUND')
  }
  if (!item.imageName) {
    throw new FigureStudioError(`图表素材 ${id} 缺少切图文件`, 'MATERIAL_IMAGE_MISSING')
  }
  if (
    !/^[\w-]+\.(?:png|jpe?g|webp)$/i.test(item.imageName) ||
    !/^[\w-]+$/.test(item.paperId) ||
    !/^[\w-]+$/.test(item.parseId)
  ) {
    throw new FigureStudioError(`图表素材 ${id} 的切图路径格式不合法`, 'INVALID_MATERIAL_IMAGE_PATH')
  }
  const mimeType = IMAGE_MIME_BY_EXT[extname(item.imageName).toLowerCase()]
  if (!mimeType) {
    throw new FigureStudioError(`不支持的素材切图格式：${item.imageName}`, 'UNSUPPORTED_IMAGE_TYPE')
  }

  const root = await realpath(ws.dataRoot)
  let target = join(ws.pathFor('libraryDerived'), item.paperId, 'parse', item.parseId, 'figures', item.imageName)
  try {
    await lstat(target)
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
    if (code !== 'ENOENT') {
      throw new FigureStudioError(`读取素材切图元信息失败：${id}`, 'MATERIAL_IMAGE_READ_FAILED', { cause: error })
    }
    target = join(ws.pathFor('libraryPapers'), item.paperId, 'parse', item.parseId, 'images', item.imageName)
    try {
      await lstat(target)
    } catch (fallbackError) {
      throw new FigureStudioError(`素材库切图文件不存在：${id} (${item.imageName})`, 'MATERIAL_IMAGE_MISSING', { cause: fallbackError })
    }
  }

  const realTarget = await realpath(target)
  const relFromRoot = relative(root, realTarget)
  if (!relFromRoot || relFromRoot.startsWith('..') || relative(target, realTarget) !== '') {
    throw new FigureStudioError(`素材切图路径越界或包含符号链接：${id}`, 'INVALID_MATERIAL_IMAGE_PATH')
  }
  signal?.throwIfAborted()
  const bytes = await readFile(realTarget, signal ? { signal } : undefined)
  return {
    materialId: item.materialId,
    anchorId: item.anchorId,
    title: item.title,
    figureTaxonomy: item.figureTaxonomy,
    summaryTagZh: item.summaryTagZh,
    caption: item.captionZh || item.caption || '',
    paperTitle: item.paperTitle ?? '',
    paperId: item.paperId,
    imageName: item.imageName,
    imagePath: realTarget,
    relativePath: relFromRoot.split(sep).join('/'),
    mimeType,
    sizeBytes: bytes.byteLength,
    bytes,
  }
}

function sniffImageMime(bytes: Buffer): string {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png'
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp'
  }
  return 'image/png'
}

interface ImagesApiPayload {
  readonly data?: readonly {
    readonly b64_json?: string
    readonly url?: string
    readonly revised_prompt?: string
  }[]
  readonly error?: { readonly message?: string; readonly code?: string }
}

async function decodeImagePayload(
  payload: ImagesApiPayload,
  apiKey: string,
  userAgent: string,
  fetchFn: typeof fetch,
  signal?: AbortSignal,
): Promise<{ readonly bytes: Buffer; readonly mimeType: string; readonly revisedPrompt: string }> {
  const first = payload.data?.[0]
  if (!first) {
    throw new FigureStudioError('图像生成接口未返回有效图片数据（data 为空）', 'IMAGE_GEN_EMPTY_RESPONSE')
  }
  const revisedPrompt = typeof first.revised_prompt === 'string' ? first.revised_prompt : ''
  if (typeof first.b64_json === 'string' && first.b64_json.trim()) {
    const cleaned = first.b64_json.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '').trim()
    const bytes = Buffer.from(cleaned, 'base64')
    if (bytes.byteLength < 64) {
      throw new FigureStudioError('图像生成接口返回的 b64_json 内容过短或损坏', 'IMAGE_GEN_INVALID_IMAGE')
    }
    return { bytes, mimeType: sniffImageMime(bytes), revisedPrompt }
  }
  if (typeof first.url === 'string' && /^https?:\/\//i.test(first.url.trim())) {
    signal?.throwIfAborted()
    const download = await fetchFn(first.url.trim(), {
      method: 'GET',
      headers: {
        'User-Agent': userAgent,
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      ...(signal ? { signal } : {}),
    })
    if (!download.ok) {
      throw new FigureStudioError(
        `拉取生成图片 URL 失败（HTTP ${download.status}）`,
        'IMAGE_GEN_DOWNLOAD_FAILED',
      )
    }
    const arrayBuf = await download.arrayBuffer()
    const bytes = Buffer.from(arrayBuf)
    if (bytes.byteLength < 64) {
      throw new FigureStudioError('下载的生成图片文件过短或损坏', 'IMAGE_GEN_INVALID_IMAGE')
    }
    return { bytes, mimeType: sniffImageMime(bytes), revisedPrompt }
  }
  throw new FigureStudioError('图像生成接口既未返回 b64_json 也未返回可用 url', 'IMAGE_GEN_EMPTY_RESPONSE')
}

export async function generateConceptImage(
  request: ConceptImageGenerationRequest,
): Promise<ConceptImageGenerationResponse> {
  request.signal?.throwIfAborted()
  const fetchFn = request.fetchImpl ?? fetch
  const baseUrl = normalizeImagesBaseUrl(request.endpoint)
  const model = request.model.trim() || DEFAULT_IMAGE_GEN_MODEL
  const userAgent = request.userAgent?.trim() || DEFAULT_IMAGE_GEN_USER_AGENT
  const refs = request.referenceImages ?? []
  const useEdits = refs.length > 0
  const endpointUsed: 'images/generations' | 'images/edits' = useEdits ? 'images/edits' : 'images/generations'
  const url = `${baseUrl}/${endpointUsed}`

  let response: Response
  if (useEdits) {
    const form = new FormData()
    form.append('model', model)
    form.append('prompt', request.prompt)
    if (request.size?.trim()) form.append('size', request.size.trim())
    if (request.quality?.trim()) form.append('quality', request.quality.trim())
    const fieldName = refs.length > 1 ? 'image[]' : 'image'
    for (const ref of refs) {
      const safeName = basename(ref.filename || 'reference.png')
      const blob = new Blob([new Uint8Array(ref.bytes)], { type: ref.mimeType || 'image/png' })
      form.append(fieldName, blob, safeName)
    }
    response = await fetchFn(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${request.apiKey}`,
        'User-Agent': userAgent,
      },
      body: form,
      ...(request.signal ? { signal: request.signal } : {}),
    })
  } else {
    const body: Record<string, unknown> = {
      model,
      prompt: request.prompt,
      n: 1,
    }
    if (request.size?.trim()) body.size = request.size.trim()
    if (request.quality?.trim()) body.quality = request.quality.trim()
    response = await fetchFn(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${request.apiKey}`,
        'Content-Type': 'application/json',
        'User-Agent': userAgent,
      },
      body: JSON.stringify(body),
      ...(request.signal ? { signal: request.signal } : {}),
    })
  }

  const rawText = await response.text()
  if (!response.ok) {
    let detail = rawText.slice(0, 280).trim()
    try {
      const parsedErr = JSON.parse(rawText) as ImagesApiPayload
      if (parsedErr.error?.message) detail = parsedErr.error.message
    } catch (parseErr) {
      if (!(parseErr instanceof SyntaxError)) throw parseErr
    }
    throw new FigureStudioError(
      `图像生成接口请求失败（HTTP ${response.status} @ ${endpointUsed}）：${detail || response.statusText}`,
      'IMAGE_GEN_HTTP_ERROR',
    )
  }

  let payload: ImagesApiPayload
  try {
    payload = JSON.parse(rawText) as ImagesApiPayload
  } catch (error) {
    throw new FigureStudioError(
      `图像生成接口返回非 JSON 内容：${rawText.slice(0, 160)}`,
      'IMAGE_GEN_INVALID_JSON',
      { cause: error },
    )
  }

  const decoded = await decodeImagePayload(payload, request.apiKey, userAgent, fetchFn, request.signal)
  return {
    bytes: decoded.bytes,
    mimeType: decoded.mimeType,
    endpointUsed,
    model,
    revisedPrompt: decoded.revisedPrompt,
  }
}
