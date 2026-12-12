import { useState, useEffect } from 'react'
import { run } from '../api'
import type { BackendState } from '../types'
import { showAlert } from '../components/AlertModal'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { Slider } from '../components/Slider'

interface Props {
  onStarted: (state: BackendState) => void
  onBack: () => void
}

export function ReadyToDrawScreen({ onStarted, onBack }: Props) {
  const [busy, setBusy] = useState(false)
  const [speed, setSpeed] = useState<number>(() =>
    parseInt(localStorage.getItem('muralSpeed') ?? '650', 10)
  )

  useEffect(() => {
    localStorage.setItem('muralSpeed', String(speed))
  }, [speed])

  async function handleBegin() {
    setBusy(true)
    try {
      onStarted(await run(speed))
    } catch (err) {
      setBusy(false)
      await showAlert(`Failed to start drawing: ${err instanceof Error ? err.message : err}`)
    }
  }

  return (
    <Card
      title="Ready to Draw"
      subtitle="The drawing has been uploaded and verified. Make sure the pen is in place."
    >
      <Slider label="Speed (steps/s)" min={300} max={2000} step={50} value={speed} onChange={setSpeed} />
      <p style={{ color: 'yellow', margin: '4px 0 8px', fontSize: '0.85em' }}>
        ⚠ Speed control is experimental. Use 650 for best results.
      </p>
      <Button onClick={handleBegin} disabled={busy}>
        {busy ? 'Starting…' : 'Begin Drawing'}
      </Button>
      <Button variant="secondary" onClick={onBack} disabled={busy}>
        Back
      </Button>
    </Card>
  )
}
