import paper from 'paper'
import type { DrawingArea } from './types'
import { fitDrawing } from './drawingArea'

export const RENDER_SCALE = 2

function svgToBase64(svgStr: string): string {
  const bytes = new TextEncoder().encode(svgStr)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary)
}

const TRANSFORM_GROUP_ID = 'muralTransformGroup'
const NUDGE_FACTOR = 0.025
const ZOOM_FACTOR = 0.05

export type AffineTransform = [number, number, number, number, number, number]
export const DEFAULT_TRANSFORM: AffineTransform = [1, 0, 0, 1, 0, 0]

export interface SvgState {
  /** Parsed + normalized SVG document. Has width/height attrs set and muralTransformGroup added. */
  originalDoc: Document
  /** Canvas width in mm: the drawing area's width */
  width: number
  /** Canvas height in mm: the SVG's height at the area width, or the area's max height if it
   *  had to be scaled down to fit (the viewBox is then widened so the art stays centred) */
  baseHeight: number
  /** Current affine transform */
  transform: AffineTransform
  /** The SVG as loaded, to fit it to a different drawing area later */
  sourceText: string
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

export function parseSvg(svgString: string, area: DrawingArea): SvgState {
  const doc = new DOMParser().parseFromString(svgString, 'image/svg+xml')
  const svgEl = doc.documentElement
  let w: number | undefined, h: number | undefined

  if (svgEl.hasAttribute('width') && svgEl.hasAttribute('height')) {
    w = convertUnitsToPx(svgEl.getAttribute('width')!)
    h = convertUnitsToPx(svgEl.getAttribute('height')!)
  }

  if (svgEl.hasAttribute('viewBox')) {
    if (!w || !h) {
      const vb = svgEl.getAttribute('viewBox')!.split(/[\s,]+/).filter(Boolean)
      w = parseFloat(vb[2])
      h = parseFloat(vb[3])
    }
  } else if (w && h) {
    svgEl.setAttribute('viewBox', `0, 0, ${w}, ${h}`)
  }

  if (!w || !h) throw new Error('Invalid SVG: could not determine dimensions')

  const { width: fittedWidth, height: baseHeight } = fitDrawing(h / w, area)
  const width = area.width
  if (fittedWidth < width - 0.01) {
    // Widen the canvas to the whole area, padding both sides, so the art can be panned
    // across the full area width rather than just its own bounds.
    const [vbX, vbY, vbW, vbH] = svgEl.getAttribute('viewBox')!.split(/[\s,]+/).filter(Boolean).map(parseFloat)
    const pad = (vbW * (width / fittedWidth - 1)) / 2
    svgEl.setAttribute('viewBox', `${vbX - pad}, ${vbY}, ${vbW + 2 * pad}, ${vbH}`)
  }
  svgEl.setAttribute('width', String(width))
  svgEl.setAttribute('height', String(baseHeight))

  // Wrap all content in a transform group
  const group = document.createElementNS('http://www.w3.org/2000/svg', 'g')
  group.id = TRANSFORM_GROUP_ID
  while (svgEl.firstChild) group.appendChild(svgEl.firstChild)
  svgEl.appendChild(group)

  return { originalDoc: doc, width, baseHeight, transform: DEFAULT_TRANSFORM, sourceText: svgString }
}

/** Fits the SVG to a different drawing area, keeping where the user moved and zoomed it. */
export function refitSvg(state: SvgState, area: DrawingArea): SvgState {
  return { ...parseSvg(state.sourceText, area), transform: state.transform }
}

// ---------------------------------------------------------------------------
// Transforms
// ---------------------------------------------------------------------------

export function nudge(
  dir: 'up' | 'down' | 'left' | 'right',
  t: AffineTransform,
): AffineTransform {
  const n = [...t] as AffineTransform
  switch (dir) {
    case 'up':    n[5] -= NUDGE_FACTOR; break
    case 'down':  n[5] += NUDGE_FACTOR; break
    case 'left':  n[4] -= NUDGE_FACTOR; break
    case 'right': n[4] += NUDGE_FACTOR; break
  }
  return n
}

export function zoom(
  dir: 'in' | 'out' | 'reset',
  t: AffineTransform,
): AffineTransform {
  const n = [...t] as AffineTransform
  switch (dir) {
    case 'in':
      n[0] += ZOOM_FACTOR; n[3] += ZOOM_FACTOR; break
    case 'out':
      n[0] -= ZOOM_FACTOR; n[3] -= ZOOM_FACTOR; break
    case 'reset':
      return [...DEFAULT_TRANSFORM] as AffineTransform
  }
  return n
}

export function transformText(t: AffineTransform): string {
  const fix = (n: number) => +(n.toFixed(2))
  return `(${fix(t[4] * 100)}, ${fix(t[5] * 100)}) ${fix(t[0])}x`
}

// ---------------------------------------------------------------------------
// Rendering helpers
// ---------------------------------------------------------------------------

/** Height (mm) of the drawing canvas after the transform is applied — shifting
 *  down (t[5] > 0) extends the canvas so the moved content isn't cropped. */
export function getRenderedHeight(state: SvgState): number {
  return state.baseHeight * (1 + Math.max(0, state.transform[5]))
}

function makeTransformedDoc(state: SvgState): { doc: Document; renderedHeight: number } {
  const clone = state.originalDoc.cloneNode(true) as Document
  const svgEl = clone.documentElement
  const vb = svgEl.getAttribute('viewBox')!.split(/[\s,]+/).filter(Boolean)
  const vbW = parseFloat(vb[2])
  const vbH = parseFloat(vb[3])

  const scaled = [...state.transform] as AffineTransform
  scaled[4] = scaled[4] * vbW

  const renderedHeight = getRenderedHeight(state)

  if (scaled[5] > 0) {
    svgEl.setAttribute('height', String(renderedHeight))
    scaled[5] = scaled[5] * vbH
    const newVbH = vbH + scaled[5]
    svgEl.setAttribute('viewBox', `${vb[0]}, ${vb[1]}, ${vb[2]}, ${newVbH}`)
  } else {
    scaled[5] = scaled[5] * vbH
  }

  const group = clone.getElementById(TRANSFORM_GROUP_ID)!
  group.setAttribute('transform', `matrix(${scaled.join(', ')})`)

  return { doc: clone, renderedHeight }
}

/** Returns a data URL for SVG preview and the current rendered height */
export function getPreviewDataUrl(state: SvgState): { dataUrl: string; renderedHeight: number } {
  const { doc, renderedHeight } = makeTransformedDoc(state)
  const svgEl = doc.documentElement
  const bg = doc.createElementNS('http://www.w3.org/2000/svg', 'rect')
  bg.setAttribute('width', '100%')
  bg.setAttribute('height', '100%')
  bg.setAttribute('fill', 'white')
  svgEl.insertBefore(bg, svgEl.firstChild)
  const svgStr = new XMLSerializer().serializeToString(doc)
  const dataUrl = `data:image/svg+xml;base64,${svgToBase64(svgStr)}`
  return { dataUrl, renderedHeight }
}

/** Returns the transformed SVG serialized as a string (for path-tracing renderer) */
export function getTransformedSvgString(state: SvgState): string {
  const { doc } = makeTransformedDoc(state)
  return new XMLSerializer().serializeToString(doc)
}

/** Rasterizes the SVG to ImageData at 2× scale (for outline-trace renderer) */
export async function rasterizeSvg(state: SvgState): Promise<ImageData> {
  const scaledW = state.width * RENDER_SCALE
  const { doc, renderedHeight } = makeTransformedDoc(state)
  const svgStr = new XMLSerializer().serializeToString(doc)
  const scaledH = renderedHeight * RENDER_SCALE

  const dataUrl = `data:image/svg+xml;base64,${svgToBase64(svgStr)}`
  const canvas = new OffscreenCanvas(scaledW, scaledH)
  const ctx = canvas.getContext('2d')!

  const img = await loadImage(dataUrl)
  const bitmap = await createImageBitmap(img, { resizeWidth: scaledW, resizeHeight: scaledH })

  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, scaledW, scaledH)
  ctx.drawImage(bitmap, 0, 0, scaledW, scaledH)

