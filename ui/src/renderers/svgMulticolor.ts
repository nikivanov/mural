import { getLocalHome, getPlacement } from '../drawingArea'
import { svgStringToJson, getTransformedSvgString, getRenderedHeight } from '../svgControl'
import { describeColorChannels } from '../colorNames'
import {
  getInfillDensity,
  listenForRendererResult,
  type RendererDefinition,
  type ExecuteOpts,
} from './index'

async function execute({ svgState, params, backendState, onStatus, worker }: ExecuteOpts) {
  if (!svgState) throw new Error('svgMulticolor requires svgState')
  const placement = getPlacement(backendState, svgState.width)
  const svgString = getTransformedSvgString(svgState)
  onStatus('Preparing SVG')
  const svgJson = svgStringToJson(svgString)
  const height = getRenderedHeight(svgState)

  const resultPromise = listenForRendererResult(worker, onStatus)

  worker.postMessage({
    type: 'renderSvgMulticolor',
    svgJson,
    width: svgState.width,
    height,
    svgWidth: svgState.width,
    svgHeight: height,
    ...getLocalHome(backendState, placement),
    placement,
    infillDensity: getInfillDensity(params),
    flattenPaths: Boolean(params['flattenPaths'] ?? true),
    mergeColors: Boolean(params['mergeColors'] ?? true),
    mergeThreshold: Number(params['mergeThreshold'] ?? 10),
  })

  return resultPromise
}

export const svgMulticolorRenderer: RendererDefinition = {
  id: 'svgMulticolor',
  label: 'Multicolor Path Tracing',
  description: 'Path tracing with one layer per color, each drawn with its own marker',
  inputType: 'svg',
  params: [
    { type: 'slider', id: 'infillDensity', label: 'Infill Density', min: 0, max: 4, step: 1, default: 0 },
    // On by default: hidden parts of shapes under other colors would otherwise be drawn through them
    { type: 'checkbox', id: 'flattenPaths', label: 'Flatten paths', default: true },
    {
      type: 'row',
      items: [
        { type: 'checkbox', id: 'mergeColors', label: 'Merge similar colors', default: true },
        {
          type: 'slider',
          id: 'mergeThreshold',
          label: 'Merge threshold',
          min: 1,
          max: 50,
          step: 1,
          default: 10,
          disabledWhen: { id: 'mergeColors', value: false },
        },
      ],
    },
  ],
  dynamicChannels: true,
  describeChannels: describeColorChannels,
  execute,
}
