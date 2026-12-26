import type { ParkPosition } from '../types'

// Unicode arrows render as emoji on some systems (the diagonals especially), so the icons are
// SVG: one arrow rotated per direction, and a house for home. rotate is clockwise from up.
const POSITIONS: { id: ParkPosition; rotate: number | null; label: string }[] = [
  { id: 'topLeft', rotate: -45, label: 'Top left' },
  { id: 'topCenter', rotate: 0, label: 'Top center' },
  { id: 'topRight', rotate: 45, label: 'Top right' },
  { id: 'middleLeft', rotate: -90, label: 'Middle left' },
  { id: 'home', rotate: null, label: 'Home' },
  { id: 'middleRight', rotate: 90, label: 'Middle right' },
  { id: 'bottomLeft', rotate: -135, label: 'Bottom left' },
  { id: 'bottomCenter', rotate: 180, label: 'Bottom center' },
  { id: 'bottomRight', rotate: 135, label: 'Bottom right' },
]

function Icon({ rotate }: { rotate: number | null }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="w-4 h-4 sm:w-5 sm:h-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.25}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={rotate === null ? undefined : { transform: `rotate(${rotate}deg)` }}
    >
      {rotate === null ? (
        <path d="M4 11 12 4l8 7M6.5 9.5V20h11V9.5" />
      ) : (
        <path d="M12 20V4M5.5 10.5 12 4l6.5 6.5" />
      )}
    </svg>
  )
}

export function isParkPosition(value: string | null): value is ParkPosition {
  return POSITIONS.some((p) => p.id === value)
}

interface Props {
  value: ParkPosition
  onChange: (value: ParkPosition) => void
  disabled?: boolean
  /** Mural also parks there for pen swaps */
  forPenSwaps?: boolean
}

/** 3×3 pad choosing where Mural parks once the drawing is done, and for pen swaps */
export function ParkPositionPicker({ value, onChange, disabled = false, forPenSwaps = false }: Props) {
  const selected = POSITIONS.find((p) => p.id === value)!
  return (
    <div className={`space-y-1 ${disabled ? 'opacity-40 pointer-events-none' : ''}`}>
      <div className="flex justify-between items-center">
        <span className="text-xs sm:text-sm 2xl:text-base text-gray-400 uppercase tracking-wide">
          {forPenSwaps ? 'Park position' : 'Park when done'}
        </span>
        <span className="text-xs sm:text-sm 2xl:text-base text-gray-300">
          {value === 'home' ? 'Home' : `${selected.label} of the area`}
        </span>
      </div>
      <div
        role="radiogroup"
        aria-label={forPenSwaps ? 'Park position' : 'Park position when done'}
        className="mx-auto grid grid-cols-3 gap-1 w-28 sm:w-32 lg:w-36 p-1 rounded-xl bg-gray-800 shadow-lg shadow-black/40"
      >
        {POSITIONS.map((p) => {
          const checked = p.id === value
          return (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={p.label}
              title={p.label}
              onClick={() => onChange(p.id)}
              className={`aspect-square rounded-lg flex items-center justify-center select-none transition-colors ${
                checked
                  ? 'bg-cyan-600 text-white'
                  : 'bg-gray-700 text-gray-300 hover:bg-gray-600 active:bg-gray-900'
              }`}
            >
              <Icon rotate={p.rotate} />
            </button>
          )
        })}
      </div>
      {forPenSwaps && (
        <p className="pt-1 text-xs sm:text-sm text-gray-400">
          Mural parks here for every pen swap and when the drawing is done. Testing the new pen leaves a dot here, so a
          corner is usually best.
        </p>
      )}
    </div>
  )
}
