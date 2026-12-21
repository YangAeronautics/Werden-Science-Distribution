import * as React from 'react'
import { CheckIcon, GlobeIcon, SearchIcon, TerminalIcon, XIcon } from 'lucide-react'
import type {
  BridgeInstitutionSchool,
  BridgeInstitutionSchoolsResponse,
  BridgeInstitutionSessionInfo,
  BridgeInstitutionStatusResponse,
} from '@werden-science/dsh-contracts'
import { loginInstitution, request, watchInstitution } from './hub-http.ts'
import { cn } from './registry/lib/utils.ts'
import { Badge } from './registry/ui/badge.tsx'
import { Button } from './registry/ui/button.tsx'
import { Switch } from './registry/ui/switch.tsx'
import {
  SavableField,
  SectionLabel,
  SegmentedSetting,
  SettingsCard,
  SettingsRow,
} from './registry/blocks/agent-ui/research-workbench/settings-primitives.tsx'

export type InstitutionMethod = 'carsi' | 'webvpn' | 'ezproxy'

export interface InstitutionalAccessPrefs {
  institutionAllowInteractive: boolean
  institutionMethod: InstitutionMethod
  institutionSchoolId: string
  institutionEntry: string
  pythonCommand: string
}

type PrefKey = keyof InstitutionalAccessPrefs

const DEFAULT_INSTITUTIONAL_PREFS: InstitutionalAccessPrefs = {
  institutionAllowInteractive: false,
  institutionMethod: 'carsi',
  institutionSchoolId: '',
  institutionEntry: '',
  pythonCommand: '',
}

const HTTPS_GATEWAY_RE = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?:\/[a-zA-Z0-9/_-]*)?$/

interface CarsiRecommendedUniversity {
  readonly name: string
  readonly domain: string
  readonly ssoLabel: string
  readonly aliases: readonly string[]
}

const CARSI_RECOMMENDED_UNIVERSITIES: readonly CarsiRecommendedUniversity[] = [
  { name: '上海交通大学', domain: 'sjtu.edu.cn', ssoLabel: 'jAccount 统一身份认证', aliases: ['上海交大', '上交', '交大', 'sjtu', 'jaccount'] },
  { name: '同济大学', domain: 'tongji.edu.cn', ssoLabel: '同济统一身份认证', aliases: ['同济', 'tongji'] },
  { name: '武汉大学', domain: 'whu.edu.cn', ssoLabel: '武大统一身份认证', aliases: ['武大', 'whu'] },
  { name: '华中科技大学', domain: 'hust.edu.cn', ssoLabel: '华科统一身份认证', aliases: ['华科', '华中大', 'hust'] },
  { name: '中山大学', domain: 'sysu.edu.cn', ssoLabel: 'NetID 统一身份认证', aliases: ['中大', 'sysu'] },
  { name: '哈尔滨工业大学', domain: 'hit.edu.cn', ssoLabel: '哈工大统一身份认证', aliases: ['哈工大', 'hit'] },
  { name: '东南大学', domain: 'seu.edu.cn', ssoLabel: '东大统一身份认证', aliases: ['东大', 'seu'] },
  { name: '天津大学', domain: 'tju.edu.cn', ssoLabel: '天大统一身份认证', aliases: ['天大', 'tju'] },
  { name: '四川大学', domain: 'scu.edu.cn', ssoLabel: '川大统一身份认证', aliases: ['川大', 'scu'] },
  { name: '华南理工大学', domain: 'scut.edu.cn', ssoLabel: '华工统一身份认证', aliases: ['华工', 'scut'] },
  { name: '厦门大学', domain: 'xmu.edu.cn', ssoLabel: '厦大统一身份认证', aliases: ['厦大', 'xmu'] },
  { name: '西安电子科技大学', domain: 'xidian.edu.cn', ssoLabel: '西电统一身份认证', aliases: ['西电', 'xidian'] },
]

