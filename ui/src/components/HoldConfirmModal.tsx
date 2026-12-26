import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { Button } from './Button'

/** How long the confirm button has to be held down */
const HOLD_MS = 1200
/** Letting go early drains the fill this many times faster than it filled */
const DRAIN_SPEED = 3

interface HoldButtonProps {
  label: string
  onConfirm: () => void
}

/** A button that only fires after being held down until it fills. Works with mouse, touch and Space / Enter. */
export function HoldButton({ label, onConfirm }: HoldButtonProps) {
  const [progress, setProgress] = useState(0)
  const [holding, setHolding] = useState(false)
  const holdingRef = useRef(false)
  const progressRef = useRef(0)
  const lastTickRef = useRef(0)
  const frameRef = useRef<number | null>(null)
  const doneRef = useRef(false)

  useEffect(() => () => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
  }, [])

  function tick(now: number) {
    const elapsed = now - lastTickRef.current
    lastTickRef.current = now
    const step = (elapsed / HOLD_MS) * (holdingRef.current ? 1 : -DRAIN_SPEED)
    progressRef.current = Math.min(1, Math.max(0, progressRef.current + step))
    setProgress(progressRef.current)

    if (progressRef.current >= 1) {
      frameRef.current = null
      doneRef.current = true
      onConfirm()
      return
    }
    if (progressRef.current <= 0 && !holdingRef.current) {
      frameRef.current = null
      return
    }
    frameRef.current = requestAnimationFrame(tick)
  }

  function startHold() {
    if (doneRef.current) return
    holdingRef.current = true
    setHolding(true)
    if (frameRef.current === null) {
      lastTickRef.current = performance.now()
      frameRef.current = requestAnimationFrame(tick)
    }
  }

  function endHold() {
    holdingRef.current = false
    setHolding(false)
  }

  function handleKeyDown(e: ReactKeyboardEvent) {
    if (e.key !== ' ' && e.key !== 'Enter') return
    e.preventDefault()
    if (!e.repeat) startHold()
  }

  function handleKeyUp(e: ReactKeyboardEvent) {
    if (e.key !== ' ' && e.key !== 'Enter') return
    e.preventDefault()
    endHold()
  }

  return (
    <button
      type="button"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        startHold()
      }}
      onPointerUp={endHold}
      onPointerCancel={endHold}
      onLostPointerCapture={endHold}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onBlur={endHold}
      onContextMenu={(e) => e.preventDefault()}
      aria-label={`${label}: press and hold to confirm`}
      className="relative w-full overflow-hidden rounded-xl px-5 py-3 sm:py-4 2xl:py-5 font-medium text-sm sm:text-base 2xl:text-lg text-white bg-red-950 border border-red-700 select-none touch-none [-webkit-touch-callout:none] focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2 focus:ring-offset-gray-900"
    >
      <span
        aria-hidden="true"
        className="absolute inset-0 origin-left bg-red-600"
        style={{ transform: `scaleX(${progress})` }}
      />
      <span className="relative">
        {progress >= 1 ? label : holding ? 'Keep holding…' : `Hold to ${label.toLowerCase()}`}
      </span>
    </button>
  )
}

interface HoldConfirmModalProps {
  title: string
  message: string
  confirmLabel: string
  onAnswer: (confirmed: boolean) => void
}

function HoldConfirmModal({ title, message, confirmLabel, onAnswer }: HoldConfirmModalProps) {
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    cancelRef.current?.focus()
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onAnswer(false)
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [onAnswer])

  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-[100] p-4 sm:p-6">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="hold-confirm-title"
        aria-describedby="hold-confirm-message"
        className="bg-gray-900 border border-gray-800 rounded-2xl shadow-2xl w-full max-w-sm sm:max-w-md lg:max-w-lg p-6 sm:p-8 space-y-5 sm:space-y-6"
      >
        <div className="space-y-3">
          <h2 id="hold-confirm-title" className="text-base sm:text-lg font-semibold text-white">
            {title}
          </h2>
          <p id="hold-confirm-message" className="text-gray-300 text-sm sm:text-base leading-relaxed whitespace-pre-wrap">
            {message}
          </p>
        </div>
        <div className="space-y-3">
          <HoldButton label={confirmLabel} onConfirm={() => onAnswer(true)} />
          <Button ref={cancelRef} variant="secondary" onClick={() => onAnswer(false)}>
            Cancel
          </Button>
        </div>
      </div>
    </div>
  )
}

export interface HoldConfirmOptions {
  title: string
  /** What the action is going to do. Newlines are kept. */
  message: string
  /** Short verb phrase, e.g. "Re-home": the button reads "Hold to re-home" */
  confirmLabel: string
}

/** Asks the user to confirm a hard-to-undo action by holding a button until it fills.
 *  Resolves to true once it's held all the way, false if cancelled. */
export function showHoldConfirm({ title, message, confirmLabel }: HoldConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    let answered = false

    function answer(confirmed: boolean) {
      if (answered) return
      answered = true
      root.unmount()
      document.body.removeChild(container)
      resolve(confirmed)
    }

    root.render(<HoldConfirmModal title={title} message={message} confirmLabel={confirmLabel} onAnswer={answer} />)
  })
}
