import { useEffect, useState } from 'react'
import { uploadCommands, downloadCommands, uploadRunSource, startRun } from '../api'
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
        await uploadRunSource(runToSave.source, setSourcePct)
        setSourcePct(100)
        await startRun(runToSave.meta, runToSave.layers)
      } catch (err) {
        onError(`Saving the image on Mural failed: ${err instanceof Error ? err.message : err}`)
        return
      }
      setPhase('uploading')
    }

    // Upload
    let state: BackendState
    try {
      const blob = new Blob([commands], { type: 'text/plain' })
      state = await uploadCommands(blob, setUploadPct)
      setUploadPct(100)
    } catch (err) {
      onError(`Upload to Mural failed: ${err}`)
      return
    }

    // Verify
    setPhase('verifying')
    try {
      const received = await downloadCommands(setVerifyPct)
      setVerifyPct(100)

      const receivedLines = received.split('\n')
      const sentLines = commands.split('\n')

      if (receivedLines.length !== sentLines.length) {
        onError('Data verification failed: length mismatch')
        return
      }
      for (let i = 0; i < receivedLines.length; i++) {
        if (receivedLines[i] !== sentLines[i]) {
          onError('Data verification failed: content mismatch')
          return
        }
      }
    } catch (err) {
      onError(`Failed to download commands from Mural: ${err}`)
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
