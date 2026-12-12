import { getLocalHome, getPlacement } from '../drawingArea'
import { rasterizeImage } from '../rasterControl'
import { computeImageBoundsMm, listenForRendererResult, type ExecuteOpts, type RendererDefinition } from './index'

async function execute({ imageState, params, backendState, onStatus, worker }: ExecuteOpts) {
  if (!imageState) throw new Error('cmykZigZag requires imageState')
  const placement = getPlacement(backendState, imageState.width)
  onStatus('Loading image')
  const imageData = await rasterizeImage(imageState)
  const resultPromise = listenForRendererResult(worker, onStatus)

  const { heightMm, imageLeft, imageTop, imageRight, imageBottom } = computeImageBoundsMm(imageState, imageData)

  worker.postMessage(
    {
      type: 'renderCmykZigZag',
      imageData,
      widthMm: imageState.width,
      heightMm,
      ...getLocalHome(backendState, placement),
      placement,
      lineSpacing: Number(params['lineSpacing'] ?? 4),
      amplitude: Number(params['amplitude'] ?? 2),
      brightness: Number(params['brightness'] ?? 0),
      contrast: Number(params['contrast'] ?? 0),
      blackPoint: Number(params['blackPoint'] ?? 0) / 100,
      whitePoint: Number(params['whitePoint'] ?? 100) / 100,
      gamma: Number(params['gamma'] ?? 1),
      angleOffset: Number(params['angleOffset'] ?? 0),
      liftBelow: Number(params['liftBelow'] ?? 5) / 100,
      continuousPath: Boolean(params['continuousPath'] ?? true),
      imageLeft,
      imageTop,
      imageRight,
      imageBottom,
    },
    [imageData.data.buffer],
  )
  return resultPromise
}

export const cmykZigZagRenderer: RendererDefinition = {
  id: 'cmykZigZag',
  label: 'CMYK Zig-Zag',
  description: 'Colour photo as four zig-zag passes — cyan, magenta, yellow and black markers, each at its own angle',
  inputType: 'raster',
  params: [
    { type: 'row', items: [
      { type: 'slider', id: 'lineSpacing', label: 'Spacing (mm)', min: 1, max: 20, step: 1, default: 4 },
      { type: 'slider', id: 'amplitude', label: 'Amplitude (mm)', min: 0.5, max: 10, step: 0.5, default: 2 },
    ]},
    { type: 'row', items: [
      { type: 'slider', id: 'brightness', label: 'Brightness', min: -100, max: 100, step: 5, default: 0 },
      { type: 'slider', id: 'contrast', label: 'Contrast', min: -100, max: 100, step: 5, default: 0 },
    ]},
    { type: 'row', items: [
      { type: 'slider', id: 'blackPoint', label: 'Black Point', min: 0, max: 90, step: 5, default: 0 },
      { type: 'slider', id: 'whitePoint', label: 'White Point', min: 10, max: 100, step: 5, default: 100 },
      { type: 'slider', id: 'gamma', label: 'Gamma', min: 0.3, max: 3, step: 0.1, default: 1 },
    ]},
    { type: 'row', items: [
      { type: 'slider', id: 'angleOffset', label: 'Angle Offset (°)', min: -45, max: 45, step: 5, default: 0 },
      { type: 'slider', id: 'liftBelow', label: 'Lift Below (%)', min: 0, max: 30, step: 1, default: 5 },
      { type: 'checkbox', id: 'continuousPath', label: 'Link Scan Lines', default: true },
    ]},
  ],
  // Light to dark, the order to draw them in: a light marker never drags through dark ink
  channels: [
    { id: 'yellow', label: 'Yellow', color: '#f2c200' },
    { id: 'magenta', label: 'Magenta', color: '#e0218a' },
    { id: 'cyan', label: 'Cyan', color: '#00a0e0' },
    { id: 'black', label: 'Black', color: '#222222' },
  ],
  execute,
}
