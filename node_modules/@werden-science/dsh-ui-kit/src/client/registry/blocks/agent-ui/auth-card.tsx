"use client"

import * as React from "react"
import { MailCheckIcon } from "lucide-react"

import { useMotionConfig } from "../../hooks/use-motion-config.ts"
import { cn } from "../../lib/utils.ts"
import { Button } from "../../ui/button.tsx"
import { Checkbox } from "../../ui/checkbox.tsx"
import { Input } from "../../ui/input.tsx"
import { InputOtp } from "../../ui/input-otp.tsx"
import { Label } from "../../ui/label.tsx"
import { SocialButton } from "../../ui/social-button.tsx"
import { SOCIAL_PROVIDERS, type SocialProvider } from "../../ui/social-providers.ts"
import { useDirection } from "../../ui/direction.tsx"

/**
 * Sign-in, sign-up and one-time-code card.
 * `media` turns it into a split layout that collapses with the container,
 * not the viewport, so a 560px / 375px booth keeps the form alone.
 */

export type AuthLayout = "stacked" | "inline" | "grid"
export type AuthMode = "signin" | "signup" | "verify"

export interface AuthCardProps {
  mode?: AuthMode
  /** Verify only: address the code was sent to. */
  email?: string
  codeLength?: number
  onComplete?: (code: string) => void
  onResend?: () => void
  layout?: AuthLayout
  providers?: SocialProvider[]
  title?: React.ReactNode
  description?: React.ReactNode
  media?: React.ReactNode
  logo?: React.ReactNode
  centered?: boolean
  /** Sign-up only: adds a confirm-password field. */
  confirmPassword?: boolean
  footnote?: React.ReactNode
  onSubmit?: (data: FormData) => void
  onProvider?: (provider: SocialProvider) => void
  /** Footer link. Ignored when `onSwitch` is set. */
  switchHref?: string
  onSwitch?: () => void
  forgotHref?: string
  onForgot?: () => void
  headingLevel?: 1 | 2 | 3 | 4 | 5 | 6
  className?: string
}

const COPY: Record<
  AuthMode,
  { title: string; description: string; cta: string; switchLead: string; switchAction: string }
> = {
  signin: {
    title: "欢迎回来",
    description: "登录后从上次离开的地方继续。",
    cta: "登录",
    switchLead: "还没有账号？",
    switchAction: "创建账号",
  },
  signup: {
    title: "创建账号",
    description: "几分钟内开始搭建你的智能体工作台。",
    cta: "创建账号",
    switchLead: "已经有账号？",
    switchAction: "去登录",
  },
  verify: {
    title: "查收验证码",
    description: "输入我们发送的验证码以完成登录。",
    cta: "验证并继续",
    switchLead: "没有收到验证码？",
    switchAction: "重新发送",
  },
}

const HEADING_TAG = {
  1: "h1",
  2: "h2",
  3: "h3",
  4: "h4",
  5: "h5",
  6: "h6",
} as const satisfies Record<NonNullable<AuthCardProps["headingLevel"]>, keyof React.JSX.IntrinsicElements>

