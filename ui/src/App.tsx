import { useState, useEffect, useRef } from 'react'
import { getState, enableMockMode, beginSetup, markCorners, setDrawingArea, resumeRun, downloadRunSource } from './api'
import { showAlert, showConfirm, showErrorAlert } from './components/AlertModal'
import { showHoldConfirm } from './components/HoldConfirmModal'
import type { AcceptedDrawing, BackendState, BotAction, DrawingArea, UiPhase } from './types'
import { refitSvg, type SvgState } from './svgControl'
import { refitRaster, type RasterImageState } from './rasterControl'
import type { RendererDefinition } from './renderers/index'
import { getRenderersByInputType } from './renderers/index'
import { getActiveArea } from './drawingArea'
import { confirmAbandonRun, describeRunProgress, findRenderer, getRunSource, isRunLocked, nextLayer, restoreRunInput } from './run'

import { LoadingScreen } from './screens/LoadingScreen'
import { RetractBeltsScreen } from './screens/RetractBeltsScreen'
import { SelectDrawingAreaScreen } from './screens/SelectDrawingAreaScreen'
import { EditDrawingAreaScreen } from './screens/EditDrawingAreaScreen'
import { ExtendToHomeScreen } from './screens/ExtendToHomeScreen'
import { PenCalibrationScreen } from './screens/PenCalibrationScreen'
import { WorkspaceScreen, getAreaMarkRect, MARK_ARM_MM } from './screens/WorkspaceScreen'
import { InputSelectScreen } from './screens/InputSelectScreen'
import { SvgUploadScreen } from './screens/SvgUploadScreen'
import { RasterUploadScreen } from './screens/RasterUploadScreen'
import { ChooseRendererScreen } from './screens/ChooseRendererScreen'
import { DrawingPreviewScreen } from './screens/DrawingPreviewScreen'
import { UploadProgressScreen } from './screens/UploadProgressScreen'
import { ReadyToDrawScreen } from './screens/ReadyToDrawScreen'
import { DrawingScreen } from './screens/DrawingScreen'
import { PenSwapScreen } from './screens/PenSwapScreen'

// Survive a page reload in the middle of setup, so the user still gets back to what they asked for
const PENDING_KEY = 'muralPendingAction'
const PEN_ONLY_KEY = 'muralSetupPenOnly'

function loadPending(): BotAction | null {
  const v = sessionStorage.getItem(PENDING_KEY)
  return v === 'markArea' || v === 'markDrawing' || v === 'draw' ? v : null
}

const ACTION_VERBS: Record<BotAction, string> = {
  markArea: 'mark the corners',
  markDrawing: 'mark the corners',
  draw: 'draw',
}

function sameArea(a: DrawingArea, b: DrawingArea): boolean {
  return a.topDistance === b.topDistance && a.x === b.x && a.y === b.y && a.width === b.width && a.maxHeight === b.maxHeight
}

/** Mural is in the middle of a drawing or marking job, including when it's parked for a pen swap */
function isDrawing(s: BackendState): boolean {
  return s.phase === 'Drawing' || s.phase === 'PenSwap'
}

