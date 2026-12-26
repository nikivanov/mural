import { useEffect, useRef, useState } from 'react'
import { checkForUpdates, getFirmware, installFirmware, setUpdateChannel } from '../api'
import type { FirmwareState } from '../types'
import { showAlert } from './AlertModal'
import { Button } from './Button'
import { ProgressBar } from './ProgressBar'

type Step = 'install' | 'restart'

const STEP_LABELS: Record<Step, string> = {
  install: 'Downloading and installing',
  restart: 'Restarting Mural',
}

const POLL_MS = 1000
// Without an answer for this long, Mural is probably waiting for WiFi setup
const SILENCE_LIMIT_MS = 2 * 60_000

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Follows an install until Mural answers after its restart. Fails if that's with another version
 *  than expected, which is null if the install was started from another page. */
async function waitForInstall(expected: string | null, onStep: (step: Step, progress: number) => void) {
  let lastAnswer = Date.now()
  let written = false
  for (;;) {
    let state: FirmwareState | null = null
    try {
      state = await getFirmware()
    } catch {
      onStep('restart', 100)
    }
    if (!state) {
      if (Date.now() - lastAnswer > SILENCE_LIMIT_MS) {
        throw new Error("Mural hasn't come back yet. Check its display: it may need its WiFi set up again.")
      }
    } else {
      lastAnswer = Date.now()
      if (state.status === 'failed') throw new Error(state.error || 'Mural could not install it')
      if (state.status !== 'installing') {
        if (expected === null || state.version === expected) return
        throw new Error(
          written
            ? `Mural restarted with version ${state.version}. The new version didn't start, so it went back to the previous one.`
            : 'Mural restarted before the update was finished.',
        )
      }
      written = state.progress >= 100
      onStep(written ? 'restart' : 'install', state.progress)
    }
    await delay(POLL_MS)
  }
}

interface UpdateModalProps {
  /** Null until Mural answers */
  firmware: FirmwareState | null
  onFirmware: (firmware: FirmwareState) => void
  onClose: () => void
}

export function UpdateModal({ firmware, onFirmware, onClose }: UpdateModalProps) {
  const [step, setStep] = useState<Step | null>(null)
  const [progress, setProgress] = useState(0)
  const [busy, setBusy] = useState(false)

  const channel = firmware?.channels.find((c) => c.id === firmware.channel)

  function showStep(next: Step, pct: number) {
    setStep(next)
    setProgress(pct)
  }

  /** Sends a request that Mural answers with its new state */
  async function send(request: Promise<FirmwareState>, failure: string) {
    setBusy(true)
    try {
      onFirmware(await request)
    } catch (err) {
      await showAlert(`${failure}: ${err instanceof Error ? err.message : err}`)
    } finally {
      setBusy(false)
    }
  }

  const check = () => send(checkForUpdates(), 'Failed to check for updates')

  async function follow(expected: string | null) {
    try {
      await waitForInstall(expected, showStep)
      // The UI is part of the firmware
      location.reload()
    } catch (err) {
      await showAlert(`The update failed: ${err instanceof Error ? err.message : err}`)
      setStep(null)
      getFirmware().then(onFirmware).catch(() => {})
    }
  }

  async function handleInstall(version: string) {
    showStep('install', 0)
    try {
      await installFirmware(version)
    } catch (err) {
      setStep(null)
      await showAlert(`Failed to start the update: ${err instanceof Error ? err.message : err}`)
      return
    }
    await follow(version)
  }

  // Opened, or reloaded, while Mural is already installing
  const followedRef = useRef(false)
  useEffect(() => {
    if (firmware?.status !== 'installing' || followedRef.current) return
    followedRef.current = true
    showStep('install', firmware.progress)
    follow(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firmware])

  function renderRelease() {
    if (step) {
      return (
        <div className="space-y-2">
          <ProgressBar label={STEP_LABELS[step]} value={progress} showValue={step !== 'restart'} animated={step === 'restart'} />
          <p className="text-xs sm:text-sm text-gray-400">Keep Mural powered on. It carries on if you close this page.</p>
        </div>
      )
    }
    if (!firmware || firmware.check === 'checking') {
      return (
        <div className="flex flex-col items-center gap-3 py-4">
          <div className="w-8 h-8 border-2 border-gray-600 border-t-cyan-500 rounded-full animate-spin" />
          <p className="text-sm text-gray-400">Checking for updates…</p>
        </div>
      )
    }
    const checkButton = (
      <Button onClick={check} disabled={busy} variant="secondary">
        Check again
      </Button>
    )
    if (firmware.check === 'failed' && firmware.channels.length === 0) {
      return (
        <>
          <p className="text-sm text-gray-400">Failed to check for updates. {firmware.checkError}.</p>
          {checkButton}
        </>
      )
    }
    if (firmware.channels.length === 0) {
      return (
        <>
          <p className="text-sm text-gray-400">No firmware has been released yet.</p>
          {checkButton}
        </>
      )
    }

    return (
      <>
        <div className="space-y-2">
          <p className="text-xs sm:text-sm text-gray-400 uppercase tracking-wide">Channel</p>
          <div className="flex flex-wrap gap-2">
            {firmware.channels.map((c) => (
              <button
                key={c.id}
                onClick={() => send(setUpdateChannel(c.id), 'Failed to change the update channel')}
                disabled={busy}
                aria-pressed={c.id === firmware.channel}
                className={`flex-1 rounded-xl border px-4 py-3 text-left transition-colors disabled:opacity-40 ${
                  c.id === firmware.channel
                    ? 'border-cyan-500 bg-gray-800 text-white'
                    : 'border-gray-700 text-gray-300 hover:bg-gray-800'
                }`}
              >
                <p className="text-sm sm:text-base font-semibold">{c.name}</p>
                <p className="text-xs sm:text-sm text-gray-400">{c.version}</p>
              </button>
            ))}
          </div>
        </div>

        {!channel ? (
          <p className="text-sm text-gray-400">Choose a channel to get updates from.</p>
        ) : !channel.forThisBoard ? (
          <p className="text-sm text-gray-400">This version isn't available for this Mural's controller board.</p>
        ) : channel.order === 'same' ? (
          <>
            <p className="text-sm text-gray-400">Mural is up to date.</p>
            {checkButton}
          </>
        ) : (
          <>
            {channel.order === 'older' && (
              <p className="text-sm text-gray-400">This version is older than the one installed.</p>
            )}
            <Button onClick={() => handleInstall(channel.version)} disabled={busy}>
              Install {channel.version}
            </Button>
          </>
        )}
      </>
    )
  }

  return (
    <div
      className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4 sm:p-6"
      onClick={(e) => e.target === e.currentTarget && !step && onClose()}
    >
      <div className="bg-gray-900 border border-gray-700 rounded-2xl shadow-2xl w-full max-w-sm sm:max-w-md lg:max-w-lg p-6 sm:p-8 space-y-5 sm:space-y-6">
        <div className="flex items-center justify-between">
          <h2 className="text-base sm:text-lg font-semibold text-white">Firmware update</h2>
          {!step && (
            <button
              onClick={onClose}
              className="text-gray-400 hover:text-gray-200 transition-colors text-xl leading-none"
              aria-label="Close"
            >
              ✕
            </button>
          )}
        </div>

        {firmware && (
          <p className="text-sm sm:text-base text-gray-300">
            Installed version: <span className="font-semibold text-white">{firmware.version}</span>
          </p>
        )}

        {renderRelease()}

        {!step && (
          <Button onClick={onClose} variant="secondary">
            Close
          </Button>
        )}
      </div>
    </div>
  )
}
