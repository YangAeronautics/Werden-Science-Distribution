import * as React from 'react'
import { ExternalLinkIcon, FolderTreeIcon, RefreshCwIcon, TerminalIcon, TestTube2Icon } from 'lucide-react'
import { MINERU_OFFICIAL_API_KEY_URL } from '@werden-science/dsh-contracts'
import { request } from './hub-http.ts'
import { useDigupSetup } from './use-digup-setup.ts'
import type { UseRuntimeBootstrapResult } from './use-runtime-bootstrap.ts'
import { Badge } from './registry/ui/badge.tsx'
import { Button } from './registry/ui/button.tsx'
import {
  SavableField,
  SectionLabel,
  SegmentedSetting,
  SettingsCard,
  SettingsRow,
} from './registry/blocks/agent-ui/research-workbench/settings-primitives.tsx'
import type { ResearchDiagnostics } from './registry/blocks/agent-ui/research-workbench/research-types.ts'

export type LatexToolchainMode = 'auto' | 'tectonic' | 'xelatex' | 'pdflatex' | 'none'

export interface EnvRuntimePrefs {
  leanCommand: string
  lakeProjectDir: string
  tavottoCommand: string
  latexToolchain: LatexToolchainMode
  latexCommand: string
  claudeExecutable: string
  codexExecutable: string
  digupCommand: string
}

type EnvPrefKey = keyof EnvRuntimePrefs

type EnvironmentSettingsProps = {
  real: boolean
  digupSetup?: ReturnType<typeof useDigupSetup>
  runtimeBootstrap?: UseRuntimeBootstrapResult | undefined
  diagnostics?: ResearchDiagnostics | null | undefined
  onSaved?: (() => void) | undefined
}

const EMPTY_ENV_PREFS: EnvRuntimePrefs = {
  leanCommand: '',
  lakeProjectDir: '',
  tavottoCommand: '',
  latexToolchain: 'auto',
  latexCommand: '',
  claudeExecutable: '',
  codexExecutable: '',
  digupCommand: '',
}

const LATEX_TOOLCHAIN_MODES: readonly LatexToolchainMode[] = ['auto', 'tectonic', 'xelatex', 'pdflatex', 'none']

const EMPTY_SAVING: readonly EnvPrefKey[] = []

function diagnosticBadge(diagnostics: ResearchDiagnostics | null | undefined, id: string) {
  const row = diagnostics?.checks.find(check => check.id === id)
  if (!row) return null
  return (
    <Badge variant={row.status === 'ready' ? 'secondary' : 'outline'}>
      {row.summary}
    </Badge>
  )
}

/** Merge a host document into the local state without dropping keys the host omitted. */
function mergeHostDocument(next: Partial<EnvRuntimePrefs>, prev: EnvRuntimePrefs): EnvRuntimePrefs {
  const pick = (key: Exclude<EnvPrefKey, 'latexToolchain'>) => (typeof next[key] === 'string' ? next[key] : prev[key])
  const toolchain = typeof next.latexToolchain === 'string' && LATEX_TOOLCHAIN_MODES.includes(next.latexToolchain as LatexToolchainMode)
    ? (next.latexToolchain as LatexToolchainMode)
    : prev.latexToolchain
  return {
    leanCommand: pick('leanCommand'),
    lakeProjectDir: pick('lakeProjectDir'),
    tavottoCommand: pick('tavottoCommand'),
    latexToolchain: toolchain,
    latexCommand: pick('latexCommand'),
    claudeExecutable: pick('claudeExecutable'),
    codexExecutable: pick('codexExecutable'),
    digupCommand: pick('digupCommand'),
  }
}

export function EnvRuntimeSettingsSection(props: EnvironmentSettingsProps) {
  return props.digupSetup ? <RuntimeFields {...props} setup={props.digupSetup} /> : <StandaloneFields {...props} />
}

function StandaloneFields(props: EnvironmentSettingsProps) {
  const setup = useDigupSetup(props.real, props.onSaved)
  return <RuntimeFields {...props} setup={setup} />
}

