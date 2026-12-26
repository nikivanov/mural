import type { BackendState, DrawingArea, FirmwareChannel, FirmwareState, Rect, ParkPosition, PenSwapInterval, RunMeta, RunState } from './types'
import { getSafeArea } from './drawingArea'

// ---------------------------------------------------------------------------
// Mock mode — activated automatically in dev when no backend is reachable
// ---------------------------------------------------------------------------
let _mockMode = false
let _mockState: BackendState = { phase: 'SelectDrawingArea', topDistance: -1, safeWidth: -1, homeX: 0, homeY: 0, safeXFraction: 0.2, safeYFraction: 0.25, pulleyDiameter: 10.14926 }
let _mockUploadedBlob: Blob | null = null
// Multicolor run: saved on start, reported once a layer starts, like the firmware's RunStore
let _mockRunSource: Blob | null = null
let _mockRun: RunState | null = null
let _mockAreas: DrawingArea[] = [
  { name: 'Whole wall', topDistance: 1667, x: 0, y: 0, width: 1000, maxHeight: null },
  { name: 'Poster', topDistance: 1667, x: 250, y: 100, width: 500, maxHeight: 700 },
]

// Survives a page reload, which ends a mock update
const MOCK_FIRMWARE_KEY = 'muralMockFirmware'
let _mockFirmware = { version: '2.0.0', channel: 'stable', status: 'idle' as FirmwareState['status'], progress: 0, checking: true }
Object.assign(_mockFirmware, JSON.parse(sessionStorage.getItem(MOCK_FIRMWARE_KEY) ?? '{}'))

function mockFirmwareState(): FirmwareState {
  const { version, channel, status, progress, checking } = _mockFirmware
  const releases = [
    { id: 'stable', name: 'Stable', version: '2.3.0' },
    { id: 'experimental', name: 'Experimental', version: '2.4.0-exp.1' },
  ]
  const channels = releases.map((r): FirmwareChannel => {
    // Good enough for these versions
    const order = version === 'dev' ? 'unknown' : r.version === version ? 'same' : r.version > version ? 'newer' : 'older'
    return { ...r, order, forThisBoard: true }
  })
  return {
    version, channel, status, progress, error: '',
    check: checking ? 'checking' : 'done',
    checkError: '',
    available: !checking && channels.some((c) => c.id === channel && c.order === 'newer'),
    channels: checking ? [] : channels,
  }
}

function updateMockFirmware(changes: Partial<typeof _mockFirmware>): FirmwareState {
  _mockFirmware = { ..._mockFirmware, ...changes }
  const { version, channel } = _mockFirmware
  sessionStorage.setItem(MOCK_FIRMWARE_KEY, JSON.stringify({ version, channel }))
  return mockFirmwareState()
}

function startMockCheck(): FirmwareState {
  setTimeout(() => updateMockFirmware({ checking: false }), 1000)
  return updateMockFirmware({ checking: true })
}

function startMockInstall(version: string) {
  updateMockFirmware({ status: 'installing', progress: 0 })
  const iv = setInterval(() => {
    const progress = _mockFirmware.progress + 25
    if (progress <= 100) {
      updateMockFirmware({ progress })
      return
    }
    clearInterval(iv)
    updateMockFirmware({ status: 'idle', progress: 0, version })
  }, 600)
}

// The mock forgets everything on a page reload, which makes a reload act like a Mural restart.
// The run survives it, like it survives a restart on the SD card.
const MOCK_RUN_KEY = 'muralMockRun'

function saveMockRun() {
  if (!_mockRun || !_mockRunSource) {
    sessionStorage.removeItem(MOCK_RUN_KEY)
    return
  }
  const run = _mockRun
  const reader = new FileReader()
  reader.onload = () => sessionStorage.setItem(MOCK_RUN_KEY, JSON.stringify({ run, source: reader.result }))
  reader.readAsDataURL(_mockRunSource)
}

async function loadMockRun() {
  const saved = sessionStorage.getItem(MOCK_RUN_KEY)
  if (!saved) return
  const { run, source } = JSON.parse(saved) as { run: RunState; source: string }
  _mockRun = { ...run, resumed: false }
  _mockRunSource = await (await fetch(source)).blob()
}

