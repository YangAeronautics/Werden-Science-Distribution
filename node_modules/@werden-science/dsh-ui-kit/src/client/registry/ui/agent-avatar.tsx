"use client";

import { cn } from "../lib/utils.ts";

/**
 * 智能体头像（registry:ui）。自包含的 SVG 头像，不依赖 blocks 层的 face.ts，
 * 以维持 ui/* 与 blocks/* 的单向依赖。接收上游 AvatarConfig 的兼容子集。
 */

export type AgentAvatarConfig = {
  /** 允许上游 AvatarConfig 的其余字段原样透传。 */
  [key: string]: unknown;
  hue?: number;
  saturation?: number;
  lightness?: number;
  eyes?: string;
  foldShape?: string;
  face?: boolean;
  lightEyes?: boolean;
  seed?: number;
};

export interface AgentAvatarProps {
  config: AgentAvatarConfig;
  /** CSS 像素尺寸（同时用于 SVG width/height）。 */
  size?: number;
  /** 无障碍描述；未提供时头像被视为装饰性元素。 */
  label?: string;
  /** 预留：上游暂停动效的开关，SVG 静态渲染天然满足。 */
  paused?: boolean;
  className?: string;
}

const EYE_EXPRESSION: Record<string, { left: number; right: number; smile: number }> = {
  happy: { left: 0.75, right: 0.75, smile: 1 },
  excited: { left: 1.3, right: 1.3, smile: 1 },
  calm: { left: 0.25, right: 0.25, smile: 1 },
  angry: { left: 0.45, right: 0.45, smile: 0 },
  focused: { left: 0.32, right: 0.32, smile: 0 },
  thinking: { left: 0.7, right: 0.42, smile: 0 },
  curious: { left: 1.15, right: 0.68, smile: 0 },
  wink: { left: 1, right: 0.08, smile: 0.3 },
  sleepy: { left: 0.18, right: 0.18, smile: 0 },
  shook: { left: 1.55, right: 1.55, smile: 0 },
  sad: { left: 0.48, right: 0.48, smile: 0 },
  worried: { left: 1.1, right: 1.1, smile: 0 },
  skeptical: { left: 0.16, right: 0.65, smile: 0 },
  shy: { left: 0.6, right: 0.6, smile: 0 },
  confused: { left: 0.45, right: 1.3, smile: 0 },
  neutral: { left: 1, right: 1, smile: 0 },
};

/** 依据 foldShape 让轮廓略有差异，避免所有头像完全同质。 */
function bodyPath(shape?: string): string {
  switch (shape) {
    case "diamond":
      return "M50 4 C74 4 92 18 96 42 C100 66 84 92 54 96 C24 100 6 82 4 54 C2 26 24 4 50 4 Z";
    case "star":
      return "M50 2 C62 18 82 8 88 26 C96 44 98 58 86 70 C76 84 80 96 60 96 C46 98 38 88 24 90 C8 92 6 74 12 60 C18 46 4 36 14 22 C24 8 38 12 50 2 Z";
    case "heart":
      return "M50 88 C18 66 4 52 8 34 C12 16 34 10 50 30 C66 10 88 16 92 34 C96 52 82 66 50 88 Z";
    case "cloud":
      return "M28 26 C34 12 54 10 64 20 C78 16 92 26 90 40 C98 48 96 66 84 72 C74 88 48 92 34 80 C18 82 6 68 10 54 C6 42 14 28 28 26 Z";
    case "shield":
      return "M50 2 L90 16 C92 48 82 76 50 96 C18 76 8 48 10 16 Z";
    case "slender":
      return "M50 2 C72 2 82 20 82 48 C82 78 70 98 50 98 C30 98 18 78 18 48 C18 20 28 2 50 2 Z";
    default:
      return "M50 2 C76 2 96 22 96 50 C96 78 76 98 50 98 C24 98 4 78 4 50 C4 22 24 2 50 2 Z";
  }
}

export function AgentAvatar({ config, size = 64, label, paused = false, className }: AgentAvatarProps) {
  void paused; // 静态 SVG 天然满足“暂停动效”语义，仅保留 API 兼容
  const hue = config.hue ?? 24;
  const saturation = config.saturation ?? 80;
  const lightness = config.lightness ?? 76;
  const body = `hsl(${hue} ${saturation}% ${lightness}%)`;
  const ink = config.lightEyes ? "hsl(40 30% 98%)" : "hsl(240 15% 8%)";
  const expression = EYE_EXPRESSION[config.eyes ?? "neutral"] ?? { left: 1, right: 1, smile: 0.4 };
  const showFace = config.face !== false;

  return (
    <svg
      data-slot="agent-avatar"
      width={size}
      height={size}
      viewBox="0 0 100 100"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("block shrink-0", className)}
    >
      <path d={bodyPath(config.foldShape)} fill={body} />
      <path d={bodyPath(config.foldShape)} fill="none" stroke="var(--border)" strokeOpacity={0.35} />
      {showFace && (
        <g fill={ink}>
          <ellipse cx="35" cy="49" rx="8" ry={Math.max(1.2, 9 * expression.left)} />
          <ellipse cx="65" cy="49" rx="8" ry={Math.max(1.2, 9 * expression.right)} />
          {expression.smile > 0 && (
            <path
              d="M38 68 Q50 76 62 68"
              fill="none"
              stroke={ink}
              strokeWidth={2.5}
              strokeLinecap="round"
              opacity={expression.smile}
            />
          )}
        </g>
      )}
    </svg>
  );
}