function matchCarsiRecommendations(rawQuery: string): readonly CarsiRecommendedUniversity[] {
  const needle = rawQuery.trim().toLowerCase()
  if (!needle) return []
  return CARSI_RECOMMENDED_UNIVERSITIES.filter(
    item =>
      item.name.toLowerCase().includes(needle) ||
      needle.includes(item.name.toLowerCase()) ||
      item.domain.toLowerCase().includes(needle) ||
      item.aliases.some(alias => alias.toLowerCase().includes(needle) || needle.includes(alias.toLowerCase())),
  )
}

function mergePrefs(next: Partial<InstitutionalAccessPrefs>, prev: InstitutionalAccessPrefs): InstitutionalAccessPrefs {
  return {
    institutionAllowInteractive:
      typeof next.institutionAllowInteractive === 'boolean' ? next.institutionAllowInteractive : prev.institutionAllowInteractive,
    institutionMethod:
      next.institutionMethod === 'carsi' || next.institutionMethod === 'webvpn' || next.institutionMethod === 'ezproxy'
        ? next.institutionMethod
        : prev.institutionMethod,
    institutionSchoolId: typeof next.institutionSchoolId === 'string' ? next.institutionSchoolId : prev.institutionSchoolId,
    institutionEntry: typeof next.institutionEntry === 'string' ? next.institutionEntry : prev.institutionEntry,
    pythonCommand: typeof next.pythonCommand === 'string' ? next.pythonCommand : prev.pythonCommand,
  }
}

