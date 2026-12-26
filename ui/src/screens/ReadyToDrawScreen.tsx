import { useState, useEffect, useMemo } from 'react'
import { run } from '../api'
import type { BackendState, ParkPosition } from '../types'
import { showAlert } from '../components/AlertModal'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { Slider } from '../components/Slider'
import { ParkPositionPicker, isParkPosition } from '../components/ParkPositionPicker'
import { PenSwapPicker } from '../components/PenSwapPicker'
import { describePenSwaps, loadPenSwapSettings, measureCommands, savePenSwapSettings, toInterval } from '../penSwap'

interface Props {
  state: BackendState
  /** The uploaded commands */
  commands: string
  /** The multicolor run's layer the uploaded commands draw */
  layer?: { id: string; label: string }
  onStarted: (state: BackendState) => void
  onBack: () => void
}

export function ReadyToDrawScreen({ state, commands, layer, onStarted, onBack }: Props) {
  const [busy, setBusy] = useState(false)
  const [speed, setSpeed] = useState<number>(() =>
    parseInt(localStorage.getItem('muralSpeed') ?? '650', 10)
  )

  // Remembered, so every layer of a multicolor run parks in the same place
  const [park, setPark] = useState<ParkPosition>(() => {
    const saved = localStorage.getItem('muralPark')
    return isParkPosition(saved) ? saved : 'home'
  })

  const [penSwap, setPenSwap] = useState(loadPenSwapSettings)
  const length = useMemo(() => measureCommands(commands), [commands])
  const penSwapSummary = useMemo(
    () => describePenSwaps(penSwap, length, speed, state.pulleyDiameter),
    [penSwap, length, speed, state.pulleyDiameter],
  )

  useEffect(() => {
    savePenSwapSettings(penSwap)
  }, [penSwap])

  useEffect(() => {
    localStorage.setItem('muralSpeed', String(speed))
  }, [speed])

  useEffect(() => {
    localStorage.setItem('muralPark', park)
  }, [park])

  async function handleBegin() {
    setBusy(true)
    try {
      onStarted(await run(speed, park, toInterval(penSwap), layer?.id))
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
      <Slider label="Speed (steps/s)" min={300} max={2000} step={50} value={speed} onChange={setSpeed} />
      <p style={{ color: 'yellow', margin: '4px 0 8px', fontSize: '0.85em' }}>
        ⚠ Speed control is experimental. Use 650 for best results.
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
