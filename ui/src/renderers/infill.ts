import type { RendererParam, RendererParamValue } from './index'

const DEFAULT_SPACING = 10

/** Settings for renderers that fill shapes with a crosshatch */
export const infillParams: RendererParam = {
  type: 'row',
  items: [
    { type: 'checkbox', id: 'infill', label: 'Infill', default: false },
    {
      type: 'slider',
      id: 'infillSpacing',
      label: 'Spacing (mm)',
      min: 2,
      max: 20,
      step: 1,
      default: DEFAULT_SPACING,
      disabledWhen: { id: 'infill', value: false },
    },
  ],
}

/** Distance between neighboring infill lines in mm, null for no infill */
export function getInfillSpacing(params: Record<string, RendererParamValue>): number | null {
  if (!params['infill']) return null
  const v = Number(params['infillSpacing'] ?? DEFAULT_SPACING)
  if (!Number.isFinite(v) || v < 1) throw new Error('Invalid infill spacing')
  return v
}

/** The spacings the infill density setting used to stand for, by density */
const LEGACY_DENSITY_SPACINGS = [null, 20, 15, 10, 7]

/** Converts settings saved in the browser or with a run when infill was a density from 0 to 4 */
export function upgradeInfillParams(
  params: Record<string, RendererParamValue>,
): Record<string, RendererParamValue> {
  if (!('infillDensity' in params)) return params
  const { infillDensity, ...rest } = params
  if ('infill' in rest) return rest
  const spacing = LEGACY_DENSITY_SPACINGS[Number(infillDensity)] ?? null
  return spacing === null ? { ...rest, infill: false } : { ...rest, infill: true, infillSpacing: spacing }
}