export function AuthCard({
  mode = "signin",
  email,
  codeLength = 6,
  onComplete,
  onResend,
  layout = "stacked",
  providers = ["google", "apple", "github"],
  title,
  description,
  media,
  logo,
  centered = false,
  confirmPassword = false,
  footnote,
  onSubmit,
  onProvider,
  switchHref = "#",
  onSwitch,
  forgotHref = "#",
  onForgot,
  headingLevel = 1,
  className,
}: AuthCardProps) {
  const TitleHeading = HEADING_TAG[headingLevel]
  const rememberId = React.useId()
  const [remember, setRemember] = React.useState(true)
  const [code, setCode] = React.useState("")
  const copy = COPY[mode]
  const signup = mode === "signup"
  const verify = mode === "verify"

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    if (verify) data.set("code", code)
    if (!signup && !verify) data.set("remember", remember ? "on" : "")
    onSubmit?.(data)
  }

  const mark =
    logo ??
    (verify ? <MailCheckIcon className="size-8 text-foreground" aria-hidden /> : null)

  const body = (
    <>
      {mark ? (
        <div className={cn("mb-5 flex", centered ? "justify-center" : "justify-start")}>{mark}</div>
      ) : null}

      <div className={cn("flex flex-col gap-1.5", centered && "text-center")}>
        <TitleHeading className="text-xl font-semibold tracking-tight text-foreground">
          {title ?? copy.title}
        </TitleHeading>
        <p className="text-sm text-muted-foreground">
          {description ??
            (verify && email ? (
              <>
                输入发送至 <span className="font-medium text-foreground">{email}</span> 的验证码以完成登录。
              </>
            ) : (
              copy.description
            ))}
        </p>
      </div>

      <form onSubmit={submit} className="mt-6 flex flex-col gap-4">
        {verify ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-foreground">验证码</span>
            <InputOtp
              value={code}
              onChange={setCode}
              {...(onComplete ? { onComplete } : {})}
              length={codeLength}
              {...(codeLength % 2 === 0 ? { groupEvery: codeLength / 2 } : {})}
              aria-label="验证码"
            />
          </div>
        ) : null}

        {signup ? (
          <AuthField name="name" label="姓名" placeholder="林夏" autoComplete="name" required />
        ) : null}

        {verify ? null : (
          <AuthField
            name="email"
            type="email"
            label="邮箱"
            placeholder="you@company.com"
            autoComplete="email"
            {...(signup ? { hint: "只用于联系你，不会对外分享。" } : {})}
            required
          />
        )}

        {verify ? null : (
          <>
            <AuthField
              name="password"
              type="password"
              label="密码"
              placeholder={signup ? "至少 8 位" : "输入密码"}
              autoComplete={signup ? "new-password" : "current-password"}
              required
            />
            {signup && confirmPassword ? (
              <AuthField
                name="confirmPassword"
                type="password"
                label="确认密码"
                placeholder="再输入一次密码"
                autoComplete="new-password"
                required
              />
            ) : null}
          </>
        )}

        {signup || verify ? null : (
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Checkbox
                id={rememberId}
                checked={remember}
                onCheckedChange={(checked) => setRemember(checked === true)}
              />
              <Label htmlFor={rememberId} className="text-sm font-normal">
                记住我
              </Label>
            </div>
            <TextAction href={forgotHref} {...(onForgot ? { onClick: onForgot } : {})}>
              忘记密码？
            </TextAction>
          </div>
        )}

        <Button type="submit" className="w-full">
          {copy.cta}
        </Button>

        {signup && !footnote ? (
          <p className="text-xs text-muted-foreground">创建账号即表示你同意服务条款与隐私政策。</p>
        ) : null}
      </form>

      {!verify && providers.length > 0 ? (
        <>
          <div className="my-5 flex items-center gap-3">
            <div className="h-px flex-1 bg-border" />
            <span className="shrink-0 text-xs text-muted-foreground">或使用以下方式继续</span>
            <div className="h-px flex-1 bg-border" />
          </div>
          <div
            className={cn(
              layout === "stacked" && "flex flex-col gap-2.5",
              layout === "inline" && "flex flex-wrap justify-center gap-2",
              layout === "grid" && "grid grid-flow-col auto-cols-fr gap-2.5"
            )}
          >
            {providers.map((provider) => (
              <SocialButton
                key={provider}
                brand={provider}
                appearance="white"
                iconOnly={layout !== "stacked"}
                fullWidth={layout === "stacked"}
                {...(layout === "grid" ? { className: "w-full" } : {})}
                aria-label={`使用 ${SOCIAL_PROVIDERS[provider].label} 继续`}
                onClick={() => onProvider?.(provider)}
              >
                {`使用 ${SOCIAL_PROVIDERS[provider].label} 继续`}
              </SocialButton>
            ))}
          </div>
        </>
      ) : null}

      <p className="mt-6 text-center text-sm text-muted-foreground">
        {copy.switchLead}{" "}
        {verify ? (
          <TextAction {...(onResend ? { onClick: onResend } : {})}>{copy.switchAction}</TextAction>
        ) : (
          <TextAction
            {...(!onSwitch && switchHref ? { href: switchHref } : {})}
            {...(onSwitch ? { onClick: onSwitch } : {})}
          >
            {copy.switchAction}
          </TextAction>
        )}
      </p>
    </>
  )

  return (
    <div
      data-slot="block-auth-card"
      className={cn("@container/auth flex w-full flex-col items-center gap-4", !media && "mx-auto max-w-md", className)}
    >
      <div
        className={cn(
          "grid w-full overflow-hidden rounded-3xl border border-border bg-card text-card-foreground shadow-sm",
          media && "@3xl/auth:grid-cols-2"
        )}
      >
        <div
          className="flex min-w-0 flex-col"
          style={{ padding: "var(--card-padding)" }}
        >
          {body}
        </div>
        {media ? (
          <div className="relative hidden min-h-72 bg-muted @3xl/auth:block">{media}</div>
        ) : null}
      </div>
      {footnote ? (
        <p className="max-w-lg text-center text-xs text-muted-foreground">{footnote}</p>
      ) : null}
    </div>
  )
}

function AuthField({
  label,
  hint,
  ...props
}: { label: string; hint?: string } & React.ComponentProps<typeof Input>) {
  const id = React.useId()
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} {...props} />
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  )
}

function TextAction({
  href,
  onClick,
  children,
}: {
  href?: string
  onClick?: () => void
  children: React.ReactNode
}) {
  const className = "text-sm font-medium text-primary underline-offset-4 hover:underline"
  if (onClick || !href) {
    return (
      <button type="button" onClick={onClick} className={className}>
        {children}
      </button>
    )
  }
  return (
    <a href={href} className={className}>
      {children}
    </a>
  )
}

