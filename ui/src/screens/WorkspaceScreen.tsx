import type { AcceptedDrawing, BackendState, BotAction, Rect } from '../types'
import { describeArea, getActiveArea } from '../drawingArea'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { WorkspacePreview } from '../components/WorkspacePreview'

/** Length of each arm of a corner mark (mm) */
export const MARK_ARM_MM = 10

interface Props {
  state: BackendState
  drawing: AcceptedDrawing | null
  /** An image is loaded but hasn't been rendered for the current area */
  hasUnrenderedImage: boolean
  /** Waiting for the user to confirm, now that setup has finished */
  pendingAction: BotAction | null
  onChangeArea: () => void
  onChooseImage: () => void
  onAdjustImage: () => void
  onRender: () => void
  onPrepareBot: () => void
  onRecalibratePen: () => void
  onAction: (action: BotAction) => void
  onDismissPending: () => void
}

const ACTION_LABELS: Record<BotAction, string> = {
  markArea: 'Mark area corners',
  markDrawing: 'Mark drawing corners',
  draw: 'Draw',
}

/** The rectangle "Mark area corners" marks, or null if the area has no bottom yet */
export function getAreaMarkRect(state: BackendState, drawing: AcceptedDrawing | null): Rect | null {
  const area = getActiveArea(state)
  const height = area.maxHeight ?? drawing?.height ?? null
  return height ? { x: 0, y: 0, width: area.width, height } : null
}

function StatusPill({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className={`flex items-center gap-1.5 text-xs sm:text-sm ${ok ? 'text-emerald-400' : 'text-gray-400'}`}>
      <span className={`inline-flex w-4 h-4 items-center justify-center rounded-full border text-[10px] ${ok ? 'border-emerald-500 bg-emerald-500/20' : 'border-gray-600'}`}>
        {ok ? '✓' : ''}
      </span>
      {label}
    </span>
  )
}

function LinkButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className="text-xs sm:text-sm text-cyan-500 hover:text-cyan-300 transition-colors">
      {children}
    </button>
  )
}

export function WorkspaceScreen({
  state,
  drawing,
  hasUnrenderedImage,
  pendingAction,
  onChangeArea,
  onChooseImage,
  onAdjustImage,
  onRender,
  onPrepareBot,
  onRecalibratePen,
  onAction,
  onDismissPending,
}: Props) {
  const area = getActiveArea(state)
  const homed = state.homed === true
  const penReady = state.penReady === true
  const botReady = homed && penReady
  const marked: Rect | null = state.markedRect
    ? { ...state.markedRect, x: state.markedRect.x - area.x, y: state.markedRect.y - area.y }
    : null

  const areaMarkRect = getAreaMarkRect(state, drawing)
  const canMarkDrawing = !!drawing?.bounds && drawing.bounds.width > 0 && drawing.bounds.height > 0
  const hints: Record<BotAction, string | null> = {
    markArea: areaMarkRect ? null : 'The area has no max height: choose an image first so its height is known',
    markDrawing: canMarkDrawing ? null : 'Choose an image first',
    draw: drawing ? null : 'Choose an image first',
  }

  return (
    <Card title="Workspace">
      {pendingAction && botReady && (
        <div className="rounded-xl border border-cyan-600 bg-cyan-950/40 p-4 space-y-3">
          <p className="text-sm text-gray-200">Mural is set up. {ACTION_LABELS[pendingAction]} now?</p>
          <div className="flex gap-3">
            <Button onClick={() => onAction(pendingAction)} disabled={!!hints[pendingAction]}>
              {ACTION_LABELS[pendingAction]}
            </Button>
            <Button variant="secondary" onClick={onDismissPending}>
              Not now
            </Button>
          </div>
        </div>
      )}

      {/* Bot status */}
      <div className="rounded-xl bg-gray-800/60 border border-gray-700 px-4 py-3 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-4">
            <StatusPill ok={homed} label="Homed" />
            <StatusPill ok={penReady} label="Pen ready" />
          </div>
          {botReady ? (
            <div className="flex items-center gap-2">
              <LinkButton onClick={onPrepareBot}>Re-home</LinkButton>
              <span className="text-gray-600" aria-hidden="true">·</span>
              <LinkButton onClick={onRecalibratePen}>Pen</LinkButton>
            </div>
          ) : homed ? (
            <LinkButton onClick={onPrepareBot}>Re-home</LinkButton>
          ) : null}
        </div>
        {!botReady && (
          <Button variant="secondary" onClick={homed ? onRecalibratePen : onPrepareBot}>
            {homed ? 'Calibrate pen' : 'Prepare Mural'}
          </Button>
        )}
      </div>

      {/* Drawing area and drawing */}
      <WorkspacePreview
        area={area}
        drawing={drawing}
        marked={marked}
        markArmMm={MARK_ARM_MM}
        emptyText={hasUnrenderedImage ? 'The drawing area changed: render the drawing again' : 'No drawing yet'}
      />
      <div className="flex items-center justify-between gap-3 text-xs sm:text-sm text-gray-400">
        <span>Area {describeArea(area)}</span>
        <LinkButton onClick={onChangeArea}>Change area</LinkButton>
      </div>

      {drawing ? (
        <div className="grid grid-cols-3 gap-2">
          <Button variant="secondary" onClick={onAdjustImage}>Move / zoom</Button>
          <Button variant="secondary" onClick={onRender}>Render</Button>
          <Button variant="secondary" onClick={onChooseImage}>New image</Button>
        </div>
      ) : hasUnrenderedImage ? (
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={onRender}>Render drawing</Button>
          <Button variant="secondary" onClick={onChooseImage}>New image</Button>
        </div>
      ) : (
        <Button variant="secondary" onClick={onChooseImage}>Choose image</Button>
      )}

      {/* Bot actions: set up first if needed */}
      <div className="border-t border-gray-800 pt-4 space-y-3">
        <div className="grid grid-cols-2 gap-2">
          {(['markArea', 'markDrawing'] as const).map((action) => (
            <Button
              key={action}
              variant="secondary"
              onClick={() => onAction(action)}
              disabled={!!hints[action]}
              title={hints[action] ?? undefined}
            >
              {ACTION_LABELS[action]}
            </Button>
          ))}
        </div>
        {drawing?.channel && (
          <p className="flex items-center justify-center gap-1.5 text-xs sm:text-sm text-gray-300">
            <span className="inline-block w-3 h-3 rounded-full shrink-0" style={{ background: drawing.channel.color }} />
            Load the {drawing.channel.label.toLowerCase()} marker before drawing
          </p>
        )}
        <Button onClick={() => onAction('draw')} disabled={!!hints.draw} title={hints.draw ?? undefined}>
          {drawing?.channel ? `Draw ${drawing.channel.label.toLowerCase()}` : 'Draw'}
        </Button>
        {!botReady && (
          <p className="text-center text-xs text-gray-500">
            Marking and drawing will set up Mural first: retract the belts, home and calibrate the pen.
          </p>
        )}
      </div>
    </Card>
  )
}
