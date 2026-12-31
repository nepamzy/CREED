/** What a new shop should know about reports before it opens. */
export function ReportWarning() {
  return (
    <div className="rounded-2xl bg-cuke-100 px-4 py-3">
      <p className="font-bold">Check every order before it leaves your shop.</p>
      <p className="mt-1">
        Three to five reports on your orders can get your shop suspended. While a report on an order
        is open, Creed does not pay you for that order.
      </p>
    </div>
  )
}
