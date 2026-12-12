import { rasterizeImage } from '../rasterControl'
import { cmykInks } from '../types'
import { computeImageBoundsMm, listenForRendererResult, type ExecuteOpts, type RendererDefinition, type RendererParam } from './index'

async function execute({ imageState, params, backendState, onStatus, worker }: ExecuteOpts) {
  if (!imageState) throw new Error('rasterZigZag requires imageState')
  onStatus('Loading image')
  const imageData = await rasterizeImage(imageState)
  const resultPromise = listenForRendererResult(worker, onStatus)

  const { heightMm, imageLeft, imageTop, imageRight, imageBottom } = computeImageBoundsMm(imageState, imageData)

  worker.postMessage(
    {
      type: 'renderRasterZigZag',
      ink: params['ink'],
      showFullColor: params.ink && params.showFullColor ? true : undefined,
      imageData,
      widthMm: imageState.width,
      heightMm,
      homeX: backendState.homeX ?? 0,
      homeY: backendState.homeY ?? 0,
      lineSpacing: Number(params['lineSpacing'] ?? 8),
      amplitude: Number(params['amplitude'] ?? 3),
      brightness: Number(params['brightness'] ?? 0),
      contrast: Number(params['contrast'] ?? 0),
      blackPoint: Number(params['blackPoint'] ?? 0) / 100,
      whitePoint: Number(params['whitePoint'] ?? 100) / 100,
      gamma: Number(params['gamma'] ?? 1),
      angle: Number(params['angle'] ?? 0),
      continuousPath: Boolean(params['continuousPath'] ?? false),
      liftOnTransparent: Boolean(params['liftOnTransparent'] ?? false),
      imageLeft,
      imageTop,
      imageRight,
      imageBottom,
    },
    [imageData.data.buffer],
  )
  return resultPromise
}

function zigZagParams(cmyk: boolean): RendererParam[] {
  const angle = { type: 'slider', id: 'angle', label: 'Angle (°)', min: -90, max: 90, step: 15, default: 0 } as const
  return [
    { type: 'row', items: [
      { type: 'slider', id: 'lineSpacing', label: 'Spacing (mm)', min: 1, max: 20, step: 1, default: 5 },
      {
        type: 'slider', id: 'amplitude', label: cmyk ? 'Amplitude (mm, 0 = auto)' : 'Amplitude (mm)',
        min: cmyk ? 0 : 0.5, max: 10, step: 0.5, default: cmyk ? 0 : 3,
      },
    ]},
    { type: 'row', items: [
      { type: 'slider', id: 'brightness', label: 'Brightness', min: -100, max: 100, step: 5, default: cmyk ? -5 : 0 },
      { type: 'slider', id: 'contrast', label: 'Contrast', min: -100, max: 100, step: 5, default: cmyk ? 75 : 0 },
    ]},
    { type: 'row', items: [
      { type: 'slider', id: 'blackPoint', label: 'Black Point', min: 0, max: 90, step: 5, default: 0 },
      { type: 'slider', id: 'whitePoint', label: 'White Point', min: 10, max: 100, step: 5, default: 100 },
      { type: 'slider', id: 'gamma', label: 'Gamma', min: 0.3, max: 3, step: 0.1, default: 1 },
    ]},
    cmyk ? angle : { type: 'row', items: [
      angle,
      { type: 'checkbox', id: 'liftOnTransparent', label: 'Lift On Transparent', default: false },
      { type: 'checkbox', id: 'continuousPath', label: 'Link Scan Lines', default: true },
    ]},
  ]
}

export const rasterZigZagRenderer: RendererDefinition = {
  id: 'rasterZigZag',
  label: 'Raster Zig-Zag',
  description: 'Converts a photo to zig-zag scan lines — darker areas = taller zig-zags',
  inputType: 'raster',
  params: zigZagParams(false),
  execute,
}

export const cmykZigZagRenderer: RendererDefinition = {
  id: 'cmykZigZag',
  label: 'CMYK Zig-Zag',
  description: 'Draw one ink pass at a time. Keep the same placement for all four markers.',
  inputType: 'raster',
  params: [
    {
      type: 'select', id: 'ink', label: 'Ink pass', default: 'Y',
      options: Object.entries(cmykInks).map(([value, { name }]) => ({ value, label: name })),
    },
    ...zigZagParams(true),
  ],
  execute,
}