export async function enableMockMode(state: BackendState) {
  _mockMode = true
  _mockState = state
  startMockCheck()
  await loadMockRun()
}

export function isMockMode() { return _mockMode }

function mockDelay<T>(value: T, ms = 150): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms))
}

function mockRunStarted(run: RunState | null): boolean {
  return !!run && (run.done.length > 0 || run.current !== null)
}

/** The state with the run as the firmware reports it: only once a layer has started */
function withMockRun(s: BackendState): BackendState {
  return { ...s, run: mockRunStarted(_mockRun) ? { ..._mockRun! } : undefined }
}

function mockLayerDone(layer: string) {
  if (!_mockRun) return
  const done = _mockRun.done.includes(layer) ? _mockRun.done : [..._mockRun.done, layer]
  if (_mockRun.layers.every((l) => done.includes(l))) {
    _mockRun = null
    _mockRunSource = null
  } else {
    _mockRun = { ..._mockRun, done, current: null }
  }
  saveMockRun()
}

/** Moves a fake pen swap along. True while it holds the drawing up. */
function stepMockPenSwap(): boolean {
  const swap = _mockState.penSwap
  if (!swap) return false
  const update = (changes: Partial<typeof swap>, phase = _mockState.phase) => {
    _mockState = { ..._mockState, phase, penSwap: { ...swap, ...changes } }
  }
  switch (swap.status) {
    case 'due':
      update({ status: 'moving' })
      return true
    case 'moving':
      update({ status: 'waiting' }, 'PenSwap')
      return true
    case 'waiting':
      return true
    case 'returning':
      update({ status: 'none', elapsed: 0 })
      return true
    case 'none':
      if (swap.mode !== 'off') {
        // Fast enough to see two swaps in a drawing
        const elapsed = swap.elapsed + swap.every / 4
        update({ elapsed, status: elapsed >= swap.every ? 'due' : 'none' })
      }
      return false
  }
}

/** Runs a fake drawing / marking job, then returns to the workspace like the firmware does */
function startMockJob(job: 'draw' | 'mark', layer?: string, interval?: PenSwapInterval) {
  const penSwap = interval && { ...interval, status: 'none' as const, elapsed: 0 }
  _mockState = { ..._mockState, phase: 'Drawing', busy: true, job, progress: 0, penSwap }
  const iv = setInterval(() => {
    if (stepMockPenSwap()) return
    const progress = Math.min(100, (_mockState.progress ?? 0) + (job === 'draw' ? 10 : 50))
    _mockState = { ..._mockState, progress }
    if (progress >= 100) {
      clearInterval(iv)
      if (layer) {
        mockLayerDone(layer)
        // The marker has to be swapped after every layer
        _mockState = { ..._mockState, penReady: false, penDistance: -1 }
      }
      _mockState = { ..._mockState, phase: 'Workspace', busy: false, job: 'none', progress: 0, penSwap: undefined }
    }
  }, 1000)
}

