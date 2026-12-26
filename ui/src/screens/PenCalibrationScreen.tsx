import { useState } from 'react'
import { setPenDistance } from '../api'
import type { BackendState } from '../types'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { PenPositionControls } from '../components/PenPositionControls'
import { SetupSteps } from '../components/SetupSteps'
import { toServoAngle } from '../penPosition'

interface Props {
  /** Only the pen is being recalibrated, the bot was already homed */
  penOnly?: boolean
  onDone: (state: BackendState) => void
  onCancelled: (state: BackendState) => void
}

export function PenCalibrationScreen({ penOnly = false, onDone, onCancelled }: Props) {
  const [position, setPosition] = useState(0)
  const [busy, setBusy] = useState(false)
  const [moving, setMoving] = useState(false)

  async function handleConfirm() {
    setBusy(true)
    const state = await setPenDistance(toServoAngle(position))
    onDone(state)
  }

  return (
    <Card
      title="Pen Calibration"
      subtitle="Insert the pen so it's close to, but not touching the wall and secure it with a bolt. Then, adjust the pen position so the pen is touching the wall."
    >
      <SetupSteps step={2} penOnly={penOnly} canCancel={!busy && !moving} onCancelled={onCancelled} />
      <PenPositionControls value={position} onChange={setPosition} moving={moving} onMoving={setMoving} />

      <Button onClick={handleConfirm} disabled={busy}>
        {busy ? 'Saving…' : 'Pen is touching the wall'}
      </Button>
    </Card>
  )
}
