import { type AffineTransform, DEFAULT_TRANSFORM } from './svgControl'
import type { DrawingArea } from './types'
import { fitDrawing } from './drawingArea'

export type { AffineTransform }

const PREVIEW_SIZE = 800 // preview canvas width in px

export interface RasterImageState {
  /** Source File object */
  file: File
  /** Object URL for the raw file — call URL.revokeObjectURL on cleanup */
  previewUrl: string
  /** Canvas width in mm: the drawing area's width */
  width: number
  /** Canvas height in mm: the image's height at the area width, or the area's max height
   *  if it had to be scaled down to fit. A scaled-down image is centred horizontally. */
  height: number
  /** Original image pixel width */
  naturalWidth: number
  /** Original image pixel height */
  naturalHeight: number
  /** Current pan/zoom/crop transform */
  transform: AffineTransform
}

/** Create a RasterImageState from an uploaded file */
export async function parseRasterImage(file: File, area: DrawingArea): Promise<RasterImageState> {
  const bitmap = await createImageBitmap(file)
  const naturalWidth = bitmap.width
  const naturalHeight = bitmap.height
  bitmap.close()

  const { height } = fitDrawing(naturalHeight / naturalWidth, area)
  const width = area.width
  const previewUrl = URL.createObjectURL(file)

  return {
    file,
    previewUrl,
    width,
    height,
    naturalWidth,
    naturalHeight,
    transform: [...DEFAULT_TRANSFORM] as AffineTransform,
  }
}

/** Fits the image to a different drawing area, keeping where the user moved and zoomed it. */
export async function refitRaster(state: RasterImageState, area: DrawingArea): Promise<RasterImageState> {
  return { ...(await parseRasterImage(state.file, area)), transform: state.transform }
}

/** Where the untransformed image sits on the canvas, as fractions of the canvas width:
 *  it's narrower than the canvas when it was scaled down to fit the max height. */
export function getRasterImageLayout(state: RasterImageState): { widthFraction: number; left: number } {
  const imageWidthMm = state.height * (state.naturalWidth / state.naturalHeight)
  const widthFraction = Math.min(1, imageWidthMm / state.width)
  return { widthFraction, left: (1 - widthFraction) / 2 }
}

/** Image size in mm before any zoom */
export function getRasterImageSizeMm(state: RasterImageState): { width: number; height: number } {
  return { width: state.width * getRasterImageLayout(state).widthFraction, height: state.height }
}

/** Height (mm) of the drawing canvas after the transform is applied — mirrors
 *  the canvas expansion in rasterizeImage when the image is shifted down. */
export function getRasterRenderedHeight(state: RasterImageState): number {
  const H = state.naturalHeight
  const extraH = state.transform[5] > 0 ? Math.round(state.transform[5] * H) : 0
  return (H + extraH) * (state.height / H)
}

/**
 * Render a transformed preview of the image. Returns a blob URL — caller must
 * revoke it when done (URL.revokeObjectURL).
 *
 * Transform semantics (same as SVG):
 *   t[0]/t[3] = scale (1 = image at its fitted size: canvas height, centred horizontally)
 *   t[4]      = x offset as fraction of canvas width  (positive = shift right)
 *   t[5]      = y offset as fraction of canvas height (positive = shift down)
 * Areas not covered by the image appear white (= blank canvas = no drawing).
 */
export async function getRasterPreviewDataUrl(state: RasterImageState): Promise<string> {
  const t = state.transform
  const W = PREVIEW_SIZE
  const H = Math.round(W * (state.height / state.width))
  const extraH = t[5] > 0 ? Math.round(t[5] * H) : 0
  const { widthFraction, left } = getRasterImageLayout(state)

  const bitmap = await createImageBitmap(state.file)
  const canvas = new OffscreenCanvas(W, H + extraH)
  const ctx = canvas.getContext('2d')!

  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, W, H + extraH)
  ctx.drawImage(bitmap, (left + t[4]) * W, t[5] * H, t[0] * widthFraction * W, t[3] * H)
  bitmap.close()

  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
  return URL.createObjectURL(blob)
}

/**
 * Render image to full-resolution ImageData for sending to the worker, with
 * the current transform applied (pan / zoom / crop).
 */
export async function rasterizeImage(state: RasterImageState): Promise<ImageData> {
  const t = state.transform
  // Keep the image at its native resolution; the canvas widens around it if it was
  // scaled down to fit the area's max height.
  const { widthFraction, left } = getRasterImageLayout(state)
  const W = Math.round(state.naturalWidth / widthFraction)
  const H = state.naturalHeight
  const extraH = t[5] > 0 ? Math.round(t[5] * H) : 0

  const bitmap = await createImageBitmap(state.file)
  const canvas = new OffscreenCanvas(W, H + extraH)
  const ctx = canvas.getContext('2d')!

  // No white fill — preserve source alpha so the worker can distinguish
  // transparent pixels (pen lift) from opaque white pixels (flat line).
  ctx.drawImage(bitmap, (left + t[4]) * W, t[5] * H, t[0] * widthFraction * W, t[3] * H)
  bitmap.close()

  return ctx.getImageData(0, 0, W, H + extraH)
}
