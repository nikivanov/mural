import type { AcceptedDrawing, DrawingArea, Rect } from '../types'

interface Props {
  area: DrawingArea
  drawing: AcceptedDrawing | null
  /** Last marked rectangle, in drawing-area coordinates */
  marked: Rect | null
  markArmMm: number
  /** Shown in the middle when there's no drawing */
  emptyText: string
}

/**
 * The drawing area as a white sheet: the accepted drawing, the extent of its strokes (dashed)
 * and the corners Mural marked last (orange), so a new placement can be lined up with marks
 * already on the wall.
 */
export function WorkspacePreview({ area, drawing, marked, markArmMm, emptyText }: Props) {
  const W = area.width
  const markedBottom = marked ? marked.y + marked.height : 0
  const H = area.maxHeight ?? Math.max(drawing?.height ?? 0, markedBottom, W * 0.6)
  const ratio = W / H
  // Marks are only a few mm long; draw them big enough to see on a phone
  const arm = Math.max(markArmMm, Math.min(W, H) * 0.04)
  const bounds = drawing?.bounds ?? null

  function cornerPath(r: Rect): string {
    const ax = Math.min(arm, r.width / 2)
    const ay = Math.min(arm, r.height / 2)
    const l = r.x
    const t = r.y
    const ri = r.x + r.width
    const b = r.y + r.height
    return [
      `M ${l} ${t + ay} L ${l} ${t} L ${l + ax} ${t}`,
      `M ${ri - ax} ${t} L ${ri} ${t} L ${ri} ${t + ay}`,
      `M ${ri} ${b - ay} L ${ri} ${b} L ${ri - ax} ${b}`,
      `M ${l + ax} ${b} L ${l} ${b} L ${l} ${b - ay}`,
    ].join(' ')
  }

  return (
    <div className="space-y-2 [--preview-h:14rem] sm:[--preview-h:18rem] lg:[--preview-h:24rem] 2xl:[--preview-h:60vh]">
      <div
        className={`relative mx-auto overflow-hidden rounded-lg border-2 border-cyan-500/80 bg-white`}
        style={{
          aspectRatio: `${W} / ${H}`,
          width: `min(100%, calc(var(--preview-h) * ${ratio}))`,
          borderBottomStyle: area.maxHeight === null ? 'dashed' : 'solid',
        }}
      >
        {drawing ? (
          <img
            src={drawing.previewUrl}
            alt="Drawing preview"
            className="absolute max-w-none"
            style={{ left: 0, top: 0, width: `${(drawing.width / W) * 100}%`, height: `${(drawing.height / H) * 100}%` }}
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-gray-400">
            {emptyText}
          </div>
        )}
        <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
          {bounds && (
            <rect
              x={bounds.x}
              y={bounds.y}
              width={bounds.width}
              height={bounds.height}
              fill="none"
              stroke="#06b6d4"
              strokeWidth={1.5}
              strokeDasharray="6 4"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {marked && (
            <>
              <rect
                x={marked.x}
                y={marked.y}
                width={marked.width}
                height={marked.height}
                fill="none"
                stroke="#f97316"
                strokeOpacity={0.35}
                strokeWidth={1}
                strokeDasharray="2 3"
                vectorEffect="non-scaling-stroke"
              />
              <path d={cornerPath(marked)} fill="none" stroke="#f97316" strokeWidth={3} vectorEffect="non-scaling-stroke" />
            </>
          )}
        </svg>
      </div>
      {(bounds || marked) && (
        <div className="flex justify-center gap-4 text-xs text-gray-400">
          {bounds && (
            <span className="flex items-center gap-1.5">
              <span className="inline-block w-4 border-t-2 border-dashed border-cyan-500" />
              Drawing {Math.round(bounds.width)} × {Math.round(bounds.height)} mm
            </span>
          )}
          {marked && (
            <span className="flex items-center gap-1.5">
              <span className="inline-block w-4 border-t-2 border-orange-500" />
              Marked on the wall
            </span>
          )}
        </div>
      )}
    </div>
  )
}
