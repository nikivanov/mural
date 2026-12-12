import type { Rect } from './types'

/**
 * Extent of the pen-down strokes in a command list (drawing-area mm). The header lines
 * (d…, h…) and pen-up travel are ignored. Returns null if the pen never draws.
 */
export function getDrawnBounds(commands: string[]): Rect | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const include = (x: number, y: number) => {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }

  let penDown = false
  let position: { x: number; y: number } | null = null
  for (const line of commands) {
    const c = line.charAt(0)
    if (c === 'd' || c === 'h' || line.length === 0) continue
    if (line === 'p1') {
      penDown = true
      if (position) include(position.x, position.y)
    } else if (line === 'p0') {
      penDown = false
    } else {
      const space = line.indexOf(' ')
      const x = parseFloat(line.substring(0, space))
      const y = parseFloat(line.substring(space + 1))
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue
      if (penDown) {
        if (position) include(position.x, position.y)
        include(x, y)
      }
      position = { x, y }
    }
  }

  if (minX === Infinity) return null
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}
