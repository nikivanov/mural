import { useEffect, useState } from 'react'
import { uploadCommands, downloadCommands, uploadRunSource, downloadRunSource, startRun } from '../api'
import type { BackendState, RunMeta } from '../types'
import { Card } from '../components/Card'
import { ProgressBar } from '../components/ProgressBar'

interface Props {
  commands: string
  /** The commands are a layer of this multicolor run: save the run on Mural first, unless it's there */
  run?: { meta: RunMeta; layers: string[]; source: Blob }
  state: BackendState
  onDone: (state: BackendState) => void
  onError: (message: string) => void
}

/** Times to try an upload before giving up */
const UPLOAD_ATTEMPTS = 3

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** Runs an upload followed by its read-back check until it succeeds. A write lost on Mural's SD
 *  card would otherwise only show later, so a mismatch is uploaded again rather than accepted. */
async function withRetries<T>(what: string, attempt: (n: number) => Promise<T>): Promise<T> {
  for (let n = 1; ; n++) {
    try {
      return await attempt(n)
    } catch (err) {
      if (n >= UPLOAD_ATTEMPTS) throw err
      console.warn(`${what} failed, attempt ${n} of ${UPLOAD_ATTEMPTS}:`, err)
    }
  }
}

/** Uploads the run's image and reads it back: restoring the run later needs it exactly as it was. */
async function saveRunSource(source: Blob, onProgress: (pct: number) => void): Promise<void> {
  const expected = new Uint8Array(await source.arrayBuffer())
  await withRetries('Saving the image', async () => {
    onProgress(0)
    await uploadRunSource(source, onProgress)
    const stored = new Uint8Array(await (await downloadRunSource()).arrayBuffer())
    if (!sameBytes(expected, stored)) throw new Error('the image read back from Mural differs from the one sent')
  })
}

export function UploadProgressScreen({ commands, run: runToSave, state: initialState, onDone, onError }: Props) {
  // Mural reports a run once a layer has started; until then the image is uploaded again
  const saveRun = !!runToSave && initialState.run?.meta.id !== runToSave.meta.id
  const [sourcePct, setSourcePct] = useState(0)
  const [uploadPct, setUploadPct] = useState(0)
  const [verifyPct, setVerifyPct] = useState(0)
  const [phase, setPhase] = useState<'saving' | 'uploading' | 'verifying' | 'done'>(saveRun ? 'saving' : 'uploading')

  useEffect(() => {
    run()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function run() {
    // The image and settings of a multicolor run, so it can be resumed after a restart
    if (saveRun && runToSave) {
      try {
        await saveRunSource(runToSave.source, setSourcePct)
        setSourcePct(100)
        await startRun(runToSave.meta, runToSave.layers)
      } catch (err) {
        onError(`Saving the image on Mural failed: ${errorMessage(err)}`)
        return
      }
      setPhase('uploading')
    }

    // Upload, then read the commands back and compare
    let state: BackendState
    try {
      const blob = new Blob([commands], { type: 'text/plain' })
      state = await withRetries('Uploading the commands', async () => {
        setPhase('uploading')
        setUploadPct(0)
        setVerifyPct(0)
        let uploaded: BackendState
        try {
          uploaded = await uploadCommands(blob, setUploadPct)
        } catch (err) {
          throw new Error(`Upload to Mural failed: ${errorMessage(err)}`)
        }
        setUploadPct(100)

        setPhase('verifying')
        let received: string
        try {
          received = await downloadCommands(setVerifyPct)
        } catch (err) {
          throw new Error(`Failed to download commands from Mural: ${errorMessage(err)}`)
        }
        setVerifyPct(100)
        if (received.length !== commands.length) throw new Error('Data verification failed: length mismatch')
        if (received !== commands) throw new Error('Data verification failed: content mismatch')
        return uploaded
      })
    } catch (err) {
      onError(errorMessage(err))
      return
    }

    setPhase('done')
    setTimeout(() => onDone(state), 800)
  }

  return (
    <Card title="Uploading…">
      <div className="space-y-4 py-2">
        {saveRun && (
          <ProgressBar
            label="Image"
            value={sourcePct}
            animated={phase === 'saving'}
            color="indigo"
          />
        )}
        <ProgressBar
          label="Upload"
          value={uploadPct}
          animated={phase === 'uploading'}
          color="indigo"
        />
        <ProgressBar
          label="Verification"
          value={verifyPct}
          animated={phase === 'verifying'}
          color="emerald"
        />
      </div>
      {phase === 'done' && (
        <p className="text-center text-sm text-emerald-400">Upload complete</p>
      )}
    </Card>
  )
}
