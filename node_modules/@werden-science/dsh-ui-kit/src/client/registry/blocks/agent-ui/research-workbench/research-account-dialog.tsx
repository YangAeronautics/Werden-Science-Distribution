"use client"

import * as React from "react"
import {
  Building2Icon,
  CheckCircle2Icon,
  CreditCardIcon,
  LogOutIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  TicketIcon,
  UserRoundIcon,
  WalletIcon,
  XIcon,
} from "lucide-react"

import { cn } from "../../../lib/utils.ts"
import { Badge } from "../../../ui/badge.tsx"
import { Button } from "../../../ui/button.tsx"
import { Input } from "../../../ui/input.tsx"

import type {
  ResearchAccountActions,
  ResearchAccountModalMode,
  ResearchAccountState,
} from "./research-types.ts"

const MICRO_CNY_PER_YUAN = 1_000_000

export function formatMicroCnyYuan(microCny: number | undefined | null): string {
  const value = typeof microCny === "number" && Number.isFinite(microCny) ? microCny : 0
  return `¥${(value / MICRO_CNY_PER_YUAN).toFixed(2)}`
}

export interface ResearchAccountDialogProps {
  open: boolean
  mode: ResearchAccountModalMode
  account: ResearchAccountState
  actions?: ResearchAccountActions
  onOpenChange: (open: boolean) => void
  onModeChange?: (mode: ResearchAccountModalMode) => void
}

type RechargeTab = "redeem" | "online" | "transfer"

const ONLINE_PRESET_YUAN = [20, 50, 100, 300] as const

