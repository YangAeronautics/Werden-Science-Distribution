/**
 * KPI 数值格式化：与组件解耦，便于测试、服务端预格式化与自定义卡片复用。
 * - percent 接收 92.4 这样的百分数（不是 0.924）
 * - ratio 输出 3.4×
 * - currency 超过十万自动使用紧凑单位（$1.2M）
 */
export type KpiValueFormat =
  | "number"
  | "compact"
  | "currency"
  | "percent"
  | "ratio"

export interface KpiValueOptions {
  value: number | null
  format?: KpiValueFormat
  currency?: string
  decimals?: number
  /** 数字格式区域，默认 en-US 以保证 SSR 与客户端一致 */
  locale?: string
}

export function formatKpiValue(
  options: KpiValueOptions,
  value: number | null = options.value
): string {
  if (value === null || !Number.isFinite(value)) return "—"

  const locale = options.locale ?? "en-US"
  const kind = options.format ?? "number"

  if (kind === "compact") {
    const digits = options.decimals ?? 1
    return new Intl.NumberFormat(locale, {
      notation: "compact",
      maximumFractionDigits: digits,
      minimumFractionDigits: 0,
    }).format(value)
  }

  if (kind === "currency") {
    const compact = Math.abs(value) >= 100_000
    const digits = options.decimals ?? (compact ? 1 : 2)
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: options.currency ?? "USD",
      notation: compact ? "compact" : "standard",
      maximumFractionDigits: digits,
      minimumFractionDigits: compact ? 0 : Math.min(digits, 2),
    }).format(value)
  }

  if (kind === "percent" || kind === "ratio") {
    const digits = options.decimals ?? 1
    const figure = new Intl.NumberFormat(locale, {
      maximumFractionDigits: digits,
      minimumFractionDigits: digits,
    }).format(value)
    return kind === "percent" ? `${figure}%` : `${figure}×`
  }

  const digits = options.decimals ?? 0
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  }).format(value)
}

/** 0.124 -> 12.4%，用于环比角标 */
export function formatKpiDelta(delta: number, locale = "en-US"): string {
  return new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 1,
  }).format(Math.abs(delta))
}