/** Mirrors the firmware's phase transitions closely enough to click through the UI in dev */
function mockPost(url: string, body: Record<string, unknown>): Promise<unknown> {
  const s = _mockState
  switch (url) {
    case '/doneWithPhase':
      if (s.phase === 'RetractBelts') _mockState = { ...s, phase: 'ExtendToHome' }
      return mockDelay(_mockState)
    case '/extendToHome':
      _mockState = { ...s, startedHoming: true, moving: true }
      setTimeout(() => { _mockState = { ..._mockState, phase: 'PenCalibration', homed: true, moving: false } }, 1500)
      return mockDelay(1)
    case '/setPenDistance':
      if (s.phase === 'PenSwap') {
        _mockState = { ...s, phase: 'Drawing', penDistance: Number(body.angle), penSwap: { ...s.penSwap!, status: 'returning' } }
        return mockDelay(_mockState)
      }
      // While drawing this only fine-tunes the pen
      _mockState = { ...s, phase: s.phase === 'Drawing' ? 'Drawing' : 'Workspace', penReady: true, penDistance: Number(body.angle) }
      return mockDelay(_mockState)
    case '/swapPen':
      _mockState = { ...s, penSwap: { ...s.penSwap!, status: 'due' } }
      return mockDelay(_mockState)
    case '/keepPen':
      _mockState = { ...s, phase: 'Drawing', penSwap: { ...s.penSwap!, status: 'returning' } }
      return mockDelay(_mockState)
    case '/beginSetup':
      _mockState = body.penOnly === 'true'
        ? { ...s, phase: 'PenCalibration' }
        : { ...s, phase: 'RetractBelts', homed: false, startedHoming: false }
      return mockDelay(_mockState)
    case '/cancelSetup':
      _mockState = { ...s, phase: 'Workspace' }
      return mockDelay(_mockState)
    case '/markCorners': {
      const rect = { x: Number(body.x) + (s.areaX ?? 0), y: Number(body.y) + (s.areaY ?? 0), width: Number(body.width), height: Number(body.height) }
      _mockState = { ...s, markedRect: rect }
      startMockJob('mark')
      return mockDelay(_mockState)
    }
    case '/run': {
      const layer = body.layer ? String(body.layer) : undefined
      if (layer) {
        if (!_mockRun?.layers.includes(layer)) {
          return Promise.reject(new Error('The multicolor drawing this layer belongs to is no longer saved on Mural'))
        }
        _mockRun = { ..._mockRun, current: layer, resumed: true }
        saveMockRun()
      }
      startMockJob('draw', layer, { mode: (body.penSwap ?? 'off') as PenSwapInterval['mode'], every: Number(body.penSwapEvery ?? 0) })
      return mockDelay(withMockRun(_mockState))
    }
    case '/startRun':
      if (!_mockRunSource) return Promise.reject(new Error('Upload the image first'))
      _mockRun = { meta: JSON.parse(String(body.meta)), layers: String(body.layers).split(','), done: [], current: null, resumed: true }
      saveMockRun()
      return mockDelay(withMockRun(_mockState))
    case '/resumeRun':
      if (!mockRunStarted(_mockRun)) return Promise.reject(new Error('There is no multicolor drawing to resume'))
      _mockRun = { ..._mockRun!, resumed: true }
      return mockDelay(withMockRun(_mockState))
    case '/abandonRun':
      _mockRun = null
      _mockRunSource = null
      saveMockRun()
      return mockDelay(withMockRun(_mockState))
    case '/command':
      return mockDelay(body.command === 'raise' || body.command === 'lower' ? 1 : 'OK')
    default:
      return mockDelay('OK')
  }
}

// ---------------------------------------------------------------------------

async function post<T = BackendState>(url: string, body: Record<string, unknown> = {}): Promise<T> {
  if (_mockMode) {
    // Every state the mock hands back carries the run, like the firmware's getState
    return mockPost(url, body).then((v) =>
      v && typeof v === 'object' && 'phase' in v ? withMockRun(v as BackendState) : v,
    ) as Promise<T>
  }
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body as Record<string, string>).toString(),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(text || `${url} failed: ${res.status}`)
  try {
    return JSON.parse(text) as T
  } catch {
    return text as unknown as T
  }
}

async function get<T = BackendState>(url: string): Promise<T> {
  const res = await fetch(url)
  const text = await res.text()
  if (!res.ok) throw new Error(text || `${url} failed: ${res.status}`)
  try {
    return JSON.parse(text) as T
  } catch {
    return text as unknown as T
  }
}

export const getState = (): Promise<BackendState> => (_mockMode ? mockDelay(withMockRun(_mockState)) : get('/getState'))

export const doneWithPhase = (): Promise<BackendState> => post('/doneWithPhase')

interface StoredDrawingArea extends Omit<DrawingArea, 'maxHeight'> {
  maxHeight: number
}

function fromStored(areas: StoredDrawingArea[]): DrawingArea[] {
  return areas.map((a) => ({ ...a, maxHeight: a.maxHeight > 0 ? a.maxHeight : null }))
}

/** Drawing areas saved on the SD card */
export async function listDrawingAreas(): Promise<DrawingArea[]> {
  if (_mockMode) return [..._mockAreas]
  return fromStored(await get<StoredDrawingArea[]>('/drawingAreas'))
}

