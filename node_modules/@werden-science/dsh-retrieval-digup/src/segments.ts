import { createHash } from 'node:crypto'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { WerdenWorkspaceService } from '@werden-science/dsh-workspace'

type Source = NonNullable<ReturnType<WerdenWorkspaceService['materialIngest']['getSource']>>
type Tier = 'R0' | 'R1' | 'R2'
export interface DigupSegment { materialId: string, anchorId: string, modality: 'text' | 'image', input: string }

function canonicalFile(ws: WerdenWorkspaceService, path: string) {
  const relativePath = relative(ws.dataRoot, path)
  if (!relativePath || relativePath === '..' || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) throw new Error('素材路径超出数据根')
  const expected = join(realpathSync.native(ws.dataRoot), relativePath)
  if (relative(expected, realpathSync.native(path)) !== '' || !statSync(expected).isFile()) throw new Error('素材不是数据根内的规范文件')
  return expected
}

function upload(ws: WerdenWorkspaceService, source: Source, tier: Tier): DigupSegment[] {
  const { sourceKind, fileExt, sourceId, blobSha256, byteSize } = source
  const image = sourceKind === 'image'
  if (image ? !['.png', '.jpg', '.jpeg'].includes(fileExt) : fileExt !== '.md') throw new Error('直传源类型与扩展名不一致')
  if (source.activeParseId !== blobSha256) throw new Error('直传解析版本与文件摘要不一致')
  const path = canonicalFile(ws, join(ws.pathFor('libraryUploads'), sourceId, `source${fileExt}`))
  if (statSync(path).size !== byteSize || byteSize > (image ? 256 : 16) * 1024 * 1024) throw new Error('直传文件长度异常')
  const bytes = readFileSync(path)
  if (createHash('sha256').update(bytes).digest('hex') !== blobSha256) throw new Error('直传文件摘要不一致')
  if (image) {
    const magic = Buffer.from(fileExt === '.png' ? '89504e470d0a1a0a' : 'ffd8ff', 'hex')
    if (!bytes.subarray(0, magic.length).equals(magic)) throw new Error('直传图片标头与类型不一致')
  }
  const segments: DigupSegment[] = []
  for (const row of ws.materialIngest.uploadSegments(sourceId)) {
    if (row.sourceId !== sourceId || row.sourceSha256 !== blobSha256 || row.modality !== (image ? 'image' : 'text') || !row.id || !row.anchorId) throw new Error('直传锚点来源不匹配')
    if (!Number.isSafeInteger(row.start) || !Number.isSafeInteger(row.end) || row.start < 0 || row.start >= row.end || row.end > byteSize) throw new Error('直传锚点范围错误')
    const ids = { materialId: row.id, anchorId: row.anchorId }
    if (image) {
      if (row.start !== 0 || row.end !== byteSize) throw new Error('直传图片锚点范围不完整')
      if (tier === 'R2') segments.push({ ...ids, modality: 'image', input: path })
    } else {
      if (!Buffer.from(row.text).equals(bytes.subarray(row.start, row.end))) throw new Error('Markdown 锚点与原文不一致')
      if (row.text.trim()) segments.push({ ...ids, modality: 'text', input: row.text })
    }
  }
  return segments
}

