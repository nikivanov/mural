import { useEffect, useState } from 'react'
import { listDrawingAreas, deleteDrawingArea, setDrawingArea } from '../api'
import type { BackendState, DrawingArea } from '../types'
import { describeArea } from '../drawingArea'
import { showErrorAlert } from '../components/AlertModal'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { ToolsModal } from '../components/ToolsModal'

interface Props {
  onDone: (state: BackendState) => void
  onCreate: () => void
  onEdit: (area: DrawingArea) => void
}

export function SelectDrawingAreaScreen({ onDone, onCreate, onEdit }: Props) {
  const [areas, setAreas] = useState<DrawingArea[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [toolsOpen, setToolsOpen] = useState(false)

  useEffect(() => {
    listDrawingAreas()
      .then(setAreas)
      .catch((err) => {
        setAreas([])
        showErrorAlert(`Failed to load saved drawing areas: ${err}`)
      })
  }, [])

  async function handleUse(area: DrawingArea) {
    setBusy(true)
    try {
      onDone(await setDrawingArea(area))
    } catch (err) {
      setBusy(false)
      await showErrorAlert(`Failed to set drawing area: ${err}`)
    }
  }

  async function handleDelete(name: string) {
    if (confirmDelete !== name) {
      setConfirmDelete(name)
      return
    }
    setConfirmDelete(null)
    setBusy(true)
    try {
      setAreas(await deleteDrawingArea(name))
    } catch (err) {
      await showErrorAlert(`Failed to delete drawing area: ${err}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button
        onClick={() => setToolsOpen(true)}
        className="fixed top-4 right-4 text-gray-400 hover:text-gray-200 transition-colors text-2xl leading-none z-10"
        aria-label="Open tools"
      >
        ⚙
      </button>

      <Card title="Drawing Area" subtitle="Choose where on the wall Mural is allowed to draw">
        {areas === null ? (
          <div className="flex justify-center py-4">
            <div className="w-8 h-8 border-2 border-gray-600 border-t-cyan-500 rounded-full animate-spin" />
          </div>
        ) : areas.length === 0 ? (
          <p className="text-center text-sm text-gray-400">
            No saved drawing areas yet. Give an area a name to save it to the SD card for next time.
          </p>
        ) : (
          <div className="space-y-3">
            {areas.map((area) => (
              <div
                key={area.name}
                className="flex items-stretch rounded-xl bg-gray-800 border border-gray-700 hover:border-cyan-500 transition-colors overflow-hidden"
              >
                <button
                  onClick={() => handleUse(area)}
                  disabled={busy}
                  className="flex-1 min-w-0 px-5 py-4 text-left hover:bg-gray-700 transition-colors disabled:opacity-40"
                >
                  <p className="text-base font-semibold text-white truncate">{area.name}</p>
                  <p className="text-xs sm:text-sm text-gray-400 mt-1">
                    {Math.round(area.topDistance)} mm hangers · {describeArea(area)}
                  </p>
                </button>
                <div className="flex flex-col justify-center border-l border-gray-700 text-xs sm:text-sm">
                  <button
                    onClick={() => onEdit(area)}
                    disabled={busy}
                    className="flex-1 px-4 text-gray-300 hover:text-white hover:bg-gray-700 transition-colors disabled:opacity-40"
                  >
                    Edit
                  </button>
                  <button
                    onClick={() => handleDelete(area.name!)}
                    onBlur={() => setConfirmDelete(null)}
                    disabled={busy}
                    className={`flex-1 px-4 border-t border-gray-700 transition-colors disabled:opacity-40 ${
                      confirmDelete === area.name ? 'bg-red-700 text-white' : 'text-red-400 hover:text-red-300 hover:bg-gray-700'
                    }`}
                  >
                    {confirmDelete === area.name ? 'Sure?' : 'Delete'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <Button onClick={onCreate} disabled={busy}>
          Create new drawing area
        </Button>
      </Card>

      <ToolsModal isOpen={toolsOpen} onClose={() => setToolsOpen(false)} />
    </>
  )
}
