import { useState, useEffect, useRef } from 'react'
import { setServo, setPenDistance, raiseBot, lowerBot } from '../api'
import type { BackendState } from '../types'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { Slider } from '../components/Slider'
import { SetupSteps } from '../components/SetupSteps'
import { PEN_POSITION_MAX, clampPenPosition, toServoAngle } from '../penPosition'

interface Props {
  /** Only the pen is being recalibrated, the bot was already homed */
  penOnly?: boolean
  onDone: (state: BackendState) => void
  onCancelled: (state: BackendState) => void
}

const STEPS = [-5, -1, 1, 5]

export function PenCalibrationScreen({ penOnly = false, onDone, onCancelled }: Props) {
  const [sliderVal, setSliderVal] = useState(0)
  const [busy, setBusy] = useState(false)
  const [moving, setMoving] = useState(false)
  const throttleRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastCallRef = useRef(0)

  // Park servo at max angle on mount
  useEffect(() => {
    setServo(70)
  }, [])

  function handleSliderChange(val: number) {
    setSliderVal(val)
    // Drop any pending call so it can't overwrite this newer value
    if (throttleRef.current) clearTimeout(throttleRef.current)
    // Throttle to ~250ms
    const now = Date.now()
    if (now - lastCallRef.current >= 250) {
      lastCallRef.current = now
      setServo(toServoAngle(val))
    } else {
      throttleRef.current = setTimeout(() => {
        lastCallRef.current = Date.now()
        setServo(toServoAngle(val))
      }, 250)
    }
  }

  async function handleMove(direction: 'raise' | 'lower') {
    setMoving(true)
    try {
      const seconds = await (direction === 'raise' ? raiseBot() : lowerBot())
      await delay(seconds * 1000)
    } catch {
      // ignore
    }
    setMoving(false)
  }

  async function handleConfirm() {
    setBusy(true)
    const state = await setPenDistance(toServoAngle(sliderVal))
    onDone(state)
  }

  return (
    <Card
      title="Pen Calibration"
      subtitle="Insert the pen so it's close to, but not touching the wall and secure it with a bolt. Then, adjust the pen position so the pen is touching the wall."
    >
      <SetupSteps step={2} penOnly={penOnly} canCancel={!busy && !moving} onCancelled={onCancelled} />
      <Slider
        label="Pen position"
        min={0}
        max={PEN_POSITION_MAX}
        value={sliderVal}
        onChange={handleSliderChange}
      />

      <div className="flex gap-3">
        {STEPS.map((step) => (
          <Button
            key={step}
            variant="secondary"
            onClick={() => handleSliderChange(clampPenPosition(sliderVal + step))}
          >
            {step < 0 ? `−${-step}` : `+${step}`}
          </Button>
        ))}
      </div>

      <div className="flex gap-3">
        <Button
          variant="secondary"
          onClick={() => handleMove('raise')}
          disabled={moving}
        >
          Raise
        </Button>
        <Button
          variant="secondary"
          onClick={() => handleMove('lower')}
          disabled={moving}
        >
          Lower
        </Button>
      </div>

      <Button onClick={handleConfirm} disabled={busy}>
        {busy ? 'Saving…' : 'Pen is touching the wall'}
      </Button>
    </Card>
  )
}

function delay(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}
