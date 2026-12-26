import { useState, useRef } from 'react'
import type { BackendState } from '../types'
import { parseSvg, nudge, zoom, centerSvg, getPreviewDataUrl, getRenderedHeight, transformText, type SvgState, type AffineTransform, type CenterAxis, DEFAULT_TRANSFORM } from '../svgControl'
import { showAlert } from '../components/AlertModal'
import { getActiveArea } from '../drawingArea'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { DPad } from '../components/DPad'
import { AreaCanvasPreview } from '../components/AreaCanvasPreview'

interface Props {
  state: BackendState
  initialState?: SvgState
  onPreview: (svgState: SvgState) => void
  onBack: () => void
}

export function SvgUploadScreen({ state, initialState, onPreview, onBack }: Props) {
  const [svgState, setSvgState] = useState<SvgState | null>(initialState ?? null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(
    initialState ? getPreviewDataUrl(initialState).dataUrl : null,
  )
  const [txText, setTxText] = useState(initialState ? transformText(initialState.transform) : '')
  const fileRef = useRef<HTMLInputElement>(null)

  function applyTransform(base: SvgState, t: AffineTransform) {
    const newState: SvgState = { ...base, transform: t }
    const { dataUrl } = getPreviewDataUrl(newState)
    setSvgState(newState)
    setPreviewUrl(dataUrl)
    setTxText(transformText(t))
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) {
      setSvgState(null)
      setPreviewUrl(null)
      return
    }
    try {
      const svgString = await file.text()
      const parsed = parseSvg(svgString, getActiveArea(state))
      const { dataUrl } = getPreviewDataUrl(parsed)
      setSvgState(parsed)
      setPreviewUrl(dataUrl)
      setTxText(transformText(DEFAULT_TRANSFORM))
    } catch (err) {
      await showAlert(`Failed to parse SVG: ${err}`)
    }
  }

  function handleNudge(dir: Parameters<typeof nudge>[0]) {
    if (!svgState) return
    const t = nudge(dir, svgState.transform)
    applyTransform(svgState, t)
  }

  function handleZoom(dir: Parameters<typeof zoom>[0]) {
    if (!svgState) return
    const t = zoom(dir, svgState.transform)
    applyTransform(svgState, t)
  }

  function handleCenter(axis: CenterAxis) {
    if (!svgState) return
    applyTransform(svgState, centerSvg(axis, svgState))
  }

  return (
    <Card title="Select SVG Image" subtitle="Use black and white line art SVGs for best results">
      {previewUrl && svgState && (
        <AreaCanvasPreview
          state={state}
          src={previewUrl}
          drawingWidth={svgState.width}
          drawingHeight={getRenderedHeight(svgState)}
          alt="SVG preview"
        />
      )}

      {svgState && (
        <div className="flex justify-center py-1">
          <DPad onNudge={handleNudge} onZoom={handleZoom} onCenter={handleCenter} transformText={txText} />
        </div>
      )}

      <input
        ref={fileRef}
        type="file"
        accept=".svg"
        onChange={handleFileChange}
        className="w-full text-sm text-gray-400 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-medium file:bg-gray-700 file:text-gray-200 hover:file:bg-gray-600 cursor-pointer"
      />

      <Button
        onClick={() => svgState && onPreview(svgState)}
        disabled={!svgState}
      >
        Preview drawing
      </Button>
      <Button variant="secondary" onClick={onBack}>
        Back
      </Button>
    </Card>
  )
}
