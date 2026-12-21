"use client"

import {
  Children,
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
} from "react"
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from "lucide-react"
import { cn } from "../lib/utils.ts"
import { IconButton } from "./icon-button.tsx"
import { Progress } from "./progress.tsx"
import { useDirection } from "./direction.tsx"
import {
  inlineScrollOffset,
  scrollOffsetForItem,
} from "../lib/scroll-direction.ts"

/**
 * Gallery carousel: a horizontal run of cards you slide through.
 *
 * Built on native scrolling with CSS scroll-snap rather than a transformed
 * track. That is the whole design decision, and it buys a lot: touch swipe,
 * trackpad gestures, momentum, and keyboard scrolling all work without a line
 * of JavaScript, and the browser handles sub-pixel positioning better than a
 * translate ever does. JS is only here to answer three questions the DOM will
 * not answer on its own — which card is showing, and whether either end has
 * been reached.
 *
 * Positions are read from each item's viewport bounds instead of being computed
 * from a card width, so items of different widths, responsive widths, or a
 * changed gap all keep working without the maths going stale.
 *
 * Follows the APG carousel pattern for naming: the region is a labelled group
 * that announces itself as a carousel, each item announces its position, and
 * the controls are real buttons that disable at the ends.
 */

export interface CarouselProps
  extends Omit<HTMLAttributes<HTMLDivElement>, "children" | "onScroll"> {
  children: ReactNode
  /** Names the carousel for assistive tech. */
  "aria-label": string
  /** Prev/next buttons above the track. */
  showArrows?: boolean
  /** Position indicator below the track. */
  showDots?: boolean
  /** Where a card comes to rest when it snaps. */
  align?: "start" | "center"
  /** Gap between cards, in px. */
  gap?: number
  /** Vertical track fades the edges; horizontal stays a row. */
  orientation?: "horizontal" | "vertical"
  /** Soft mask at the two edges of the track. */
  fade?: boolean
  /** Inactive slides shrink, so the current one reads as nearer. */
  scaleInactive?: boolean
  /** A progress bar in place of the dots. */
  showProgress?: boolean
  /** Controlled slide. Omit it and the track follows the scroll position. */
  index?: number
  onIndexChange?: (index: number) => void
  ref?: Ref<HTMLDivElement>
}

export interface CarouselItemProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode
  ref?: Ref<HTMLDivElement>
}

/**
 * One card, filling the track so exactly one is in view per slide. Width lives
 * here rather than on the track, so `className` can override it for a gallery
 * that shows a peek of the next card.
 */
export function CarouselItem({
  children,
  className,
  ref,
  ...props
}: CarouselItemProps) {
  return (
    <div
      ref={ref}
      data-slot="carousel-item"
      role="group"
      aria-roledescription="slide"
      className={cn("w-full shrink-0 snap-start", className)}
      {...props}
    >
      {children}
    </div>
  )
}

