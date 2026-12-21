import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { FigureStudioError } from './errors.ts'

export const DEFAULT_VECTORIZE_MODEL = 'auto/gpt-6.3-astra'
export const DEFAULT_VECTORIZE_EFFORT = 'high'
export type FigureVectorizeEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra'

export interface SvgEditabilityAudit {
  readonly pass: boolean
  readonly hasSvgRoot: boolean
  readonly hasViewBox: boolean
  readonly hasMmDimensions: boolean
  readonly widthMm: number | null
  readonly heightMm: number | null
  readonly layerIds: readonly string[]
  readonly textCount: number
  readonly embeddedImageCount: number
  readonly foreignObjectCount: number
  readonly issues: readonly string[]
}

export interface CodexSpawnInput {
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string
  readonly stdinData: string
  readonly timeoutMs: number
  readonly signal?: AbortSignal
}

export interface CodexSpawnResult {
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
}

export type CodexSpawnRunner = (input: CodexSpawnInput) => Promise<CodexSpawnResult>

export interface RunCodexVectorizeOptions {
  readonly sourceImagePath: string
  readonly outputSvgName: string
  readonly workRootDir: string
  readonly widthMm: number
  readonly heightMm: number
  readonly journalLabel: string
  readonly fontFamily?: string
  readonly minFontPt?: number
  readonly minReviewRounds?: number
  readonly extraInstructions?: string
  readonly allowEmbeddedRaster?: boolean
  readonly codexCommand?: string
  readonly pythonCommand?: string
  readonly model?: string
  readonly reasoningEffort?: FigureVectorizeEffort
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
  readonly spawnRunner?: CodexSpawnRunner
}

export interface RunCodexVectorizeResult {
  readonly svgContent: string
  readonly audit: SvgEditabilityAudit
  readonly astraAuditJson: Record<string, unknown> | null
  readonly compareImageBytes: Buffer | null
  readonly renderedSvgPngBytes: Buffer | null
  readonly model: string
  readonly reasoningEffort: FigureVectorizeEffort
  readonly roundsReported: number
  readonly visualComparisonVerified: boolean
  readonly cliSummary: string
}

function parseMmAttr(svgOpenTag: string, attr: 'width' | 'height'): number | null {
  const re = new RegExp(`\\b${attr}\\s*=\\s*["']([0-9]+(?:\\.[0-9]+)?)mm["']`, 'i')
  const match = re.exec(svgOpenTag)
  if (!match?.[1]) return null
  const val = Number(match[1])
  return Number.isFinite(val) && val > 0 ? val : null
}

