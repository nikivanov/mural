import { useState, useRef, useCallback, useEffect } from 'react'
import type { BackendState, InkLayer, RenderResult } from '../types'
import type { SvgState } from '../svgControl'
import type { RasterImageState } from '../rasterControl'
import type { RendererDefinition, RendererParamValue } from '../renderers/index'

export interface WorkerRendererState {
  isRendering: boolean
  status: string
  result: RenderResult | null
}

export function useWorkerRenderer() {
  const [state, setState] = useState<WorkerRendererState>({
    isRendering: false,
    status: '',
    result: null,
  })
  const workerRef = useRef<Worker | null>(null)

  const render = useCallback(
    async (
      renderer: RendererDefinition,
      inputState: { svgState?: SvgState; imageState?: RasterImageState },
      params: Record<string, RendererParamValue>,
      backendState: BackendState,
      keepSelected = false,
    ) => {
      if (workerRef.current) {
        workerRef.current.terminate()
      }

      setState(s => ({ isRendering: true, status: '', result: keepSelected ? s.result : null }))

      const worker = new Worker(`./worker/worker.js?v=${Date.now()}`)
      workerRef.current = worker
      const wantsProof = !!(params.ink && params.showFullColor)
      if (wantsProof) {
        const finishProof = (layers: InkLayer[] | null) => {
          if (workerRef.current !== worker) return
          setState(s => ({
            isRendering: false,
            status: layers ? 'Done' : 'Error',
            result: s.result && { ...s.result, proofLayers: layers ?? undefined },
          }))
        }
        worker.addEventListener('message', e => {
          if (e.data.type === 'proof') finishProof(e.data.payload)
        })
        worker.addEventListener('error', () => finishProof(null))
      }

      try {
        const result = await renderer.execute({
          svgState: inputState.svgState,
          imageState: inputState.imageState,
          params,
          backendState,
          onStatus: (status) => {
            if (workerRef.current === worker) setState((s) => ({ ...s, status }))
          },
          worker,
        })
        if (workerRef.current === worker) setState({ isRendering: wantsProof, status: wantsProof ? 'Rendering full color…' : 'Done', result })
      } catch (err) {
        if (workerRef.current !== worker) return
        console.error('Render failed:', err)
        setState(s => ({ isRendering: false, status: 'Error', result: keepSelected ? s.result : null }))
      }
    },
    [],
  )

  // Terminate worker on unmount
  useEffect(() => {
    return () => {
      workerRef.current?.terminate()
      workerRef.current = null
    }
  }, [])

  return { render, ...state }
}
