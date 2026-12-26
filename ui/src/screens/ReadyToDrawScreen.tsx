import { useState, useEffect, useMemo } from 'react'
import { run } from '../api'
import type { BackendState, ParkPosition } from '../types'
import { showAlert } from '../components/AlertModal'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { Slider } from '../components/Slider'
import { ParkPositionPicker, isParkPosition } from '../components/ParkPositionPicker'
import { PenSwapPicker } from '../components/PenSwapPicker'
import { MOTION_RANGES, loadMotionSettings, saveMotionSettings, type MotionSettings } from '../motion'
import { describePenSwaps, loadPenSwapSettings, measureCommands, savePenSwapSettings, toInterval } from '../penSwap'

const MOTION_LABELS: [keyof MotionSettings, string][] = [
  ['drawSpeed', 'Drawing speed (mm/s)'],
  ['travelSpeed', 'Travel speed, pen up (mm/s)'],
  ['acceleration', 'Acceleration (mm/s²)'],
  ['cornerSpeed', 'Corner speed (mm/s)'],
]

interface Props {
  /** The uploaded commands */
  commands: string
  /** The multicolor run's layer the uploaded commands draw */
  layer?: { id: string; label: string }
  onStarted: (state: BackendState) => void
  onBack: () => void
}

export function ReadyToDrawScreen({ commands, layer, onStarted, onBack }: Props) {
  const [busy, setBusy] = useState(false)
  const [motion, setMotion] = useState(loadMotionSettings)

  // Remembered, so every layer of a multicolor run parks in the same place
  const [park, setPark] = useState<ParkPosition>(() => {
    const saved = localStorage.getItem('muralPark')
    return isParkPosition(saved) ? saved : 'home'
  })

  const [penSwap, setPenSwap] = useState(loadPenSwapSettings)
  const length = useMemo(() => measureCommands(commands), [commands])
  const penSwapSummary = useMemo(
    () => describePenSwaps(penSwap, length, motion),
    [penSwap, length, motion],
  )

  useEffect(() => {
    savePenSwapSettings(penSwap)
  }, [penSwap])

  useEffect(() => {
    saveMotionSettings(motion)
  }, [motion])

  useEffect(() => {
    localStorage.setItem('muralPark', park)
  }, [park])

  async function handleBegin() {
    setBusy(true)
    try {
      onStarted(await run(motion, park, toInterval(penSwap), layer?.id))
    } catch (err) {
      setBusy(false)
      await showAlert(`Failed to start drawing: ${err instanceof Error ? err.message : err}`)
    }
  }

  return (
    <Card
      title="Ready to Draw"
      subtitle={
        layer
          ? `The ${layer.label.toLowerCase()} layer has been uploaded and verified. Make sure the ${layer.label.toLowerCase()} marker is in place.`
          : 'The drawing has been uploaded and verified. Make sure the pen is in place.'
      }
    >
      {MOTION_LABELS.map(([key, label]) => (
        <Slider
          key={key}
          id={key}
          label={label}
          min={MOTION_RANGES[key].min}
          max={MOTION_RANGES[key].max}
          step={MOTION_RANGES[key].step}
          value={motion[key]}
          onChange={(value) => setMotion((m) => ({ ...m, [key]: value }))}
          disabled={busy}
        />
      ))}
      <p className="text-xs sm:text-sm text-gray-500">
        Mural speeds up on long lines and slows down to the corner speed for sharp turns. Lower the corner speed or the
        acceleration if corners come out soft.
      </p>
      <PenSwapPicker value={penSwap} onChange={setPenSwap} summary={penSwapSummary} disabled={busy} />
      <ParkPositionPicker value={park} onChange={setPark} disabled={busy} forPenSwaps={penSwap.mode !== 'off'} />
      <Button onClick={handleBegin} disabled={busy}>
        {busy ? 'Starting…' : 'Begin Drawing'}
      </Button>
      <Button variant="secondary" onClick={onBack} disabled={busy}>
        Back
      </Button>
    </Card>
  )
}