/** Deterministic static gate verifying an SVG is genuinely layered and Tavotto-editable. */
export function auditLayeredSvg(
  svgText: string,
  options: {
    readonly allowEmbeddedRaster?: boolean
    readonly requireText?: boolean
    readonly minLayers?: number
  } = {},
): SvgEditabilityAudit {
  const trimmed = svgText.trim()
  const issues: string[] = []
  const openMatch = /<svg\b[^>]*>/i.exec(trimmed)
  const hasSvgRoot = Boolean(openMatch && /<\/svg>\s*$/i.test(trimmed))
  if (!hasSvgRoot) {
    issues.push('缺少完整的 <svg ...>...</svg> 根节点')
  }
  const openTag = openMatch?.[0] ?? ''
  const hasViewBox = /\bviewBox\s*=\s*["'][^"']+["']/i.test(openTag)
  if (!hasViewBox) {
    issues.push('根 <svg> 缺少 viewBox 属性')
  }
  const widthMm = parseMmAttr(openTag, 'width')
  const heightMm = parseMmAttr(openTag, 'height')
  const hasMmDimensions = widthMm !== null && heightMm !== null
  if (!hasMmDimensions) {
    issues.push('根 <svg> 缺少显式毫米尺寸（width="...mm" height="...mm"）')
  }

  const layerIds: string[] = []
  const seenLayers = new Set<string>()
  for (const match of trimmed.matchAll(/<g\b[^>]*\bid\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
    const id = match[1]?.trim()
    if (id && !seenLayers.has(id)) {
      seenLayers.add(id)
      layerIds.push(id)
    }
  }
  const minLayers = options.minLayers ?? 2
  if (layerIds.length < minLayers) {
    issues.push(`语义分层 <g id="..."> 不足（检测到 ${layerIds.length} 层，至少需要 ${minLayers} 层以便 Tavotto 分组精修）`)
  }

  const textCount = [...trimmed.matchAll(/<text\b/gi)].length
  if (options.requireText !== false && textCount === 0) {
    issues.push('未检测到任何可编辑 <text> 文字元素（禁止将文字全部转曲为 <path>）')
  }

  const imageTagCount = [...trimmed.matchAll(/<image\b/gi)].length
  const dataImageCount = [...trimmed.matchAll(/data:image\/[a-z0-9.+-]+;base64,/gi)].length
  const embeddedImageCount = Math.max(imageTagCount, dataImageCount)
  if (embeddedImageCount > 0 && !options.allowEmbeddedRaster) {
    issues.push(`检测到 ${embeddedImageCount} 处内嵌位图（<image> / data:image），未完成真矢量拆解`)
  }

  const foreignObjectCount = [...trimmed.matchAll(/<foreignObject\b/gi)].length
  if (foreignObjectCount > 0) {
    issues.push(`检测到 ${foreignObjectCount} 处 <foreignObject>，与 Tavotto 矢量编辑不兼容`)
  }

  return {
    pass: issues.length === 0,
    hasSvgRoot,
    hasViewBox,
    hasMmDimensions,
    widthMm,
    heightMm,
    layerIds,
    textCount,
    embeddedImageCount,
    foreignObjectCount,
    issues,
  }
}

/** Standalone helper dropped into the isolated vectorize scratch dir so Astra can visually self-check. */
export function buildRenderCompareScript(): string {
  return [
    '#!/usr/bin/env python3',
    '"""Render a candidate layered SVG to PNG and build a side-by-side comparison sheet + static XML audit."""',
    'import argparse',
    'import json',
    'import os',
    'import re',
    'import sys',
    'from pathlib import Path',
    'import xml.etree.ElementTree as ET',
    '',
    'def static_audit(svg_path: Path):',
    '    text = svg_path.read_text(encoding="utf-8")',
    '    issues = []',
    '    try:',
    '        root = ET.fromstring(text)',
    '    except Exception as exc:',
    '        return {"pass": False, "issues": [f"XML parse error: {exc}"]}',
    '    layer_ids = []',
    '    text_count = 0',
    '    image_count = 0',
    '    foreign_count = 0',
    '    for elem in root.iter():',
    '        tag = elem.tag.split("}")[-1].lower()',
    '        if tag == "g" and elem.attrib.get("id"):',
    '            layer_ids.append(elem.attrib["id"])',
    '        elif tag == "text":',
    '            text_count += 1',
    '        elif tag == "image":',
    '            image_count += 1',
    '        elif tag == "foreignobject":',
    '            foreign_count += 1',
    '    if "data:image/" in text.lower():',
    '        image_count = max(image_count, 1)',
    '    w = root.attrib.get("width", "")',
    '    h = root.attrib.get("height", "")',
    '    has_mm = bool(re.match(r"^[0-9.]+mm$", w, re.I) and re.match(r"^[0-9.]+mm$", h, re.I))',
    '    if not has_mm: issues.append("root <svg> missing mm width/height")',
    '    if not root.attrib.get("viewBox"): issues.append("root <svg> missing viewBox")',
    '    if len(layer_ids) < 2: issues.append(f"too few semantic <g id=...> layers: {len(layer_ids)}")',
    '    if image_count > 0: issues.append(f"embedded raster detected: {image_count}")',
    '    if foreign_count > 0: issues.append(f"foreignObject detected: {foreign_count}")',
    '    return {',
    '        "pass": len(issues) == 0,',
    '        "hasMmDimensions": has_mm,',
    '        "layerIds": layer_ids,',
    '        "textCount": text_count,',
    '        "embeddedImageCount": image_count,',
    '        "foreignObjectCount": foreign_count,',
    '        "issues": issues,',
    '    }',
    '',
    'def _launch_chromium(p):',
    '    last_err = None',
    '    launch_args = ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"]',
    '    candidates = [',
    '        {"args": launch_args},',
    '        {"channel": "chrome", "args": launch_args},',
    '        {"channel": "msedge", "args": launch_args},',
    '    ]',
    '    for exe in (',
    '        r"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",',
    '        r"C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",',
    '        r"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",',
    '        r"C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",',
    '        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",',
    '        "/usr/bin/chromium",',
    '        "/usr/bin/chromium-browser",',
    '        "/usr/bin/google-chrome",',
    '    ):',
    '        if os.path.exists(exe):',
    '            candidates.append({"executable_path": exe, "args": launch_args})',
    '    for kw in candidates:',
    '        try:',
    '            return p.chromium.launch(**kw)',
    '        except Exception as exc:',
    '            last_err = exc',
    '    raise RuntimeError(f"No usable Chromium/Chrome/Edge browser found: {last_err}")',
    '',
    'def render_svg_playwright(svg_path: Path, out_png: Path, width: int, height: int):',
    '    from playwright.sync_api import sync_playwright',
    '    svg_markup = svg_path.read_text(encoding="utf-8")',
    '    html = f"""<!doctype html><html><head><meta charset="utf-8"><style>',
    '    html,body{{margin:0;padding:0;background:#ffffff;overflow:hidden;}}',
    '    svg{{display:block;width:{width}px;height:{height}px;}}',
    '    </style></head><body>{svg_markup}</body></html>"""',
    '    with sync_playwright() as p:',
    '        browser = _launch_chromium(p)',
    '        page = browser.new_page(viewport={"width": width, "height": height}, device_scale_factor=2)',
    '        page.set_content(html, wait_until="load")',
    '        page.screenshot(path=str(out_png), full_page=False)',
    '        browser.close()',
    '',
    'def make_side_by_side(src_png: Path, rendered_png: Path, out_compare: Path):',
    '    from PIL import Image, ImageChops, ImageStat',
    '    src = Image.open(src_png).convert("RGB")',
    '    ren = Image.open(rendered_png).convert("RGB").resize(src.size, Image.Resampling.LANCZOS)',
    '    diff = ImageChops.difference(src, ren)',
    '    mean_abs_diff = sum(ImageStat.Stat(diff).mean) / 3.0',
    '    pad = 16',
    '    canvas = Image.new("RGB", (src.width * 2 + pad * 3, src.height + pad * 2), (245, 245, 245))',
    '    canvas.paste(src, (pad, pad))',
    '    canvas.paste(ren, (src.width + pad * 2, pad))',
    '    canvas.save(out_compare)',
    '    return round(mean_abs_diff, 2)',
    '',
    'def main():',
    '    ap = argparse.ArgumentParser()',
    '    ap.add_argument("--input", required=True)',
    '    ap.add_argument("--svg", required=True)',
    '    ap.add_argument("--out-png", default="rendered.png")',
    '    ap.add_argument("--out-compare", default="compare.png")',
    '    ap.add_argument("--out-report", default="static_audit.json")',
    '    args = ap.parse_args()',
    '    src = Path(args.input)',
    '    svg = Path(args.svg)',
    '    audit = static_audit(svg)',
    '    render_backend = "none"',
    '    mean_diff = None',
    '    render_error = None',
    '    try:',
    '        from PIL import Image',
    '        w, h = Image.open(src).size',
    '    except Exception:',
    '        w, h = 1280, 720',
    '    try:',
    '        render_svg_playwright(svg, Path(args.out_png), w, h)',
    '        render_backend = "playwright"',
    '    except Exception as exc:',
    '        render_error = str(exc)',
    '    if render_backend != "none":',
    '        try:',
    '            mean_diff = make_side_by_side(src, Path(args.out_png), Path(args.out_compare))',
    '        except Exception as exc:',
    '            render_error = f"compare failed: {exc}"',
    '    report = {**audit, "renderBackend": render_backend, "meanAbsDiffRgb": mean_diff, "renderError": render_error}',
    '    Path(args.out_report).write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")',
    '    print(json.dumps(report, ensure_ascii=False))',
    '',
    'if __name__ == "__main__":',
    '    main()',
    '',
  ].join('\n')
}

export function buildAstraVectorizePrompt(options: {
  readonly inputImageName: string
  readonly outputSvgName: string
  readonly widthMm: number
  readonly heightMm: number
  readonly journalLabel: string
  readonly fontFamily: string
  readonly minFontPt: number
  readonly minReviewRounds: number
  readonly pythonCommand: string
  readonly allowEmbeddedRaster: boolean
  readonly extraInstructions?: string
}): string {
  const pyCmd = options.pythonCommand || 'python'
  return [
    `You are a precision scientific figure vectorization engineer. Reconstruct the attached raster figure (${options.inputImageName}) into a 100% clean, Tavotto-editable layered SVG file named "${options.outputSvgName}" in the current working directory.`,
    '',
    '## Hard Tavotto & Publication SVG Specification (NON-NEGOTIABLE)',
    `1. Root <svg>: explicit xmlns="http://www.w3.org/2000/svg", width="${options.widthMm}mm", height="${options.heightMm}mm", and a clean viewBox matching the source aspect ratio.`,
    '2. Semantic Layering: organize all geometry into clean top-level semantic groups with descriptive ids so researchers can select/drag/recolor groups directly in Tavotto — e.g. <g id="layer-bg">, <g id="layer-panels">, <g id="layer-nodes">, <g id="layer-icons">, <g id="layer-arrows">, <g id="layer-labels">.',
    `3. Editable Typography: EVERY text label MUST be a real <text> (and <tspan> if multi-line) element using font-family="${options.fontFamily}" (minimum readable font equivalent to >= ${options.minFontPt}pt for ${options.journalLabel}). NEVER convert text into <path> outlines. NEVER use <foreignObject>.`,
    options.allowEmbeddedRaster
      ? '4. Minimize any embedded raster usage; keep all layout boxes, arrows, icons, curves, and text 100% pure vector.'
      : '4. STRICT ZERO EMBEDDED RASTER: NEVER use <image> tags or data:image/... base64 blobs. Every icon, box, curve, arrow, and accent must be genuine SVG vector geometry (<rect>, <path>, <circle>, <polygon>, <line>, <linearGradient>, etc.).',
    '5. Exact Visual Fidelity: sample exact colors (HEX) and measure exact pixel bounding boxes from the source PNG via Python/PowerShell before drafting SVG coordinates so proportions, palette, hierarchy, alignment, and arrow endpoints match faithfully.',
    '',
    `## Mandatory Multi-Round Visual Self-Check Loop (>= ${options.minReviewRounds} rounds)`,
    'A helper script `render_and_compare.py` is already in this directory.',
    `After drafting Round 1 of "${options.outputSvgName}", you MUST execute:`,
    `  "${pyCmd}" render_and_compare.py --input "${options.inputImageName}" --svg "${options.outputSvgName}" --out-png rendered.png --out-compare compare.png --out-report static_audit.json`,
    'Then inspect `static_audit.json`, `rendered.png`, and `compare.png` (side-by-side Source vs Reconstructed SVG) and audit ALL 5 items:',
    '  (a) Macro composition, panel proportions, margins, and alignment match the source;',
    '  (b) Every node, module, icon, and directional arrow endpoint/topology matches with zero missing connections;',
    '  (c) Every text label spelling, casing, subscript/superscript, and scientific term is 100% faithful;',
    '  (d) Zero text-box overlap, zero text-arrow collision, zero clipped/overflowing labels;',
    '  (e) `static_audit.json` has `"pass": true` (zero embedded images, >=2 semantic `<g id="...">` layers, editable `<text>`).',
    `Fix EVERY discrepancy found and re-run render_and_compare.py until you have completed at least ${options.minReviewRounds} full audit-and-refine rounds and all 5 checks pass cleanly.`,
    '',
    '## Required Final Deliverable Files in Working Directory',
    `1. "${options.outputSvgName}" — final verified layered SVG.`,
    '2. "vectorize_audit.json" — valid JSON summarizing your self-check:',
    '   { "rounds": <integer>, "pass": <boolean>, "layerIds": [...], "fixesApplied": [...], "remainingNotes": "..." }',
    '3. Keep "rendered.png" and "compare.png" from your final verified pass.',
    ...(options.extraInstructions?.trim() ? ['', '## Additional Figure-Specific Instructions', options.extraInstructions.trim()] : []),
    '',
    'When finished, print a concise 1–3 sentence summary of rounds completed, layers created, and key visual checks verified.',
  ].join('\n')
}

export function resolveCodexSpawnTarget(
  command: string,
  args: readonly string[],
  platform: NodeJS.Platform = process.platform,
  fileExists: (p: string) => boolean = existsSync,
): { readonly cmd: string; readonly args: readonly string[] } {
  if (platform === 'win32') {
    if (/\.ps1$/i.test(command)) {
      return {
        cmd: 'powershell.exe',
        args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', command, ...args],
      }
    }
    if (/\.(?:cmd|bat)$/i.test(command)) {
      const npmVendorExe = join(
        dirname(command),
        'node_modules',
        '@openai',
        'codex',
        'node_modules',
        '@openai',
        'codex-win32-x64',
        'vendor',
        'x86_64-pc-windows-msvc',
        'bin',
        'codex.exe',
      )
      if (fileExists(npmVendorExe)) {
        return { cmd: npmVendorExe, args: [...args] }
      }
      return { cmd: 'cmd.exe', args: ['/d', '/c', command, ...args] }
    }
  }
  return { cmd: command, args: [...args] }
}

function defaultSpawnCodex(input: CodexSpawnInput): Promise<CodexSpawnResult> {
  return new Promise((resolvePromise, rejectPromise) => {
    input.signal?.throwIfAborted()
    const target = resolveCodexSpawnTarget(input.command, input.args)

    const child = spawn(target.cmd, [...target.args], {
      cwd: input.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })

    let stdout = ''
    let stderr = ''
    let settled = false
    const maxBytes = 4 * 1024 * 1024

    let exitGraceTimer: ReturnType<typeof setTimeout> | null = null
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (exitGraceTimer) clearTimeout(exitGraceTimer)
      input.signal?.removeEventListener('abort', onAbort)
      fn()
    }

    const terminate = () => {
      try {
        child.kill('SIGTERM')
      } catch (killErr) {
        if (killErr && typeof killErr === 'object' && 'code' in killErr && String(killErr.code) === 'ESRCH') {
          return
        }
      }
    }

    const onAbort = () => {
      terminate()
      finish(() => rejectPromise(input.signal?.reason ?? new FigureStudioError('SVG 拆解任务已取消', 'ABORTED')))
    }
    input.signal?.addEventListener('abort', onAbort, { once: true })

    const timer = setTimeout(() => {
      terminate()
      finish(() =>
        rejectPromise(
          new FigureStudioError(
            `Codex/Astra SVG 拆解超时（>${Math.round(input.timeoutMs / 1000)}s）`,
            'VECTORIZE_TIMEOUT',
          ),
        ),
      )
    }, input.timeoutMs)

    child.stdout?.on('data', chunk => {
      if (stdout.length < maxBytes) stdout += Buffer.from(chunk).toString('utf8')
    })
    child.stderr?.on('data', chunk => {
      if (stderr.length < maxBytes) stderr += Buffer.from(chunk).toString('utf8')
    })
    child.on('error', err => {
      finish(() =>
        rejectPromise(
          new FigureStudioError(
            `无法启动 Codex CLI（${input.command}）：${err.message}`,
            'CODEX_EXEC_SPAWN_FAILED',
            { cause: err },
          ),
        ),
      )
    })
    child.on('exit', exitCode => {
      if (settled || exitGraceTimer) return
      // On Windows, Codex hooks/subprocesses may inherit stdio handles after codex.exe exits,
      // preventing Node's 'close' event from firing. Drain briefly then settle cleanly.
      exitGraceTimer = setTimeout(() => {
        finish(() => resolvePromise({ exitCode, stdout, stderr }))
      }, 1500)
    })
    child.on('close', exitCode => {
      finish(() => resolvePromise({ exitCode, stdout, stderr }))
    })

    if (child.stdin) {
      child.stdin.on('error', err => {
        const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : ''
        if (code !== 'EPIPE') stderr += `\nstdin error: ${err.message}`
      })
      child.stdin.end(input.stdinData, 'utf8')
    }
  })
}