export function InstitutionalSettingsSection({
  real,
  onSaved,
}: {
  real: boolean
  onSaved?: (() => void) | undefined
}) {
  const [prefs, setPrefs] = React.useState<InstitutionalAccessPrefs>(DEFAULT_INSTITUTIONAL_PREFS)
  const [loading, setLoading] = React.useState(real)
  const [savingKeys, setSavingKeys] = React.useState<readonly PrefKey[]>([])
  const [feedback, setFeedback] = React.useState('')
  const [fieldRevisions, setFieldRevisions] = React.useState<Partial<Record<PrefKey, number>>>({})
  const [schoolQuery, setSchoolQuery] = React.useState('')
  const [schools, setSchools] = React.useState<readonly BridgeInstitutionSchool[]>([])
  const [schoolTotal, setSchoolTotal] = React.useState(0)
  const [schoolsUnavailable, setSchoolsUnavailable] = React.useState(false)
  const [schoolsLoading, setSchoolsLoading] = React.useState(false)
  const [sessionInfo, setSessionInfo] = React.useState<BridgeInstitutionSessionInfo | null>(null)
  const [reauthenticating, setReauthenticating] = React.useState(false)

  const sequences = React.useRef<Partial<Record<PrefKey, number>>>({})
  const inFlight = React.useRef<Partial<Record<PrefKey, unknown>>>({})
  const outstanding = React.useRef(0)
  const life = React.useRef<AbortController | null>(null)

  React.useEffect(() => {
    if (!real) {
      setLoading(false)
      return
    }
    const ac = new AbortController()
    life.current = ac
    setLoading(true)
    void request<Partial<InstitutionalAccessPrefs>>('preferences', undefined, ac.signal)
      .then(dto => {
        if (!ac.signal.aborted) setPrefs(prev => mergePrefs(dto, prev))
      })
      .catch(() => {
        if (!ac.signal.aborted) setFeedback('无法读取学校授权配置，请稍后重试。')
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false)
      })
    void request<BridgeInstitutionStatusResponse>('institutions/status', undefined, ac.signal)
      .then(res => watchInstitution(res, 'institutions/status', ac.signal))
      .then(res => {
        if (!ac.signal.aborted && res?.session) setSessionInfo(res.session)
      })
      .catch(() => {
        // Optional session telemetry; absence leaves the policy controls functional.
      })
    return () => {
      ac.abort()
      life.current = null
    }
  }, [real])

  React.useEffect(() => {
    if (!real || prefs.institutionMethod !== 'webvpn') return
    const ac = new AbortController()
    setSchoolsLoading(true)
    const q = encodeURIComponent(schoolQuery.trim())
    void request<BridgeInstitutionSchoolsResponse>(`institutions/schools?q=${q}&offset=0`, undefined, ac.signal)
      .then(res => {
        if (ac.signal.aborted) return
        setSchoolsUnavailable(!res.available)
        setSchools(res.schools ?? [])
        setSchoolTotal(res.total ?? 0)
      })
      .catch(() => {
        if (!ac.signal.aborted) setSchoolsUnavailable(true)
      })
      .finally(() => {
        if (!ac.signal.aborted) setSchoolsLoading(false)
      })
    return () => ac.abort()
  }, [real, prefs.institutionMethod, schoolQuery])

  const commit = React.useCallback(
    async <K extends PrefKey>(key: K, value: InstitutionalAccessPrefs[K]) => {
      const signal = life.current?.signal
      if (real && (!signal || signal.aborted)) return
      if (inFlight.current[key] === value) return
      if (key === 'institutionEntry' && typeof value === 'string' && value.trim() !== '' && !HTTPS_GATEWAY_RE.test(value.trim())) {
        setFieldRevisions(prev => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }))
        setFeedback('保存失败：请填写不含端口、查询参数或口令的官方 HTTPS 登录入口。')
        return
      }
      const previous = prefs[key]
      inFlight.current[key] = value
      setPrefs(prev => ({ ...prev, [key]: value }))
      if (!real) {
        delete inFlight.current[key]
        setFeedback('未能写入宿主，请稍后重试。')
        return
      }
      const seq = (sequences.current[key] ?? 0) + 1
      sequences.current[key] = seq
      outstanding.current += 1
      setSavingKeys(keys => (keys.includes(key) ? keys : [...keys, key]))
      setFeedback('正在保存…')
      let failure: string | null = null
      try {
        const next = await request<Partial<InstitutionalAccessPrefs>>('preferences', { [key]: value }, signal, 'PUT')
        if (signal?.aborted) return
        const saved = next[key]
        if (typeof saved !== typeof value) throw new Error('宿主未返回保存后的字段。')
        setPrefs(prev => (sequences.current[key] === seq && prev[key] === value ? { ...prev, [key]: saved as InstitutionalAccessPrefs[K] } : prev))
        onSaved?.()
      } catch (err) {
        if (signal?.aborted) return
        setPrefs(prev => (sequences.current[key] === seq && prev[key] === value ? { ...prev, [key]: previous } : prev))
        setFieldRevisions(prev => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }))
        failure = `保存失败：${err instanceof Error ? err.message : String(err)}`
      } finally {
        if (inFlight.current[key] === value) delete inFlight.current[key]
        outstanding.current -= 1
        if (!signal?.aborted) {
          setSavingKeys(keys => keys.filter(k => k !== key))
          if (failure) setFeedback(failure)
          else if (outstanding.current === 0) setFeedback('学校授权设置已保存。')
        }
      }
    },
    [real, onSaved, prefs],
  )

  const locked = (key: PrefKey) => !real || loading || savingKeys.includes(key)
  const sessionNeedsAttention = Boolean(
    sessionInfo &&
      sessionInfo.loginState !== 'authenticated',
  )
  const canOpenInstitutionBrowser = real && (prefs.institutionAllowInteractive || sessionNeedsAttention)

  const reauthenticate = React.useCallback(async () => {
    if (!real || reauthenticating) return
    setReauthenticating(true)
    setFeedback('正在打开机构授权浏览器，请在同一个专用窗口完成学校认证。')
    try {
      if (!prefs.institutionAllowInteractive) {
        const enabled = await request<Partial<InstitutionalAccessPrefs>>(
          'preferences',
          { institutionAllowInteractive: true },
          life.current?.signal,
          'PUT',
        )
        setPrefs(prev => mergePrefs(enabled, prev))
      }
      const res = await loginInstitution(
        {
          method: prefs.institutionMethod,
          ...(prefs.institutionSchoolId ? { schoolId: prefs.institutionSchoolId } : {}),
          ...(prefs.institutionMethod === 'ezproxy' && prefs.institutionEntry
            ? { entryUrl: prefs.institutionEntry }
            : {}),
        },
        life.current?.signal,
      )
      if (res?.session) setSessionInfo(res.session)
      const ok = res.session?.loginState === 'authenticated' && res.session.authenticated
      setFeedback(ok ? '机构会话已重新认证，后续下载会复用这个专用浏览器会话。' : res.session?.lastErrorSummary || res.reason || '重新认证未完成，请在授权浏览器中完成登录后重试。')
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : '重新认证未完成，请稍后重试。')
    } finally {
      setReauthenticating(false)
    }
  }, [real, reauthenticating, prefs])
  const carsiRecommendations = React.useMemo(() => matchCarsiRecommendations(schoolQuery), [schoolQuery])
  const summaryLabel = !prefs.institutionAllowInteractive
    ? '仅开放获取通道'
    : prefs.institutionMethod === 'webvpn'
      ? `交互已启用 · WebVPN${prefs.institutionSchoolId ? `（${prefs.institutionSchoolId}）` : ''}`
      : prefs.institutionMethod === 'ezproxy'
        ? '交互已启用 · EZproxy'
        : '交互已启用 · CARSI'

  const sessionBadge = (() => {
    if (!sessionInfo) return null
    if (sessionInfo.authenticated && sessionInfo.loginState !== 'authenticated') {
      return { label: '保留上次授权 · 本次认证未完成', variant: 'outline' as const }
    }
    if (sessionInfo.authenticated && sessionInfo.loginState === 'authenticated') {
      return {
        label: `会话已认证${sessionInfo.schoolId ? ` · ${sessionInfo.schoolId}` : ''}`,
        variant: 'secondary' as const,
      }
    }
    if (sessionInfo.loginState === 'cancelled') {
      return { label: '上次登录已取消 · 未认证', variant: 'outline' as const }
    }
    if (sessionInfo.loginState === 'timed_out') {
      return { label: '上次登录超时 · 未认证', variant: 'outline' as const }
    }
    if (sessionInfo.loginState === 'failed') {
      return { label: '上次登录失败 · 未认证', variant: 'destructive' as const }
    }
    return { label: '会话未登录', variant: 'outline' as const }
  })()

  return (
    <div data-slot="research-institutional-settings" className="flex flex-col gap-4">
      {feedback ? (
        <p role="status" aria-live="polite" aria-busy={loading || savingKeys.length > 0} className="text-xs text-muted-foreground">
          {feedback}
        </p>
      ) : null}

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionLabel>机构单篇交互获取</SectionLabel>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={prefs.institutionAllowInteractive ? 'secondary' : 'outline'}>{summaryLabel}</Badge>
            {sessionBadge ? (
              <Badge data-slot="institution-session-badge" variant={sessionBadge.variant}>
                {sessionBadge.label}
              </Badge>
            ) : null}
            {canOpenInstitutionBrowser ? (
              <Button
                type="button"
                size="xs"
                variant="secondary"
                data-slot="institution-reauthenticate"
                disabled={!real || loading || reauthenticating}
                onClick={() => void reauthenticate()}
              >
                {reauthenticating ? '等待学校认证…' : sessionInfo?.authenticated ? '重新认证' : '打开授权浏览器'}
              </Button>
            ) : null}
          </div>
        </div>
        <SettingsCard>
          <SettingsRow
            label="允许前台浏览器交互登录"
            description="开启后，文献情报分身可拉起独立可见浏览器，由你本人完成学校统一身份认证与 PDF 核验；不收集密码或 Cookie，不支持后台批量抓取机构库。"
          >
            <Switch
              aria-label="允许前台浏览器交互登录"
              checked={prefs.institutionAllowInteractive}
              disabled={locked('institutionAllowInteractive')}
              onCheckedChange={value => void commit('institutionAllowInteractive', value)}
            />
          </SettingsRow>
        </SettingsCard>
      </div>

      <div className="flex flex-col gap-2">
        <SectionLabel>学校与图书馆通道</SectionLabel>
        <SettingsCard>
          <SettingsRow label="认证方式" description="国内高校优先选 CARSI；有校园 WebVPN 或图书馆 EZproxy 也可按需切换。">
            <SegmentedSetting
              ariaLabel="学校认证方式"
              value={prefs.institutionMethod}
              disabled={locked('institutionMethod')}
              options={[
                { id: 'carsi', label: 'CARSI 联盟' },
                { id: 'webvpn', label: '高校 WebVPN' },
                { id: 'ezproxy', label: '图书馆 EZproxy' },
              ]}
              onChange={next => void commit('institutionMethod', next)}
            />
          </SettingsRow>

          {prefs.institutionMethod === 'carsi' ? (
            <SettingsRow
              label="CARSI 官方入口"
              description="支持上海交通大学（jAccount）、清华、北大、浙大、复旦、同济等 800+ 高校统一身份认证，连接知网与 IEEE / Elsevier / Springer / ACM 等国际出版商门户，无需填写网关地址。"
            >
              <Badge variant="outline">https://www.carsi.edu.cn/</Badge>
            </SettingsRow>
          ) : null}

          {prefs.institutionMethod === 'webvpn' ? (
            <SettingsRow stacked label="选择高校 WebVPN（内置 140 所）" description="按校名或 .edu.cn 域名检索并点选；选中后文献情报分身将自动使用该校官方 WebVPN 入口。">
              <div className="flex flex-col gap-2">
                {prefs.institutionSchoolId ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 bg-background px-3 py-1.5 text-xs">
                    <span className="font-medium text-foreground">当前已选：{prefs.institutionSchoolId}</span>
                    <Button type="button" size="xs" variant="ghost" disabled={locked('institutionSchoolId')} onClick={() => void commit('institutionSchoolId', '')}>
                      <XIcon aria-hidden />清除
                    </Button>
                  </div>
                ) : null}
                <div className="relative flex items-center">
                  <SearchIcon aria-hidden className="pointer-events-none absolute start-2.5 size-3.5 text-muted-foreground" />
                  <input
                    aria-label="检索高校 WebVPN"
                    value={schoolQuery}
                    onChange={e => setSchoolQuery(e.currentTarget.value)}
                    placeholder="输入校名或域名，如 上海交通大学 / 清华大学 / pku.edu.cn"
                    disabled={!real || loading}
                    className="h-8 w-full rounded-md border border-input bg-background ps-8 pe-2 text-xs text-foreground"
                  />
                </div>
                {carsiRecommendations.map(uni => (
                  <div
                    key={uni.domain}
                    data-slot="institution-carsi-recommendation"
                    data-school-name={uni.name}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/6 px-3 py-2 text-xs"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="font-medium text-foreground">
                        {uni.name}（{uni.ssoLabel}）推荐走 CARSI 免 VPN 直连
                      </span>
                      <span className="text-muted-foreground">
                        该校校外访问学术数据库无需配置浏览器 WebVPN 网址，切换为 CARSI 后在弹窗中选择本校统一认证即可下载全文。
                      </span>
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      data-slot="institution-switch-carsi"
                      disabled={locked('institutionMethod')}
                      onClick={() => void commit('institutionMethod', 'carsi')}
                    >
                      一键切换为 CARSI
                    </Button>
                  </div>
                ))}
                {schoolsUnavailable ? (
                  <p className="text-xs text-muted-foreground">当前未启用 werden-scansci 子插件，学校 WebVPN 目录暂不可查。</p>
                ) : (
                  <div role="listbox" aria-label="高校 WebVPN 列表" className="max-h-44 overflow-y-auto rounded-lg border border-border/80 bg-background p-1">
                    {schools.map(item => {
                      const active = prefs.institutionSchoolId === item.schoolId
                      return (
                        <button
                          key={item.schoolId}
                          type="button"
                          role="option"
                          aria-selected={active}
                          data-slot="institution-school-option"
                          data-school-id={item.schoolId}
                          disabled={locked('institutionSchoolId')}
                          onClick={() => void commit('institutionSchoolId', item.schoolId)}
                          className={cn(
                            'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-start text-xs',
                            active ? 'bg-primary/12 font-medium text-primary' : 'text-foreground hover:bg-muted',
                          )}
                        >
                          <span>{item.schoolId}</span>
                          <span className="flex items-center gap-1.5 text-muted-foreground">
                            {item.entryUrl}
                            {active ? <CheckIcon aria-hidden className="size-3.5 text-primary" /> : null}
                          </span>
                        </button>
                      )
                    })}
                    {!schoolsLoading && schools.length === 0 ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 text-xs text-muted-foreground">
                        <span>未找到匹配高校 WebVPN（共内置 140 所 .edu.cn 网关；多数高校校外可直接走 CARSI 联盟）。</span>
                        {carsiRecommendations.length === 0 ? (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            data-slot="institution-empty-switch-carsi"
                            disabled={locked('institutionMethod')}
                            onClick={() => void commit('institutionMethod', 'carsi')}
                          >
                            改用 CARSI 认证
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                )}
                {!schoolsUnavailable ? <p className="text-xs text-muted-foreground">匹配 {schoolTotal} 所高校 WebVPN 网关。</p> : null}
              </div>
            </SettingsRow>
          ) : null}

          {prefs.institutionMethod === 'ezproxy' ? (
            <SettingsRow stacked label="图书馆 EZproxy 登录入口" description="填写学校官方 HTTPS 登录页（须为 .edu.cn / .edu / .edu.hk / .ac.uk / .ac.jp 等学术域名，勿含端口、查询参数或口令）。">
              <SavableField
                key={fieldRevisions.institutionEntry}
                label="图书馆 EZproxy 登录入口"
                value={prefs.institutionEntry}
                placeholder="https://ezproxy.university.edu/login"
                icon={GlobeIcon}
                disabled={locked('institutionEntry')}
                onCommit={value => void commit('institutionEntry', value)}
              />
            </SettingsRow>
          ) : null}
        </SettingsCard>
      </div>

      <div className="flex flex-col gap-2">
        <SectionLabel>使用说明与高级选项</SectionLabel>
        <SettingsCard>
          <p className="border-b border-border/80 py-3 pe-5 text-xs/relaxed text-muted-foreground">
            使用方式：切到「文献情报分身」，检索入库目标论文后说“通过学校授权交互下载这篇论文”，在弹出的可见浏览器中完成登录并确认 PDF 即可自动入库。运行所需的 Python 3.11+ 环境默认由系统自动扫描本机 Conda / PATH 与 DSH 内置运行时，无需手动配置。
          </p>
          <details className="py-2.5 pe-5" open={Boolean(prefs.pythonCommand) || undefined}>
            <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">
              高级：手动指定 Python 解释器（留空即自动扫描）
            </summary>
            <div className="mt-2.5 flex flex-col gap-1.5">
              <p className="text-xs text-muted-foreground">
                仅在自建环境且自动扫描未命中包含 playwright 的解释器时按需覆盖。
              </p>
              <SavableField
                key={fieldRevisions.pythonCommand}
                label="自定义 Python 解释器"
                value={prefs.pythonCommand}
                placeholder="/usr/bin/python3"
                icon={TerminalIcon}
                disabled={locked('pythonCommand')}
                onCommit={value => void commit('pythonCommand', value)}
              />
            </div>
          </details>
        </SettingsCard>
      </div>
    </div>
  )
}
