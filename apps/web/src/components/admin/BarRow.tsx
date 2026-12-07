/**
 * One labelled bar in an admin chart: the label and its value on one line, a bar scaled against `max` below.
 * The kit's ProgressBar is for task progress (a full bar reads "Complete" and turns green), which hides the
 * value of the biggest row in a chart, so reports use this instead. The bar is decoration; the text carries the value.
 */
export function BarRow({ label, value, max, valueText }: { label: string; value: number; max: number; valueText: string }) {
  const pct = max <= 0 ? 0 : Math.round((Math.min(Math.max(value, 0), max) / max) * 100)
  return (
    <div className="flex flex-col gap-xs">
      <div className="flex flex-wrap justify-between gap-sm text-small">
        <span className="font-bold text-primary">{label}</span>
        <span className="text-secondary">{valueText}</span>
      </div>
      <div aria-hidden="true" className="h-sm w-full overflow-hidden rounded-full bg-accent-tint">
        <div className="h-full rounded-full bg-action-primary" style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}
