import type { AcceptedDrawing, BackendState, BotAction, Rect, RunState } from '../types'
import { getRunLayerChannels, nextLayer } from '../run'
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
  /** Draw another layer of the multicolor drawing */
  onSelectLayer: (id: string) => void
  onAbandonRun: () => void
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

/** The layers of the multicolor run in progress: which are drawn, and which one Draw draws */
function RunLayers({ run, drawing, busy, onSelect, onAbandon }: {
  run: RunState
  drawing: AcceptedDrawing | null
  busy: boolean
  onSelect: (id: string) => void
  onAbandon: () => void
}) {
  const channels = getRunLayerChannels(run)
  const next = nextLayer(run)
  return (
    <div className="rounded-xl bg-gray-800/60 border border-gray-700 px-4 py-3 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs sm:text-sm text-gray-300">Multicolor drawing</span>
        <LinkButton onClick={onAbandon}>Abandon</LinkButton>
      </div>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Layer to draw">
        {run.layers.map((id) => {
          const channel = channels.find((c) => c.id === id)
          const done = run.done.includes(id)
          const interrupted = run.current === id && !busy
          const selected = drawing?.channel?.id === id
          // Switching needs the layer's commands, which come from rendering
          const selectable = !!drawing?.layers?.some((l) => l.id === id)
          return (
            <button
              key={id}
              role="radio"
              aria-checked={selected}
              disabled={!selectable}
              onClick={() => onSelect(id)}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs sm:text-sm transition-colors disabled:cursor-default ${selected ? 'bg-gray-950 text-white ring-1 ring-cyan-500' : 'text-gray-300 enabled:hover:text-white'}`}
            >
              <span className="inline-block w-3 h-3 rounded-full shrink-0" style={{ background: channel?.color ?? '#888' }} />
              {channel?.label ?? id}
              {done && <span className="text-emerald-400" aria-label="drawn">✓</span>}
              {interrupted && <span className="text-yellow-400">interrupted</span>}
            </button>
          )
        })}
      </div>
      <p className="text-xs text-gray-400">
        {next
          ? `${run.done.length} of ${run.layers.length} layers drawn. Image, area and settings are locked until every layer is drawn.`
          : 'Every layer is drawn.'}
      </p>
    </div>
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
  onSelectLayer,
  onAbandonRun,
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
  const run = state.run ?? null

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
        emptyText={
          run && hasUnrenderedImage
            ? 'Render the drawing to carry on with the multicolor drawing'
            : hasUnrenderedImage
            ? 'The drawing area changed: render the drawing again'
            : 'No drawing yet'
        }
      />
      <div className="flex items-center justify-between gap-3 text-xs sm:text-sm text-gray-400">
        <span>Area {describeArea(area)}</span>
        <LinkButton onClick={onChangeArea}>Change area</LinkButton>
      </div>

      {run && (
        <RunLayers run={run} drawing={drawing} busy={state.busy === true} onSelect={onSelectLayer} onAbandon={onAbandonRun} />
      )}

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
            {homed
              ? 'Marking and drawing will calibrate the pen first.'
              : 'Marking and drawing will set up Mural first: retract the belts, home and calibrate the pen.'}
          </p>
        )}
      </div>
    </Card>
  )
}
