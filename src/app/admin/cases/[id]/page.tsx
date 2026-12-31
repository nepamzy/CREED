import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { notFound } from 'next/navigation'
import { Phone } from '@/components/admin/application-cards'
import { Facts } from '@/components/admin/facts'
import { MoneyBack } from '@/components/admin/money-back'
import { ShopPayouts } from '@/components/admin/shop-payouts'
import { CaseDecision, CloseCase, StartReview } from '@/components/admin/support-forms'
import { StatementForm } from '@/components/domain/support-forms'
import { Badge } from '@/components/ui/badge'
import { Card, PageHeader } from '@/components/ui/card'
import { cn } from '@/components/ui/cn'
import { Section } from '@/components/ui/section'
import { Timeline } from '@/components/ui/timeline'
import { SettingRow } from '@/components/vendor/setting-row'
import { caseDecision, caseStatus, caseTone, caseType } from '@/lib/case-words'
import { formatNaira } from '@/lib/money'
import { ISSUE_WORDS, stepWords } from '@/lib/staff-words'
import { lagosDateTime } from '@/lib/time'
import { getStaffOrder } from '@/server/modules/admin/queries'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { getItemBalances, staffCaseBundle } from '@/server/modules/support/queries'
import { readField } from '@/server/security/field-crypto'

export const metadata: Metadata = { title: 'Report' }

