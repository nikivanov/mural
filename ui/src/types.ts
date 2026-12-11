export type Phase =
  | 'RetractBelts'
  | 'SelectDrawingArea'
  | 'ExtendToHome'
  | 'PenCalibration'
  | 'SvgSelect'
  | 'BeginDrawing'

/** A drawing area: a sub-rectangle of the safe area, positioned relative to its top-left corner (mm). */
export interface DrawingArea {
  /** Set for areas saved on the SD card */
  name?: string
  /** Distance between the hangers */
  topDistance: number
  x: number
  y: number
  width: number
  /** null = no limit, the drawing's own height decides */
  maxHeight: number | null
}

export interface BackendState {
  phase: Phase
  topDistance?: number
  pulleyDiameter?: number
  safeWidth?: number
  safeXFraction: number
  safeYFraction: number
  /** Active drawing area, relative to the safe area (mm). Absent until one is chosen. */
  areaX?: number
  areaY?: number
  areaWidth?: number
  /** -1 = unlimited */
  areaMaxHeight?: number
  /** Home position in safe-area coordinates (mm) */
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
  | 'EditDrawingArea'
  | 'InputSelect'
  | 'RasterSelect'
  | 'ChooseRenderer'
  | 'DrawingPreview'
  | 'UploadProgress'
  | 'DrawingBegan'

export type InfillDensity = 0 | 1 | 2 | 3 | 4

export interface RenderResult {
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
