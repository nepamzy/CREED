import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { AutoRefresh } from '@/components/domain/auto-refresh'
import { HowToVideo } from '@/components/domain/how-to-video'
import { JobCard } from '@/components/rider/job-card'
import { OfferCard } from '@/components/rider/offer-card'
import { ShareLocation } from '@/components/rider/share-location'
import { TermsForm } from '@/components/rider/terms-form'
import { StartWork, StopWork } from '@/components/rider/work-switch'
import { LinkList } from '@/components/shop/link-list'
import { Alert } from '@/components/ui/alert'
import { ButtonLink } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Icon } from '@/components/ui/icons'
import { Section } from '@/components/ui/section'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { formatNaira } from '@/lib/money'
import { lagosTime } from '@/lib/time'
import { pageStamp } from '@/server/modules/engagement/queries'
import {
  getAssignments,
  getMyRider,
  getOffers,
  locationSettings,
  type MyRider,
} from '@/server/modules/riders/queries'

export const metadata: Metadata = { title: 'Deliveries' }
/** A rider carries at most this many parcels at a time (the database keeps to it too). */
const MOST = 5

/** The day so far: working or not, what it brought, and the one switch that matters. */
function DayPanel({ me }: { me: MyRider }) {
  const trips = `${me.today_deliveries} ${me.today_deliveries === 1 ? 'delivery' : 'deliveries'}`
  return (
    <section
      aria-label="Your day"
      className="on-dark zig-bottom mb-8 rounded-t-[1.75rem] bg-leaf-700 px-5 pb-11 pt-6 text-white sm:px-8 sm:pt-8"
    >
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
        <div>
          <p className="flex items-center gap-2.5 text-lg font-semibold">
            <span
              aria-hidden="true"
              className={
                me.active
                  ? 'size-3 rounded-full bg-cuke-400'
                  : 'size-3 rounded-full border-2 border-white/70'
              }
            />
            {me.active
              ? `You are working${me.shift_started_at ? ` since ${lagosTime(me.shift_started_at)}` : ''}`
              : 'You are not working'}
          </p>
          {me.in_pool ? (
            <>
              <p className="display nums mt-3 text-[clamp(2.5rem,10.5vw,4rem)] font-extrabold leading-none tracking-tight">
                {formatNaira(me.today_kobo)}
              </p>
              <p className="mt-2 text-white/85">earned today, {trips}</p>
            </>
          ) : (
            <>
              <p className="display mt-3 text-[clamp(1.8rem,7vw,2.75rem)] font-extrabold leading-tight">
                {trips} today
              </p>
              {me.shop && <p className="mt-2 text-white/85">You ride for {me.shop}.</p>}
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {me.terms_acknowledged &&
            (me.active ? <StopWork waiting={me.active_deliveries - me.carrying} /> : <StartWork />)}
        </div>
      </div>
      {me.in_pool && (
        <Link
          href="/rider/payments"
          className="mt-6 flex items-center justify-between gap-4 border-t border-white/25 pt-4 hover:underline"
        >
          <span>To be paid to you</span>
          <span className="flex items-center gap-1.5">
            <b className="display nums text-lg">{formatNaira(me.balance_kobo)}</b>
            <Icon name="chevron-right" size={20} />
          </span>
        </Link>
      )}
    </section>
  )
}

export default async function RiderHome() {
  const me = await getMyRider()
  if (!me)
    return (
      <ErrorState title="We could not open your rider account">
        Reload the page. If it stays like this, contact us.
      </ErrorState>
    )
  const [stamp, jobs, offers, s] = me.active
    ? await Promise.all([pageStamp('rider'), getAssignments(), getOffers(), locationSettings()])
    : [null, [], [], null]
  const nobody = !me.in_pool && !me.shop
  const carrying = me.terms_acknowledged && jobs.length > 0
  return (
    <>
      <h1 className="sr-only">Deliveries</h1>
      {me.active && (
        <AutoRefresh
          page="rider"
          stamp={stamp}
          everySeconds={jobs.some((a) => a.arrival_detected_at) ? 5 : 15}
        />
      )}
      {!carrying && <DayPanel me={me} />}

      {nobody && (
        <Alert tone="warning" title="You do not ride for a shop at the moment" className="mb-8">
          Type the code of a shop to ride for it.
          <span className="mt-3 flex flex-wrap gap-2">
            <ButtonLink href="/rider/join-shop" size="sm" variant="secondary">
              I have a code
            </ButtonLink>
            <ButtonLink href="/contact" size="sm" variant="secondary">
              Contact Creed
            </ButtonLink>
          </span>
        </Alert>
      )}

      {!me.terms_acknowledged ? (
        me.terms_approved ? (
          <Card className="max-w-3xl">
            <h2 className="mb-3 text-xl font-bold">{me.terms_title}</h2>
            <TermsForm version={me.terms_version} body={me.terms_body} />
          </Card>
        ) : (
          <EmptyState icon="clock" title="We are finishing the rules for riders">
            You can start work as soon as they are ready. We will tell you.
          </EmptyState>
        )
      ) : (
        <>
          {me.active && s && jobs.length > 0 && (
            <div className="mb-8">
              <ShareLocation
                minIntervalSeconds={Math.max(s.minIntervalSeconds, s.sendIntervalSeconds)}
                maxAccuracyM={s.maxAccuracyM}
                maxAgeSeconds={s.maxAgeSeconds}
              />
            </div>
          )}
          {jobs.length > 0 && (
            <Section
              title={jobs.length === 1 ? 'Your delivery' : `Your ${jobs.length} deliveries`}
              id="mine"
            >
              <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
                {jobs.map((a, i) => (
                  <JobCard key={a.assignment_id} a={a} first={i === 0} />
                ))}
              </div>
            </Section>
          )}
          {/* with a parcel in hand the parcel comes first, so that at the door there is nothing to look for */}
          {carrying && <DayPanel me={me} />}
          {me.active && !nobody && (
            <Section
              title="Waiting for a rider"
              id="offers"
              description={
                jobs.length >= MOST
                  ? `You have ${MOST} deliveries, which is the most at one time. Finish one first.`
                  : undefined
              }
            >
              {offers.length === 0 ? (
                <EmptyState icon="bike" title="Nothing is waiting right now">
                  Stay close to the shops. Your phone rings when the next delivery is ready.
                </EmptyState>
              ) : (
                jobs.length < MOST && (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {offers.map((o) => (
                      <OfferCard key={o.order_id} o={o} />
                    ))}
                  </div>
                )
              )}
            </Section>
          )}
          {!me.active && !nobody && (
            <LinkList
              title="Before you start"
              rows={[
                ...(me.in_pool && !me.bank_set
                  ? [
                      {
                        href: '/rider/payments#bank',
                        icon: 'bank' as const,
                        title: 'Add your bank account',
                        text: 'We need it to pay you.',
                      },
                    ]
                  : []),
                {
                  href: '/account/phone',
                  icon: 'bell',
                  title: 'Let your phone ring',
                  text: 'The first rider who takes a delivery gets it. Turn alerts on.',
                },
                {
                  href: '/rider/profile',
                  icon: 'bike',
                  title: 'Check your details',
                  text: 'Your ride, plate number and phone.',
                },
              ]}
            />
          )}
        </>
      )}
      {!carrying && <HowToVideo who="rider" className="mt-8" />}
    </>
  )
}
