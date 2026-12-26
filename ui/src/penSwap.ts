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
  /** Traveled in all (mm) */
  total: number
  /** drawn and total at each command that ends with the pen up, except the last command */
  stops: { drawn: number; total: number }[]
}

export function measureCommands(commands: string): DrawingLength {
  let drawn = 0
  let total = 0
  let down = false
  let last: [number, number] | null = null
  const stops: DrawingLength['stops'] = []
  const lines = commands.split('\n')
  lines.forEach((line, i) => {
    // The header: total distance and height
    if (!line || line[0] === 'd' || line[0] === 'h') return
    if (line[0] === 'p') {
      down = line[1] === '1'
    } else {
      const [x, y] = line.split(' ').map(Number)
      if (last) {
        const distance = Math.hypot(x - last[0], y - last[1])
        total += distance
        if (down) drawn += distance
      }
      last = [x, y]
    }
    if (!down && i < lines.length - 1) stops.push({ drawn, total })
  })
  return { drawn, total, stops }
}

/** Motor steps per pulley turn: stepsPerRotation in the firmware */
const STEPS_PER_ROTATION = 1600
const DEFAULT_PULLEY_DIAMETER_MM = 10.14926

/** Roughly how fast the belts move at a speed setting (mm/s) */
function beltSpeed(stepsPerSecond: number, pulleyDiameter = DEFAULT_PULLEY_DIAMETER_MM): number {
  return (stepsPerSecond / STEPS_PER_ROTATION) * Math.PI * pulleyDiameter
}

/** How often Mural will stop, doing what Runner::updatePenSwap does in the firmware */
function countSwaps(stops: DrawingLength['stops'], unit: 'drawn' | 'total', everyMm: number): number {
  let count = 0
  let last = 0
  for (const stop of stops) {
    if (stop[unit] - last >= everyMm) {
      count++
      last = stop[unit]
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
  speed: number,
  pulleyDiameter?: number,
): string {
  if (settings.mode === 'off') return "Mural won't stop to have its pen swapped."
  const byTime = settings.mode === 'time'
  const mmPerMinute = beltSpeed(speed, pulleyDiameter) * 60
  const everyMm = byTime ? settings.hours * 60 * mmPerMinute : settings.meters * 1000
  const count = countSwaps(length.stops, byTime ? 'total' : 'drawn', everyMm)
  const size = byTime
    ? `takes about ${formatMinutes(length.total / mmPerMinute)} at this speed`
    : `draws ${(length.drawn / 1000).toFixed(1)} m`
  if (count === 0 && (byTime ? length.total : length.drawn) > everyMm) {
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