/* -------------------------------------------------------------------------- */
/* Media                                                                      */
/* -------------------------------------------------------------------------- */

const CARD_SCALE = 0.82
const ENTER_SCALE = 0.8
const PERSPECTIVE = 850
const DEPTH = 220
const TILT = 48
const SHRINK_MS = 450
const HOLD_MS = 200
const SLIDE_MS = 700
const GROW_MS = 500

type Phase = "idle" | "shrink" | "slide" | "enter"

const NEXT_PHASE: Record<Phase, Phase> = {
  idle: "shrink",
  shrink: "slide",
  slide: "enter",
  enter: "idle",
}

export interface AuthMediaSlide {
  src?: string
  alt?: string
  label?: string
  className?: string
}

/**
 * Atmosphere beside the form. It advances on its own and holds the first
 * slide when the viewer prefers reduced motion or the panel is off-screen.
 */
export function AuthMediaCarousel({
  slides,
  interval = 3200,
  className,
}: {
  slides: AuthMediaSlide[]
  interval?: number
  className?: string
}) {
  const motionConfig = useMotionConfig<HTMLDivElement>()
  const [index, setIndex] = React.useState(0)
  const [phase, setPhase] = React.useState<Phase>("idle")
  const inlineSign = useDirection() === "rtl" ? -1 : 1
  const count = slides.length
  const decorative = slides.every((slide) => !slide.alt)

  React.useEffect(() => {
    if (motionConfig.reducedMotion) {
      setPhase("idle")
      setIndex(0)
    }
  }, [motionConfig.reducedMotion])

  React.useEffect(() => {
    if (!motionConfig.shouldAnimate || count < 2) return
    const delay = {
      idle: interval,
      shrink: SHRINK_MS + HOLD_MS,
      slide: SLIDE_MS,
      enter: 20,
    }[phase]
    const timer = window.setTimeout(() => {
      if (phase === "slide") setIndex((current) => (current + 1) % count)
      setPhase(NEXT_PHASE[phase])
    }, delay)
    return () => window.clearTimeout(timer)
  }, [phase, count, interval, motionConfig.shouldAnimate])

  return (
    <div
      ref={motionConfig.ref}
      data-slot="auth-media-carousel"
      aria-hidden={decorative || undefined}
      style={{ perspective: `${PERSPECTIVE}px` }}
      className={cn("absolute inset-0 overflow-hidden", className)}
    >
      {slides.map((slide, slideIndex) => {
        const position = (slideIndex - index + count) % count
        const current = position === 0
        const upNext = position === 1
        const transform = current
          ? phase === "slide"
            ? `translateX(${-100 * inlineSign}%) translateZ(${-DEPTH}px) rotateY(${-TILT * inlineSign}deg) scale(${CARD_SCALE})`
            : phase === "shrink"
              ? `scale(${CARD_SCALE})`
              : phase === "enter"
                ? `scale(${ENTER_SCALE})`
                : "scale(1)"
          : upNext && phase === "slide"
            ? `scale(${ENTER_SCALE})`
            : `translateX(${100 * inlineSign}%) translateZ(${-DEPTH}px) rotateY(${TILT * inlineSign}deg) scale(${ENTER_SCALE})`
        const moving = current || (upNext && phase === "slide")
        const transitionMs =
          phase === "slide" ? SLIDE_MS : phase === "shrink" ? SHRINK_MS : GROW_MS

        return (
          <div
            key={slide.src ?? slide.label ?? slideIndex}
            style={{
              transform,
              transitionDuration: moving && phase !== "enter" ? `${transitionMs}ms` : "0ms",
            }}
            className={cn(
              "absolute inset-0 overflow-hidden",
              current && phase === "idle" ? "rounded-none" : "rounded-2xl",
              moving && phase !== "enter"
                ? "transition-[transform,border-radius] ease-in-out motion-reduce:transition-none"
                : "transition-none"
            )}
          >
            {slide.src ? (
              <img
                src={slide.src}
                alt={slide.alt ?? ""}
                loading={slideIndex === 0 ? "eager" : "lazy"}
                className="size-full object-cover"
              />
            ) : (
              <div className={cn("flex size-full items-end bg-muted p-6", slide.className)}>
                {slide.label ? <p className="text-lg font-medium text-foreground">{slide.label}</p> : null}
              </div>
            )}
          </div>
        )
      })}

      {slides.length > 1 ? (
        <div className="absolute inset-x-0 bottom-4 flex justify-center gap-1.5">
          {slides.map((slide, slideIndex) => (
            <span
              key={slide.src ?? slide.label ?? slideIndex}
              aria-hidden
              className={cn(
                "h-1.5 rounded-full bg-background/90 shadow-sm transition-all duration-500 ease-out motion-reduce:transition-none",
                slideIndex === index ? "w-5 opacity-90" : "w-1.5 opacity-45"
              )}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}
