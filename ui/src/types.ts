export type Phase =
  | 'RetractBelts'
  | 'SetTopDistance'
  | 'ExtendToHome'
  | 'PenCalibration'
  | 'SvgSelect'
  | 'BeginDrawing'

export interface BackendState {
  phase: Phase
  topDistance?: number
  pulleyDiameter?: number
  safeWidth?: number
  safeXFraction: number
  safeYFraction: number
  homeX?: number
  homeY?: number
  moving?: boolean
  startedHoming?: boolean
  freeKb?: number
}

/** Internal UI phase — extends backend phases with SVG pipeline sub-states */
export type UiPhase =
  | 'loading'
  | Phase
  | 'InputSelect'
  | 'RasterSelect'
  | 'ChooseRenderer'
  | 'DrawingPreview'
  | 'UploadProgress'
  | 'DrawingBegan'

export type InfillDensity = 0 | 1 | 2 | 3 | 4

export const cmykInks = {
  Y: { name: 'Yellow', color: '#ffff00' },
  M: { name: 'Magenta', color: '#ff00ff' },
  C: { name: 'Cyan', color: '#00ffff' },
  K: { name: 'Black', color: '#000000' },
} as const

export type CmykInk = keyof typeof cmykInks
export interface InkLayer {
  ink: CmykInk
  svgJson: string
}

export interface RenderResult {
  /** Preview geometry only. Commands and distances always describe the selected ink. */
  proofLayers?: InkLayer[]
  commands: string[]
  svgJson: string
  distance: number
  drawDistance: number
  penLiftCount: number
}

export interface WorkerMessage {
  type: 'status' | 'log' | 'vectorizer' | 'renderer'
  payload: unknown
}
