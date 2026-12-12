import { cancelSetup } from '../api'
import { showAlert } from './AlertModal'
import type { BackendState } from '../types'

const STEPS = ['Retract belts', 'Home', 'Pen'] as const

interface Props {
  /** 0-based index into the retract / home / pen steps */
  step: number
  /** Only the pen is being calibrated: no step dots */
  penOnly?: boolean
  /** Hidden while the bot is moving and can't be interrupted */
  canCancel?: boolean
  onCancelled: (state: BackendState) => void
}

/** Shows where the user is in the setup sub-flow, with a way back to the workspace. */
export function SetupSteps({ step, penOnly = false, canCancel = true, onCancelled }: Props) {
  async function handleCancel() {
    try {
      onCancelled(await cancelSetup())
    } catch (err) {
      await showAlert(`${err instanceof Error ? err.message : err}`)
    }
  }

  return (
    <div className="flex items-center justify-between text-xs sm:text-sm">
      {penOnly ? (
        <span className="text-gray-400">Recalibrating the pen</span>
      ) : (
        <div className="flex items-center gap-2">
          {STEPS.map((label, i) => (
            <span key={label} className="flex items-center gap-2">
              <span
                className={`w-2 h-2 rounded-full ${i < step ? 'bg-emerald-500' : i === step ? 'bg-cyan-400' : 'bg-gray-600'}`}
              />
              <span className={i === step ? 'text-gray-200' : 'text-gray-500'}>{label}</span>
            </span>
          ))}
        </div>
      )}
      {canCancel && (
        <button onClick={handleCancel} className="text-gray-400 hover:text-gray-200 transition-colors">
          Cancel
        </button>
      )}
    </div>
  )
}
