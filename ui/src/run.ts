import type { BackendState, DrawingArea, RunMeta, RunState } from './types'
import { RENDERERS, getLayerChannels, type RendererChannel, type RendererDefinition, type RendererParamValue } from './renderers/index'
import { parseSvg, type SvgState } from './svgControl'
import { parseRasterImage, type RasterImageState } from './rasterControl'
import { showHoldConfirm } from './components/HoldConfirmModal'
import { abandonRun } from './api'

// A multicolor run: one image drawn as several layers, one marker each. Mural saves the image
// and these settings on its SD card, so the remaining layers can still be rendered exactly like the
// drawn ones after a restart or a page reload.

export interface RunInput {
  svgState?: SvgState
  rasterState?: RasterImageState
}

/** The most layers Mural saves for a run: RunStore::MAX_LAYERS in the firmware */
export const MAX_RUN_LAYERS = 16

function newRunId(): string {
  // crypto.randomUUID needs a secure context, and Mural is served over plain http
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** What to save on Mural for a run drawn with these settings. Gets a new id every time. */
export function buildRunMeta(
  renderer: RendererDefinition,
  params: Record<string, RendererParamValue>,
  { svgState, rasterState }: RunInput,
  area: DrawingArea,
): RunMeta {
  const { topDistance, x, y, width, maxHeight } = area
  const source = rasterState
    ? { name: rasterState.file.name, type: rasterState.file.type }
    : { name: 'drawing.svg', type: 'image/svg+xml' }
  const transform = (rasterState ?? svgState)!.transform
  return {
    v: 1,
    id: newRunId(),
    rendererId: renderer.id,
    inputType: renderer.inputType,
    params: { ...params },
    transform: [...transform],
    area: { topDistance, x, y, width, maxHeight },
    source,
  }
}

/** The image to save on Mural with the run */
export function getRunSource({ svgState, rasterState }: RunInput): Blob {
  if (rasterState) return rasterState.file
  return new Blob([svgState!.sourceText], { type: 'image/svg+xml' })
}

/** Rebuilds the image, fitted and placed like it was when the run started */
export async function restoreRunInput(meta: RunMeta, source: Blob): Promise<RunInput> {
  const area: DrawingArea = { ...meta.area }
  if (meta.inputType === 'raster') {
    const file = new File([source], meta.source.name, { type: meta.source.type })
    const rasterState = await parseRasterImage(file, area)
    return { rasterState: { ...rasterState, transform: [...meta.transform] } }
  }
  const svgState = parseSvg(await source.text(), area)
  return { svgState: { ...svgState, transform: [...meta.transform] } }
}

export function findRenderer(id: string): RendererDefinition | null {
  return RENDERERS.find((r) => r.id === id) ?? null
}

/** The first layer, in drawing order, that hasn't been drawn */
export function nextLayer(run: RunState): string | null {
  return run.layers.find((l) => !run.done.includes(l)) ?? null
}

/** Image, area and settings are locked while a run is in progress: changing them would throw the
 *  remaining layers out of line with the drawn ones. Mural reports a run once a layer has started. */
export function isRunLocked(state: BackendState | null): boolean {
  return !!state?.run
}

/** Name and color of each of the run's layers, in drawing order */
export function getRunLayerChannels(run: RunState): RendererChannel[] {
  return getLayerChannels(findRenderer(run.meta.rendererId), run.layers)
}

function layerLabel(run: RunState, id: string): string {
  return getRunLayerChannels(run).find((c) => c.id === id)?.label ?? id
}

function joinLabels(labels: string[]): string {
  if (labels.length <= 1) return labels.join('')
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`
}

/** e.g. "Yellow is drawn; Magenta, Cyan and Black are left." */
export function describeRunProgress(run: RunState): string {
  const done = run.layers.filter((l) => run.done.includes(l)).map((l) => layerLabel(run, l))
  const left = run.layers.filter((l) => !run.done.includes(l)).map((l) => layerLabel(run, l))
  const parts: string[] = []
  if (done.length) parts.push(`${joinLabels(done)} ${done.length === 1 ? 'is' : 'are'} drawn`)
  if (left.length) parts.push(`${joinLabels(left)} ${left.length === 1 ? 'is' : 'are'} left`)
  let text = parts.join('; ') + '.'
  if (run.current) text += ` ${layerLabel(run, run.current)} was interrupted partway.`
  return text
}

/** Asks the user to hold to confirm, then deletes the run from Mural.
 *  Resolves to the new state, or null if the user kept the run. */
export async function confirmAbandonRun(reason?: string): Promise<BackendState | null> {
  const confirmed = await showHoldConfirm({
    title: 'Abandon the multicolor drawing?',
    message:
      (reason ? `${reason}\n\n` : '') +
      "The saved image and the record of which layers are drawn will be deleted from Mural's SD card. " +
      "Layers already on the wall stay there, but the remaining ones can't be lined up with them anymore.",
    confirmLabel: 'Abandon',
  })
  if (!confirmed) return null
  return abandonRun()
}
