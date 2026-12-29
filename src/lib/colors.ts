// The eight block colors used by Time Block's color picker. They are already
// spaced around the hue wheel and bright enough for the dark display.
export const EVENT_COLOR_PRESETS = [
  '#ed756e', // red
  '#e18528', // orange
  '#e4ba00', // amber
  '#4cb86a', // green
  '#00b4bb', // teal
  '#659dfb', // blue
  '#ad87ed', // violet
  '#d179ca', // magenta
] as const

// Even slots first, then odd slots, so adjacent events use widely
// separated hues.
export const EVENT_COLOR_ORDER = [0, 2, 4, 6, 1, 3, 5, 7] as const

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

/** Muted variant for the unfilled track: mostly dark grey, enough hue to
 * tell segments apart. Derived from mutedTrackColor(_:scheme:), with a
 * darker base for this display. */
export function mutedTrack(hex: string): string {
  const rgb = parseHex(hex)
  const base = 0.12
  if (!rgb) return toHex(base, base, base)
  const mix = 0.5
  return toHex(
    rgb[0] * mix + base * (1 - mix),
    rgb[1] * mix + base * (1 - mix),
    rgb[2] * mix + base * (1 - mix),
  )
}