const WHO: Record<string, string> = {
  customer: 'The customer',
  vendor: 'The shop',
  rider: 'The rider',
  support: 'Creed',
}

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const b = await staffCaseBundle((await params).id)
  if (!b) notFound()
  const c = b.case
  const [more, balances, me] = await Promise.all([
    getStaffOrder(b.order.id),
    getItemBalances(b.order.id),
    loadPrincipal(),
  ])
  const open = ['open', 'under_review'].includes(c.status)
  const canPay = more?.money != null && more.money.left_kobo > 0 && c.status !== 'closed'
  const balance = balances ?? []
  const phone = more ? readField(more.customer.phone_cipher) : null
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Reports', href: '/admin/cases' }, { label: c.case_no }]}
        title={caseType(c.type)}
        subtitle={`Report ${c.case_no}`}
        actions={
          <>
            <Badge tone={caseTone(c.status)}>{caseStatus(c.status)}</Badge>
            {c.status === 'open' && <StartReview caseId={c.id} />}
          </>
        }
      />
      <div className="grid grid-cols-1 gap-x-8 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <div>
          <Section id="talk" title="What was said">
            <ol className="space-y-3">
              <li className="rounded-[1.35rem] border border-line bg-card p-4 sm:p-5">
                <p className="text-sm font-semibold text-muted">The customer</p>
                <p className="mt-1 text-lg whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {c.description}
                </p>
              </li>
              {b.statements.map((s, i) => (
                <li
                  key={i}
                  className={cn(
                    'rounded-[1.35rem] p-4 sm:p-5',
                    s.party === 'support' ? 'bg-brand-50' : 'border border-line bg-card',
                    s.visibility === 'internal' &&
                      'border-2 border-dashed border-line-strong bg-card',
                  )}
                >
                  <p className="text-sm font-semibold text-muted">
                    {s.visibility === 'internal' ? 'Note for staff' : (WHO[s.party] ?? s.party)},{' '}
                    {lagosDateTime(s.at)}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{s.body}</p>
                </li>
              ))}
              {c.decision && (
                <li className="rounded-[1.35rem] bg-leaf-50 p-4 sm:p-5">
                  <p className="font-bold text-leaf-700">{caseDecision(c.decision)}</p>
                  {c.decision_reason && <p className="mt-1">{c.decision_reason}</p>}
                </li>
              )}
            </ol>
          </Section>
          {c.status !== 'closed' && (
            <Section id="do" title="Answer">
              <div className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
                <SettingRow
                  id="write"
                  icon="mail"
                  title="Write a message"
                  value="The customer and the shop can read it"
                >
                  <StatementForm key={b.statements.length} caseId={c.id} staff />
                </SettingRow>
                {canPay && more?.money && (
                  <SettingRow
                    id="money"
                    icon="refund"
                    title="Send money back"
                    value={`Up to ${formatNaira(more.money.left_kobo)}. This also answers the report.`}
                  >
                    <MoneyBack
                      key={more.refunds.length}
                      orderId={b.order.id}
                      caseId={open ? c.id : undefined}
                      leftKobo={more.money.left_kobo}
                      shop={b.order.vendor}
                      sent={more.refunds.length}
                      items={b.items.map((i) => {
                        const x = more.items.find((y) => y.id === i.id)
                        return {
                          id: i.id,
                          name: i.name,
                          left: x?.left ?? 0,
                          back_kobo: x?.back_kobo ?? 0,
                        }
                      })}
                    />
                  </SettingRow>
                )}
                {open && (
                  <SettingRow
                    id="decide"
                    icon="check-circle"
                    title="Answer without money"
                    value="Replace it, return it, or say why not"
                  >
                    <CaseDecision caseId={c.id} items={balance} />
                  </SettingRow>
                )}
                {c.status === 'decided' && (
                  <SettingRow
                    id="close"
                    icon="check"
                    title="Close this report"
                    value="When nothing more has to be done"
                  >
                    <CloseCase caseId={c.id} />
                  </SettingRow>
                )}
              </div>
            </Section>
          )}
        </div>
        <div className="space-y-6">
          {more && me.roles.includes('platform_admin') && (
            <ShopPayouts
              vendorId={more.shop.id}
              shop={b.order.vendor}
              orderNumber={b.order.number}
            />
          )}
          <Card>
            <h2 className="mb-3 text-lg font-bold">The order</h2>
            <Facts
              rows={[
                [
                  'Number',
                  <Link
                    key="o"
                    href={`/admin/orders/${b.order.id}`}
                    className="nums text-brand-700 hover:underline"
                  >
                    {b.order.number}
                  </Link>,
                ],
                ['Shop', b.order.vendor],
                ['Ordered', lagosDateTime(b.order.placed_at)],
                ['Sum', formatNaira(b.order.total_kobo)],
                [
                  'Went back already',
                  b.payment.refunded_kobo > 0 && formatNaira(b.payment.refunded_kobo),
                ],
              ]}
            />
            <ul className="mt-4 space-y-1.5 border-t border-line pt-3">
              {b.items.map((i) => (
                <li key={i.id}>
                  {i.quantity} × {i.name}
                </li>
              ))}
            </ul>
          </Card>
          {more && (
            <Card>
              <h2 className="mb-3 text-lg font-bold">Who to call</h2>
              <Facts
                rows={[
                  [
                    more.customer.name ?? 'The customer',
                    phone ? <Phone key="c" n={phone} /> : 'No phone number',
                  ],
                  [more.shop.name, more.shop.phone && <Phone key="s" n={more.shop.phone} />],
                  ...more.trips
                    .slice(0, 1)
                    .map(
                      (t) =>
                        [t.rider ?? 'The rider', t.phone && <Phone key="r" n={t.phone} />] as [
                          string,
                          React.ReactNode,
                        ],
                    ),
                ]}
              />
            </Card>
          )}
          <Card>
            <h2 className="mb-3 text-lg font-bold">How it was handed over</h2>
            {b.delivery_proof ? (
              <Facts
                rows={[
                  [
                    'How',
                    b.delivery_proof.method === 'qr'
                      ? 'The code on the phone was scanned'
                      : b.delivery_proof.method === 'drawn'
                        ? 'Signed on the phone'
                        : 'Typed the name',
                  ],
                  ['By', b.delivery_proof.recipient],
                  ['When', lagosDateTime(b.delivery_proof.completed_at)],
                  [
                    'The rider arrived',
                    b.delivery_proof.arrival_detected_at &&
                      lagosDateTime(b.delivery_proof.arrival_detected_at),
                  ],
                ]}
              />
            ) : (
              <p className="text-muted">Nobody has signed for it.</p>
            )}
            {b.rider_issues.length > 0 && (
              <ul className="mt-4 space-y-2 border-t border-line pt-3">
                {b.rider_issues.map((r, i) => (
                  <li key={i}>
                    <span className="font-semibold">{ISSUE_WORDS[r.reason] ?? r.reason}</span>
                    {r.note && <span className="block text-muted">{r.note}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <h2 className="mb-3 text-lg font-bold">What happened with the order</h2>
            <Timeline
              steps={b.order_timeline.map((h, i, all) => {
                const w = stepWords(h.to, h.reason)
                return {
                  label: w.title,
                  detail: `${w.note ? `${w.note.replace(/\.$/, '')}. ` : ''}${lagosDateTime(h.at)}`,
                  state: i === all.length - 1 ? 'current' : 'done',
                }
              })}
            />
          </Card>
        </div>
      </div>
    </>
  )
}