function ResearchAccountDialog({
  open,
  mode,
  account,
  actions,
  onOpenChange,
  onModeChange: _onModeChange,
}: ResearchAccountDialogProps) {
  const [authTab, setAuthTab] = React.useState<"login" | "register">("login")
  const [rechargeTab, setRechargeTab] = React.useState<RechargeTab>("redeem")
  const [email, setEmail] = React.useState("")
  const [username, setUsername] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [inviteCode, setInviteCode] = React.useState("")
  const [redeemCode, setRedeemCode] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [notice, setNotice] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!open) return
    setError(null)
    setNotice(null)
  }, [open, mode, rechargeTab])

  React.useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onOpenChange(false)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [open, onOpenChange])

  if (!open) return null

  const authenticated = account.status === "authenticated"
  const showingRecharge = authenticated && mode === "recharge"
  const wallet = account.wallet
  const caps = account.paymentCapabilities ?? {
    redeemCode: true,
    offlineTransfer: true,
    wechatPay: false,
    alipay: false,
  }
  const onlineEnabled = caps.wechatPay || caps.alipay
  const totalMicro = wallet?.totalMicroCny ?? 0
  const lowBalance = totalMicro > 0 && totalMicro < 5 * MICRO_CNY_PER_YUAN
  const zeroBalance = totalMicro <= 0

  async function handleAuthSubmit(event: React.FormEvent) {
    event.preventDefault()
    setError(null)
    setNotice(null)
    const trimmedEmail = email.trim()
    if (!trimmedEmail || !password) {
      setError("请填写邮箱与密码。")
      return
    }
    setBusy(true)
    try {
      if (authTab === "register") {
        if (!actions?.onRegister) throw new Error("当前宿主未接入云账号注册接口")
        await actions.onRegister({
          email: trimmedEmail,
          username: username.trim() || trimmedEmail.split("@")[0] || "researcher",
          password,
          ...(inviteCode.trim() ? { inviteCode: inviteCode.trim() } : {}),
        })
        setPassword("")
        setAuthTab("login")
        setNotice("账号已创建，请用刚设置的密码登录。")
      } else {
        if (!actions?.onLogin) throw new Error("当前宿主未接入云账号登录接口")
        await actions.onLogin({ email: trimmedEmail, password })
        setPassword("")
        onOpenChange(false)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleRedeemSubmit(event: React.FormEvent) {
    event.preventDefault()
    setError(null)
    setNotice(null)
    const code = redeemCode.trim()
    if (!code) {
      setError("请输入充值兑换码。")
      return
    }
    if (!actions?.onRedeem) {
      setError("当前宿主未接入兑换码核销接口。")
      return
    }
    setBusy(true)
    try {
      const result = await actions.onRedeem(code)
      setRedeemCode("")
      const bucketLabel = result.bucket === "cash" ? "实充余额（可开票）" : "赠金余额"
      setNotice(
        `兑换成功！已入账 ${formatMicroCnyYuan(result.creditedMicroCny)}（${bucketLabel}），当前总余额 ${formatMicroCnyYuan(result.wallet.totalMicroCny)}。`
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleRefresh() {
    if (!actions?.onRefresh) return
    setError(null)
    setBusy(true)
    try {
      await actions.onRefresh()
      setNotice("余额与账户状态已刷新。")
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleLogout() {
    if (!actions?.onLogout) return
    setError(null)
    setBusy(true)
    try {
      await actions.onLogout()
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleSwitchOrg(orgId: string) {
    if (!actions?.onSwitchOrg || orgId === account.activeOrg?.id) return
    setError(null)
    setBusy(true)
    try {
      await actions.onSwitchOrg(orgId)
      setNotice("已切换当前计费钱包。")
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      data-slot="research-account-dialog-backdrop"
      className="pointer-events-auto absolute inset-0 z-50 flex items-center justify-center p-4"
    >
      <button
        type="button"
        aria-label="关闭云账号弹窗"
        onClick={() => onOpenChange(false)}
        className="absolute inset-0 bg-foreground/35 backdrop-blur-xs"
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-label={showingRecharge ? "Werden 云钱包与充值" : "登录或注册 Werden 云账号"}
        data-slot="research-account-dialog"
        className="relative z-10 flex w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-xl"
      >
        <header className="flex items-center justify-between gap-2 border-b border-border/70 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary">
              {showingRecharge ? (
                <WalletIcon className="size-4" aria-hidden />
              ) : (
                <UserRoundIcon className="size-4" aria-hidden />
              )}
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold">
                {showingRecharge ? "Werden 云钱包与充值" : "Werden 云账号"}
              </h2>
              <p className="truncate text-xs text-muted-foreground">
                {showingRecharge
                  ? account.user?.email ?? "已登录云账号"
                  : "人民币余额透明计费 · 接入主流科研大模型"}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="关闭云账号弹窗"
            data-slot="research-account-dialog-close"
            onClick={() => onOpenChange(false)}
          >
            <XIcon aria-hidden />
          </Button>
        </header>

        <div className="flex flex-col gap-4 p-5">
          {!account.apiConfigured || account.status === "offline_degraded" ? (
            <div
              role="status"
              data-slot="research-account-degraded"
              className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 p-3 text-xs text-foreground"
            >
              <ShieldAlertIcon className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
              <div className="min-w-0">
                <p className="font-medium">
                  {!account.apiConfigured ? "尚未配置 Werden 云服务地址" : "云账号服务暂不可达"}
                </p>
                <p className="mt-0.5 text-muted-foreground">
                  {account.degradedReason ??
                    "不影响使用 DSH 官方与本地自配模型；配置云服务地址后即可登录充值。"}
                </p>
              </div>
            </div>
          ) : null}

          {error ? (
            <p
              role="alert"
              data-slot="research-account-error"
              className="rounded-xl border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </p>
          ) : null}

          {notice ? (
            <p
              role="status"
              data-slot="research-account-notice"
              className="flex items-center gap-1.5 rounded-xl border border-success/35 bg-success/10 px-3 py-2 text-xs text-foreground"
            >
              <CheckCircle2Icon className="size-3.5 shrink-0 text-success" aria-hidden />
              <span>{notice}</span>
            </p>
          ) : null}

          {!authenticated ? (
            <>
              <div
                role="tablist"
                aria-label="登录或注册"
                className="grid grid-cols-2 gap-1 rounded-xl bg-muted/60 p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={authTab === "login"}
                  data-slot="research-account-tab-login"
                  onClick={() => setAuthTab("login")}
                  className={cn(
                    "h-8 cursor-pointer rounded-lg text-xs font-medium transition-colors",
                    authTab === "login"
                      ? "bg-card text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  邮箱登录
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={authTab === "register"}
                  data-slot="research-account-tab-register"
                  onClick={() => setAuthTab("register")}
                  className={cn(
                    "h-8 cursor-pointer rounded-lg text-xs font-medium transition-colors",
                    authTab === "register"
                      ? "bg-card text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  注册账号
                </button>
              </div>

              <form onSubmit={handleAuthSubmit} className="flex flex-col gap-3">
                <label className="grid gap-1 text-xs font-medium text-muted-foreground">
                  邮箱地址
                  <Input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@university.edu.cn"
                  />
                </label>

                {authTab === "register" ? (
                  <label className="grid gap-1 text-xs font-medium text-muted-foreground">
                    用户名
                    <Input
                      type="text"
                      name="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="科研昵称或姓名"
                    />
                  </label>
                ) : null}

                <label className="grid gap-1 text-xs font-medium text-muted-foreground">
                  密码
                  <Input
                    type="password"
                    required
                    minLength={8}
                    autoComplete={authTab === "register" ? "new-password" : "current-password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="至少 8 位密码"
                  />
                </label>

                {authTab === "register" ? (
                  <label className="grid gap-1 text-xs font-medium text-muted-foreground">
                    邀请码（可选）
                    <Input
                      type="text"
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value)}
                      placeholder="如有课题组邀请码可填写"
                    />
                  </label>
                ) : null}

                {authTab === "register" ? (
                  <p className="rounded-xl bg-muted/50 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                    注册后初始余额为 ¥0.00，不自动赠送体验金；充值兑换码或对公入账后即可使用全部 Werden 云模型。
                  </p>
                ) : null}

                <Button
                  type="submit"
                  disabled={busy || !account.apiConfigured}
                  data-slot="research-account-submit"
                  className="mt-1 w-full"
                >
                  {busy
                    ? "请稍候…"
                    : authTab === "register"
                      ? "注册并登录"
                      : "登录云账号"}
                </Button>
              </form>
            </>
          ) : (
            <>
              <div className="flex flex-col gap-3 rounded-2xl border border-border/70 bg-muted/35 p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs text-muted-foreground">总可用余额（CNY）</p>
                    <p
                      data-slot="research-account-balance-total"
                      className={cn(
                        "mt-0.5 text-2xl font-semibold tracking-tight tabular-nums",
                        zeroBalance
                          ? "text-destructive"
                          : lowBalance
                            ? "text-warning"
                            : "text-foreground"
                      )}
                    >
                      {formatMicroCnyYuan(wallet?.totalMicroCny)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label="刷新余额"
                      disabled={busy}
                      onClick={handleRefresh}
                    >
                      <RefreshCwIcon className="size-3.5" aria-hidden />
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      size="xs"
                      disabled={busy}
                      data-slot="research-account-logout"
                      onClick={handleLogout}
                    >
                      <LogOutIcon className="size-3.5" aria-hidden />
                      退出
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 border-t border-border/60 pt-2.5 text-xs">
                  <div>
                    <span className="text-muted-foreground">实充（可开票）</span>
                    <p className="font-medium text-foreground tabular-nums">
                      {formatMicroCnyYuan(wallet?.cashMicroCny)}
                    </p>
                  </div>
                  <div>
                    <span className="text-muted-foreground">赠金（优先抵扣）</span>
                    <p className="font-medium text-foreground tabular-nums">
                      {formatMicroCnyYuan(wallet?.promoMicroCny)}
                    </p>
                  </div>
                </div>

                {account.orgs && account.orgs.length > 1 ? (
                  <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2.5">
                    <span className="text-xs text-muted-foreground">当前钱包：</span>
                    {account.orgs.map((org) => {
                      const active = org.id === account.activeOrg?.id
                      return (
                        <button
                          key={org.id}
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSwitchOrg(org.id)}
                          className={cn(
                            "cursor-pointer rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors",
                            active
                              ? "bg-primary text-primary-foreground"
                              : "bg-card text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {org.name}
                        </button>
                      )
                    })}
                  </div>
                ) : null}
              </div>

              <div
                role="tablist"
                aria-label="充值方式"
                className="grid grid-cols-3 gap-1 rounded-xl bg-muted/60 p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={rechargeTab === "redeem"}
                  onClick={() => setRechargeTab("redeem")}
                  className={cn(
                    "inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-lg text-xs font-medium transition-colors",
                    rechargeTab === "redeem"
                      ? "bg-card text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <TicketIcon className="size-3.5" aria-hidden />
                  兑换码
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={rechargeTab === "online"}
                  onClick={() => setRechargeTab("online")}
                  className={cn(
                    "inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-lg text-xs font-medium transition-colors",
                    rechargeTab === "online"
                      ? "bg-card text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <CreditCardIcon className="size-3.5" aria-hidden />
                  在线充值
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={rechargeTab === "transfer"}
                  onClick={() => setRechargeTab("transfer")}
                  className={cn(
                    "inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-lg text-xs font-medium transition-colors",
                    rechargeTab === "transfer"
                      ? "bg-card text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Building2Icon className="size-3.5" aria-hidden />
                  对公转账
                </button>
              </div>

              {rechargeTab === "redeem" ? (
                <form onSubmit={handleRedeemSubmit} className="flex flex-col gap-2.5">
                  <label className="grid gap-1 text-xs font-medium text-muted-foreground">
                    充值兑换码
                    <Input
                      type="text"
                      value={redeemCode}
                      onChange={(e) => setRedeemCode(e.target.value)}
                      placeholder="例如：WD-XXXX-XXXX-XXXX"
                      data-slot="research-account-redeem-input"
                    />
                  </label>
                  <Button
                    type="submit"
                    disabled={busy || !redeemCode.trim()}
                    data-slot="research-account-redeem-submit"
                    className="w-full"
                  >
                    {busy ? "核销中…" : "立即兑换入账"}
                  </Button>
                </form>
              ) : null}

              {rechargeTab === "online" ? (
                <div className="flex flex-col gap-3 rounded-xl border border-border/70 bg-muted/30 p-3.5 text-xs">
                  {onlineEnabled ? (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-foreground">选择人民币充值金额</span>
                        <div className="flex gap-1">
                          {caps.wechatPay ? <Badge variant="secondary">微信支付</Badge> : null}
                          {caps.alipay ? <Badge variant="secondary">支付宝</Badge> : null}
                        </div>
                      </div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {ONLINE_PRESET_YUAN.map((amount) => (
                          <Button key={amount} type="button" variant="outline" size="sm">
                            <span className="tabular-nums">¥{amount}</span>
                          </Button>
                        ))}
                      </div>
                    </>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center gap-1.5 font-medium text-foreground">
                        <Badge variant="outline">办理中</Badge>
                        <span>微信支付 / 支付宝正在接入审核</span>
                      </div>
                      <p className="leading-relaxed text-muted-foreground">
                        支付资质通过后将自动启用扫码充值，无需更新插件。当前请使用「兑换码」或「对公转账」即时入账。
                      </p>
                    </div>
                  )}
                </div>
              ) : null}

              {rechargeTab === "transfer" ? (
                <div className="flex flex-col gap-2 rounded-xl border border-border/70 bg-muted/30 p-3.5 text-xs leading-relaxed text-muted-foreground">
                  <p className="font-medium text-foreground">高校科研经费对公转账与开票</p>
                  <p>
                    支持课题组经费对公打款并开具增值税普通 / 专用发票（仅统计实充余额，赠金不计入开票额）。核对到账后由管理员直接入账至课题组共享钱包或发放实充兑换码。
                  </p>
                </div>
              ) : null}
            </>
          )}
        </div>
      </section>
    </div>
  )
}

export { ResearchAccountDialog }
