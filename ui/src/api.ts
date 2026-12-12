import type { BackendState, DrawingArea, Rect } from './types'
import { getSafeArea } from './drawingArea'

// ---------------------------------------------------------------------------
// Mock mode — activated automatically in dev when no backend is reachable
// ---------------------------------------------------------------------------
let _mockMode = false
let _mockState: BackendState = { phase: 'SelectDrawingArea', topDistance: -1, safeWidth: -1, homeX: 0, homeY: 0, safeXFraction: 0.2, safeYFraction: 0.25, pulleyDiameter: 10.14926 }
let _mockUploadedBlob: Blob | null = null
let _mockAreas: DrawingArea[] = [
  { name: 'Whole wall', topDistance: 1667, x: 0, y: 0, width: 1000, maxHeight: null },
  { name: 'Poster', topDistance: 1667, x: 250, y: 100, width: 500, maxHeight: 700 },
]

export function enableMockMode(state: BackendState) {
  _mockMode = true
  _mockState = state
}

export function isMockMode() { return _mockMode }

function mockDelay<T>(value: T, ms = 150): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms))
}

/** Runs a fake drawing / marking job, then returns to the workspace like the firmware does */
function startMockJob(job: 'draw' | 'mark') {
  _mockState = { ..._mockState, phase: 'Drawing', busy: true, job, progress: 0 }
  const iv = setInterval(() => {
    const progress = Math.min(100, (_mockState.progress ?? 0) + (job === 'draw' ? 10 : 50))
    _mockState = { ..._mockState, progress }
    if (progress >= 100) {
      clearInterval(iv)
      _mockState = { ..._mockState, phase: 'Workspace', busy: false, job: 'none', progress: 0 }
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
      _mockState = { ...s, phase: 'Workspace', penReady: true, penDistance: Number(body.angle) }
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
    case '/run':
      startMockJob('draw')
      return mockDelay(_mockState)
    case '/command':
      return mockDelay(body.command === 'raise' || body.command === 'lower' ? 1 : 'OK')
    default:
      return mockDelay('OK')
  }
}

// ---------------------------------------------------------------------------

async function post<T = BackendState>(url: string, body: Record<string, unknown> = {}): Promise<T> {
  if (_mockMode) return mockPost(url, body) as Promise<T>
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

export const getState = (): Promise<BackendState> => (_mockMode ? mockDelay(_mockState) : get('/getState'))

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
    return _mockState
  }
  return post('/setDrawingArea', areaParams(area, name, previousName))
}

export const setPulleyDiameter = (diameter: number): Promise<void> =>
  post<void>('/setPulleyDiameter', { diameter: String(diameter) })

export const extendToHome = (): Promise<number> => post<number>('/extendToHome')

export const setServo = (angle: number): Promise<void> =>
  post<void>('/setServo', { angle: String(angle) })

export const setPenDistance = (angle: number): Promise<BackendState> =>
  post('/setPenDistance', { angle: String(angle) })

export const estepsCalibration = (distanceMm: number): Promise<void> =>
  post<void>('/estepsCalibration', { distance: String(distanceMm) })

export const postMotorCommand = (command: string): Promise<void> =>
  post<void>('/command', { command })

/** Starts drawing the uploaded commands. Needs the bot homed and the pen calibrated. */
export const run = (speed: number): Promise<BackendState> => post('/run', { speed: String(speed) })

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
// WorkspacePhase::handleUpload).
function sendChunk(chunk: Blob, offset: number, totalBytes: number, final: boolean): Promise<BackendState> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const formData = new FormData()
    formData.append('commands', chunk)

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as BackendState)
        } catch {
          reject(new Error('Invalid upload response'))
        }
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
    xhr.open('POST', `/uploadCommands?${params.toString()}`)
    xhr.send(formData)
  })
}

async function sendChunkWithRetry(
  chunk: Blob,
  offset: number,
  totalBytes: number,
  final: boolean,
): Promise<BackendState> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await sendChunk(chunk, offset, totalBytes, final)
    } catch (err) {
      if (attempt >= UPLOAD_MAX_RETRIES) throw err
      await delay(UPLOAD_RETRY_DELAY_MS * (attempt + 1))
    }
  }
}

export async function uploadCommands(
  blob: Blob,
  onUploadProgress: (pct: number) => void,
): Promise<BackendState> {
  if (_mockMode) {
    _mockUploadedBlob = blob
    return new Promise((resolve) => {
      let pct = 0
      const iv = setInterval(() => {
        pct = Math.min(100, pct + 20)
        onUploadProgress(pct)
        if (pct === 100) { clearInterval(iv); _mockState = { ..._mockState, hasCommands: true }; resolve(_mockState) }
      }, 80)
    })
  }

  const totalBytes = blob.size
  let offset = 0
  let state: BackendState

  do {
    const end = Math.min(offset + UPLOAD_CHUNK_SIZE, totalBytes)
    const chunk = blob.slice(offset, end)
    const final = end === totalBytes
    state = await sendChunkWithRetry(chunk, offset, totalBytes, final)
    offset = end
    onUploadProgress(totalBytes === 0 ? 100 : Math.round((offset / totalBytes) * 100))
  } while (offset < totalBytes)

  return state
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