function RuntimeFields({
  setup,
  real,
  runtimeBootstrap,
  diagnostics,
  onSaved,
}: EnvironmentSettingsProps & { setup: ReturnType<typeof useDigupSetup> }) {
  const [prefs, setPrefs] = React.useState<EnvRuntimePrefs>(EMPTY_ENV_PREFS)
  const [loading, setLoading] = React.useState(real)
  /**
   * In-flight saves, tracked per key.
   *
   * This used to be one shared `saving` boolean that fed `disabled` for *all six* fields.
   * While a single PUT was open the whole section was disabled, so the next field
   * swallowed both Enter and the focus/blur commit (a disabled input cannot be focused or
   * blurred): the draft had already been emptied on screen, the PUT never left, and the
   * host kept the previous path. With per-key state only the field being written is locked.
   */
  const [savingKeys, setSavingKeys] = React.useState<readonly EnvPrefKey[]>(EMPTY_SAVING)
  const [feedback, setFeedback] = React.useState('')
  /** Per-key request sequence: a late response must never undo a newer commit of that key. */
  const sequences = React.useRef<Partial<Record<EnvPrefKey, number>>>({})
  /** Value currently on the wire per key: dedupes the Enter → blur double commit. */
  const inFlight = React.useRef<Partial<Record<EnvPrefKey, string>>>({})
  const outstanding = React.useRef(0)
  const digupCandidate = setup.candidate ?? prefs.digupCommand
  const [fieldRevisions, setFieldRevisions] = React.useState<Partial<Record<EnvPrefKey, number>>>({})
  const life = React.useRef<AbortController | null>(null)

  React.useEffect(() => {
    if (!real) {
      setLoading(false)
      return
    }
    const ac = new AbortController()
    life.current = ac
    setLoading(true)
    void request<Partial<EnvRuntimePrefs>>('preferences', undefined, ac.signal)
      .then(dto => {
        if (ac.signal.aborted) return
        setPrefs(prev => mergeHostDocument(dto, prev))
      })
      .catch(() => {
        if (!ac.signal.aborted) setFeedback('无法读取本地工具配置，请稍后重试。')
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false)
      })
    return () => {
      ac.abort()
      life.current = null
    }
  }, [real, runtimeBootstrap?.status?.lastRunAt])

  const commit = React.useCallback(
    async (key: EnvPrefKey, value: string) => {
      const signal = life.current?.signal
      if (real && (!signal || signal.aborted)) return
      // Enter immediately blurs, so `commit` runs twice for one edit; only send once.
      if (inFlight.current[key] === value) return
      const previous = prefs[key]
      inFlight.current[key] = value
      setPrefs(prev => ({ ...prev, [key]: value }))
      if (!real) {
        delete inFlight.current[key]
        setFeedback('未能写入宿主，请稍后重试。')
        return
      }
      const sequence = (sequences.current[key] ?? 0) + 1
      sequences.current[key] = sequence
      outstanding.current += 1
      setSavingKeys(keys => (keys.includes(key) ? keys : [...keys, key]))
      setFeedback('正在保存…')
      let failure: string | null = null
      try {
        const next = await request<Partial<EnvRuntimePrefs>>('preferences', { [key]: value }, signal, 'PUT')
        if (signal?.aborted) return
        // Adopt only this key, and only while it is still the value we wrote.
        const saved = next[key]
        if (typeof saved !== 'string') throw new Error('宿主未返回保存后的路径。')
        setPrefs(prev => (sequences.current[key] === sequence && prev[key] === value ? { ...prev, [key]: saved } : prev))
        if (onSaved) onSaved()
      } catch (err) {
        if (signal?.aborted) return
        setPrefs(prev => (sequences.current[key] === sequence && prev[key] === value ? { ...prev, [key]: previous } : prev))
        if (key === 'digupCommand') setup.changeCandidate(previous)
        setFieldRevisions(prev => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }))
        failure = `保存失败：${err instanceof Error ? err.message : String(err)}`
      } finally {
        if (inFlight.current[key] === value) delete inFlight.current[key]
        outstanding.current -= 1
        if (!signal?.aborted) {
          setSavingKeys(keys => keys.filter(item => item !== key))
          if (failure) setFeedback(failure)
          else if (outstanding.current === 0) setFeedback('路径已保存，但未验证工具能否运行。')
        }
      }
    },
    [real, onSaved, prefs],
  )

  const busy = loading || savingKeys.length > 0 || setup.busy !== null
  /** `loading` is the first read only; afterwards only the field whose own PUT is open locks. */
  const locked = (key: EnvPrefKey) => !real || loading || savingKeys.includes(key) || setup.busy !== null

  return (
    <div data-slot="research-env-runtime-settings" className="flex flex-col gap-4">
      {feedback ? (
        <p role="status" aria-live="polite" aria-busy={busy} className="text-xs text-muted-foreground">
          {feedback}
        </p>
      ) : null}

      {runtimeBootstrap ? (
        <div className="flex flex-col gap-2" data-slot="runtime-auto-bootstrap">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SectionLabel>开机自动扫描与后台自动下载</SectionLabel>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={!real || runtimeBootstrap.busy}
              onClick={() => void runtimeBootstrap.trigger(true)}
            >
              <RefreshCwIcon aria-hidden />
              {runtimeBootstrap.busy ? '正在后台扫描与补齐…' : '重新扫描并补齐'}
            </Button>
          </div>
          <SettingsCard>
            <p className="border-b border-border/80 py-2.5 pe-5 text-xs/relaxed text-muted-foreground">
              进入工作台时自动在后台扫描本机环境；缺失的常用本地工具与图文检索权重会自动补齐到科研数据根（.werden/runtimes）。机构文献登录直接调用你的系统浏览器（零浏览器内核下载），大体积数学证明器 Lean 4 仅扫描、按需安装。
            </p>
            {(runtimeBootstrap.status?.items ?? []).map(item => (
              <SettingsRow
                key={item.id}
                label={item.label}
                description={item.summary}
              >
                <div className="flex items-center gap-2">
                  {item.id === 'lean' && (item.state === 'degraded' || item.state === 'failed') ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={!real || runtimeBootstrap.busy}
                      data-slot="lean-install-on-demand"
                      onClick={() => void runtimeBootstrap.trigger(true, ['lean'])}
                    >
                      按需安装
                    </Button>
                  ) : null}
                  <Badge
                    variant={
                      item.state === 'ready'
                        ? 'secondary'
                        : item.state === 'failed'
                          ? 'destructive'
                          : 'outline'
                    }
                  >
                    {item.state === 'ready'
                      ? '已就绪'
                      : item.state === 'downloading'
                        ? '自动下载中'
                        : item.state === 'scanning'
                          ? '扫描中'
                          : item.state === 'failed'
                            ? '安装失败'
                            : item.state === 'degraded'
                              ? '按需/保底'
                              : '待扫描'}
                  </Badge>
                </div>
              </SettingsRow>
            ))}
            <SettingsRow
              label="MinerU 云端版面解析密钥"
              description="唯一需要个人账号额度的云服务；点击直达官网后台创建 Token 后，粘贴到「文献解析与检索」即可。"
            >
              <Button asChild size="xs" variant="outline">
                <a
                  href={MINERU_OFFICIAL_API_KEY_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-slot="mineru-apply-key-shortcut"
                >
                  去官网申请 Key
                  <ExternalLinkIcon aria-hidden className="size-3" />
                </a>
              </Button>
            </SettingsRow>
          </SettingsCard>
        </div>
      ) : null}

      <details className="flex flex-col gap-4" open={!runtimeBootstrap || undefined} data-slot="runtime-manual-overrides">
        <summary className="cursor-pointer ps-5 text-xs font-medium text-muted-foreground hover:text-foreground">
          高级：手动覆盖本地工具路径（默认已由上方自动扫描与后台下载托管，一般无需展开）
        </summary>
        <div className="mt-3 flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <SectionLabel>Lean 4 形式化验证内核</SectionLabel>
          {diagnosticBadge(diagnostics, 'math')}
        </div>
        <SettingsCard>
          <SettingsRow
            stacked
            label="Lean 4 / Lake 可执行文件"
            description="用于 Tier 3 形式化证明终验；留空时自动降级为 Tier 1/2，绝不伪造通过。"
          >
            <SavableField
              key={fieldRevisions.leanCommand}
              label="Lean 4 / Lake 可执行文件"
              value={prefs.leanCommand}
              placeholder="/home/user/.elan/bin/lake"
              icon={TerminalIcon}
              disabled={locked('leanCommand')}
              onCommit={value => void commit('leanCommand', value)}
            />
          </SettingsRow>
          <SettingsRow
            stacked
            label="Lake 工程目录"
            description="包含 lakefile.lean / lakefile.toml 的本地 Mathlib 工程目录。"
          >
            <SavableField
              key={fieldRevisions.lakeProjectDir}
              label="Lake 工程目录"
              value={prefs.lakeProjectDir}
              placeholder="/path/to/lean-project"
              icon={FolderTreeIcon}
              disabled={locked('lakeProjectDir')}
              onCommit={value => void commit('lakeProjectDir', value)}
            />
          </SettingsRow>
        </SettingsCard>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <SectionLabel>Tavotto 矢量精修引擎</SectionLabel>
          {diagnosticBadge(diagnostics, 'tavotto')}
        </div>
        <SettingsCard>
          <SettingsRow
            stacked
            label="Tavotto CLI 路径"
            description="可选覆盖本地 Tavotto 可执行文件；留空时自动探测本机或数据仓托管运行时。"
          >
            <SavableField
              key={fieldRevisions.tavottoCommand}
              label="Tavotto CLI 路径"
              value={prefs.tavottoCommand}
              placeholder="/path/to/tavotto"
              icon={TerminalIcon}
              disabled={locked('tavottoCommand')}
              onCommit={value => void commit('tavottoCommand', value)}
            />
          </SettingsRow>
        </SettingsCard>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <SectionLabel>LaTeX 论文编译引擎</SectionLabel>
          {diagnosticBadge(diagnostics, 'latex')}
        </div>
        <SettingsCard>
          <SettingsRow
            stacked
            label="LaTeX 工具链策略"
            description="用于论文手稿 PDF（匿名版 / 实名版）本地编译；设为「关闭」或未检测到可执行文件时，手稿将诚实停留在免编译 TeX 预览与 Overleaf 导出。"
          >
            <SegmentedSetting<LatexToolchainMode>
              ariaLabel="LaTeX 工具链策略"
              value={prefs.latexToolchain}
              disabled={locked('latexToolchain')}
              options={[
                { id: 'auto', label: '自动探测' },
                { id: 'tectonic', label: 'Tectonic' },
                { id: 'xelatex', label: 'XeLaTeX' },
                { id: 'pdflatex', label: 'pdfLaTeX' },
                { id: 'none', label: '关闭' },
              ]}
              onChange={next => void commit('latexToolchain', next)}
            />
          </SettingsRow>
          <SettingsRow
            stacked
            label="自定义 LaTeX 命令"
            description="可选指定 tectonic / xelatex / pdflatex / lualatex 命令名或绝对路径（严禁传入 -shell-escape）。"
          >
            <SavableField
              key={fieldRevisions.latexCommand}
              label="自定义 LaTeX 命令"
              value={prefs.latexCommand}
              placeholder="tectonic 或 /usr/local/bin/tectonic"
              icon={TerminalIcon}
              disabled={locked('latexCommand') || prefs.latexToolchain === 'none'}
              onCommit={value => void commit('latexCommand', value)}
            />
          </SettingsRow>
        </SettingsCard>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <SectionLabel>外部 CLI 运行时与本地检索引擎</SectionLabel>
          {diagnosticBadge(diagnostics, 'external-cli')}
        </div>
        <SettingsCard>
          <SettingsRow
            stacked
            label="Claude Code 可执行文件"
            description="原生可执行文件路径（Windows 需 .exe 绝对路径），供外部委派探针动态读取。"
          >
            <SavableField
              key={fieldRevisions.claudeExecutable}
              label="Claude Code 可执行文件"
              value={prefs.claudeExecutable}
              placeholder="/usr/local/bin/claude"
              icon={TerminalIcon}
              disabled={locked('claudeExecutable')}
              onCommit={value => void commit('claudeExecutable', value)}
            />
          </SettingsRow>
          <SettingsRow
            stacked
            label="Codex CLI 可执行文件"
            description="原生可执行文件路径（Windows 需 .exe 绝对路径），供外部委派探针动态读取。"
          >
            <SavableField
              key={fieldRevisions.codexExecutable}
              label="Codex CLI 可执行文件"
              value={prefs.codexExecutable}
              placeholder="/usr/local/bin/codex"
              icon={TerminalIcon}
              disabled={locked('codexExecutable')}
              onCommit={value => void commit('codexExecutable', value)}
            />
          </SettingsRow>
          <SettingsRow
            stacked
            label="DigUp 本地检索命令"
            description="安装程序后，从「文献解析与检索」下载权重，或在下方导入本地权重。实测生成 768 维文本向量并读回路径后才确认保存。"
          >
            <div className="flex flex-col gap-2">
              <input
                aria-label="DigUp 本地检索命令"
                value={digupCandidate}
                onChange={event => setup.changeCandidate(event.currentTarget.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !digupCandidate.trim() && prefs.digupCommand) {
                    event.preventDefault()
                    void commit('digupCommand', '').then(() => undefined)
                  }
                }}
                placeholder="输入 DigUp CLI 绝对路径"
                disabled={locked('digupCommand')}
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
              />
              <Button type="button" size="xs" variant="outline" disabled={locked('digupCommand') || !digupCandidate.trim()} onClick={() => void setup.run('probe', digupCandidate)}>
                <TestTube2Icon aria-hidden />
                {setup.busy === 'probe' ? '正在生成测试向量…' : '实测 DigUp 并保存'}
              </Button>
              <details className="text-xs text-muted-foreground" open={setup.busy === 'import' || undefined}>
                <summary className="cursor-pointer">从本地目录导入 DigUp 权重</summary>
                <div className="mt-2 grid gap-2">
                  <p className="break-all">填写宿主本地目录，需同时包含 embeddinggemma-2-Q8_0.gguf 和 mmproj-embeddinggemma-2-Q8_0.gguf。校验后复制到模型目录，不上传文件。</p>
                  <input aria-label="DigUp 本地权重目录" placeholder="包含两个 GGUF 文件的目录绝对路径"
                    value={setup.directory} onChange={event => setup.changeDirectory(event.currentTarget.value)} disabled={locked('digupCommand')}
                    className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground" />
                  <Button type="button" size="xs" variant="outline" disabled={locked('digupCommand') || !setup.directory.trim()}
                    onClick={() => void setup.run('import', setup.directory)}>
                    {setup.busy === 'import' ? '正在校验权重…' : '校验并导入本地权重'}
                  </Button>
                </div>
              </details>
              {setup.feedback ? <p role="status" data-slot="digup-result" className="text-xs text-muted-foreground">{setup.feedback}</p> : null}
              <p className="text-xs text-muted-foreground">只运行你信任的程序。请从 <a href="https://github.com/ARahim3/DigUp/releases/tag/v0.7.0-beta.3" target="_blank" rel="noreferrer" className="underline">DigUp 官方发布页</a> 安装；模型权重不包含程序。</p>
            </div>
          </SettingsRow>
        </SettingsCard>
      </div>
        </div>
      </details>
    </div>
  )
}
