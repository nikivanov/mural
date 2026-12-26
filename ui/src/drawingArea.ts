import type { BackendState, DrawingArea } from './types'

/** Default margins, mirrored from movement.h; the backend reports the real ones in BackendState. */
export const DEFAULT_SAFE_X_FRACTION = 0.2
export const DEFAULT_SAFE_Y_FRACTION = 0.25

export interface SafeArea {
  /** Distance from the left hanger to the safe area's left edge (mm) */
  left: number
  /** Distance from the hanger line to the safe area's top edge (mm) */
  top: number
  width: number
}

export function getSafeArea(
  topDistance: number,
  safeXFraction = DEFAULT_SAFE_X_FRACTION,
  safeYFraction = DEFAULT_SAFE_Y_FRACTION,
): SafeArea {
  const left = topDistance * safeXFraction
  return { left, top: topDistance * safeYFraction, width: topDistance - 2 * left }
}

/** A new area covers the entire safe area. */
export function defaultDrawingArea(topDistance: number): DrawingArea {
  return { topDistance, x: 0, y: 0, width: getSafeArea(topDistance).width, maxHeight: null }
}

/** The drawing area the backend is using, falling back to the whole safe area. */
export function getActiveArea(state: BackendState): DrawingArea {
  const topDistance = state.topDistance && state.topDistance > 0 ? state.topDistance : 0
  const safeWidth = state.safeWidth && state.safeWidth > 0 ? state.safeWidth : 1000
  return {
    topDistance,
    x: state.areaX ?? 0,
    y: state.areaY ?? 0,
    width: state.areaWidth && state.areaWidth > 0 ? state.areaWidth : safeWidth,
    maxHeight: state.areaMaxHeight && state.areaMaxHeight > 0 ? state.areaMaxHeight : null,
  }
}

/** Returns a user-facing problem with the area, or null if it's valid. */
export function validateArea(area: DrawingArea): string | null {
  if (!(area.topDistance > 0)) return 'Enter the distance between the hangers'
  const safe = getSafeArea(area.topDistance)
  if (!(area.x >= 0) || !(area.y >= 0)) return 'Offsets must not be negative'
  if (!(area.width > 0)) return 'Width must be greater than zero'
  if (area.x + area.width > safe.width + 0.5) {
    return `Offset + width must fit within the safe width of ${Math.round(safe.width)} mm`
  }
  if (area.maxHeight !== null && !(area.maxHeight > 0)) return 'Max height must be greater than zero'
  return null
}

/** Size (mm) of a drawing with the given height/width ratio: as wide as the area,
 *  scaled down if that would exceed the area's max height. */
export function fitDrawing(aspectHW: number, area: DrawingArea): { width: number; height: number } {
  let width = area.width
  if (area.maxHeight !== null && width * aspectHW > area.maxHeight) {
    width = area.maxHeight / aspectHW
  }
  return { width, height: width * aspectHW }
}

export interface Placement {
  offsetX: number
  areaWidth: number
  maxHeight: number | null
}

/** Centres a drawing of the given width inside the active area. */
export function getPlacement(state: BackendState, drawingWidth: number): Placement {
  const area = getActiveArea(state)
  return {
    offsetX: Math.max(0, (area.width - drawingWidth) / 2),
    areaWidth: area.width,
    maxHeight: area.maxHeight,
  }
}

/** Height (mm) of the final drawing once it's limited to the area's max height. */
export function getPlacedHeight(state: BackendState, drawingHeight: number): number {
  const { maxHeight } = getActiveArea(state)
  return maxHeight === null ? drawingHeight : Math.min(drawingHeight, maxHeight)
}

/** Home position in the drawing's own coordinates (start point for path optimization). */
export function getLocalHome(state: BackendState, placement: Placement): { homeX: number; homeY: number } {
  const area = getActiveArea(state)
  return {
    homeX: (state.homeX ?? 0) - area.x - placement.offsetX,
    homeY: (state.homeY ?? 0) - area.y,
  }
}

/** e.g. "600 × ∞ mm at (0, 0)" */
export function describeArea(area: DrawingArea): string {
  const r = (v: number) => Math.round(v)
  const h = area.maxHeight === null ? '∞' : r(area.maxHeight)
  return `${r(area.width)} × ${h} mm at (${r(area.x)}, ${r(area.y)})`
}
