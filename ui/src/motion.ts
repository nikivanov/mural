// How fast Mural moves, and how long a drawing takes with that. The firmware plans its moves by the
// same rules, see src/motion/pathplanner.cpp.

export interface MotionSettings {
  /** Highest speed with the pen down (mm/s) */
  drawSpeed: number
  /** Highest speed with the pen up (mm/s) */
  travelSpeed: number
  /** mm/s² */
  acceleration: number
  /** Speed Mural may keep through any change of direction (mm/s) */
  cornerSpeed: number
}

export const MOTION_RANGES: Record<keyof MotionSettings, { min: number; max: number; step: number; default: number }> = {
  drawSpeed: { min: 5, max: 40, step: 1, default: 25 },
  travelSpeed: { min: 5, max: 60, step: 1, default: 40 },
  acceleration: { min: 50, max: 1000, step: 50, default: 200 },
  cornerSpeed: { min: 1, max: 15, step: 0.5, default: 6.5 },
}

const STORAGE_KEY = 'muralMotion'

export function loadMotionSettings(): MotionSettings {
  let saved: Partial<MotionSettings> = {}
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {}
  } catch {}
  const load = (key: keyof MotionSettings) => {
    const { min, max, default: fallback } = MOTION_RANGES[key]
    const value = saved[key]
    return typeof value === 'number' && value >= min && value <= max ? value : fallback
  }
  return {
    drawSpeed: load('drawSpeed'),
    travelSpeed: load('travelSpeed'),
    acceleration: load('acceleration'),
    cornerSpeed: load('cornerSpeed'),
  }
}

export function saveMotionSettings(settings: MotionSettings) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
}

/** The moves of a drawing, in order */
export interface Moves {
  count: number
  /** mm */
  lengths: Float32Array
  /** Change of direction from the move before (radians), or -1 if Mural stands still in between */
  turns: Float32Array
  /** 1 if the pen is down */
  down: Uint8Array
}

/** PathPlanner::getJunctionSpeed */
function junctionSpeed(turn: number, shorter: number, { acceleration, cornerSpeed }: MotionSettings): number {
  if (turn < 1e-4) return Infinity
  const corner = cornerSpeed / Math.sin(turn / 2)
  const curve = Math.sqrt((acceleration * shorter) / turn)
  return Math.max(cornerSpeed, Math.min(corner, curve))
}

/** Seconds from the start until each move begins, and until the last one ends (count + 1 values) */
export function estimateTimes(moves: Moves, settings: MotionSettings): Float64Array {
  const { count, lengths, turns, down } = moves
  const a = settings.acceleration
  // The firmware never takes corners faster than it draws
  const limits = { ...settings, cornerSpeed: Math.min(settings.cornerSpeed, settings.drawSpeed) }
  const maxSpeed = (i: number) => (down[i] ? settings.drawSpeed : settings.travelSpeed)

  // Speed at the start of each move: limited by the turn into it, by braking for what follows...
  const speeds = new Float64Array(count + 1)
  for (let i = count - 1; i > 0; i--) {
    if (turns[i] < 0) continue
    speeds[i] = Math.min(
      junctionSpeed(turns[i], Math.min(lengths[i - 1], lengths[i]), limits),
      maxSpeed(i - 1),
      maxSpeed(i),
      Math.sqrt(speeds[i + 1] ** 2 + 2 * a * lengths[i]),
    )
  }

  const times = new Float64Array(count + 1)
  for (let i = 0; i < count; i++) {
    const length = lengths[i]
    const enter = speeds[i]
    // ...and by how much Mural can speed up until then
    const leave = (speeds[i + 1] = Math.min(speeds[i + 1], Math.sqrt(enter ** 2 + 2 * a * length)))
    const top = Math.min(maxSpeed(i), Math.sqrt(a * length + (enter ** 2 + leave ** 2) / 2))
    const ramps = (2 * top ** 2 - enter ** 2 - leave ** 2) / (2 * a)
    times[i + 1] = times[i] + (2 * top - enter - leave) / a + Math.max(0, length - ramps) / top
  }
  return times
}
