"use client";

import { useEffect, useRef, useState } from "react";

/**
 * 数字滚动动画。基于 requestAnimationFrame，尊重 prefers-reduced-motion：
 * 用户偏好减少动效时直接返回目标值，不做逐帧动画。
 */
export function useCountUp(value: number, duration = 600): number {
  const [display, setDisplay] = useState(value);
  const currentRef = useRef(value);

  useEffect(() => {
    if (typeof window === "undefined") {
      currentRef.current = value;
      setDisplay(value);
      return;
    }

    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce || duration <= 0 || !Number.isFinite(value)) {
      currentRef.current = value;
      setDisplay(value);
      return;
    }

    const from = currentRef.current;
    if (from === value) return;

    const start = performance.now();
    let frame = 0;

    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = progress === 1 ? value : from + (value - from) * eased;
      currentRef.current = next;
      setDisplay(next);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);

  return display;
}
