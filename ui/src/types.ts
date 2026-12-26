export type Phase =
  | 'RetractBelts'
  | 'SelectDrawingArea'
  | 'ExtendToHome'
  | 'PenCalibration'
  | 'Workspace'
  | 'Drawing'
  /** Parked in the middle of a drawing, waiting for the pen to be swapped */
  | 'PenSwap'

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
  /** Only while a drawing is running */
  penSwap?: PenSwapState
  /** Commands have been uploaded since the last restart */
  hasCommands?: boolean
  /** The rectangle whose corners were marked last, in safe-area coordinates (mm) */
  markedRect?: Rect
  freeKb?: number
  /** The multicolor run in progress, once one of its layers has started drawing */
  run?: RunState
}

/** When Mural stops a drawing by itself to have its pen swapped */
export type PenSwapMode = 'off' | 'distance' | 'time'

export interface PenSwapInterval {
  mode: PenSwapMode
  /** distance: meters drawn with the pen down; time: minutes spent drawing */
  every: number
}

export interface PenSwapState extends PenSwapInterval {
  /** due: finishing the line first. moving: on the way to the park position. waiting: parked,
   *  the phase is PenSwap. returning: on the way back to where the drawing stopped. */
  status: 'none' | 'due' | 'moving' | 'waiting' | 'returning'
  /** How much of the interval is used up, in its unit */
  elapsed: number
}

/** Where Mural parks for pen swaps and once a drawing is done: home, or a corner or edge midpoint of the
 *  drawing area. Sent as /run's park parameter. */
export type ParkPosition =
  | 'topLeft' | 'topCenter' | 'topRight'
  | 'middleLeft' | 'home' | 'middleRight'
  | 'bottomLeft' | 'bottomCenter' | 'bottomRight'

/** What the UI saves on Mural to rebuild a multicolor drawing after a restart or reload.
 *  The firmware stores it as is. */
export interface RunMeta {
  v: 1
  /** New for every set of settings, to tell whether Mural already has this run's image */
  id: string
  rendererId: string
  inputType: 'svg' | 'raster'
  params: Record<string, number | boolean | string>
  /** Image pan / zoom, see AffineTransform */
  transform: [number, number, number, number, number, number]
  /** The drawing area the image was fitted to */
  area: Omit<DrawingArea, 'name'>
  /** The file the user chose; its bytes are saved on Mural's SD card */
  source: { name: string; type: string }
}

/** A multicolor run as Mural reports it */
export interface RunState {
  meta: RunMeta
  /** Layer (channel) ids in drawing order */
  layers: string[]
  done: string[]
  /** Layer being drawn, or interrupted by a restart when Mural isn't busy */
  current: string | null
  /** False until the user chooses to resume a run saved before Mural restarted */
  resumed: boolean
}

/** The firmware running on Mural, the updates it found and how installing one is going */
export interface FirmwareState {
  /** "dev" for local builds */
  version: string
  /** The channel Mural gets updates from */
  channel: string
  status: 'idle' | 'installing' | 'failed'
  /** Of the install, 0-100 */
  progress: number
  /** Why the install failed */
  error: string
  /** How looking for updates on GitHub is going */
  check: 'checking' | 'done' | 'failed'
  checkError: string
  /** The channel has a newer version for this Mural */
  available: boolean
  /** As of the last check that worked */
  channels: FirmwareChannel[]
}

export interface FirmwareChannel {
  id: string
  name: string
  version: string
  /** Compared to the installed version; unknown for local builds */
  order: 'newer' | 'same' | 'older' | 'unknown'
  /** There's a build for this Mural's controller board */
  forThisBoard: boolean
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
  channel?: DrawingLayer
  /** For multi-channel renderers: every channel with strokes, in drawing order, so the next one
   *  can be drawn without rendering again */
  layers?: (DrawingLayer & { commands: string })[]
  /** For multi-channel renderers: what to save on Mural so the run can be resumed */
  runMeta?: RunMeta
}

export interface DrawingLayer {
  id: string
  label: string
  color: string
}

export interface RenderResult {
  commands: string[]
  svgJson: string
  distance: number
  drawDistance: number
  penLiftCount: number
  /** Multi-channel renderers: one drawing per channel. The top-level distances are their totals. */
  channels?: ChannelResult[]
  /** Renderers whose layers come from the image's colors: how many distinct colors it draws with,
   *  before close ones were merged */
  sourceColorCount?: number
}

/** One channel of a multi-channel render, drawn as its own job with its own marker */
export interface ChannelResult {
  id: string
  /** Renderers whose layers come from the image: the marker color */
  color?: string
  /** Renderers whose layers come from the image: the image's colors drawn in this layer (hex, no '#') */
  members?: string[]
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
