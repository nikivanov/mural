import { getLocalHome, getPlacement } from '../drawingArea'
import { svgStringToJson, getTransformedSvgString, getRenderedHeight } from '../svgControl'
import { describeColorChannels } from '../colorNames'
import {
  listenForRendererResult,
  type RendererDefinition,
  type ExecuteOpts,
} from './index'
import { getInfillSpacing, infillParams } from './infill'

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
    infillSpacing: getInfillSpacing(params),
    flattenPaths: Boolean(params['flattenPaths'] ?? true),
    mergeColors: Boolean(params['mergeColors'] ?? true),
    mergeThreshold: Number(params['mergeThreshold'] ?? 10),
    colorGap: Number(params['colorGap'] ?? 0),
  })

  return resultPromise
}

export const svgMulticolorRenderer: RendererDefinition = {
  id: 'svgMulticolor',
  label: 'Multicolor Path Tracing',
  description: 'Path tracing with one layer per color, each drawn with its own marker',
  inputType: 'svg',
  params: [
    infillParams,
    // On by default: hidden parts of shapes under other colors would otherwise be drawn through them
    {
      type: 'row',
      items: [
        { type: 'checkbox', id: 'flattenPaths', label: 'Flatten paths', default: true },
        // Between pen centers, so the ink itself is closer. 0 turns it off.
        {
          type: 'slider',
          id: 'colorGap',
          label: 'Color gap (mm)',
          min: 0,
          max: 5,
          step: 0.5,
          default: 2,
          disabledWhen: { id: 'flattenPaths', value: false },
        },
      ],
    },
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
  runDefaults: { colorGap: 0 },
  dynamicChannels: true,
  describeChannels: describeColorChannels,
  execute,
}
