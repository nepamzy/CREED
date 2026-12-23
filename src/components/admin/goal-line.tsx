import { formatNaira, shortNaira } from '@/lib/money'

export type Goal = {
  goal_kobo: number
  month_sales_kobo: number
  forecast_kobo: number
  month_passed_percent: number
}

/** How far the month is towards the goal. The small mark shows where the calendar is. */
export function GoalLine({ goal }: { goal: Goal }) {
  const done = goal.goal_kobo > 0 ? (goal.month_sales_kobo * 100) / goal.goal_kobo : 0
  const passed = Math.min(Math.max(goal.month_passed_percent, 0), 100)
  return (
    <div>
      <p className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span>
          <span className="nums font-bold text-white">{formatNaira(goal.month_sales_kobo)}</span>{' '}
          this month
        </span>
        <span>Goal {shortNaira(goal.goal_kobo)}</span>
      </p>
      <svg
        role="img"
        aria-label={`${done < 10 ? done.toFixed(1) : Math.round(done)}% of the goal, with ${Math.round(passed)}% of the month gone`}
        viewBox="0 0 400 10"
        preserveAspectRatio="none"
        className="mt-2 block h-2.5 w-full"
      >
        <rect width="400" height="10" rx="5" className="fill-white/20" />
        <rect
          width={Math.max(Math.min(done, 100) * 4, 5)}
          height="10"
          rx="5"
          className="fill-cuke-400"
        />
        <rect x={Math.min(passed * 4, 398)} width="2.5" height="10" className="fill-white" />
      </svg>
      <p className="mt-2 text-sm">
        {passed < 3
          ? 'The month has just begun.'
          : `At this speed the month ends at ${shortNaira(goal.forecast_kobo)}.`}
      </p>
    </div>
  )
}
