// Color helpers ported from the iOS Live Activity (TimeBlockLiveActivity.swift).
// The app is always dark, so only the dark-scheme variants are needed.

function parseHex(hex: string): [number, number, number] | null {
  let raw = hex.trim()
  if (raw.startsWith('#')) raw = raw.slice(1)
  if (raw.length !== 6) return null
  const value = Number.parseInt(raw, 16)
  if (!Number.isFinite(value)) return null
  return [((value >> 16) & 0xff) / 255, ((value >> 8) & 0xff) / 255, (value & 0xff) / 255]
}

function toHex(r: number, g: number, b: number): string {
  const c = (v: number) =>
    Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${c(r)}${c(g)}${c(b)}`
}

function linear(c: number): number {
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

/**
 * Lighten a color toward white until its luminance clears 0.5 (or the mix
 * floor) — a thick flat fill of a dark calendar color reads much duller than
 * the ring's thin arc. Mirrors lightenedFillColor(_:scheme:) for dark cards.
 */
export function lightenedFill(hex: string): string {
  const rgb = parseHex(hex)
  if (!rgb) return '#ffffff'
  const [r, g, b] = rgb
  let t = 1.0
  while (
    t > 0.35 &&
    0.2126 * linear(r * t + (1 - t)) +
      0.7152 * linear(g * t + (1 - t)) +
      0.0722 * linear(b * t + (1 - t)) <
      0.5
  ) {
    t -= 0.05
  }
  return toHex(r * t + (1 - t), g * t + (1 - t), b * t + (1 - t))
}

/** Muted variant for the unfilled track: mostly dark grey, enough hue to
 * tell segments apart. Mirrors mutedTrackColor(_:scheme:) with base 0.18. */
export function mutedTrack(hex: string): string {
  const rgb = parseHex(hex)
  const base = 0.18
  if (!rgb) return toHex(base, base, base)
  const mix = 0.5
  return toHex(
    rgb[0] * mix + base * (1 - mix),
    rgb[1] * mix + base * (1 - mix),
    rgb[2] * mix + base * (1 - mix),
  )
}
