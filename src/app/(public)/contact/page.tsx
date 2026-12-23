import type { Metadata } from 'next'
import Link from 'next/link'
import { ContactForm } from '@/components/domain/contact-form'
import { WhatsAppLink } from '@/components/domain/whatsapp'
import { HelpBody, HelpHero } from '@/components/shells/help-page'
import { ButtonLink } from '@/components/ui/button'
import { Icon } from '@/components/ui/icons'
import { supportEmail } from '@/lib/contact'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { signedInEmail } from '@/server/modules/identity-and-access/session'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export const metadata: Metadata = {
  title: 'Contact Creed',
  description: 'Write to Creed. A person reads every message and answers by email.',
  alternates: { canonical: '/contact' },
}

/** Somebody who is signed in does not have to type who they are. */
async function whoIsAsking() {
  const who = await loadPrincipal()
  if (!who.authenticated) return {}
  const [email, { data }] = await Promise.all([
    signedInEmail(),
    (await createSupabaseServerClient())
      .from('profiles')
      .select('display_name')
      .eq('id', who.userId!)
      .maybeSingle(),
  ])
  return { email, name: data?.display_name ?? undefined }
}

export default async function Contact({
  searchParams,
}: {
  searchParams: Promise<{ about?: string }>
}) {
  const [me, about] = [await whoIsAsking(), String((await searchParams).about ?? '').slice(0, 100)]
  const email = supportEmail()
  return (
    <>
      <HelpHero
        here="/contact"
        title="Talk to us."
        lead={<p>A person at Creed reads every message and answers by email.</p>}
      />
      <HelpBody>
        <div className="grid grid-cols-1 items-start gap-x-16 gap-y-10 lg:grid-cols-[1.35fr_1fr]">
          <section aria-labelledby="write-h" className="min-w-0">
            <h2 id="write-h" className="mb-5 text-xl font-bold leading-tight sm:text-[1.65rem]">
              Write a message
            </h2>
            <ContactForm name={me.name} email={me.email} subject={about || undefined} />
          </section>
          <aside className="space-y-8 lg:sticky lg:top-28">
            <div className="rounded-[1.35rem] bg-surface p-6">
              <h2 className="flex items-center gap-2.5 text-lg font-bold">
                <Icon name="package" className="text-brand-700" /> Is it about an order?
              </h2>
              <p className="mt-2">
                Open the order and choose “Report a problem”. Then we see everything at once: what
                you bought, who brought it and what you paid.
              </p>
              <ButtonLink href="/orders" variant="secondary" className="mt-4">
                Open my orders
              </ButtonLink>
            </div>
            <WhatsAppLink className="w-full" />
            {email && (
              <p>
                <span className="block font-bold">Email</span>
                <a className="text-brand-700 underline" href={`mailto:${email}`}>
                  {email}
                </a>
              </p>
            )}
            <div>
              <h2 className="text-lg font-bold">Quick answers</h2>
              <ul className="mt-1 divide-y divide-line">
                {[
                  ['Where is my order?', '/faq#delivery'],
                  ['When do I get my money back?', '/faq#problems'],
                  ['I forgot my password', '/forgot-password'],
                  ['Open a shop', '/sell'],
                ].map(([label, href]) => (
                  <li key={href}>
                    <Link
                      href={href!}
                      className="touch-target flex items-center justify-between gap-3 font-semibold hover:text-brand-700"
                    >
                      {label}
                      <Icon name="chevron-right" size={18} className="shrink-0 text-muted" />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </aside>
        </div>
      </HelpBody>
    </>
  )
}
