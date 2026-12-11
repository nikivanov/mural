import type { ReactNode } from 'react'
import type { DrawingArea } from '../types'
import { getSafeArea } from '../drawingArea'

const hatchStyle: React.CSSProperties = {
  backgroundColor: '#111',
  backgroundImage: [
    'repeating-linear-gradient(45deg, rgba(255,255,255,0.05) 0, rgba(255,255,255,0.05) 1px, transparent 0, transparent 50%)',
    'repeating-linear-gradient(-45deg, rgba(255,255,255,0.05) 0, rgba(255,255,255,0.05) 1px, transparent 0, transparent 50%)',
  ].join(', '),
  backgroundSize: '8px 8px',
}

export const fmtMm = (v: number) => `${Math.round(v)} mm`

const dimLineClass = 'absolute border-dashed border-gray-500/60 pointer-events-none z-10'

function DimLabel({ left, top, centerY = true, className = '', children }: {
  left: string
  top: string
  centerY?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <span
      className={`absolute -translate-x-1/2 ${centerY ? '-translate-y-1/2' : ''} text-[10px] leading-none px-1 py-0.5 rounded bg-gray-900/80 text-gray-300 whitespace-nowrap tabular-nums pointer-events-none z-20 ${className}`}
      style={{ left, top }}
    >
      {children}
    </span>
  )
}

interface Props {
  area: DrawingArea
  safeXFraction?: number
  safeYFraction?: number
  /** Height (mm) of the drawing shown inside the area, if any */
  contentHeight?: number
  /** The drawing, stretched over the area's width × contentHeight */
  children?: ReactNode
  onClick?: () => void
  className?: string
}

/**
 * Scale drawing of the wall: hangers, the safe area (dashed) and the drawing area (cyan),
 * with an optional drawing inside it. Fills its parent, which must be positioned and sized.
 * Edges without a limit fade out at the bottom.
 */
export function AreaDiagram({ area, safeXFraction, safeYFraction, contentHeight, children, onClick, className = '' }: Props) {
  const D = area.topDistance
  const safe = getSafeArea(D, safeXFraction, safeYFraction)

  // Vertical extent: down to the bottom of the area (or the drawing, or a nominal height
  // when nothing limits it), plus some room to show that unlimited edges continue.
  const shownAreaH = area.maxHeight ?? contentHeight ?? safe.width * 0.6
  const tail = area.maxHeight === null ? D * 0.12 : D * 0.06
  const totalH = safe.top + area.y + shownAreaH + tail

  const pctX = (mm: number) => (mm / D) * 100
  const pctY = (mm: number) => (mm / totalH) * 100

  const areaLeft = pctX(safe.left + area.x)
  const areaTop = pctY(safe.top + area.y)
  const areaWidth = pctX(area.width)
  const areaBottomMm = area.maxHeight !== null ? safe.top + area.y + area.maxHeight : totalH
  const areaHeight = pctY(areaBottomMm) - areaTop
  const areaMidY = areaTop + pctY(shownAreaH) / 2
  const safeLeft = pctX(safe.left)
  const safeTop = pctY(safe.top)
  const rightGapX = areaLeft + areaWidth + (100 - areaLeft - areaWidth) / 2

  return (
    <div
      className={`absolute inset-0 flex items-center justify-center ${className}`}
      style={{ ...hatchStyle, containerType: 'size' }}
      onClick={onClick}
    >
      <div
        className="relative"
        style={{ aspectRatio: `${D} / ${totalH}`, width: `min(100cqw, calc(100cqh * ${D / totalH}))` }}
      >
        {/* Safe area: no bottom edge, it continues down the wall */}
        <div
          className="absolute border border-b-0 border-dashed border-gray-600 pointer-events-none"
          style={{ left: `${safeLeft}%`, top: `${safeTop}%`, width: `${pctX(safe.width)}%`, bottom: 0 }}
        />
        {/* Drawing area */}
        <div
          className={`absolute border-2 border-cyan-500/80 bg-cyan-500/5 pointer-events-none z-10 ${area.maxHeight === null ? 'border-b-0' : ''}`}
          style={{ left: `${areaLeft}%`, top: `${areaTop}%`, width: `${areaWidth}%`, height: `${areaHeight}%` }}
        />
        {/* Drawing */}
        {children && contentHeight !== undefined && (
          <div
            className="absolute"
            style={{ left: `${areaLeft}%`, top: `${areaTop}%`, width: `${areaWidth}%`, height: `${pctY(contentHeight)}%` }}
          >
            {children}
          </div>
        )}
        {/* Fade out whatever continues past the bottom */}
        <div
          className="absolute left-0 right-0 bottom-0 pointer-events-none z-10"
          style={{ height: `${pctY(tail)}%`, background: 'linear-gradient(to bottom, transparent, #111)' }}
        />
        {/* Hangers */}
        <div className="absolute w-2.5 h-2.5 rounded-full bg-gray-500 -translate-x-1/2 -translate-y-1/2" style={{ left: '0%', top: '0%' }} />
        <div className="absolute w-2.5 h-2.5 rounded-full bg-gray-500 translate-x-1/2 -translate-y-1/2" style={{ right: '0%', top: '0%' }} />

        {/* Dimensions */}
        <div className={`${dimLineClass} border-t`} style={{ left: 0, right: 0, top: 0 }} />
        <DimLabel left="50%" top="2px" centerY={false}>{fmtMm(D)}</DimLabel>
        {/* Hanger line to the top of the drawing area */}
        <div className={`${dimLineClass} border-l`} style={{ left: `${safeLeft / 2}%`, top: 0, height: `${areaTop}%` }} />
        <DimLabel left={`min(${safeLeft / 2}%, calc(50% - 60px))`} top={`max(${areaTop / 2}%, 8px)`}>
          {fmtMm(safe.top + area.y)}
        </DimLabel>
        {/* Left hanger to the left edge of the drawing area */}
        <div className={`${dimLineClass} border-t`} style={{ left: 0, width: `${areaLeft}%`, top: `${areaMidY}%` }} />
        <DimLabel left={`${areaLeft / 2}%`} top={`${areaMidY}%`}>{fmtMm(safe.left + area.x)}</DimLabel>
        {/* Area width, just above the area */}
        <DimLabel left={`${areaLeft + areaWidth / 2}%`} top={`max(calc(${areaTop}% - 9px), 25px)`} className="text-cyan-300">
          {fmtMm(area.width)}
        </DimLabel>
        {/* Area / drawing height, to the right */}
        <div className={`${dimLineClass} border-l`} style={{ left: `${rightGapX}%`, top: `${areaTop}%`, height: `${pctY(shownAreaH)}%` }} />
        <DimLabel left={`${rightGapX}%`} top={`${areaMidY}%`} className={area.maxHeight !== null ? 'text-cyan-300' : ''}>
          {area.maxHeight !== null ? fmtMm(area.maxHeight) : contentHeight !== undefined ? fmtMm(contentHeight) : 'no limit'}
        </DimLabel>
      </div>
    </div>
  )
}
