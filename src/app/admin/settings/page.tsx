import type { Metadata } from 'next'
import { SettingEditor } from '@/components/admin/setting-editor'
import { TestEmail } from '@/components/admin/support-forms'
import { PageHeader } from '@/components/ui/card'
import type { IconName } from '@/components/ui/icons'
import { Section } from '@/components/ui/section'
import { ErrorState } from '@/components/ui/states'
import { OpenFromAddress } from '@/components/vendor/open-from-address'
import { SettingRow } from '@/components/vendor/setting-row'
import { formatNaira } from '@/lib/money'
import { percent, shareOf, tripPriceKobo } from '@/lib/trip-price'
import { listAdminCategories } from '@/server/modules/admin/queries'
import { mailConfig } from '@/server/modules/engagement/mail'
import { listSettings } from '@/server/modules/engagement/queries'
import {
  SETTING_GROUPS,
  SETTING_INFO,
  showValue,
  type SettingGroup,
} from '@/server/modules/engagement/settings-catalog'

export const metadata: Metadata = { title: 'Settings' }

const ICON: Record<string, IconName> = {
  ordering_open: 'store',
  vendor_invite_only: 'key',
  pay_on_delivery_enabled: 'naira',
  pay_on_delivery_max_kobo: 'shield',
  vendor_commission_bps: 'coins',
  payment_split_enabled: 'bank',
  monthly_goal_kobo: 'target',
  rider_share_bps: 'bike',
  referral_enabled: 'gift',
  referral_give_kobo: 'gift',
  referral_get_kobo: 'gift',
  referral_min_order_kobo: 'gift',
  birthday_gift_kobo: 'sun',
  cart_reminders_enabled: 'cart',
  boost_enabled: 'bolt',
  boost_day_price_kobo: 'bolt',
  max_cart_item_quantity: 'package',
  typed_signature_enabled: 'pen',
  return_policy: 'return',
}
const GROUP_ICON: Record<SettingGroup, IconName> = {
  open: 'store',
  money: 'coins',
  safety: 'shield',
  delivery: 'truck',
  offers: 'gift',
  limits: 'clock',
  map: 'map',
}

export default async function Settings() {
  const [rows, categories] = await Promise.all([listSettings(), listAdminCategories()])
  if (rows.length === 0) return <ErrorState>The settings could not be read.</ErrorState>
  const at = new Map(rows.map((r) => [r.key, r.value]))
  const num = (key: string) => Number(at.get(key) ?? 0)
  const mail = mailConfig()
  const trip = (km: number) => {
    const price = tripPriceKobo(
      {
        delivery_base_kobo: num('delivery_base_kobo'),
        delivery_base_km: num('delivery_base_km'),
        delivery_per_km_kobo: num('delivery_per_km_kobo'),
      },
      km * 1000,
    )
    const rider = shareOf(price, num('rider_share_bps'))
    return { km, price, rider, creed: price - rider }
  }
  const commission = num('vendor_commission_bps')
  const editor = (key: string) => {
    const info = SETTING_INFO[key]!
    return (
      <SettingRow
        key={key}
        id={key}
        icon={ICON[key] ?? GROUP_ICON[info.group]}
        title={info.title}
        value={showValue(info.kind, at.get(key))}
      >
        <div className="space-y-4">
          {info.help && <p className="max-w-prose">{info.help}</p>}
          <SettingEditor
            settingKey={key}
            title={info.title}
            kind={info.kind}
            value={at.get(key)}
            categories={categories.map((c) => ({ slug: c.slug, name: c.name }))}
          />
        </div>
      </SettingRow>
    )
  }
  return (
    <>
      <OpenFromAddress />
      <PageHeader
        title="Settings"
        subtitle="Tap one to see what it does and to change it. A change counts at once."
      />
      {SETTING_GROUPS.map(({ group, title }) => {
        const keys = Object.keys(SETTING_INFO).filter(
          (k) => SETTING_INFO[k]!.group === group && at.has(k),
        )
        if (keys.length === 0) return null
        const box = (
          <div className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
            {keys.map(editor)}
          </div>
        )
        if (group === 'map')
          return (
            <Section
              key={group}
              id={group}
              title={title}
              description="These are fine as they are. Change them only when something does not work."
            >
              {box}
            </Section>
          )
        return (
          <Section key={group} id={group} title={title}>
            {box}
            {group === 'money' && (
              <p className="mt-3 rounded-[1.1rem] bg-brand-50 px-4 py-3">
                From items for {formatNaira(1_000_000)} the shop gets{' '}
                {formatNaira(1_000_000 - shareOf(1_000_000, commission))} and Creed keeps{' '}
                {formatNaira(shareOf(1_000_000, commission))}, which is {percent(commission)}.
              </p>
            )}
            {group === 'delivery' && (
              <div className="mt-3 rounded-[1.1rem] bg-brand-50 px-4 py-3">
                <h3 className="font-bold">What a trip costs with these settings</h3>
                <table className="mt-2 w-full text-left">
                  <thead className="text-sm text-muted">
                    <tr>
                      <th scope="col" className="py-1 pr-3 font-semibold">
                        Distance
                      </th>
                      <th scope="col" className="py-1 pr-3 text-right font-semibold">
                        Price
                      </th>
                      <th scope="col" className="py-1 pr-3 text-right font-semibold">
                        Rider
                      </th>
                      <th scope="col" className="py-1 text-right font-semibold">
                        Creed
                      </th>
                    </tr>
                  </thead>
                  <tbody className="nums">
                    {[2, 5, 10, 20].map(trip).map((t) => (
                      <tr key={t.km} className="border-t border-line">
                        <th scope="row" className="py-1.5 pr-3 font-normal">
                          {t.km} km
                        </th>
                        <td className="py-1.5 pr-3 text-right font-bold">{formatNaira(t.price)}</td>
                        <td className="py-1.5 pr-3 text-right">{formatNaira(t.rider)}</td>
                        <td className="py-1.5 text-right">{formatNaira(t.creed)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        )
      })}
      <Section id="email" title="Email">
        <div className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
          <SettingRow
            id="test"
            icon="mail"
            title="Emails from Creed"
            value={mail ? `Sent as ${mail.fromName}, ${mail.from}` : 'Not set up yet'}
          >
            <div className="space-y-4">
              <p>
                {mail
                  ? 'Send yourself a test to see that they arrive.'
                  : 'Creed cannot send emails yet. Add the Brevo key and the sender address in the hosting settings.'}
              </p>
              {mail && <TestEmail />}
            </div>
          </SettingRow>
        </div>
      </Section>
    </>
  )
}