  return ctx.getImageData(0, 0, scaledW, scaledH)
}

// ---------------------------------------------------------------------------
// Paper.js helpers
// ---------------------------------------------------------------------------

/** Converts an SVG string to Paper.js JSON using an isolated scope */
export function svgStringToJson(svgString: string): string {
  // Remove <image> elements since they cannot be rendered or even instantiated
  const doc = new DOMParser().parseFromString(svgString, 'image/svg+xml')
  doc.querySelectorAll('image').forEach(el => el.remove())
  const cleanSvg = new XMLSerializer().serializeToString(doc)

  const scope = new paper.PaperScope()
  scope.setup({ width: 1000, height: 1000 } as paper.Size)
  const svg = scope.project.importSVG(cleanSvg, {
    expandShapes: true,
    applyMatrix: true,
  })
  const json = svg.exportJSON()
  scope.project.clear()
  return json
}

// Chrome's hardware-accelerated canvas silently skips stroking a single path
// beyond ~1.5–2M segments (e.g. finiteCurve's one continuous line at high
// resolution), leaving the preview blank. Stay well under that.
const MAX_PREVIEW_PATH_SEGMENTS = 500_000

/** Splits overly long paths into consecutive chunks that share endpoints */
function splitLongPaths(scope: paper.PaperScope) {
  scope.project.getItems({ class: scope.Path, match: (item: any) => item.segments.length > MAX_PREVIEW_PATH_SEGMENTS })
    .forEach((path: any) => {
      const segments = path.closed ? [...path.segments, path.firstSegment] : path.segments
      for (let i = 0; i < segments.length - 1; i += MAX_PREVIEW_PATH_SEGMENTS) {
        const chunk = new scope.Path({ segments: segments.slice(i, i + MAX_PREVIEW_PATH_SEGMENTS + 1), insert: false })
        chunk.style = path.style
        chunk.insertBelow(path)
      }
      path.remove()
    })
}

