import type { RendererChannel } from './renderers/index'

// Names for markers, for layers that are identified by their color: "Load the dark blue marker".
// Rough on purpose: the swatch next to the name shows the exact color.

const HUES: [number, string][] = [
  [15, 'Red'],
  [40, 'Orange'],
  [65, 'Yellow'],
  [85, 'Lime'],
  [160, 'Green'],
  [195, 'Teal'],
  [255, 'Blue'],
  [290, 'Purple'],
  [330, 'Magenta'],
  [345, 'Pink'],
  [360, 'Red'],
]

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const n = parseInt(hex, 16)
  const r = ((n >> 16) & 255) / 255
  const g = ((n >> 8) & 255) / 255
  const b = (n & 255) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return { h: 0, s: 0, l }
  const s = d / (1 - Math.abs(2 * l - 1))
  let h: number
  if (max === r) h = ((g - b) / d + 6) % 6
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return { h: h * 60, s, l }
}

/** A rough name for the color, e.g. "Dark blue" */
export function colorName(hex: string): string {
  const { h, s, l } = hexToHsl(hex)
  if (l < 0.12) return 'Black'
  if (s < 0.15 || l > 0.95) {
    if (l > 0.9) return 'White'
    if (l < 0.35) return 'Dark gray'
    if (l > 0.7) return 'Light gray'
    return 'Gray'
  }
  const hue = HUES.find(([limit]) => h < limit)![1]
  // Dark reds, oranges and yellows look brown
  if ((hue === 'Red' || hue === 'Orange' || hue === 'Yellow') && l < 0.35 && h >= 10) return 'Brown'
  if (l < 0.3) return `Dark ${hue.toLowerCase()}`
  if (l > 0.75) return `Light ${hue.toLowerCase()}`
  return hue
}

/** Layer ids that are colors (6 hex digits) as channels. Colors that come out with the same name
 *  get their hex added, so every layer can be told apart. */
export function describeColorChannels(ids: string[]): RendererChannel[] {
  const names = ids.map(colorName)
  return ids.map((id, i) => ({
    id,
    label: names.filter((n) => n === names[i]).length > 1 ? `${names[i]} #${id}` : names[i],
    color: `#${id}`,
  }))
}
