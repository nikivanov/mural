import { useState } from 'react'
import { getState, keepPen, setPenDistance } from '../api'
import type { BackendState } from '../types'
import { getRunLayerChannels } from '../run'
import { showAlert } from '../components/AlertModal'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { ProgressBar } from '../components/ProgressBar'
import { PenPositionControls } from '../components/PenPositionControls'
import { PEN_POSITION_MAX, toPenPosition, toServoAngle } from '../penPosition'

interface Props {
  state: BackendState
  onState: (state: BackendState) => void
}

/** Shown while Mural is parked in the middle of a drawing, until its pen is swapped. */
export function PenSwapScreen({ state, onState }: Props) {
  const [position, setPosition] = useState(0)
  const [moving, setMoving] = useState(false)
  const [busy, setBusy] = useState(false)

  // From Mural's state, so it's also known after a page reload
  const run = state.run
  const layer = run?.current ? getRunLayerChannels(run).find((c) => c.id === run.current) : undefined
  const pen = layer ? `${layer.label.toLowerCase()} marker` : 'pen'
  const oldPosition = toPenPosition(state.penDistance ?? PEN_POSITION_MAX)

  async function carryOn(request: () => Promise<BackendState>) {
    setBusy(true)
    try {
      onState(await request())
      return
    } catch (err) {
      await showAlert(`Failed to continue drawing: ${err instanceof Error ? err.message : err}`)
    }
    setBusy(false)
    // Mural may already be drawing again, e.g. if the swap was finished from another device
    try {
      const s = await getState()
      if (s.phase !== 'PenSwap') onState(s)
    } catch {
      // The buttons can be used again
    }
  }

  return (
    <Card
      title="Pen Swap"
      subtitle={`Take the old ${pen} out. Insert the new ${pen} so it's close to, but not touching the wall and secure it with a bolt. Then, adjust the pen position so the pen is touching the wall.`}
    >
      <ProgressBar
        label={layer ? `${layer.label} layer paused` : 'Drawing paused'}
        value={state.progress ?? 0}
        showValue
      />
      <PenPositionControls
        value={position}
        onChange={setPosition}
        moving={moving}
        onMoving={setMoving}
        shortcut={(moveTo) => (
          <Button variant="secondary" onClick={() => moveTo(oldPosition)}>
            Use the old pen's position ({oldPosition})
          </Button>
        )}
      />
      <div className="space-y-2">
        <Button onClick={() => carryOn(() => setPenDistance(toServoAngle(position)))} disabled={busy || moving}>
          Pen is touching the wall
        </Button>
        <p className="text-center text-xs sm:text-sm text-gray-400">
          Mural lifts the pen, returns to where it stopped and continues drawing.
        </p>
      </div>
      <Button variant="secondary" onClick={() => carryOn(keepPen)} disabled={busy || moving}>
        Keep using the old pen
      </Button>
    </Card>
  )
}