export async function runCodexSvgVectorize(options: RunCodexVectorizeOptions): Promise<RunCodexVectorizeResult> {
  options.signal?.throwIfAborted()
  if (!existsSync(options.sourceImagePath)) {
    throw new FigureStudioError(`待拆解的原图不存在：${options.sourceImagePath}`, 'VECTORIZE_SOURCE_MISSING')
  }

  const model = options.model?.trim() || DEFAULT_VECTORIZE_MODEL
  const reasoningEffort: FigureVectorizeEffort = options.reasoningEffort ?? DEFAULT_VECTORIZE_EFFORT
  const minReviewRounds = Math.max(1, Math.min(5, options.minReviewRounds ?? 2))
  const fontFamily = options.fontFamily?.trim() || 'Arial, Helvetica, sans-serif'
  const minFontPt = options.minFontPt ?? 6
  const codexCmd = options.codexCommand?.trim() || 'codex'
  const pythonCmd = options.pythonCommand?.trim() || 'python'
  const timeoutMs = options.timeoutMs ?? 15 * 60 * 1000

  const runDir = join(options.workRootDir, `.vectorize-${randomUUID().slice(0, 8)}`)
  await mkdir(runDir, { recursive: true })

  try {
    const inputImageName = `source${basename(options.sourceImagePath).match(/\.[a-z0-9]+$/i)?.[0] ?? '.png'}`
    const stagedInput = join(runDir, inputImageName)
    await copyFile(options.sourceImagePath, stagedInput)
    await writeFile(join(runDir, 'render_and_compare.py'), buildRenderCompareScript(), 'utf8')

    const prompt = buildAstraVectorizePrompt({
      inputImageName,
      outputSvgName: options.outputSvgName,
      widthMm: options.widthMm,
      heightMm: options.heightMm,
      journalLabel: options.journalLabel,
      fontFamily,
      minFontPt,
      minReviewRounds,
      pythonCommand: pythonCmd,
      allowEmbeddedRaster: options.allowEmbeddedRaster === true,
      ...(options.extraInstructions ? { extraInstructions: options.extraInstructions } : {}),
    })

    // IMPORTANT: -i/--image is variadic (<FILE>...), so the prompt MUST be passed via stdin ("-").
    // On Windows, `--sandbox workspace-write` runs under an unelevated AppContainer token that can
    // fail with Errno 13 on temp dirs under %USERPROFILE%; let Codex honor the user's config.toml there.
    const args = [
      'exec',
      '-m',
      model,
      '-c',
      `model_reasoning_effort="${reasoningEffort}"`,
      '-c',
      'mcp_servers={}',
      ...(process.platform === 'win32' ? [] : ['--sandbox', 'workspace-write']),
      '--skip-git-repo-check',
      '--ephemeral',
      '-C',
      runDir,
      '-i',
      stagedInput,
      '-',
    ]

    const runner = options.spawnRunner ?? defaultSpawnCodex
    const runResult = await runner({
      command: codexCmd,
      args,
      cwd: runDir,
      stdinData: prompt,
      timeoutMs,
      ...(options.signal ? { signal: options.signal } : {}),
    })
    options.signal?.throwIfAborted()

    const svgPath = join(runDir, options.outputSvgName)
    if (!existsSync(svgPath)) {
      const stderrSnippet = runResult.stderr.trim().slice(-400)
      throw new FigureStudioError(
        `Codex/Astra 未产出目标 SVG 文件 ${options.outputSvgName}（exit=${runResult.exitCode ?? 'null'}）${stderrSnippet ? `：${stderrSnippet}` : ''}`,
        'VECTORIZE_OUTPUT_MISSING',
      )
    }

    const svgContent = await readFile(svgPath, 'utf8')
    const audit = auditLayeredSvg(svgContent, {
      allowEmbeddedRaster: options.allowEmbeddedRaster === true,
    })

    let astraAuditJson: Record<string, unknown> | null = null
    const auditPath = join(runDir, 'vectorize_audit.json')
    if (existsSync(auditPath)) {
      try {
        const parsed: unknown = JSON.parse(await readFile(auditPath, 'utf8'))
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          astraAuditJson = parsed as Record<string, unknown>
        }
      } catch (parseErr) {
        if (!(parseErr instanceof SyntaxError)) throw parseErr
      }
    }

    const comparePath = join(runDir, 'compare.png')
    const compareImageBytes = existsSync(comparePath) ? await readFile(comparePath) : null
    const renderedPath = join(runDir, 'rendered.png')
    const renderedSvgPngBytes = existsSync(renderedPath) ? await readFile(renderedPath) : null

    const roundsRaw = astraAuditJson?.rounds
    const roundsReported =
      typeof roundsRaw === 'number' && Number.isFinite(roundsRaw) && roundsRaw >= 1
        ? Math.floor(roundsRaw)
        : 0
    const isPng = (bytes: Buffer | null) => bytes && bytes.length >= 24 && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
    const visualComparisonVerified = roundsReported > 0 && astraAuditJson?.pass === true &&
      Boolean(isPng(compareImageBytes) && isPng(renderedSvgPngBytes))

    const cliSummary = runResult.stdout.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' ')

    return {
      svgContent,
      audit,
      astraAuditJson,
      compareImageBytes,
      renderedSvgPngBytes,
      model,
      reasoningEffort,
      roundsReported,
      visualComparisonVerified,
      cliSummary,
    }
  } finally {
    await rm(runDir, { recursive: true, force: true }).catch(err => {
      if (err && typeof err === 'object' && 'code' in err && String(err.code) !== 'ENOENT') {
        // Best-effort scratch cleanup; never mask primary result or error.
      }
    })
  }
}
