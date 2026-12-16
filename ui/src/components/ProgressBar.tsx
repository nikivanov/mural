interface ProgressBarProps {
  label?: string
  value: number
  animated?: boolean
  color?: 'indigo' | 'emerald'
  /** Show the value as a percentage beside the label */
  showValue?: boolean
}

export function ProgressBar({ label, value, animated = false, color = 'indigo', showValue = false }: ProgressBarProps) {
  const colors = {
    indigo: 'bg-cyan-500',
    emerald: 'bg-emerald-500',
  }

  return (
    <div className="space-y-1">
      {(label || showValue) && (
        <div className="flex justify-between text-xs text-gray-400">
          <span>{label}</span>
          {showValue && <span className="tabular-nums">{Math.round(value)}%</span>}
        </div>
      )}
      <div className="w-full h-2 bg-gray-700 rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-300 ${colors[color]} ${
            animated ? 'animate-pulse' : ''
          }`}
          style={{ width: `${value}%` }}
        />
      </div>
    </div>
  )
}
