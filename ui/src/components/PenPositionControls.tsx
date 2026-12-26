import { useEffect, useRef, type ReactNode } from 'react'
import { setServo, raiseBot, lowerBot } from '../api'
import { Button } from './Button'
import { Slider } from './Slider'
import { PEN_POSITION_MAX, clampPenPosition, toServoAngle } from '../penPosition'

const STEPS = [-5, -1, 1, 5]

interface Props {
  value: number
  onChange: (value: number) => void
  /** Mural is being raised or lowered */
  moving: boolean
  onMoving: (moving: boolean) => void
  /** Another way to set the position, given a function that moves the pen there */
  shortcut?: (moveTo: (position: number) => void) => ReactNode
}

function moveServo(position: number) {
  // The next change corrects a lost one; one that arrives after the pen is set is refused
  setServo(toServoAngle(position)).catch(() => {})
}

/** Moves the pen to find the position where it touches the wall. Pulls it back when first shown. */
export function PenPositionControls({ value, onChange, moving, onMoving, shortcut }: Props) {
  const throttleRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastCallRef = useRef(0)

  // Park servo at max angle on mount
  useEffect(() => {
    moveServo(0)
    return () => {
      if (throttleRef.current) clearTimeout(throttleRef.current)
    }
  }, [])

  function handleChange(val: number) {
    onChange(val)
    // Drop any pending call so it can't overwrite this newer value
    if (throttleRef.current) clearTimeout(throttleRef.current)
    // Throttle to ~250ms
    const now = Date.now()
    if (now - lastCallRef.current >= 250) {
      lastCallRef.current = now
      moveServo(val)
    } else {
      throttleRef.current = setTimeout(() => {
        lastCallRef.current = Date.now()
        moveServo(val)
      }, 250)
    }
  }

  async function handleMove(direction: 'raise' | 'lower') {
    onMoving(true)
    try {
      const seconds = await (direction === 'raise' ? raiseBot() : lowerBot())
      await delay(seconds * 1000)
    } catch {
      // ignore
    }
    onMoving(false)
  }

  return (
    <>
      <Slider
        label="Pen position"
        min={0}
        max={PEN_POSITION_MAX}
        value={value}
        onChange={handleChange}
      />

      <div className="flex gap-3">
        {STEPS.map((step) => (
          <Button
            key={step}
            variant="secondary"
            onClick={() => handleChange(clampPenPosition(value + step))}
          >
            {step < 0 ? `−${-step}` : `+${step}`}
          </Button>
        ))}
      </div>

      {shortcut?.(handleChange)}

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
    </>
  )
}

function delay(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}
