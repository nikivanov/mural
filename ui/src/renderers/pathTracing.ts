import { getLocalHome, getPlacement } from '../drawingArea'
import { svgStringToJson, getTransformedSvgString, getRenderedHeight } from '../svgControl'
import {
  getInfillDensity,
  listenForRendererResult,
  type RendererDefinition,
  type ExecuteOpts,
} from './index'

async function execute({ svgState, params, backendState, onStatus, worker }: ExecuteOpts) {
  if (!svgState) throw new Error('pathTracing requires svgState')
  const placement = getPlacement(backendState, svgState.width)
  const svgString = getTransformedSvgString(svgState)
  onStatus('Preparing SVG')
  const svgJson = svgStringToJson(svgString)
  const height = getRenderedHeight(svgState)

  const resultPromise = listenForRendererResult(worker, onStatus)

  worker.postMessage({
    type: 'renderSvg',
    svgJson,
    width: svgState.width,
    height,
    svgWidth: svgState.width,
    svgHeight: height,
    ...getLocalHome(backendState, placement),
    placement,
    infillDensity: getInfillDensity(params),
    flattenPaths: Boolean(params['flattenPaths']),
  })

  return resultPromise
}

export const pathTracingRenderer: RendererDefinition = {
  id: 'pathTracing',
  label: 'Path Tracing',
  description: 'Works well for most drawings',
  inputType: 'svg',
  params: [
    { type: 'slider', id: 'infillDensity', label: 'Infill Density', min: 0, max: 4, step: 1, default: 0 },
    { type: 'checkbox', id: 'flattenPaths', label: 'Flatten paths', default: false },
  ],
  execute,
}
