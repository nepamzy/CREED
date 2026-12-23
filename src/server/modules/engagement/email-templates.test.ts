import { describe, expect, it } from 'vitest'
import {
  applicationDecisionEmail,
  applicationReceivedEmail,
  confirmEmail,
  notificationEmail,
  passwordChangedEmail,
  renderEmail,
  alreadyHereEmail,
  resetCodeEmail,
  signInCodeEmail,
  signInAlertEmail,
  welcomeEmail,
} from './email-templates'
import { describeDevice } from '@/lib/device-name'
import { sendMailDetailed } from './mail'

const SITE = 'https://creed.example'

describe('branded e-mails', () => {
  it('every template has a subject, a plain-text part, the brand and a complete body', () => {
    const all = [
      confirmEmail(`${SITE}/auth/confirm?token_hash=abc&type=signup`, SITE),
      welcomeEmail(SITE),
      resetCodeEmail('12345678', `${SITE}/auth/reset?key=abc`, SITE),
      signInCodeEmail('123456', 'Chrome on Android', SITE),
      alreadyHereEmail(SITE),
      signInAlertEmail({ when: '29 Oct 2026, 9:00 pm', device: 'Chrome on Windows' }, SITE),
      passwordChangedEmail(SITE),
      notificationEmail(
        { kind: 'order', title: 'Payment received', body: 'We got it.', link: '/orders/abc' },
        SITE,
      ),
    ]
    for (const m of all) {
      expect(m.subject.length).toBeGreaterThan(5)
      expect(m.html).toContain('/brand/creed-email.png')
      expect(m.html).toContain('alt="Creed"')
      expect(m.html).toContain('<!doctype html>')
      expect(m.text.length).toBeGreaterThan(40)
      expect(m.html).not.toMatch(/undefined|\[object/)
    }
  })

  it('shows the reset code large and in the subject, and the link target in text and html', () => {
    const link = `${SITE}/auth/reset?key=abc`
    const m = resetCodeEmail('48291305', link, SITE)
    expect(m.subject).toContain('48291305')
    expect(m.html).toContain('48291305')
    expect(m.text).toContain('48291305')
    expect(m.html).toContain(link)
    expect(m.text).toContain(link)
  })

  it('puts the confirmation link in the button and the text, with the one-time token intact', () => {
    const link = `${SITE}/auth/confirm?token_hash=a1b2&type=signup`
    const m = confirmEmail(link, SITE)
    expect(m.html).toContain(link.replace(/&/g, '&amp;'))
    expect(m.text).toContain(link)
  })

  it('escapes anything dynamic so a title cannot inject markup', () => {
    const m = renderEmail({
      subject: 's',
      preheader: 'p',
      heading: '<script>alert(1)</script>',
      paragraphs: ['"quoted" & <b>bold</b>'],
      details: [['<i>k</i>', '<u>v</u>']],
      siteUrl: SITE,
    })
    expect(m.html).not.toContain('<script>')
    expect(m.html).not.toContain('<b>bold</b>')
    expect(m.html).toContain('&lt;script&gt;')
  })

  it('only links to plain in-app paths', () => {
    const bad = notificationEmail(
      { kind: 'order', title: 't', body: 'b', link: 'https://evil.example/x' },
      SITE,
    )
    expect(bad.html).not.toContain('evil.example')
    const ok = notificationEmail({ kind: 'order', title: 't', body: 'b', link: '/orders/1' }, SITE)
    expect(ok.html).toContain(`${SITE}/orders/1`)
  })

  it('says on the button where it leads', () => {
    const button = (link: string) =>
      notificationEmail({ kind: 'x', title: 't', body: 'b', link }, SITE).text
    expect(button('/orders/1')).toContain('See your order')
    expect(button('/vendors/zainab')).toContain('Go to the shop')
    expect(button('/vendor/orders')).toContain('Open your shop')
    expect(button('/account/rewards')).toContain('See your credit')
  })
})

describe('application e-mails', () => {
  it('confirm receipt, then approval or a polite decline with the reason, for shops and riders', () => {
    const got = applicationReceivedEmail('vendor', SITE)
    expect(got.html).toContain(`${SITE}/vendor`)
    expect(applicationReceivedEmail('rider', SITE).html).toContain(`${SITE}/rider-apply`)
    const ok = applicationDecisionEmail({ kind: 'vendor', approved: true }, SITE)
    expect(ok.subject).toContain('open')
    expect(ok.html).toContain(`${SITE}/vendor`)
    const rider = applicationDecisionEmail({ kind: 'rider', approved: true }, SITE)
    expect(rider.html).toContain(`${SITE}/rider`)
    const no = applicationDecisionEmail(
      { kind: 'vendor', approved: false, reason: 'Phone number <b>invalid</b>' },
      SITE,
    )
    expect(no.subject).toBe('About your shop on Creed')
    expect(no.html).toContain('Phone number &lt;b&gt;invalid&lt;/b&gt;')
    expect(no.html).not.toContain('<b>invalid</b>')
  })
})

describe('describeDevice', () => {
  it('names the browser and system without versions or addresses', () => {
    expect(
      describeDevice(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
      ),
    ).toBe('Chrome on Windows')
    expect(
      describeDevice(
        'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36',
      ),
    ).toBe('Chrome on Android')
    expect(describeDevice(null)).toBe('a web browser on an unknown device')
  })
})

describe('sendMailDetailed', () => {
  const config = {
    apiKey: 'x'.repeat(30),
    from: 'a@example.com',
    fromName: 'A',
    replyTo: 'a@example.com',
  }
  const mail = { subject: 's', html: '<p>h</p>', text: 't' }
  it('reports the provider status and its own short reason, never the key', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ code: 'unauthorized', message: 'Unrecognised IP address' }), {
        status: 401,
      })) as unknown as typeof fetch
    const out = await sendMailDetailed('b@example.com', mail, { config, fetchImpl })
    expect(out).toEqual({
      result: 'failed',
      status: 401,
      reason: 'unauthorized: Unrecognised IP address',
    })
    expect(JSON.stringify(out)).not.toContain('xxxxxxxx')
  })
  it('is disabled without a configuration and sent on success', async () => {
    expect((await sendMailDetailed('b@example.com', mail, { config: null })).result).toBe(
      'disabled',
    )
    const ok = (async () => new Response('{}', { status: 201 })) as unknown as typeof fetch
    expect((await sendMailDetailed('b@example.com', mail, { config, fetchImpl: ok })).result).toBe(
      'sent',
    )
  })
})
