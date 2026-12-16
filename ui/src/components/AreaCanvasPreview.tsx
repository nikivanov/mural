import type { BackendState } from '../types'
import { getActiveArea, getPlacement } from '../drawingArea'

interface Props {
  state: BackendState
  /** Transformed preview of the drawing, drawingWidth × drawingHeight mm */
  src: string
  drawingWidth: number
  drawingHeight: number
  alt: string
}

/**
 * Shows the drawing where it will land in the drawing area: centred horizontally when
 * it's narrower than the area, and cut off at the area's max height.
 */
export function AreaCanvasPreview({ state, src, drawingWidth, drawingHeight, alt }: Props) {
  const area = getActiveArea(state)
  const { offsetX } = getPlacement(state, drawingWidth)
  const canvasHeight = area.maxHeight ?? drawingHeight
  const ratio = area.width / canvasHeight
  const clipped = area.maxHeight !== null && drawingHeight > area.maxHeight + 0.5

  return (
    <div className="space-y-1 [--preview-h:14rem] sm:[--preview-h:18rem] lg:[--preview-h:24rem] 2xl:[--preview-h:60vh]">
      {/* Contain-fit: full width unless that would exceed the max preview height */}
      <div
        className="relative mx-auto overflow-hidden rounded-lg border-2 border-cyan-500/80 bg-white"
        style={{ aspectRatio: `${area.width} / ${canvasHeight}`, width: `min(100%, calc(var(--preview-h) * ${ratio}))` }}
      >
        <img
          src={src}
          alt={alt}
          className="absolute max-w-none"
          style={{
            left: `${(offsetX / area.width) * 100}%`,
            top: 0,
            width: `${(drawingWidth / area.width) * 100}%`,
            height: `${(drawingHeight / canvasHeight) * 100}%`,
          }}
        />
      </div>
      <p className="text-center text-xs text-gray-400">
        Drawing area {Math.round(area.width)} × {area.maxHeight === null ? Math.round(drawingHeight) : Math.round(area.maxHeight)} mm
        {clipped && <span className="text-yellow-400"> · cut off at max height</span>}
      </p>
    </div>
  )
}