export function buildSegments(ws: WerdenWorkspaceService, source: Source, tier: Tier): DigupSegment[] {
  if (tier === 'R0' || !source.activeParseId) return []
  const { sourceId, activeParseId } = source
  if (!/^[\w-]+$/.test(sourceId) || !/^[\w-]+$/.test(activeParseId)) throw new Error('无效的来源或解析版本标识')
  if (source.sourceKind !== 'paper') return upload(ws, source, tier)
  const segments: DigupSegment[] = []
  const blocks = ws.evidence.materialsForParse(activeParseId)
  const anchors = new Map(blocks.map(block => [block.blockId, block.anchorId]))
  for (const block of blocks) {
    const ids = { materialId: block.materialId, anchorId: block.anchorId }
    const record = ws.materialGallery.get(block.materialId)
    const figure = record?.parseId === activeParseId ? record : undefined
    const text = [figure?.summaryTagZh, figure?.captionZh, figure?.caption, ...((figure?.qaInsights ?? []).flatMap(item => [item.questionSummary, item.distilledZh])), block.text].filter(Boolean).join('\n')
    if (text.trim()) segments.push({ ...ids, modality: 'text', input: text })
    if (tier === 'R2' && figure?.imageName && /^[\w-]+\.(png|jpe?g|webp)$/i.test(figure.imageName)) {
      let input: string
      try {
        input = canonicalFile(ws, join(ws.pathFor('libraryDerived'), sourceId, 'parse', activeParseId, 'figures', figure.imageName))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        try {
          input = canonicalFile(ws, join(ws.pathFor('libraryPapers'), sourceId, 'parse', activeParseId, 'images', figure.imageName))
        } catch (fallback) {
          if ((fallback as NodeJS.ErrnoException).code !== 'ENOENT') throw fallback
          continue // Missing image must not prevent anchored text from indexing.
        }
      }
      segments.push({ ...ids, modality: 'image', input })
    }
  }
  const sentences = new Map<string, string>()
  for (const sentence of ws.textLibrary.listSentencesForPaper(sourceId)) {
    const anchorId = anchors.get(sentence.blockId)
    if (sentence.parseId !== activeParseId || !anchorId) continue
    segments.push({ materialId: sentence.sentenceId, anchorId, modality: 'text', input: sentence.originalText })
    sentences.set(sentence.sentenceId, anchorId)
  }
  for (const entry of ws.textLibrary.listForRetrieval({ paperId: sourceId, provenanceStatus: 'live' })) {
    const anchorId = sentences.get(entry.sentenceId)
    if (entry.parseId === activeParseId && entry.provenanceStatus === 'live' && anchorId) {
      segments.push({ materialId: entry.entryId, anchorId, modality: 'text', input: [entry.originalText, entry.zhTranslation].filter(Boolean).join('\n') })
    }
  }
  for (const entry of ws.experimentLibrary.listForRetrieval({ paperId: sourceId, provenanceStatus: 'live' })) {
    const anchorId = sentences.get(entry.sentenceId)
    if (entry.parseId === activeParseId && entry.provenanceStatus === 'live' && anchorId && entry.conclusionZh.trim()) {
      segments.push({ materialId: entry.entryId, anchorId, modality: 'text', input: entry.conclusionZh })
    }
  }
  return segments
}

export async function buildObjectSegments(ws: WerdenWorkspaceService, objectId: string, tier: Tier): Promise<DigupSegment[]> {
  if (tier === 'R0') return []
  const objects = ws.objects
  if (!objects) return []
  const snap = ws.topicObjectSnapshot()
  const row = snap.objects.find(item => item.objectId === objectId)
  if (!row || row.state !== 'active') return []
  const inspected = await objects.inspect(objectId)
  if (inspected.status !== 'active' || inspected.currentVersion < 1) return []
  const version = inspected.currentVersion
  const materialId = `object:${objectId}`
  const anchorId = `werden:${inspected.kind}/${objectId}@v${version}`
  const segments: DigupSegment[] = []
  const deliverable = await objects.readDeliverable(objectId, version, true)
  const textParts = [row.title, ...deliverable.files.map(f => f.text)].filter(Boolean).join('\n').trim()
  if (textParts) {
    segments.push({ materialId, anchorId, modality: 'text', input: textParts.slice(0, 16_000) })
  }
  if (tier === 'R2' && inspected.kind === 'figure') {
    const assetsDir = join(ws.pathFor('objectsRoot'), objectId, 'assets')
    for (const assetName of inspected.assets) {
      if (!/^[\w.-]+\.(?:png|jpe?g|webp)$/i.test(assetName)) continue
      let imgPath: string | undefined
      try {
        imgPath = canonicalFile(ws, join(assetsDir, assetName))
      } catch (_nonCanonicalAsset) {
        // Skip non-canonical or missing asset files without failing text indexing
      }
      if (imgPath) segments.push({ materialId, anchorId, modality: 'image', input: imgPath })
    }
  }
  return segments
}
