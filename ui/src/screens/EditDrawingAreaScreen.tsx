import { useState } from 'react'
import { saveDrawingArea, setDrawingArea } from '../api'
import type { BackendState, DrawingArea } from '../types'
import { getSafeArea, validateArea } from '../drawingArea'
import { showErrorAlert } from '../components/AlertModal'
import { AreaDiagram, fmtMm } from '../components/AreaDiagram'
import { Card } from '../components/Card'
import { Button } from '../components/Button'

const NAME_MAX_LENGTH = 32

interface Props {
  /** Saved area to edit; omit to create a new one */
  initialArea?: DrawingArea
  onDone: (state: BackendState) => void
  /** Called after saving without using the area */
  onSaved: () => void
  /** Leaves without saving */
  onBack: () => void
  /** Asked before the area is used; return false to keep the current one */
  beforeUse?: (area: DrawingArea) => Promise<boolean>
}

const inputClass =
  'w-full bg-gray-800 border border-gray-700 text-white rounded-xl px-4 py-3 focus:outline-none focus:ring-2 focus:ring-cyan-500 placeholder:text-gray-600'

function Field({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <label className="text-xs sm:text-sm text-gray-400 uppercase tracking-wide">{label}</label>
      {children}
      {hint && <p className="text-xs text-gray-500 min-h-[1rem]">{hint}</p>}
    </div>
  )
}

/** max: width runs to the safe area's right edge. center: equal margins on both sides.
 *  manual: the width the user typed. */
type WidthMode = 'max' | 'center' | 'manual'

function widthFor(mode: WidthMode, safeWidth: number, x: number, typed: number): number {
  const offset = x >= 0 ? x : 0
  if (mode === 'max') return safeWidth - offset
  if (mode === 'center') return safeWidth - 2 * offset
  return typed
}

const toText = (v: number) => String(Math.round(v * 10) / 10)
const parse = (s: string) => (s.trim() === '' ? NaN : Number(s))

export function EditDrawingAreaScreen({ initialArea, onDone, onSaved, onBack, beforeUse }: Props) {
  const [name, setName] = useState(initialArea?.name ?? '')
  const [topDistance, setTopDistance] = useState(initialArea ? toText(initialArea.topDistance) : '')
  const [x, setX] = useState(initialArea ? toText(initialArea.x) : '0')
  const [y, setY] = useState(initialArea ? toText(initialArea.y) : '0')
  const [width, setWidth] = useState(initialArea ? toText(initialArea.width) : '')
  const [maxHeight, setMaxHeight] = useState(initialArea?.maxHeight != null ? toText(initialArea.maxHeight) : '')
  // Outside manual mode the width follows the hanger distance and X offset, so a new
  // area covers the entire safe area by default.
  const [widthMode, setWidthMode] = useState<WidthMode>(() => {
    if (!initialArea) return 'max'
    const { width: safeWidth } = getSafeArea(initialArea.topDistance)
    const { x, width } = initialArea
    if (Math.abs(widthFor('max', safeWidth, x, width) - width) < 0.5) return 'max'
    if (Math.abs(widthFor('center', safeWidth, x, width) - width) < 0.5) return 'center'
    return 'manual'
  })
  const [busy, setBusy] = useState(false)

  const D = parse(topDistance)
  const safe = D > 0 ? getSafeArea(D) : null
  const xMm = parse(x)
  const widthMm = widthMode === 'manual' ? parse(width) : safe ? widthFor(widthMode, safe.width, xMm, NaN) : NaN
  const area: DrawingArea = {
    topDistance: D,
    x: xMm,
    y: parse(y),
    width: widthMm,
    maxHeight: maxHeight.trim() === '' ? null : parse(maxHeight),
  }
  const error = validateArea(area)
  const trimmedName = name.trim()

  async function handleUse() {
    if (error) return
    if (beforeUse && !(await beforeUse(area))) return
    setBusy(true)
    try {
      onDone(await setDrawingArea(area, trimmedName || undefined, initialArea?.name))
    } catch (err) {
      setBusy(false)
      await showErrorAlert(`Failed to set drawing area: ${err}`)
    }
  }

  async function handleSave() {
    if (error || !trimmedName) return
    setBusy(true)
    try {
      await saveDrawingArea(area, trimmedName, initialArea?.name)
      onSaved()
    } catch (err) {
      setBusy(false)
      await showErrorAlert(`Failed to save drawing area: ${err}`)
    }
  }

  return (
    <Card title={initialArea ? 'Edit Drawing Area' : 'New Drawing Area'}>
      <div className="relative w-full aspect-[4/3] max-h-72 lg:max-h-96 overflow-hidden rounded-lg border border-gray-700 bg-gray-900">
        {safe && !error ? (
          <AreaDiagram area={area} />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-gray-500">
            {safe ? error : 'Enter the distance between the hangers to see the drawing area'}
          </div>
        )}
      </div>

      <Field
        label="Distance between hangers (mm)"
        hint={safe ? `Safe area: ${fmtMm(safe.width)} wide, starting ${fmtMm(safe.top)} below the hangers` : 'Between the two nails Mural hangs from'}
      >
        <input
          type="number"
          inputMode="decimal"
          value={topDistance}
          onChange={(e) => setTopDistance(e.target.value)}
          placeholder="e.g. 1500"
          className={inputClass}
        />
      </Field>

      <div className="grid grid-cols-2 gap-4">
        <Field label="X offset (mm)" hint="From the safe area's left edge">
          <input type="number" inputMode="decimal" min={0} value={x} onChange={(e) => setX(e.target.value)} className={inputClass} />
        </Field>
        <Field label="Y offset (mm)" hint="From the safe area's top edge">
          <input type="number" inputMode="decimal" min={0} value={y} onChange={(e) => setY(e.target.value)} className={inputClass} />
        </Field>
        <Field
          label="Width (mm)"
          hint={
            <span className="flex gap-3">
              {(['max', 'center'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setWidthMode(mode)}
                  className={widthMode === mode ? 'text-cyan-300 font-semibold' : 'text-cyan-500 hover:text-cyan-300'}
                  title={mode === 'max' ? 'Run to the right edge of the safe area' : 'Same margin on both sides (X offset)'}
                >
                  {mode === 'max' ? 'Max' : 'Center'}
                </button>
              ))}
            </span>
          }
        >
          <input
            type="number"
            inputMode="decimal"
            min={0}
            value={widthMode !== 'manual' ? (Number.isFinite(widthMm) ? toText(widthMm) : '') : width}
            onChange={(e) => {
              setWidthMode('manual')
              setWidth(e.target.value)
            }}
            className={inputClass}
          />
        </Field>
        <Field label="Max height (mm)" hint="Blank: the drawing decides">
          <input
            type="number"
            inputMode="decimal"
            min={0}
            value={maxHeight}
            onChange={(e) => setMaxHeight(e.target.value)}
            placeholder="No limit"
            className={inputClass}
          />
        </Field>
      </div>

      <Field label="Name (optional)" hint={trimmedName ? 'Will be saved to the SD card, replacing any area with this name' : 'Name the area to save it for next time'}>
        <input
          type="text"
          value={name}
          maxLength={NAME_MAX_LENGTH}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Living room"
          className={inputClass}
        />
      </Field>

      <Button onClick={handleUse} disabled={busy || !!error}>
        {trimmedName ? 'Save & use' : 'Use without saving'}
      </Button>
      {trimmedName && (
        <Button variant="secondary" onClick={handleSave} disabled={busy || !!error}>
          Save
        </Button>
      )}
      <Button variant="secondary" onClick={onBack} disabled={busy}>
        Back
      </Button>
    </Card>
  )
}
