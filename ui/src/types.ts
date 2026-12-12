export type Phase =
  | 'RetractBelts'
  | 'SelectDrawingArea'
  | 'ExtendToHome'
  | 'PenCalibration'
  | 'Workspace'
  | 'Drawing'

/** A rectangle in mm */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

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
  /** The bot knows where it is: the belts were retracted and it moved to its home position */
  homed?: boolean
  /** The pen has been calibrated since the last restart */
  penReady?: boolean
  penDistance?: number
  /** A drawing or marking job is running */
  busy?: boolean
  job?: 'draw' | 'mark' | 'none'
  /** Drawing progress, 0-100 */
  progress?: number
  /** Commands have been uploaded since the last restart */
  hasCommands?: boolean
  /** The rectangle whose corners were marked last, in safe-area coordinates (mm) */
  markedRect?: Rect
  freeKb?: number
}

/** Internal UI phase — extends backend phases with SVG pipeline sub-states */
export type UiPhase =
  | 'loading'
  | Phase
  /** Area list opened from the workspace */
  | 'ChooseArea'
  | 'EditDrawingArea'
  | 'InputSelect'
  | 'SvgSelect'
  | 'RasterSelect'
  | 'ChooseRenderer'
  | 'DrawingPreview'
  | 'UploadProgress'
  | 'ReadyToDraw'

/** Something the user asked the bot to do that has to wait for setup to finish */
export type BotAction = 'markArea' | 'markDrawing' | 'draw'

/** A rendered drawing the user accepted, in drawing-area coordinates (mm) */
export interface AcceptedDrawing {
  commands: string
  /** Preview image covering width × height mm from the area's top-left corner */
  previewUrl: string
  width: number
  height: number
  /** Extent of the pen-down strokes; null if nothing is drawn */
  bounds: Rect | null
  /** For multi-channel renderers: the one channel these commands draw, i.e. which marker to load */
  channel?: { label: string; color: string }
}

export type InfillDensity = 0 | 1 | 2 | 3 | 4

export interface RenderResult {
  commands: string[]
  svgJson: string
  distance: number
  drawDistance: number
  penLiftCount: number
  /** Multi-channel renderers: one drawing per channel. The top-level distances are their totals. */
  channels?: ChannelResult[]
}

/** One channel of a multi-channel render, drawn as its own job with its own marker */
export interface ChannelResult {
  id: string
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
