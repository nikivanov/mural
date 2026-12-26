import { useState, useEffect, useMemo } from 'react'
import type { AcceptedDrawing, BackendState, Rect, RenderResult, RunState } from '../types'
import { getDrawnBounds } from '../bounds'
import type { SvgState } from '../svgControl'
import type { RasterImageState } from '../rasterControl'
import { jsonToPreviewDataUrl, channelsToPreviewDataUrl, getRenderedHeight } from '../svgControl'
import { getRasterRenderedHeight } from '../rasterControl'
import { getLayerChannels, type RendererChannel, type RendererDefinition, type RendererParamLeaf, type RendererParamValue } from '../renderers/index'
import { upgradeInfillParams } from '../renderers/infill'
import { useWorkerRenderer } from '../hooks/useWorkerRenderer'
import { Card } from '../components/Card'
import { Slider } from '../components/Slider'
import { Button } from '../components/Button'
import { AreaDiagram } from '../components/AreaDiagram'
import { getActiveArea, getPlacedHeight } from '../drawingArea'
import { buildRunMeta, MAX_RUN_LAYERS } from '../run'


interface Props {
  state: BackendState
  svgState?: SvgState
  imageState?: RasterImageState
  renderer: RendererDefinition
  /** The multicolor run in progress: its settings can't change, and its drawn layers are ticked */
  run?: RunState
  /** Channel to select at first, e.g. the run's next layer */
  initialChannel?: string
  onAccept: (drawing: AcceptedDrawing) => void
  onBack: () => void
}

function defaultParams(renderer: RendererDefinition): Record<string, RendererParamValue> {
  const p: Record<string, RendererParamValue> = {}
  for (const param of renderer.params) {
    if (param.type === 'row') {
      for (const item of param.items) p[item.id] = item.default
    } else {
      p[param.id] = param.default
    }
  }
  return p
}

/** Picker value that shows every channel together; preview only, it can't be drawn */
const ALL_CHANNELS = 'all'

/** The channels a renderer with dynamic channels drew, in drawing order */
function channelsFromResult(renderer: RendererDefinition, result: RenderResult): RendererChannel[] {
  const rcs = result.channels ?? []
  const described = getLayerChannels(renderer, rcs.map((c) => c.id))
  return described.map((c, i) => ({ ...c, color: rcs[i].color ?? c.color }))
}

function unionBounds(rects: (Rect | null)[]): Rect | null {
  const present = rects.filter((r): r is Rect => r !== null)
  if (present.length === 0) return null
  const x = Math.min(...present.map((r) => r.x))
  const y = Math.min(...present.map((r) => r.y))
  const right = Math.max(...present.map((r) => r.x + r.width))
  const bottom = Math.max(...present.map((r) => r.y + r.height))
  return { x, y, width: right - x, height: bottom - y }
}