export async function deleteDrawingArea(name: string): Promise<DrawingArea[]> {
  if (_mockMode) {
    _mockAreas = _mockAreas.filter((a) => a.name !== name)
    return [..._mockAreas]
  }
  return fromStored(await post<StoredDrawingArea[]>('/deleteDrawingArea', { name }))
}

function areaParams(area: DrawingArea, name?: string, previousName?: string): Record<string, string> {
  return {
    topDistance: String(area.topDistance),
    x: String(area.x),
    y: String(area.y),
    width: String(area.width),
    maxHeight: String(area.maxHeight ?? -1),
    name: name ?? '',
    previousName: previousName ?? '',
  }
}

function mockSave(area: DrawingArea, name: string, previousName?: string) {
  _mockAreas = [..._mockAreas.filter((a) => a.name !== name && a.name !== previousName), { ...area, name }]
}

/** Saves the area to the SD card without using it, replacing any saved area with the same
 *  name. Pass previousName when editing a saved area so a rename replaces it. */
export async function saveDrawingArea(area: DrawingArea, name: string, previousName?: string): Promise<DrawingArea[]> {
  if (_mockMode) {
    mockSave(area, name, previousName)
    return [..._mockAreas]
  }
  return fromStored(await post<StoredDrawingArea[]>('/saveDrawingArea', areaParams(area, name, previousName)))
}

/** Uses the area for this drawing. A non-empty name also saves it to the SD card,
 *  like saveDrawingArea. */
export async function setDrawingArea(area: DrawingArea, name?: string, previousName?: string): Promise<BackendState> {
  if (_mockMode) {
    if (name) mockSave(area, name, previousName)
    const safe = getSafeArea(area.topDistance, _mockState.safeXFraction, _mockState.safeYFraction)
    const distanceChanged = area.topDistance !== _mockState.topDistance
    _mockState = {
      ..._mockState,
      phase: 'Workspace',
      ...(distanceChanged ? { homed: false, startedHoming: false, markedRect: undefined } : {}),
      topDistance: area.topDistance,
      safeWidth: safe.width,
      areaX: area.x,
      areaY: area.y,
      areaWidth: area.width,
      areaMaxHeight: area.maxHeight ?? -1,
      homeX: safe.width / 2,
      homeY: 350,
    }
    return withMockRun(_mockState)
  }
  return post('/setDrawingArea', areaParams(area, name, previousName))
}

export const setPulleyDiameter = (diameter: number): Promise<void> =>
  post<void>('/setPulleyDiameter', { diameter: String(diameter) })

export const extendToHome = (): Promise<number> => post<number>('/extendToHome')

export const setServo = (angle: number): Promise<void> =>
  post<void>('/setServo', { angle: String(angle) })

/** Finishes the pen calibration, or fine-tunes the lowered pen while Mural draws. During a pen swap
 *  the drawing then carries on. */
export const setPenDistance = (angle: number): Promise<BackendState> =>
  post('/setPenDistance', { angle: String(angle) })

export const estepsCalibration = (distanceMm: number): Promise<void> =>
  post<void>('/estepsCalibration', { distance: String(distanceMm) })

export const postMotorCommand = (command: string): Promise<void> =>
  post<void>('/command', { command })

/** Starts drawing the uploaded commands. Needs the bot homed and the pen calibrated.
 *  park: where Mural goes for pen swaps and once the drawing is done.
 *  penSwap: when Mural stops by itself to have its pen swapped.
 *  layer: the multicolor run's layer these commands draw, so Mural records its progress. */
export const run = (
  speed: number,
  park: ParkPosition,
  penSwap: PenSwapInterval,
  layer?: string,
): Promise<BackendState> =>
  post('/run', {
    speed: String(speed),
    park,
    penSwap: penSwap.mode,
    ...(penSwap.mode !== 'off' ? { penSwapEvery: String(penSwap.every) } : {}),
    ...(layer ? { layer } : {}),
  })

/** Stops the drawing for a pen swap as soon as the current move ends */
export const swapPen = (): Promise<BackendState> => post('/swapPen')

