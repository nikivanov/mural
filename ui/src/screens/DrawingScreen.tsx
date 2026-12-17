import { useEffect } from 'react'
import { getState } from '../api'
import type { BackendState } from '../types'
import { Card } from '../components/Card'
import { ProgressBar } from '../components/ProgressBar'

interface Props {
  state: BackendState
  onState: (state: BackendState) => void
}

const POLL_MS = 3000

/** Shown while Mural draws or marks corners; returns to the workspace when it's done. */
export function DrawingScreen({ state, onState }: Props) {
  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const s = await getState()
        if (cancelled) return
        onState(s)
        if (s.phase !== 'Drawing') return
      } catch {
        // Keep trying: the bot is busy and may answer slowly
      }
      if (!cancelled) timer = setTimeout(poll, POLL_MS)
    }
    timer = setTimeout(poll, POLL_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const marking = state.job === 'mark'
  return (
    <Card
      title={marking ? 'Marking Corners' : 'Drawing'}
      subtitle={marking ? 'Mural is marking the corners and will return home.' : 'Mural will move to its park position when the drawing is finished.'}
    >
      {marking ? (
        <div className="flex justify-center py-4">
          <div className="w-10 h-10 border-4 border-gray-700 border-t-cyan-500 rounded-full animate-spin" />
        </div>
      ) : (
        <ProgressBar label="Progress" value={state.progress ?? 0} animated color="indigo" showValue />
      )}
    </Card>
  )
}
