import { ConfirmAction } from '@/components/ui/confirm-action'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { freeMoneyAction, holdMoneyAction } from '@/server/modules/guard/actions'
import { guardOverview } from '@/server/modules/guard/queries'

/**
 * On an order and on a report: stop everything Creed pays this shop until the matter is cleared up.
 * Only an administrator sees it.
 */
export async function ShopPayouts({
  vendorId,
  shop,
  orderNumber,
}: {
  vendorId: string
  shop: string
  orderNumber: string
}) {
  const holds = ((await guardOverview())?.holds ?? []).filter(
    (h) => h.whose === 'shop' && h.who_id === vendorId,
  )
  const all = holds.find((h) => h.order_id === null && h.amount_kobo === null)
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold">Payouts to {shop}</h2>
        <Badge tone={all ? 'danger' : 'success'}>{all ? 'Off' : 'On'}</Badge>
      </div>
      <p className="mb-3 mt-1 text-muted">
        {all
          ? `Nothing is paid to this shop, for this order or any other. ${all.reason}.`
          : 'Turn them off while a problem with this order is being sorted out. The shop keeps selling.'}
        {holds.length > (all ? 1 : 0) &&
          ' Some of its money is also held back for another reason: see the Guard page.'}
      </p>
      {all ? (
        <ConfirmAction
          action={freeMoneyAction}
          fields={{ id: all.id }}
          label="Turn payouts back on"
          title="Turn payouts back on?"
          description="This shop can be paid again, including for the orders it took in the meantime."
          confirmLabel="Turn them on"
          variant="primary"
        />
      ) : (
        <ConfirmAction
          action={holdMoneyAction}
          fields={{ vendorId, reason: `Problem with order ${orderNumber}` }}
          label="Turn off payouts for this shop"
          title="Turn off payouts for this shop?"
          description="Nothing can be paid to this shop, for any order, until you turn payouts back on. Money Paystack has already sent cannot be called back."
          confirmLabel="Turn them off"
          danger
          variant="secondary"
        />
      )}
    </Card>
  )
}