/** Ends a pen swap without a new pen: the drawing carries on with the calibration it had */
export const keepPen = (): Promise<BackendState> => post('/keepPen')

/** Saves a multicolor run for the source image uploaded with uploadRunSource. layers are the
 *  channel ids in drawing order. Replaces any saved run. */
export const startRun = (meta: RunMeta, layers: string[]): Promise<BackendState> =>
  post('/startRun', { meta: JSON.stringify(meta), layers: layers.join(',') })

/** Carries on with the run Mural saved before it restarted */
export const resumeRun = (): Promise<BackendState> => post('/resumeRun')

/** Deletes the saved run from Mural's SD card */
export const abandonRun = (): Promise<BackendState> => post('/abandonRun')

/** The saved run's source image. Mural refuses while it's drawing. */
export async function downloadRunSource(): Promise<Blob> {
  if (_mockMode) {
    if (!_mockRunSource) throw new Error('No multicolor drawing is saved')
    return mockDelay(_mockRunSource)
  }
  const res = await fetch('/runSource')
  if (!res.ok) throw new Error((await res.text()) || `Failed to download the image: ${res.status}`)
  return res.blob()
}

/** Starts the setup sub-flow from the workspace: retract, home and calibrate the pen, or
 *  only calibrate the pen of a homed bot. */
export const beginSetup = (penOnly: boolean): Promise<BackendState> =>
  post('/beginSetup', { penOnly: String(penOnly) })

/** Leaves the setup sub-flow and returns to the workspace */
export const cancelSetup = (): Promise<BackendState> => post('/cancelSetup')

/** Draws L-shaped marks at the corners of rect (drawing-area mm), armMm long */
export const markCorners = (rect: Rect, armMm: number): Promise<BackendState> =>
  post('/markCorners', {
    x: String(rect.x),
    y: String(rect.y),
    width: String(rect.width),
    height: String(rect.height),
    arm: String(armMm),
  })

const UPLOAD_CHUNK_SIZE = 32 * 1024
const UPLOAD_MAX_RETRIES = 3
const UPLOAD_RETRY_DELAY_MS = 500

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// Uploads one chunk as its own request, identified by its byte offset in
// the overall file so the server can apply a retry idempotently (see
// ChunkedUpload in the firmware). Resolves to the response text.
function sendChunk(url: string, chunk: Blob, offset: number, totalBytes: number, final: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const formData = new FormData()
    formData.append('file', chunk)

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(xhr.responseText)
      } else {
        reject(new Error(xhr.responseText || `Upload failed: ${xhr.status}`))
      }
    }

    xhr.onerror = () => reject(new Error('Upload network error'))
    const params = new URLSearchParams({
      offset: String(offset),
      totalBytes: String(totalBytes),
      final: String(final),
    })
    xhr.open('POST', `${url}?${params.toString()}`)
    xhr.send(formData)
  })
}

async function sendChunkWithRetry(
  url: string,
  chunk: Blob,
  offset: number,
  totalBytes: number,
  final: boolean,
): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await sendChunk(url, chunk, offset, totalBytes, final)
    } catch (err) {
      if (attempt >= UPLOAD_MAX_RETRIES) throw err
      await delay(UPLOAD_RETRY_DELAY_MS * (attempt + 1))
    }
  }
}

/** Uploads blob to url in chunks. Resolves to the last chunk's response text. */
async function uploadChunked(url: string, blob: Blob, onUploadProgress: (pct: number) => void): Promise<string> {
  const totalBytes = blob.size
  let offset = 0
  let response: string

  do {
    const end = Math.min(offset + UPLOAD_CHUNK_SIZE, totalBytes)
    const chunk = blob.slice(offset, end)
    const final = end === totalBytes
    response = await sendChunkWithRetry(url, chunk, offset, totalBytes, final)
    offset = end
    onUploadProgress(totalBytes === 0 ? 100 : Math.round((offset / totalBytes) * 100))
  } while (offset < totalBytes)

  return response
}