/** Converts Paper.js JSON back to a canvas data URL for preview.
 *  penWidthMm: physical pen stroke width — used to set correct stroke thickness and
 *  upscale the canvas so thin strokes remain visible. Defaults to 1mm.
 *  strokeColor: marker colour, black by default. */
export function jsonToPreviewDataUrl(json: string, width: number, height: number, penWidthMm = 1, strokeColor?: string): string {
  return layersToPreviewDataUrl([{ json, color: strokeColor }], width, height, penWidthMm)
}

/** Like jsonToPreviewDataUrl, for several passes drawn over each other with different
 *  markers. Each pass multiplies onto the ones below it, so overlapping inks darken the way
 *  real ink does and each pass's white background leaves the others untouched. */
export function channelsToPreviewDataUrl(
  channels: { json: string; color: string }[],
  width: number,
  height: number,
  penWidthMm = 1,
): string {
  return layersToPreviewDataUrl(channels, width, height, penWidthMm, 'multiply')
}

function layersToPreviewDataUrl(
  layers: { json: string; color?: string }[],
  width: number,
  height: number,
  penWidthMm: number,
  blendMode?: string,
): string {
  // Scale canvas up so that penWidthMm renders as at least 1.5px
  const scale = Math.min(3, Math.max(1, 1.5 / penWidthMm))
  const canvas = document.createElement('canvas')
  canvas.width  = Math.round(width  * scale)
  canvas.height = Math.round(height * scale)
  canvas.style.display = 'none'
  document.body.appendChild(canvas)

  const scope = new paper.PaperScope()
  scope.setup(canvas)
  // Scale the view so the drawing fills the upscaled canvas
  scope.view.zoom = scale
  scope.view.center = new paper.Point(width / 2, height / 2)
  for (const { json, color } of layers) {
    const before = scope.project.layers.length
    scope.project.importJSON(json)
    const imported = scope.project.layers.slice(before)
    for (const layer of imported) {
      // Override stroke width to match actual pen so ink coverage per area is correct
      layer.getItems({ match: (item: any) => item.strokeColor != null })
        .forEach((item: any) => {
          item.strokeWidth = penWidthMm
          // Recolour pen strokes only, not the background's transparent outline
          if (color && item.strokeColor.alpha > 0) item.strokeColor = new scope.Color(color)
        })
      if (blendMode) (layer as any).blendMode = blendMode
    }
  }
  splitLongPaths(scope)
  ;(scope.view as unknown as { draw(): void }).draw()
  const dataUrl = canvas.toDataURL()

  scope.project.clear()
  document.body.removeChild(canvas)
  return dataUrl
}

// ---------------------------------------------------------------------------
// Internal utils
// ---------------------------------------------------------------------------

function convertUnitsToPx(dimension: string): number {
  const factors: Record<string, number> = {
    pt: 1.3333, pc: 16, in: 96, cm: 37.795, mm: 3.7795, px: 1,
  }
  const match = dimension.match(/([\d.]+)([a-z%]*)/i)
  if (!match) throw new Error(`Invalid dimension: "${dimension}"`)
  const value = parseFloat(match[1])
  const unit = match[2] || 'px'
  return value * (factors[unit] ?? 1)
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}
