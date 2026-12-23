import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { ResumeConfirmEmail } from '@/components/auth/email-code'
import { Wrap } from '@/components/shells/store-shell'
import { Button, ButtonLink } from '@/components/ui/button'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { claimInviteAction } from '@/server/modules/vendor-invites/actions'
import { checkInvite, inviteProgress } from '@/server/modules/vendor-invites/invites'

const TITLE = 'You are invited to sell on Creed'
const TEXT =
  'Open your shop and sell to all of Kaduna. Riders collect from you and your money goes to your bank. This link is for you and works once.'
// spelled out in full so the preview in WhatsApp and others always shows the Creed picture
export const metadata: Metadata = {
  title: 'Your Creed invitation',
  description: TEXT,
  robots: { index: false },
  openGraph: {
    type: 'website',
    siteName: 'Creed',
    title: TITLE,
    description: TEXT,
    locale: 'en_NG',
    images: [{ url: '/brand/share.jpg', width: 1200, height: 630, alt: 'Creed' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: TEXT,
    images: ['/brand/share.jpg'],
  },
}
export const dynamic = 'force-dynamic'

/**
 * A personal invitation link for a shop. It works once: it is used up when the shop's account is made. A link that was used is not
 * dead, it takes the owner back to where they stopped.
 */
export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const token = (await params).token
  const [invite, who] = await Promise.all([checkInvite(token), loadPrincipal()])
  if (invite && !who.authenticated) redirect(`/sell?invite=${token}#start`)
  const progress = invite ? null : await inviteProgress(token)

  let title = 'This invitation cannot be used'
  let body = (
    <>
      <p>It is wrong, it was cancelled, or somebody has used it. Each link works once.</p>
      <ButtonLink href="/contact" size="lg">
        Ask Creed for a new one
      </ButtonLink>
    </>
  )
  if (invite) {
    title = TITLE
    body = (
      <>
        {invite.label && <p className="font-semibold">Invitation for {invite.label}.</p>}
        <p>You are signed in, so the shop will belong to this account.</p>
        <form action={claimInviteAction}>
          <input type="hidden" name="token" value={token} />
          <Button type="submit" size="lg">
            Describe my shop
          </Button>
        </form>
      </>
    )
  } else if (progress) {
    title = 'Welcome back'
    const [name, domain] = progress.email.split('@')
    if (!progress.confirmed)
      body = (
        <>
          <p>
            You opened your shop account but have not confirmed your email. Do it now and your
            application goes through.
          </p>
          <ResumeConfirmEmail
            hint={`it starts with ${name?.slice(0, 2) ?? ''} and ends with @${domain ?? ''}`}
          />
        </>
      )
    else {
      const next = progress.applied || progress.has_shop ? '/vendor' : '/apply'
      body = (
        <>
          <p>
            {next === '/vendor'
              ? 'Your application is in. Sign in to set up your shop.'
              : 'Your email is confirmed. Sign in to finish describing your shop.'}
          </p>
          <ButtonLink href={`/login?next=${encodeURIComponent(next)}`} size="lg">
            Sign in
          </ButtonLink>
        </>
      )
    }
  }
  return (
    <Wrap className="py-10 lg:py-16">
      <div className="mx-auto max-w-xl space-y-5 text-lg">
        <h1 className="text-3xl font-extrabold leading-tight sm:text-[2.4rem]">{title}</h1>
        {body}
      </div>
    </Wrap>
  )
}