function mockUpload(onUploadProgress: (pct: number) => void, onDone: () => void): Promise<void> {
  return new Promise((resolve) => {
    let pct = 0
    const iv = setInterval(() => {
      pct = Math.min(100, pct + 20)
      onUploadProgress(pct)
      if (pct === 100) { clearInterval(iv); onDone(); resolve() }
    }, 80)
  })
}

export async function uploadCommands(
  blob: Blob,
  onUploadProgress: (pct: number) => void,
): Promise<BackendState> {
  if (_mockMode) {
    _mockUploadedBlob = blob
    await mockUpload(onUploadProgress, () => { _mockState = { ..._mockState, hasCommands: true } })
    return withMockRun(_mockState)
  }
  const response = await uploadChunked('/uploadCommands', blob, onUploadProgress)
  try {
    return JSON.parse(response) as BackendState
  } catch {
    throw new Error('Invalid upload response')
  }
}

/** Uploads the source image of a multicolor run. Deletes any saved run; call startRun next. */
export async function uploadRunSource(blob: Blob, onUploadProgress: (pct: number) => void): Promise<void> {
  if (_mockMode) {
    _mockRun = null
    _mockRunSource = null
    saveMockRun()
    await mockUpload(onUploadProgress, () => { _mockRunSource = blob })
    return
  }
  await uploadChunked('/uploadRunSource', blob, onUploadProgress)
}

// Mural goes away without closing its connections when it restarts
const FIRMWARE_TIMEOUT_MS = 5000

/** The firmware running on Mural, the updates it found and the state of an install */
export async function getFirmware(): Promise<FirmwareState> {
  if (_mockMode) return mockDelay(mockFirmwareState())
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FIRMWARE_TIMEOUT_MS)
  try {
    const res = await fetch('/firmware', { signal: controller.signal })
    if (!res.ok) throw new Error(`/firmware failed: ${res.status}`)
    return (await res.json()) as FirmwareState
  } finally {
    clearTimeout(timer)
  }
}

export async function setUpdateChannel(channel: string): Promise<FirmwareState> {
  if (_mockMode) return mockDelay(updateMockFirmware({ channel }))
  return post<FirmwareState>('/setUpdateChannel', { channel })
}

/** Has Mural look for updates now. Follow it with getFirmware. */
export async function checkForUpdates(): Promise<FirmwareState> {
  if (_mockMode) return mockDelay(startMockCheck())
  return post<FirmwareState>('/checkForUpdates')
}

/** Has Mural install its channel's firmware, which has to be this version, and restart. Follow it
 *  with getFirmware. */
export async function installFirmware(version: string): Promise<FirmwareState> {
  if (_mockMode) {
    startMockInstall(version)
    return mockDelay(mockFirmwareState())
  }
  return post<FirmwareState>('/installFirmware', { version })
}

export function downloadCommands(
  onProgress: (pct: number) => void,
): Promise<string> {
  if (_mockMode) {
    return new Promise((resolve) => {
      let pct = 0
      const iv = setInterval(async () => {
        pct = Math.min(100, pct + 20)
        onProgress(pct)
        if (pct === 100) {
          clearInterval(iv)
          resolve(_mockUploadedBlob ? await _mockUploadedBlob.text() : '')
        }
      }, 80)
    })
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()

    xhr.addEventListener('progress', (evt) => {
      if (evt.lengthComputable) {
        onProgress(Math.round((evt.loaded / evt.total) * 100))
      }
    })

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(xhr.responseText)
      } else {
        reject(new Error(`Download failed: ${xhr.status}`))
      }
    }

    xhr.onerror = () => reject(new Error('Download network error'))
    xhr.open('GET', '/downloadCommands')
    xhr.send()
  })
}

// Motor helpers
export const raiseBot = (): Promise<number> => post<number>('/command', { command: 'raise' })
export const lowerBot = (): Promise<number> => post<number>('/command', { command: 'lower' })

export const leftRetractDown = () => postMotorCommand('l-ret')
export const leftExtendDown = () => postMotorCommand('l-ext')
export const leftStop = () => postMotorCommand('l-0')
export const rightRetractDown = () => postMotorCommand('r-ret')
export const rightExtendDown = () => postMotorCommand('r-ext')
export const rightStop = () => postMotorCommand('r-0')
