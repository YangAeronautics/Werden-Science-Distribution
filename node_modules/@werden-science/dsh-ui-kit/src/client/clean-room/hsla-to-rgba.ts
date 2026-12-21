/**
 * Clean-room HSL/HSLA to sRGB conversion used by the bundled animation runtime.
 *
 * This module is Werden-Science original code (MIT). It replaces the adapted
 * helper that previously entered the client bundle through a third-party
 * dependency; the build aliases that module to this implementation.
 */

export interface HslaChannels {
  hue: number
  saturation: number
  lightness: number
  alpha: number
}

export interface RgbaChannels {
  red: number
  green: number
  blue: number
  alpha: number
}

export function hslaToRgba({ hue, saturation, lightness, alpha }: HslaChannels): RgbaChannels {
  const normalizedHue = hue / 360
  const normalizedSaturation = saturation / 100
  const normalizedLightness = lightness / 100

  let red = normalizedLightness
  let green = normalizedLightness
  let blue = normalizedLightness

  if (normalizedSaturation) {
    let upper: number
    if (normalizedLightness < 0.5) {
      upper = normalizedLightness * (1 + normalizedSaturation)
    } else {
      upper = normalizedLightness + normalizedSaturation - normalizedLightness * normalizedSaturation
    }
    const lower = normalizedLightness * 2 - upper

    const channel = (offset: number): number => {
      let position = normalizedHue + offset
      if (position < 0) position += 1
      if (position > 1) position -= 1
      if (position < 1 / 6) return lower + (upper - lower) * 6 * position
      if (position < 1 / 2) return upper
      if (position < 2 / 3) return lower + (upper - lower) * (2 / 3 - position) * 6
      return lower
    }

    red = channel(1 / 3)
    green = channel(0)
    blue = channel(-1 / 3)
  }

  return {
    red: Math.round(red * 255),
    green: Math.round(green * 255),
    blue: Math.round(blue * 255),
    alpha,
  }
}