export function Carousel({
  children,
  showArrows = true,
  showDots = true,
  align = "start",
  gap = 16,
  orientation = "horizontal",
  fade = false,
  scaleInactive = false,
  showProgress = false,
  index,
  onIndexChange,
  className,
  ref,
  ...props
}: CarouselProps) {
  const trackRef = useRef<HTMLDivElement>(null)
  const direction = useDirection()
  const [active, setActive] = useState(0)
  const [atStart, setAtStart] = useState(true)
  const [atEnd, setAtEnd] = useState(false)

  const count = Children.toArray(children).filter(isValidElement).length

  const items = useCallback(
    () => Array.from(trackRef.current?.children ?? []) as HTMLElement[],
    [],
  )

  const vertical = orientation === "vertical"
  const onIndexChangeRef = useRef(onIndexChange)
  onIndexChangeRef.current = onIndexChange
  const indexRef = useRef(index)
  indexRef.current = index
  // A controlled jump scrolls smoothly. Scroll events in between must not
  // write the halfway slide back to the parent, or the jump never finishes.
  const programmatic = useRef(false)

  const publish = useCallback((next: number) => {
    setActive(next)
    if (programmatic.current) {
      if (indexRef.current === undefined || next === indexRef.current) programmatic.current = false
      return
    }
    onIndexChangeRef.current?.(next)
  }, [])

  const measure = useCallback(() => {
    const track = trackRef.current
    if (!track) return

    // 1px of slack: scroll offsets are fractional on hi-DPI displays, so an
    // exact comparison leaves the end arrow enabled on a fully scrolled track.
    const offset = vertical ? track.scrollTop : inlineScrollOffset(track.scrollLeft, direction)
    const span = vertical ? track.scrollHeight - track.clientHeight : track.scrollWidth - track.clientWidth
    const start = offset <= 1
    const end = offset >= span - 1
    setAtStart(start)
    setAtEnd(end)

    const all = items()
    if (all.length === 0) return

    // At the far end the last cards share the viewport, so the final card can
    // never reach the start edge and "nearest" would settle on the one before
    // it — leaving the last dot permanently unlit and making a click on it
    // look broken. The ends are therefore pinned rather than measured.
    if (end) {
      publish(all.length - 1)
      return
    }
    if (start) {
      publish(0)
      return
    }

    const trackBox = track.getBoundingClientRect()
    let nearest = 0
    let shortest = Number.POSITIVE_INFINITY
    all.forEach((item, itemIndex) => {
      const box = item.getBoundingClientRect()
      const distance = vertical
        ? Math.abs(
            align === "center"
              ? box.top + box.bottom - trackBox.top - trackBox.bottom
              : box.top - trackBox.top,
          )
        : Math.abs(
            scrollOffsetForItem(trackBox, box, 0, direction, align),
          )
      if (distance < shortest) {
        shortest = distance
        nearest = itemIndex
      }
    })
    publish(nearest)
  }, [items, direction, align, vertical, publish])

  useEffect(() => {
    const track = trackRef.current
    if (!track) return

    // ResizeObserver fires once on observe, which is what takes the first
    // measurement — no synchronous setState in the effect body.
    const observer = new ResizeObserver(measure)
    observer.observe(track)
    const release = () => {
      programmatic.current = false
    }
    track.addEventListener("scroll", measure, { passive: true })
    track.addEventListener("scrollend", release)
    return () => {
      observer.disconnect()
      track.removeEventListener("scroll", measure)
      track.removeEventListener("scrollend", release)
    }
  }, [measure])

  const scrollToIndex = (index: number) => {
    const track = trackRef.current
    const target = items()[Math.max(0, Math.min(index, count - 1))]
    if (!track || !target) return
    // `matchMedia` rather than a hook: this runs on click, so reading the
    // preference at that moment is both current and cheap.
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const trackBox = track.getBoundingClientRect()
    const itemBox = target.getBoundingClientRect()
    const behavior = reduce ? "auto" : "smooth"
    if (vertical) {
      const top =
        track.scrollTop +
        (align === "center"
          ? (itemBox.top + itemBox.bottom - trackBox.top - trackBox.bottom) / 2
          : itemBox.top - trackBox.top)
      track.scrollTo({ top, behavior })
      return
    }
    const left = scrollOffsetForItem(trackBox, itemBox, track.scrollLeft, direction, align)
    track.scrollTo({ left, behavior })
  }

  useEffect(() => {
    if (index === undefined || index === active) return
    programmatic.current = true
    scrollToIndex(index)
  }, [index]) // scrollToIndex closes over the latest track; active is the guard.

  return (
    <div
      ref={ref}
      data-slot="carousel"
      role="group"
      dir={direction}
      aria-roledescription="carousel"
      className={cn("flex w-full flex-col gap-4", className)}
      {...props}
    >
      {showArrows && count > 0 ? (
        <div className="flex items-center justify-end gap-2">
          <IconButton
            icon={vertical ? <ChevronUp /> : <ChevronLeft />}
            size="small"
            aria-label="Previous slide"
            disabled={atStart}
            onClick={() => scrollToIndex(active - 1)}
          />
          <IconButton
            icon={vertical ? <ChevronDown /> : <ChevronRight />}
            size="small"
            aria-label="Next slide"
            disabled={atEnd}
            onClick={() => scrollToIndex(active + 1)}
          />
        </div>
      ) : null}

      {/* `tabIndex` makes the track focusable so it can be scrolled with the
          arrow keys, which is the browser's own behaviour once it has focus.
          The scrollbar is hidden inline rather than through a global class, so
          the component stays self-contained. */}
      <div className="relative min-h-0">
        <div
          ref={trackRef}
          data-slot="carousel-track"
          data-orientation={orientation}
          data-hide-scrollbar=""
          tabIndex={0}
          className={cn(
            "relative flex w-full outline-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
            vertical
              ? "h-56 flex-col overflow-y-auto overscroll-y-contain snap-y snap-mandatory"
              : "overflow-x-auto overscroll-x-contain snap-x snap-mandatory",
            align === "center" && "[&>*]:snap-center",
          )}
          style={{ gap, scrollbarWidth: "none" }}
        >
          {/* The position label is applied here so callers never have to
              hand-number their own slides. */}
          {Children.map(children, (child, itemIndex) =>
            isValidElement<CarouselItemProps>(child)
              ? cloneElement(child, {
                  "aria-label": `${itemIndex + 1} of ${count}`,
                  className: cn(
                    child.props.className,
                    scaleInactive &&
                      "origin-center transition-transform duration-300 motion-reduce:transition-none",
                    scaleInactive && itemIndex !== active && "scale-75",
                  ),
                })
              : child,
          )}
        </div>
        {fade ? (
          <>
            <div
              aria-hidden
              className={cn(
                "pointer-events-none absolute z-10 from-card to-transparent",
                vertical ? "inset-x-0 top-0 h-5 bg-linear-to-b" : "inset-y-0 start-0 w-8 bg-linear-to-r",
              )}
            />
            <div
              aria-hidden
              className={cn(
                "pointer-events-none absolute z-10 from-card to-transparent",
                vertical ? "inset-x-0 bottom-0 h-5 bg-linear-to-t" : "inset-y-0 end-0 w-8 bg-linear-to-l",
              )}
            />
          </>
        ) : null}
      </div>

      {showProgress && count > 1 ? (
        <Progress
          data-slot="carousel-progress"
          value={((active + 1) / count) * 100}
          aria-label="Slide progress"
          className="ms-auto w-24"
        />
      ) : null}

      {showDots && !showProgress && count > 1 ? (
        <div
          data-slot="carousel-dots"
          className="flex items-center justify-center gap-1.5"
        >
          {Array.from({ length: count }, (_, index) => (
            <button
              key={index}
              type="button"
              aria-label={`Go to slide ${index + 1}`}
              aria-current={index === active}
              onClick={() => scrollToIndex(index)}
              className={cn(
                "h-1.5 cursor-pointer rounded-full transition-all duration-200 ease-out motion-reduce:transition-none",
                index === active
                  ? "w-4 bg-foreground"
                  : "w-1.5 bg-muted hover:bg-accent",
              )}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}