function renderLeaf(
  param: RendererParamLeaf,
  params: Record<string, RendererParamValue>,
  onChange: (id: string, value: RendererParamValue) => void,
  locked: boolean,
) {
  if (param.type === 'slider') {
    const disabled = locked || (param.disabledWhen ? params[param.disabledWhen.id] === param.disabledWhen.value : false)
    return (
      <Slider
        id={param.id}
        label={param.label}
        min={param.min}
        max={param.max}
        step={param.step}
        value={Number(params[param.id] ?? param.default)}
        onChange={(v) => onChange(param.id, v)}
        disabled={disabled}
      />
    )
  }
  if (param.type === 'checkbox') {
    const disabled = locked || (param.disabledWhen ? params[param.disabledWhen.id] === param.disabledWhen.value : false)
    return (
      <label className={`flex items-center gap-2 cursor-pointer ${disabled ? 'opacity-40 pointer-events-none' : ''}`}>
        <input
          type="checkbox"
          checked={Boolean(params[param.id] ?? param.default)}
          onChange={(e) => onChange(param.id, e.target.checked)}
          disabled={disabled}
          className="w-4 h-4 rounded accent-cyan-500 shrink-0"
        />
        <span className="text-sm text-gray-300 leading-tight">{param.label}</span>
      </label>
    )
  }
  if (param.type === 'select') {
    return (
      <div className="space-y-1">
        <label className="text-xs text-gray-400 uppercase tracking-wide">{param.label}</label>
        <select
          value={String(params[param.id] ?? param.default)}
          onChange={(e) => onChange(param.id, e.target.value)}
          disabled={locked}
          className="w-full disabled:opacity-40 bg-gray-800 border border-gray-700 text-white rounded-xl px-4 py-2 focus:outline-none focus:ring-2 focus:ring-cyan-500"
        >
          {param.options.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </div>
    )
  }
  return null
}

export function DrawingPreviewScreen({ state, svgState, imageState, renderer, run, initialChannel, onAccept, onBack }: Props) {
  // Rendering a run's layers with other settings would throw them out of line with the drawn ones
  const locked = !!run
  const [params, setParams] = useState<Record<string, RendererParamValue>>(() => {
    const defaults = defaultParams(renderer)
    if (run) return { ...defaults, ...renderer.runDefaults, ...upgradeInfillParams(run.meta.params) }
    try {
      const saved = localStorage.getItem(`muralParams_${renderer.id}`)
      if (saved) return { ...defaults, ...upgradeInfillParams(JSON.parse(saved)) }
    } catch {}
    return defaults
  })
  const { render, isRendering, status, result } = useWorkerRenderer()

  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [enlarged, setEnlarged] = useState(false)
  const [showContext, setShowContext] = useState(false)
  const [penWidthMm, setPenWidthMm] = useState<number>(() =>
    parseFloat(localStorage.getItem('muralPenWidthMm') ?? '1.5'),
  )
  const [commandsText, setCommandsText] = useState<string | null>(null)

  // Multi-channel renderers: which channel to preview and draw. Not a render param, so
  // switching never re-renders.
  // Renderers with dynamic channels (one per color) report them with each result. The last ones
  // stay shown while rendering again, so the picker doesn't jump; a run starts with its layers.
  const dynamic = !!renderer.dynamicChannels
  const resultChannels = useMemo(
    () => (dynamic && result?.channels ? channelsFromResult(renderer, result) : null),
    [dynamic, renderer, result],
  )
  const [lastResultChannels, setLastResultChannels] = useState<RendererChannel[] | null>(() =>
    dynamic && run ? getLayerChannels(renderer, run.layers) : null,
  )
  useEffect(() => {
    if (resultChannels) setLastResultChannels(resultChannels)
  }, [resultChannels])
  const channels = renderer.channels ?? (dynamic ? resultChannels ?? lastResultChannels ?? [] : null)
  const [channelId, setChannelId] = useState<string>(() => {
    // Dynamic channels aren't known until the first render: checked once they are
    const known = (id: string) => dynamic || !!channels?.some((c) => c.id === id)
    if (initialChannel && known(initialChannel)) return initialChannel
    const saved = localStorage.getItem(`muralChannel_${renderer.id}`)
    return saved && known(saved) ? saved : ALL_CHANNELS
  })
  // Other settings can merge colors differently, so the chosen layer may be gone
  useEffect(() => {
    if (resultChannels && channelId !== ALL_CHANNELS && !resultChannels.some((c) => c.id === channelId)) {
      setChannelId(ALL_CHANNELS)
    }
  }, [resultChannels, channelId])
  const selectedChannel = channels?.find((c) => c.id === channelId) ?? null
  const channelResult = selectedChannel ? result?.channels?.find((c) => c.id === selectedChannel.id) ?? null : null
  // What the status row describes: one channel, or for "All" every channel's totals
  const stats = channelResult ?? result
  const mustPickChannel = !!channels && !selectedChannel
  // A channel can come out empty, e.g. no yellow anywhere in the image
  const emptyChannel = !!channelResult && channelResult.drawDistance === 0
  // Layers with strokes: what a new run would save
  const drawnLayerCount = result?.channels?.filter((c) => c.drawDistance > 0).length ?? 0
  const tooManyLayers = dynamic && !run && drawnLayerCount > MAX_RUN_LAYERS
  const nothingToDraw = dynamic && !!result && drawnLayerCount === 0

  // The worker returns the drawing placed in the drawing area: full area width,
  // and no taller than the area's max height.
  const area = getActiveArea(state)
  const previewWidth = area.width
  const previewHeight = getPlacedHeight(
    state,
    svgState ? getRenderedHeight(svgState) : imageState ? getRasterRenderedHeight(imageState) : 1000,
  )
  const topDist = area.topDistance > 0 ? area.topDistance : null

  const contextActive = showContext && !!topDist && !!previewUrl

  // Trigger initial render
  useEffect(() => {
    triggerRender(params)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!locked) localStorage.setItem(`muralParams_${renderer.id}`, JSON.stringify(params))
  }, [params, renderer.id, locked])

  useEffect(() => {
    localStorage.setItem('muralPenWidthMm', String(penWidthMm))
  }, [penWidthMm])

  useEffect(() => {
    if (channels) localStorage.setItem(`muralChannel_${renderer.id}`, channelId)
  }, [channels, channelId, renderer.id])

  /** Every channel in its own color */
  function allChannelsPreviewUrl(): string {
    const colored = (channels ?? []).flatMap((c) => {
      const r = result?.channels?.find((rc) => rc.id === c.id)
      return r ? [{ json: r.svgJson, color: c.color }] : []
    })
    return channelsToPreviewDataUrl(colored, previewWidth, previewHeight, penWidthMm)
  }

  // Generate preview data URL when result, pen width or channel changes
  useEffect(() => {
    if (!result) return
    if (channels && result.channels) {
      setPreviewUrl(
        channelResult && selectedChannel
          ? jsonToPreviewDataUrl(channelResult.svgJson, previewWidth, previewHeight, penWidthMm, selectedChannel.color)
          : allChannelsPreviewUrl(),
      )
    } else {
      setPreviewUrl(jsonToPreviewDataUrl(result.svgJson, previewWidth, previewHeight, penWidthMm))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, channels, channelResult, selectedChannel, previewWidth, previewHeight, penWidthMm])

  // Recompute the plain command text once per render result — reused for
  // upload, size drives the thermometer. Don't clear it while re-rendering
  // (result is briefly null); the Accept button is already disabled via
  // isRendering, so keeping the old text avoids a layout shift that scrolls
  // the page on every slider drag.
  useEffect(() => {
    if (!result) return
    if (channels) {
      // Only a single channel can be uploaded; "All" is a preview
      setCommandsText(channelResult ? channelResult.commands.join('\n') : null)
    } else {
      setCommandsText(result.commands.join('\n'))
    }
  }, [result, channels, channelResult])

  function triggerRender(p: Record<string, RendererParamValue>) {
    render(renderer, { svgState, imageState }, p, state)
  }

  function handleParamChange(id: string, value: RendererParamValue) {
    if (locked) return
    let newParams = { ...params, [id]: value }
    setParams(newParams)
    triggerRender(newParams)
  }

  function handleAccept() {
    if (!commandsText || !result || !previewUrl) return
    if (channels) {
      if (!channelResult || !selectedChannel || emptyChannel) return
      // Channels with strokes, in drawing order; a run keeps the layers it started with
      const layers = channels.flatMap((c) => {
        const r = result.channels?.find((rc) => rc.id === c.id)
        const inRun = run ? run.layers.includes(c.id) : !!r && r.drawDistance > 0
        return r && inRun ? [{ id: c.id, label: c.label, color: c.color, commands: r.commands.join('\n') }] : []
      })
      onAccept({
        commands: commandsText,
        // The whole picture: the workspace shows which layer is next
        previewUrl: allChannelsPreviewUrl(),
        width: previewWidth,
        height: previewHeight,
        // Every channel's strokes, so marking the drawing's corners lines up all the passes
        bounds: unionBounds((result.channels ?? []).map((c) => getDrawnBounds(c.commands))),
        channel: { id: selectedChannel.id, label: selectedChannel.label, color: selectedChannel.color },
        layers,
        runMeta: run?.meta ?? buildRunMeta(renderer, params, { svgState, rasterState: imageState }, area),
      })
      return
    }
    onAccept({
      commands: commandsText,
      previewUrl,
      width: previewWidth,
      height: previewHeight,
      bounds: getDrawnBounds(result.commands),
    })
  }

  function handleReset() {
    const defaults = defaultParams(renderer)
    setParams(defaults)
    triggerRender(defaults)
  }

  return (
    <Card title="Drawing Preview">
      {/* Preview area — height is pinned to the drawing's own aspect ratio so toggling context view doesn't cause a scroll jump */}
      <div
        className="relative w-full max-h-56 sm:max-h-72 lg:max-h-96 2xl:max-h-[60vh] overflow-hidden rounded-lg border border-gray-700 bg-gray-900"
        style={{ aspectRatio: `${previewWidth} / ${previewHeight}` }}
      >
        {contextActive ? (
          <AreaDiagram
            area={area}
            safeXFraction={state.safeXFraction}
            safeYFraction={state.safeYFraction}
            contentHeight={previewHeight}
            onClick={() => { if (!isRendering) setEnlarged(true) }}
            className={isRendering ? 'cursor-wait' : 'cursor-zoom-in'}
          >
            <img
              src={previewUrl!}
              alt="Render preview"
              className={`w-full h-full transition-opacity duration-150 ${isRendering ? 'opacity-40' : 'opacity-100'}`}
            />
            {isRendering && (
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-20">
                <div className="w-8 h-8 border-2 border-gray-600 border-t-cyan-500 rounded-full animate-spin" />
              </div>
            )}
          </AreaDiagram>
        ) : (
          <>
            {previewUrl && (
              <img
                src={previewUrl}
                alt="Render preview"
                onClick={() => { if (!isRendering) setEnlarged(true) }}
                className={`absolute inset-0 w-full h-full object-contain transition-opacity duration-150 ${isRendering ? 'opacity-40 cursor-wait' : 'opacity-100 cursor-zoom-in'}`}
              />
            )}
            {isRendering && (
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div className="w-8 h-8 border-2 border-gray-600 border-t-cyan-500 rounded-full animate-spin" />
              </div>
            )}
          </>
        )}
      </div>

      {/* Enlarged modal */}
      {enlarged && previewUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-2 cursor-zoom-out"
          onClick={() => setEnlarged(false)}
        >
          <img
            src={previewUrl}
            alt="Render preview enlarged"
            className="w-full h-full rounded-lg object-contain"
          />
        </div>
      )}

      {/* Channel picker for multi-pass renderers */}
      {channels && channels.length > 0 && (
        // Buttons sized by their labels, spare room shared out; on phones the swatch sits
        // above the label so the whole row fits even on a 320 px screen. One per color can be
        // many more than fit in a row.
        <div className={`flex ${dynamic ? 'flex-wrap' : ''} rounded-xl border border-gray-700 bg-gray-800 p-0.5 gap-0.5 sm:p-1 sm:gap-1`} role="radiogroup" aria-label="Channel">
          {[{ id: ALL_CHANNELS, label: 'All', color: null as string | null }, ...channels].map((c) => {
            const active = c.id === channelId
            return (
              <button
                key={c.id}
                role="radio"
                aria-checked={active}
                onClick={() => setChannelId(c.id)}
                className={`flex-auto flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 rounded-lg px-0 sm:px-2 py-1.5 text-[11px] leading-tight sm:text-sm transition-colors ${active ? 'bg-gray-950 text-white ring-1 ring-cyan-500' : 'text-gray-400 hover:text-gray-200'}`}
              >
                {c.color ? (
                  <span className="inline-block w-3 h-3 rounded-full shrink-0" style={{ background: c.color }} />
                ) : (
                  <span className="inline-flex w-3 h-3 rounded-full overflow-hidden shrink-0">
                    {channels.slice(0, 8).map((ch) => <span key={ch.id} className="flex-1" style={{ background: ch.color }} />)}
                  </span>
                )}
                {c.label}
                {run?.done.includes(c.id) && <span className="text-emerald-400" aria-label="drawn">✓</span>}
              </button>
            )
          })}
        </div>
      )}

      {dynamic && result?.sourceColorCount != null && !isRendering && (
        <ColorSummary
          sourceColorCount={result.sourceColorCount}
          layerCount={drawnLayerCount}
          members={channelResult?.members}
        />
      )}

      {/* Status row — always present to prevent layout shift */}
      <p className="text-center text-xs 2xl:text-sm text-gray-400 min-h-[1rem]">
        {isRendering
          ? (status || 'Rendering…')
          : nothingToDraw
          ? 'Nothing to draw: the drawing has no colors other than white.'
          : emptyChannel
          ? 'No strokes for this ink at these settings.'
          : stats
          ? <>
              {channels && <>{selectedChannel ? selectedChannel.label : 'All channels'} — </>}
              Total:{' '}
              <span className="text-gray-200 font-medium">{(stats.distance / 1000).toFixed(1)}m</span>
              {' '}/ Draw:{' '}
              <span className="text-gray-200 font-medium">{(stats.drawDistance / 1000).toFixed(1)}m</span>
              {' '}/ Lifts:{' '}
              <span className="text-gray-200 font-medium">{stats.penLiftCount}</span>
            </>
          : null}
      </p>

      {/* Canvas context toggle + reset */}
      <div className="flex items-center justify-between">
        {topDist && (
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={showContext}
              onChange={(e) => setShowContext(e.target.checked)}
              className="w-4 h-4 rounded accent-cyan-500 shrink-0"
            />
            <span className="text-sm text-gray-300">Show on wall</span>
          </label>
        )}
        {!locked && (
          <button
            onClick={handleReset}
            className="text-sm text-gray-400 hover:text-gray-200 transition-colors ml-auto"
          >
            Reset
          </button>
        )}
      </div>

      {locked && (
        <p className="text-xs text-gray-400">
          Settings are locked while the multicolor drawing is in progress, so every layer lines up. Abandon it from the
          workspace to change them.
        </p>
      )}

      {/* Dynamic renderer params */}
      <div className="space-y-4">
        {renderer.params.map((param, idx) => {
          if (param.type === 'row') {
            return (
              <div key={idx} className="grid gap-4" style={{ gridTemplateColumns: `repeat(${param.items.length}, 1fr)` }}>
                {param.items.map((item) => (
                  <div key={item.id} className={item.type === 'checkbox' ? 'flex items-end pb-1' : ''}>
                    {renderLeaf(item, params, handleParamChange, locked)}
                  </div>
                ))}
              </div>
            )
          }
          return (
            <div key={'id' in param ? param.id : idx}>
              {renderLeaf(param, params, handleParamChange, locked)}
            </div>
          )
        })}
      </div>

      <div className="border-t border-gray-700 pt-3">
        <Slider
          label="Pen width (mm) — preview only"
          min={0.5}
          max={2}
          step={0.1}
          value={penWidthMm}
          onChange={setPenWidthMm}
        />
      </div>

      {commandsText !== null && (() => {
        const MAX_KB = state.freeKb ?? 2600
        const WARN_KB = Math.round(MAX_KB * 0.8)
        const sizeKb = Math.round(new Blob([commandsText]).size / 1024)
        const pct = Math.min(100, (sizeKb / MAX_KB) * 100)
        const barColor = sizeKb >= MAX_KB ? 'bg-red-500' : sizeKb >= WARN_KB ? 'bg-yellow-400' : 'bg-emerald-500'
        const labelColor = sizeKb >= MAX_KB ? 'text-red-400' : sizeKb >= WARN_KB ? 'text-yellow-400' : 'text-gray-400'
        return (
          <div className="space-y-1">
            <div className="flex justify-between items-baseline">
              <p className={`text-xs ${labelColor}`}>Upload size</p>
              <p className={`text-xs font-medium ${labelColor}`}>{sizeKb} / {MAX_KB} kb</p>
            </div>
            <div className="w-full h-2 bg-gray-700 rounded-full overflow-hidden">
              <div className={`h-full rounded-full transition-all duration-300 ${barColor}`} style={{ width: `${pct}%` }} />
            </div>
            {sizeKb >= MAX_KB && (
              <p className="text-xs text-red-400">Warning: upload exceeds device storage. Drawing may fail.</p>
            )}
          </div>
        )
      })()}

      {mustPickChannel && channels!.length > 0 && (
        <p className="text-center text-xs text-gray-400">
          Pick a channel to draw. Each one is drawn on its own with its marker — lightest first: {channels!.map((c) => c.label).join(', ')}.
        </p>
      )}

      {tooManyLayers && (
        <p className="text-center text-xs text-red-400">
          {drawnLayerCount} colors is more than the {MAX_RUN_LAYERS} layers Mural can draw. Raise the merge threshold to
          merge more of them.
        </p>
      )}

      <Button onClick={handleAccept} disabled={mustPickChannel || emptyChannel || tooManyLayers || !commandsText || !previewUrl || isRendering}>
        {selectedChannel ? `Use ${selectedChannel.label} channel` : 'Use this drawing'}
      </Button>
      <Button variant="secondary" onClick={onBack}>
        Back
      </Button>
    </Card>
  )
}

/** How the drawing's colors were merged into layers, and which colors the selected layer draws */
function ColorSummary({ sourceColorCount, layerCount, members }: {
  sourceColorCount: number
  layerCount: number
  members?: string[]
}) {
  const merged = !!members && members.length > 1
  if (sourceColorCount === layerCount && !merged) return null
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-gray-400">
      {sourceColorCount !== layerCount && (
        <span>
          {sourceColorCount} colors merged into {layerCount} {layerCount === 1 ? 'layer' : 'layers'}
        </span>
      )}
      {merged && (
        <span className="flex items-center gap-1">
          This layer draws
          {members!.map((m) => (
            <span key={m} title={`#${m}`} className="inline-block w-3 h-3 rounded-full border border-gray-600" style={{ background: `#${m}` }} />
          ))}
        </span>
      )}
    </div>
  )
}
