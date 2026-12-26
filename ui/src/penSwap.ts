import { estimateTimes, type MotionSettings, type Moves } from './motion'
import type { PenSwapInterval, PenSwapMode, PenSwapState } from './types'

// Pen swaps in the middle of a drawing: Mural stops after so many meters or hours, parks and waits
// for its pen to be swapped. The settings are remembered, so every layer of a multicolor run uses them.

export interface PenSwapSettings {
  mode: PenSwapMode
  meters: number
  hours: number
}

export const PEN_SWAP_METERS = { min: 100, max: 1000, step: 50, default: 500 }
export const PEN_SWAP_HOURS = { min: 1, max: 10, step: 0.5, default: 5 }

const STORAGE_KEY = 'muralPenSwap'

function inRange(value: unknown, range: { min: number; max: number; default: number }): number {
  return typeof value === 'number' && value >= range.min && value <= range.max ? value : range.default
}

export function loadPenSwapSettings(): PenSwapSettings {
  let saved: Partial<PenSwapSettings> = {}
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {}
  } catch {}
  return {
    mode: saved.mode === 'distance' || saved.mode === 'time' ? saved.mode : 'off',
    meters: inRange(saved.meters, PEN_SWAP_METERS),
    hours: inRange(saved.hours, PEN_SWAP_HOURS),
  }
}

export function savePenSwapSettings(settings: PenSwapSettings) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
}

export function toInterval({ mode, meters, hours }: PenSwapSettings): PenSwapInterval {
  return { mode, every: mode === 'time' ? hours * 60 : mode === 'distance' ? meters : 0 }
}

/** What a drawing's commands take, and where Mural can stop to swap the pen */
export interface DrawingLength {
  /** Drawn with the pen down (mm) */
  drawn: number
  moves: Moves
  /** What was drawn (mm) and how many moves were made by each command that ends with the pen up,
   *  except the last command */
  stops: { drawn: number; moves: number }[]
}

export function measureCommands(commands: string): DrawingLength {
  const lines = commands.split('\n')
  const moves: Moves = {
    count: 0,
    lengths: new Float32Array(lines.length),
    turns: new Float32Array(lines.length),
    down: new Uint8Array(lines.length),
  }
  let drawn = 0
  let down = false
  let last: [number, number] | null = null
  /** Of the move before, unless Mural stopped after it */
  let direction: [number, number] | null = null
  const stops: DrawingLength['stops'] = []
  lines.forEach((line, i) => {
    // The header: total distance and height
    if (!line || line[0] === 'd' || line[0] === 'h') return
    if (line[0] === 'p') {
      down = line[1] === '1'
      direction = null
    } else {
      const [x, y] = line.split(' ').map(Number)
      const dx = last ? x - last[0] : 0
      const dy = last ? y - last[1] : 0
      const distance = Math.hypot(dx, dy)
      if (distance > 0) {
        const n = moves.count++
        moves.lengths[n] = distance
        moves.turns[n] = direction
          ? Math.abs(Math.atan2(direction[0] * dy - direction[1] * dx, direction[0] * dx + direction[1] * dy))
          : -1
        moves.down[n] = down ? 1 : 0
        direction = [dx, dy]
        if (down) drawn += distance
      }
      last = [x, y]
    }
    if (!down && i < lines.length - 1) stops.push({ drawn, moves: moves.count })
  })
  return { drawn, moves, stops }
}

/** How often Mural will stop, doing what Runner::updatePenSwap does in the firmware.
 *  positions: how far the drawing is at each stop, in the unit of every */
function countSwaps(positions: number[], every: number): number {
  let count = 0
  let last = 0
  for (const position of positions) {
    if (position - last >= every) {
      count++
      last = position
    }
  }
  return count
}

function formatMinutes(minutes: number): string {
  const rounded = Math.max(1, Math.round(minutes))
  const h = Math.floor(rounded / 60)
  const m = rounded % 60
  return [h ? `${h} h` : '', m || !h ? `${m} min` : ''].filter(Boolean).join(' ')
}

/** e.g. "This drawing draws 1240.5 m: 2 swaps." */
export function describePenSwaps(
  settings: PenSwapSettings,
  length: DrawingLength,
  motion: MotionSettings,
): string {
  if (settings.mode === 'off') return "Mural won't stop to have its pen swapped."
  const byTime = settings.mode === 'time'
  const times = byTime ? estimateTimes(length.moves, motion) : null
  const every = times ? settings.hours * 3600 : settings.meters * 1000
  const whole = times ? times[length.moves.count] : length.drawn
  const count = countSwaps(length.stops.map((s) => (times ? times[s.moves] : s.drawn)), every)
  const size = times ? `takes about ${formatMinutes(whole / 60)} at these speeds` : `draws ${(whole / 1000).toFixed(1)} m`
  if (count === 0 && whole > every) {
    return `This drawing ${size}, but the pen is never lifted once a swap is due, so Mural won't stop by itself. You can still swap the pen while it draws.`
  }
  if (count === 0) return `This drawing ${size}: no swaps.`
  const swaps = count === 1 ? '1 swap' : `${count} swaps`
  return `This drawing ${size}: ${byTime ? 'about ' : ''}${swaps}. Mural finishes the line it's drawing before each one.`
}

/** e.g. "in 120.5 m"; null if Mural won't stop by itself */
export function describeNextSwap({ mode, every, elapsed }: PenSwapState): string | null {
  if (mode === 'off') return null
  const left = Math.max(0, every - elapsed)
  return `in ${mode === 'distance' ? `${left.toFixed(1)} m` : formatMinutes(left)}`
}