export default function App() {
  const [backendState, setBackendState] = useState<BackendState | null>(null)
  const [uiPhase, setUiPhase] = useState<UiPhase>('loading')
  // Saved area being edited on the EditDrawingArea screen; undefined when creating a new one
  const [editingArea, setEditingArea] = useState<DrawingArea | undefined>(undefined)

  // Image pipeline state. Lives here so it survives trips to the bot setup screens.
  const [svgState, setSvgState] = useState<SvgState | null>(null)
  const [rasterState, setRasterState] = useState<RasterImageState | null>(null)
  const [inputType, setInputType] = useState<'svg' | 'raster' | null>(null)
  const [selectedRenderer, setSelectedRenderer] = useState<RendererDefinition | null>(null)
  // The image screen was opened to move / zoom the current image rather than pick a new one
  const [adjusting, setAdjusting] = useState(false)
  const [drawing, setDrawing] = useState<AcceptedDrawing | null>(null)
  // What's on the SD card from this session, so drawing again skips the upload
  const [uploadedCommands, setUploadedCommands] = useState<string | null>(null)

  // The multicolor run the loaded image belongs to. A run Mural reports with another id has to be
  // restored first. A ref, since async flows started before a render read it.
  const localRunIdRef = useRef<string | null>(null)
  // The resume prompt / restore is under way, so state updates meanwhile don't start it again
  const handlingRunRef = useRef(false)
  // The layer of the run that Mural is drawing, started from this page
  const drawingLayerRef = useRef<string | null>(null)

  const [pendingAction, setPendingActionState] = useState<BotAction | null>(loadPending)
  const [setupPenOnly, setSetupPenOnlyState] = useState(() => sessionStorage.getItem(PEN_ONLY_KEY) === 'true')

  function setPendingAction(action: BotAction | null) {
    if (action) sessionStorage.setItem(PENDING_KEY, action)
    else sessionStorage.removeItem(PENDING_KEY)
    setPendingActionState(action)
  }

  function setSetupPenOnly(penOnly: boolean) {
    sessionStorage.setItem(PEN_ONLY_KEY, String(penOnly))
    setSetupPenOnlyState(penOnly)
  }

  useEffect(() => {
    getState()
      .then((s) => {
        if (!s?.phase) throw new Error('No backend')
        enterState(s)
      })
      .catch(() => {
        if (import.meta.env.DEV) {
          const mock: BackendState = { phase: 'SelectDrawingArea', topDistance: -1, safeWidth: -1, homeX: 0, homeY: 0, safeXFraction: 0.2, safeYFraction: 0.25, homed: false, penReady: false }
          enableMockMode(mock).then(getState).then(enterState)
        } else {
          showErrorAlert('Failed to retrieve state')
        }
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const botReady = (s: BackendState | null) => !!s && s.homed === true && s.penReady === true

  /** Shows the screen for the backend's phase. Picks up a draw that was waiting for setup, and a
   *  multicolor run this page doesn't have loaded yet. */
  function enterState(s: BackendState) {
    setBackendState(s)
    // While Mural draws, the SD card must not be read: restore once the layer is done
    if (s.run && s.run.meta.id !== localRunIdRef.current && !isDrawing(s)) {
      handleSavedRun(s)
      return
    }
    if (s.phase === 'Workspace' && pendingAction === 'draw' && drawing && botReady(s)) {
      // The Ready to Draw screen asks for confirmation, so there's no need for the banner
      setPendingAction(null)
      startDraw(s, drawing)
      return
    }
    setUiPhase(s.phase as UiPhase)
  }

  // ---------------------------------------------------------------------------
  // Multicolor runs saved on Mural
  // ---------------------------------------------------------------------------

  /** After a Mural restart, asks whether to resume the saved run. After a page reload, restores it. */
  async function handleSavedRun(s: BackendState) {
    if (handlingRunRef.current) return
    handlingRunRef.current = true
    let state = s
    try {
      if (!state.run!.resumed) {
        // Mural restarted since the run was saved
        for (;;) {
          const resume = await showConfirm(
            `A multicolor drawing was in progress when Mural restarted. ${describeRunProgress(state.run!)}\n\n` +
              "Resume it to draw the remaining layers lined up with the drawn ones. Mural will use the drawing's area again.",
            'Resume',
            'Abandon',
          )
          if (resume) break
          const after = await confirmAbandonRun()
          if (after) {
            handlingRunRef.current = false
            afterRunAbandoned(after)
            enterState(after)
            return
          }
        }
        const meta = state.run!.meta
        const current = getActiveArea(state)
        if (!(state.topDistance && state.topDistance > 0) || !sameArea(current, { ...meta.area })) {
          state = await setDrawingArea({ ...meta.area })
        }
        state = await resumeRun()
      }
      await restoreRun(state)
    } catch (err) {
      handlingRunRef.current = false
      const after = await confirmAbandonRun(
        `The multicolor drawing couldn't be restored: ${err instanceof Error ? err.message : err}`,
      ).catch(() => null)
      if (after) {
        afterRunAbandoned(after)
        enterState(after)
      } else {
        // Try again from the start
        location.reload()
      }
      return
    }
    handlingRunRef.current = false
  }

  /** Loads the run's image and settings, then goes on to render its next layer */
  async function restoreRun(s: BackendState) {
    const run = s.run!
    const renderer = findRenderer(run.meta.rendererId)
    if (!renderer) throw new Error(`Unknown renderer ${run.meta.rendererId}`)
    setUiPhase('loading')
    const input = await restoreRunInput(run.meta, await downloadRunSource())
    localRunIdRef.current = run.meta.id
    setSvgState(input.svgState ?? null)
    setRasterState(input.rasterState ?? null)
    setInputType(run.meta.inputType)
    setSelectedRenderer(renderer)
    setDrawing(null)
    setAdjusting(false)
    setBackendState(s)
    // During setup, the workspace offers to render it once setup is done
    setUiPhase(s.phase === 'Workspace' ? 'DrawingPreview' : (s.phase as UiPhase))
  }

  function afterRunAbandoned(s: BackendState) {
    setBackendState(s)
    // localRunIdRef keeps the loaded image's run id: drawing it again saves the run anew under it.
    // A new run has to be saved before the next layer can be drawn
    setUploadedCommands(null)
  }

  async function handleAbandonRun() {
    try {
      const s = await confirmAbandonRun()
      if (s) afterRunAbandoned(s)
    } catch (err) {
      await showAlert(`Failed to abandon the multicolor drawing: ${err instanceof Error ? err.message : err}`)
    }
  }

  /** Changing the image, its placement or the area would throw the remaining layers out of line,
   *  so a run in progress has to be abandoned first. Resolves to false if the user keeps it. */
  async function abandonRunFirst(what: string): Promise<boolean> {
    if (!isRunLocked(backendState)) return true
    try {
      const s = await confirmAbandonRun(`To ${what}, the multicolor drawing in progress has to be abandoned.`)
      if (!s) return false
      afterRunAbandoned(s)
      return true
    } catch (err) {
      await showAlert(`Failed to abandon the multicolor drawing: ${err instanceof Error ? err.message : err}`)
      return false
    }
  }

  function handleSelectLayer(id: string) {
    const layer = drawing?.layers?.find((l) => l.id === id)
    if (!drawing || !layer) return
    const { commands, ...channel } = layer
    setDrawing({ ...drawing, commands, channel })
  }

  /** A layer started from this page is done: move on to the next one */
  function handleLayerFinished(s: BackendState) {
    const layer = drawingLayerRef.current
    drawingLayerRef.current = null
    if (!layer || !drawing?.runMeta) return
    if (s.run?.meta.id === drawing.runMeta.id) {
      const next = nextLayer(s.run)
      const nextDrawing = next ? drawing.layers?.find((l) => l.id === next) : undefined
      if (nextDrawing) {
        const { commands, ...channel } = nextDrawing
        setDrawing({ ...drawing, commands, channel })
      }
    } else if (!s.run) {
      // Mural deletes the run once every layer is drawn
      localRunIdRef.current = null
      setDrawing({ ...drawing, runMeta: undefined })
      showAlert('Every layer of the multicolor drawing is drawn.')
    }
  }

  // ---------------------------------------------------------------------------
  // Drawing area
  // ---------------------------------------------------------------------------

  function handleEditDrawingArea(area?: DrawingArea) {
    setEditingArea(area)
    setUiPhase('EditDrawingArea')
  }

  const inWorkspace = backendState?.phase === 'Workspace'

  async function confirmAreaChange(area: DrawingArea): Promise<boolean> {
    if (!backendState?.homed || area.topDistance === backendState.topDistance) return true
    return showConfirm(
      'This area uses a different distance between the hangers. Mural will have to retract its belts and home again before it can draw.',
      'Use this area',
      'Keep the current area',
    )
  }

  async function handleAreaChosen(s: BackendState) {
    const before = backendState ? getActiveArea(backendState) : null
    const after = getActiveArea(s)
    if (before && !sameArea(before, after) && (svgState || rasterState)) {
      // The image keeps its relative placement, but it has to be rendered again for the new area
      try {
        if (svgState) setSvgState(refitSvg(svgState, after))
        if (rasterState) setRasterState(await refitRaster(rasterState, after))
      } catch (err) {
        setSvgState(null)
        setRasterState(null)
        await showAlert(`The image could not be fitted to the new area, please choose it again: ${err}`)
      }
      setDrawing(null)
    }
    enterState(s)
  }

  // ---------------------------------------------------------------------------
  // Image pipeline
  // ---------------------------------------------------------------------------

  async function handleChooseImage() {
    if (!(await abandonRunFirst('choose a new image'))) return
    setAdjusting(false)
    setUiPhase('InputSelect')
  }

  async function handleAdjustImage() {
    if (!(await abandonRunFirst('move or zoom the image'))) return
    setAdjusting(true)
    setUiPhase(inputType === 'raster' ? 'RasterSelect' : 'SvgSelect')
  }

  function handleSelectSvg() {
    setInputType('svg')
    setUiPhase('SvgSelect')
  }

  function handleSelectRaster() {
    setInputType('raster')
    setUiPhase('RasterSelect')
  }

  function handleBackFromImage() {
    if (adjusting) {
      setAdjusting(false)
      setUiPhase('Workspace')
    } else {
      setUiPhase('InputSelect')
    }
  }

  /** After the image is picked or moved: choose how to render it, unless that's already known */
  function goToRendering(type: 'svg' | 'raster') {
    if (selectedRenderer?.inputType === type) {
      setUiPhase('DrawingPreview')
      return
    }
    const renderers = getRenderersByInputType(type)
    if (renderers.length === 1) {
      setSelectedRenderer(renderers[0])
      setUiPhase('DrawingPreview')
    } else {
      setSelectedRenderer(null)
      setUiPhase('ChooseRenderer')
    }
  }

  function handleSvgPreview(state: SvgState) {
    setSvgState(state)
    setRasterState(null)
    setInputType('svg')
    setDrawing(null)
    goToRendering('svg')
  }

  function handleRasterPreview(state: RasterImageState) {
    setRasterState(state)
    setSvgState(null)
    setInputType('raster')
    setDrawing(null)
    goToRendering('raster')
  }

  function handleRender() {
    if (selectedRenderer) setUiPhase('DrawingPreview')
    else setUiPhase('ChooseRenderer')
  }

  function handleRendererChosen(renderer: RendererDefinition) {
    setSelectedRenderer(renderer)
    setUiPhase('DrawingPreview')
  }

  function handleBackFromChooseRenderer() {
    setUiPhase(inputType === 'raster' ? 'RasterSelect' : 'SvgSelect')
  }

  function handleBackFromDrawingPreview() {
    if (isRunLocked(backendState)) {
      // The run's renderer and image are fixed
      setUiPhase('Workspace')
    } else if (inputType === 'raster' && getRenderersByInputType('raster').length === 1) {
      setUiPhase('RasterSelect')
    } else {
      setUiPhase('ChooseRenderer')
    }
  }

  function handleDrawingAccepted(accepted: AcceptedDrawing) {
    if (accepted.runMeta) localRunIdRef.current = accepted.runMeta.id
    setDrawing(accepted)
    setAdjusting(false)
    setUiPhase('Workspace')
  }

  // ---------------------------------------------------------------------------
  // Bot setup and actions
  // ---------------------------------------------------------------------------

  async function startSetup(penOnly: boolean) {
    try {
      const s = await beginSetup(penOnly)
      setSetupPenOnly(penOnly)
      enterState(s)
    } catch (err) {
      setPendingAction(null)
      await showAlert(`Failed to start setup: ${err instanceof Error ? err.message : err}`)
    }
  }

  /** Re-homing forgets the home position, so a homed bot asks first */
  async function handleRehome() {
    if (backendState?.homed) {
      const confirmed = await showHoldConfirm({
        title: 'Re-home Mural?',
        message:
          "Mural will forget its current home position. You'll retract the belts onto the homing screws, Mural will move back to its home position, and then you'll calibrate the pen again.\n\n" +
          "Cancelling partway won't bring the old home position back: Mural will have to finish setup before it can mark or draw.",
        confirmLabel: 'Re-home',
      })
      if (!confirmed) return
    }
    await startSetup(false)
  }

  /** Recalibrating replaces the pen distance, so a calibrated pen asks first */
  async function handleRecalibratePen() {
    if (backendState?.penReady) {
      const confirmed = await showHoldConfirm({
        title: 'Recalibrate the pen?',
        message:
          "The pen will be lifted fully and you'll set how far it reaches the wall again. Mural may move up or down while you test it.\n\n" +
          'The new setting replaces the current one, which is kept only if you cancel.',
        confirmLabel: 'Recalibrate pen',
      })
      if (!confirmed) return
    }
    await startSetup(true)
  }

  function handleSetupCancelled(s: BackendState) {
    setPendingAction(null)
    enterState(s)
  }

  async function handleAction(action: BotAction) {
    if (!backendState) return
    if (!botReady(backendState)) {
      const homed = backendState.homed === true
      const confirmed = await showConfirm(
        homed
          ? `The pen needs to be calibrated before Mural can ${ACTION_VERBS[action]}.`
          : `Mural needs to be set up before it can ${ACTION_VERBS[action]}: retract the belts, move to the home position and calibrate the pen. You'll come back here when it's done.`,
        'Set up now',
        'Cancel',
      )
      if (!confirmed) return
      setPendingAction(action)
      await startSetup(homed)
      return
    }

    setPendingAction(null)
    if (action === 'draw') {
      if (drawing) startDraw(backendState, drawing)
      return
    }
    const rect = action === 'markArea' ? getAreaMarkRect(backendState, drawing) : drawing?.bounds
    if (!rect) return
    const what = action === 'markArea' ? 'drawing area' : 'drawing'
    const confirmed = await showHoldConfirm({
      title: action === 'markArea' ? 'Mark the area corners?' : 'Mark the drawing corners?',
      message:
        `Mural will move to each corner of the ${what} (${Math.round(rect.width)} × ${Math.round(rect.height)} mm) ` +
        `and draw an L-shaped mark ${MARK_ARM_MM} mm long at each one.\n\n` +
        "The marks go on the wall and can't be undone. Check that the right marker is loaded and nothing is in Mural's way.",
      confirmLabel: action === 'markArea' ? 'Mark area corners' : 'Mark drawing corners',
    })
    if (!confirmed) return
    try {
      enterState(await markCorners(rect, MARK_ARM_MM))
    } catch (err) {
      await showAlert(`Failed to mark the corners: ${err instanceof Error ? err.message : err}`)
    }
  }

  function startDraw(s: BackendState, d: AcceptedDrawing) {
    if (s.hasCommands && uploadedCommands === d.commands) {
      setUiPhase('ReadyToDraw')
    } else {
      setUiPhase('UploadProgress')
    }
  }

  function handleUploadDone(s: BackendState) {
    // The upload saved the run on Mural, if it wasn't there
    if (drawing?.runMeta) localRunIdRef.current = drawing.runMeta.id
    setUploadedCommands(drawing?.commands ?? null)
    setBackendState(s)
    setUiPhase('ReadyToDraw')
  }

  async function handleUploadError(message: string) {
    setUploadedCommands(null)
    await showAlert(message)
    setUiPhase('Workspace')
  }

  function handleDrawStarted(s: BackendState) {
    if (drawing?.runMeta && drawing.channel) drawingLayerRef.current = drawing.channel.id
    enterState(s)
  }

  function handleDrawingState(s: BackendState) {
    setBackendState(s)
    if (s.phase !== 'Drawing') {
      if (!isDrawing(s)) handleLayerFinished(s)
      enterState(s)
    }
  }

  // ---------------------------------------------------------------------------

  let currentScreen
  switch (uiPhase) {
    case 'loading':
      currentScreen = <LoadingScreen />
      break
    case 'SelectDrawingArea':
      currentScreen = (
        <SelectDrawingAreaScreen
          onDone={handleAreaChosen}
          onCreate={() => handleEditDrawingArea()}
          onEdit={handleEditDrawingArea}
        />
      )
      break
    case 'ChooseArea':
      currentScreen = (
        <SelectDrawingAreaScreen
          onDone={handleAreaChosen}
          onCreate={() => handleEditDrawingArea()}
          onEdit={handleEditDrawingArea}
          beforeUse={confirmAreaChange}
          onBack={() => setUiPhase('Workspace')}
        />
      )
      break
    case 'EditDrawingArea': {
      const areaList: UiPhase = inWorkspace ? 'ChooseArea' : 'SelectDrawingArea'
      currentScreen = (
        <EditDrawingAreaScreen
          initialArea={editingArea}
          onDone={handleAreaChosen}
          onSaved={() => setUiPhase(areaList)}
          onBack={() => setUiPhase(areaList)}
          beforeUse={inWorkspace ? confirmAreaChange : undefined}
        />
      )
      break
    }
    case 'RetractBelts':
      currentScreen = <RetractBeltsScreen onDone={enterState} onCancelled={handleSetupCancelled} />
      break
    case 'ExtendToHome':
      currentScreen = <ExtendToHomeScreen state={backendState!} onDone={enterState} onCancelled={handleSetupCancelled} />
      break
    case 'PenCalibration':
      currentScreen = (
        <PenCalibrationScreen
          penOnly={setupPenOnly}
          onDone={enterState}
          onCancelled={handleSetupCancelled}
        />
      )
      break
    case 'Workspace':
      currentScreen = (
        <WorkspaceScreen
          state={backendState!}
          drawing={drawing}
          hasUnrenderedImage={!drawing && !!(svgState || rasterState)}
          pendingAction={pendingAction}
          onChangeArea={async () => {
            if (await abandonRunFirst('change the drawing area')) setUiPhase('ChooseArea')
          }}
          onChooseImage={handleChooseImage}
          onAdjustImage={handleAdjustImage}
          onRender={handleRender}
          onPrepareBot={handleRehome}
          onRecalibratePen={handleRecalibratePen}
          onAction={handleAction}
          onDismissPending={() => setPendingAction(null)}
          onSelectLayer={handleSelectLayer}
          onAbandonRun={handleAbandonRun}
        />
      )
      break
    case 'InputSelect':
      currentScreen = (
        <InputSelectScreen
          onSelectSvg={handleSelectSvg}
          onSelectRaster={handleSelectRaster}
          onBack={() => setUiPhase('Workspace')}
        />
      )
      break
    case 'SvgSelect':
      currentScreen = (
        <SvgUploadScreen
          state={backendState!}
          initialState={adjusting ? svgState ?? undefined : undefined}
          onPreview={handleSvgPreview}
          onBack={handleBackFromImage}
        />
      )
      break
    case 'RasterSelect':
      currentScreen = (
        <RasterUploadScreen
          state={backendState!}
          initialState={adjusting ? rasterState ?? undefined : undefined}
          onPreview={handleRasterPreview}
          onBack={handleBackFromImage}
        />
      )
      break
    case 'ChooseRenderer':
      currentScreen = (
        <ChooseRendererScreen
          renderers={getRenderersByInputType(inputType!)}
          onChoose={handleRendererChosen}
          onBack={handleBackFromChooseRenderer}
        />
      )
      break
    case 'DrawingPreview':
      currentScreen = (
        <DrawingPreviewScreen
          state={backendState!}
          svgState={svgState ?? undefined}
          imageState={rasterState ?? undefined}
          renderer={selectedRenderer!}
          run={isRunLocked(backendState) ? backendState!.run : undefined}
          initialChannel={backendState?.run ? nextLayer(backendState.run) ?? undefined : undefined}
          onAccept={handleDrawingAccepted}
          onBack={handleBackFromDrawingPreview}
        />
      )
      break
    case 'UploadProgress':
      currentScreen = (
        <UploadProgressScreen
          commands={drawing!.commands}
          state={backendState!}
          run={
            drawing!.runMeta
              ? {
                  meta: drawing!.runMeta,
                  layers: drawing!.layers?.map((l) => l.id) ?? [],
                  source: getRunSource({ svgState: svgState ?? undefined, rasterState: rasterState ?? undefined }),
                }
              : undefined
          }
          onDone={handleUploadDone}
          onError={handleUploadError}
        />
      )
      break
    case 'ReadyToDraw':
      currentScreen = (
        <ReadyToDrawScreen
          state={backendState!}
          commands={drawing!.commands}
          layer={drawing?.runMeta && drawing.channel ? drawing.channel : undefined}
          onStarted={handleDrawStarted}
          onBack={() => setUiPhase('Workspace')}
        />
      )
      break
    case 'Drawing':
      currentScreen = <DrawingScreen state={backendState!} onState={handleDrawingState} />
      break
    case 'PenSwap':
      currentScreen = <PenSwapScreen state={backendState!} onState={enterState} />
      break
    default:
      currentScreen = (
        <div className="text-center text-red-400 text-sm">Unrecognized phase: {uiPhase}</div>
      )
  }

  return (
    <div className="min-h-screen bg-gray-950 flex flex-col items-center justify-center p-4 sm:p-6 lg:p-8">
      <div className="w-full max-w-sm sm:max-w-md lg:max-w-xl 2xl:max-w-4xl">{currentScreen}</div>
      <a
        href="https://github.com/nikivanov/mural"
        className="mt-6 text-xs sm:text-sm text-gray-600 hover:text-gray-400 transition-colors"
      >
        Mural
      </a>
    </div>
  )
}
