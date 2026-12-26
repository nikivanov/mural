import { useEffect, useState } from 'react'
import { getFirmware } from '../api'
import type { FirmwareState } from '../types'

const CHECKING_POLL_MS = 1500
// Mural looks for updates every few hours, so there's no hurry
const POLL_MS = 60_000

/** The firmware running on Mural and the updates it found, null until known. Mural looks for updates
 *  by itself; this only keeps up with what it reports. */
export function useFirmware(enabled: boolean): [FirmwareState | null, (firmware: FirmwareState) => void] {
  const [firmware, setFirmware] = useState<FirmwareState | null>(null)
  const checking = firmware?.check === 'checking'

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    const schedule = () => {
      timer = setTimeout(poll, checking ? CHECKING_POLL_MS : POLL_MS)
    }
    function poll() {
      getFirmware()
        .then((state) => {
          if (!cancelled) setFirmware(state)
        })
        // Not worth interrupting the user for
        .catch(() => {})
        .finally(() => {
          if (!cancelled) schedule()
        })
    }
    if (checking) schedule()
    else poll()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [enabled, checking])

  return [firmware, setFirmware]
}
