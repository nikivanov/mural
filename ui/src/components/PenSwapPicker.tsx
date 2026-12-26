import type { PenSwapMode } from '../types'
import { PEN_SWAP_HOURS, PEN_SWAP_METERS, type PenSwapSettings } from '../penSwap'
import { Slider } from './Slider'

const MODES: { id: PenSwapMode; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'distance', label: 'Distance' },
  { id: 'time', label: 'Time' },
]

interface Props {
  value: PenSwapSettings
  onChange: (value: PenSwapSettings) => void
  /** What the settings mean for the drawing */
  summary: string
  disabled?: boolean
}

/** Chooses when Mural stops a drawing to have its pen swapped */
export function PenSwapPicker({ value, onChange, summary, disabled = false }: Props) {
  return (
    <div className={`space-y-3 ${disabled ? 'opacity-40 pointer-events-none' : ''}`}>
      <div className="space-y-1">
        <span className="text-xs sm:text-sm 2xl:text-base text-gray-400 uppercase tracking-wide">Pen swaps</span>
        <div
          role="radiogroup"
          aria-label="Pen swaps"
          className="flex rounded-xl border border-gray-700 bg-gray-800 p-1 gap-1"
        >
          {MODES.map(({ id, label }) => {
            const active = id === value.mode
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onChange({ ...value, mode: id })}
                className={`flex-1 rounded-lg py-2.5 text-sm transition-colors ${active ? 'bg-gray-950 text-white ring-1 ring-cyan-500' : 'text-gray-400 hover:text-gray-200'}`}
              >
                {label}
              </button>
            )
          })}
        </div>
      </div>
      {value.mode === 'distance' && (
        <Slider
          id="penSwapMeters"
          label="Swap every (m drawn)"
          min={PEN_SWAP_METERS.min}
          max={PEN_SWAP_METERS.max}
          step={PEN_SWAP_METERS.step}
          value={value.meters}
          onChange={(meters) => onChange({ ...value, meters })}
        />
      )}
      {value.mode === 'time' && (
        <Slider
          id="penSwapHours"
          label="Swap every (hours)"
          min={PEN_SWAP_HOURS.min}
          max={PEN_SWAP_HOURS.max}
          step={PEN_SWAP_HOURS.step}
          value={value.hours}
          onChange={(hours) => onChange({ ...value, hours })}
        />
      )}
      <p className="text-xs sm:text-sm text-gray-400">{summary}</p>
    </div>
  )
}
