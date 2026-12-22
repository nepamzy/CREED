/**
 * E-mails for people (customers, shops, riders). Pure functions: no network, no environment.
 * Every piece of dynamic text is HTML-escaped; links are built only from the site address and a validated in-app path.
 * The notification texts come from the database triggers and are deliberately general (no codes, no locations).
 */
const C = {
  zobo: '#b5124e',
  deep: '#6e0b33',
  ink: '#2a0f1c',
  muted: '#6f5a64',
  petal: '#fbf4f7',
  line: '#ecdfe5',
  cucumber: '#cdf58f',
}
const FONT = "Archivo,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const SAFE_PATH = /^\/[A-Za-z0-9_/-]{0,120}$/

/** Absolute link to an in-app path, or null when the path is not a plain app path. */
export function appLink(siteUrl: string, path: string | null | undefined): string | null {
  if (!path || !SAFE_PATH.test(path)) return null
  return `${root(siteUrl)}${path}`
}
const root = (siteUrl: string) => siteUrl.replace(/\/+$/, '')

export type RenderedEmail = { subject: string; html: string; text: string }

type Layout = {
  subject: string
  /** The grey words next to the subject in an inbox. */
  preheader: string
  heading: string
  paragraphs: string[]
  /** Label and value, for example when and on which device. */
  details?: Array<[string, string]>
  /** A one-time code, shown large. */
  code?: string
  button?: { label: string; url: string } | null
  /** Small words under the button. */
  note?: string
  siteUrl: string
}

const SAFE_LINE =
  'Creed never asks for your password, your card or a code by phone, WhatsApp or text message.'

export function renderEmail(l: Layout): RenderedEmail {
  const e = escapeHtml
  const site = root(l.siteUrl)
  const p = l.paragraphs
    .map(
      (t) =>
        `<p style="margin:0 0 14px;font-size:16px;line-height:1.55;color:${C.ink}">${e(t)}</p>`,
    )
    .join('')
  const code = l.code
    ? `<p style="margin:8px 0 20px"><span style="display:inline-block;background:${C.cucumber};border-radius:14px;padding:14px 24px;font-size:36px;line-height:1.1;font-weight:800;letter-spacing:8px;color:${C.ink}">${e(l.code)}</span></p>`
    : ''
  const details = l.details?.length
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:6px 0 18px;border-top:1px solid ${C.line}">${l.details
        .map(
          ([k, v]) =>
            `<tr><td style="padding:10px 0;border-bottom:1px solid ${C.line};font-size:15px;color:${C.muted};width:34%">${e(k)}</td><td style="padding:10px 0;border-bottom:1px solid ${C.line};font-size:15px;font-weight:600;color:${C.ink}">${e(v)}</td></tr>`,
        )
        .join('')}</table>`
    : ''
  const button = l.button
    ? `<p style="margin:22px 0 6px"><a href="${e(l.button.url)}" style="display:inline-block;background:${C.zobo};color:#ffffff;text-decoration:none;font-weight:700;font-size:16px;padding:15px 26px;border-radius:14px">${e(l.button.label)}</a></p>`
    : ''
  const note = l.note
    ? `<p style="margin:14px 0 0;font-size:14px;line-height:1.5;color:${C.muted}">${e(l.note)}</p>`
    : ''
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${e(l.subject)}</title></head>
<body style="margin:0;padding:0;background:${C.petal};font-family:${FONT}">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${e(l.preheader)}</span>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${C.petal}"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:22px;overflow:hidden">
<tr><td style="background:${C.zobo};padding:22px 30px"><a href="${e(site)}" style="text-decoration:none;color:#ffffff;font-size:26px;font-weight:800"><img src="${e(site)}/brand/creed-email.png" width="118" height="25" alt="Creed" style="display:block;border:0;color:#ffffff;font-size:26px;font-weight:800"></a></td></tr>
<tr><td style="padding:30px 30px 32px">
<h1 style="margin:0 0 14px;font-size:25px;line-height:1.25;color:${C.ink}">${e(l.heading)}</h1>
${p}${code}${details}${button}${note}
</td></tr>
<tr><td style="padding:18px 30px 24px;border-top:1px solid ${C.line};font-size:13px;line-height:1.55;color:${C.muted}">${e(SAFE_LINE)}<br><a href="${e(site)}" style="color:${C.zobo};text-decoration:none;font-weight:700">${e(site.replace(/^https?:\/\//, ''))}</a>, Kaduna, Nigeria</td></tr>
</table></td></tr></table></body></html>`
  const text = [
    l.heading,
    '',
    ...l.paragraphs,
    ...(l.code ? ['', l.code] : []),
    ...(l.details?.length ? ['', ...l.details.map(([k, v]) => `${k}: ${v}`)] : []),
    ...(l.button ? ['', `${l.button.label}: ${l.button.url}`] : []),
    ...(l.note ? ['', l.note] : []),
    '',
    '--',
    `Creed, Kaduna. ${SAFE_LINE}`,
  ].join('\n')
  return { subject: l.subject, html, text }
}

/** Sent at sign-up: the code (and a link) that confirms the address. */
export function confirmEmail(confirmUrl: string, siteUrl: string, code?: string): RenderedEmail {
  return renderEmail({
    subject: code ? `Your Creed code: ${code}` : 'Confirm your email for Creed',
    preheader: code ? 'Type it on the page you signed up on.' : 'One tap and your account is open.',
    heading: code ? 'Here is your code' : 'Confirm your email',
    paragraphs: [
      code
        ? 'Type it on the page you signed up on and your account is open.'
        : 'Tap the button and your account is open.',
    ],
    code,
    button: { label: code ? 'Or confirm with one tap' : 'Confirm my email', url: confirmUrl },
    note: 'It works once, for one hour. If you did not open an account, you can forget this email.',
    siteUrl,
  })
}

export function welcomeEmail(siteUrl: string): RenderedEmail {
  return renderEmail({
    subject: 'Welcome to Creed',
    preheader: 'Everything Kaduna sells, signed for at your door.',
    heading: 'Welcome to Creed',
    paragraphs: [
      'Your account is open. Here is how it works:',
      'You buy from shops across Kaduna and see the full price, delivery included, before you pay.',
      'You follow your order on a map, check it at your door, then sign for it.',
      'If it does not come, your money goes back.',
    ],
    button: { label: 'Start shopping', url: root(siteUrl) },
    siteUrl,
  })
}

export function resetCodeEmail(code: string, siteUrl: string): RenderedEmail {
  return renderEmail({
    subject: `Your Creed reset code: ${code}`,
    preheader: 'Use it to choose a new password.',
    heading: 'Choose a new password',
    paragraphs: ['Type this code on the reset page. It works once, for 15 minutes.'],
    code,
    button: { label: 'Open the reset page', url: `${root(siteUrl)}/reset-password` },
    note: 'You did not ask for this? Then do nothing: your password stays as it is.',
    siteUrl,
  })
}

/** Sent after a sign-in with a password, so the owner of the account would notice someone else. */
export function signInAlertEmail(
  info: { when: string; device: string },
  siteUrl: string,
): RenderedEmail {
  return renderEmail({
    subject: 'New sign-in to your Creed account',
    preheader: 'If it was you, there is nothing to do.',
    heading: 'Was this you?',
    paragraphs: ['Somebody signed in to your account. If it was you, there is nothing to do.'],
    details: [
      ['When', info.when],
      ['Device', info.device],
    ],
    button: { label: 'It was not me', url: `${root(siteUrl)}/forgot-password` },
    note: 'The button lets you choose a new password. That signs everybody else out.',
    siteUrl,
  })
}

/** Sent after a password was changed through the reset flow. */
export function passwordChangedEmail(siteUrl: string): RenderedEmail {
  return renderEmail({
    subject: 'Your Creed password was changed',
    preheader: 'It happened just now.',
    heading: 'Your password was changed',
    paragraphs: ['It happened just now, and every other phone and computer was signed out.'],
    button: { label: 'It was not me', url: `${root(siteUrl)}/forgot-password` },
    siteUrl,
  })
}

type NotificationLike = { kind: string; title: string; body: string; link: string | null }

const BUTTONS: [string, string][] = [
  ['/orders', 'See your order'],
  ['/account/rewards', 'See your credit'],
  ['/products', 'See the item'],
  ['/vendors', 'Go to the shop'],
  ['/deals', 'See the deals'],
  ['/cart', 'Go to your cart'],
  ['/vendor', 'Open your shop'],
  ['/rider', 'Open your deliveries'],
  ['/cases', 'Read the report'],
  ['/admin', 'Open administration'],
]
const buttonLabel = (link: string | null) =>
  BUTTONS.find(([start]) => link === start || link?.startsWith(`${start}/`))?.[1] ?? 'Open Creed'

/** One e-mail for one in-app notification. */
export function notificationEmail(n: NotificationLike, siteUrl: string): RenderedEmail {
  const url = appLink(siteUrl, n.link)
  return renderEmail({
    subject: n.title,
    preheader: n.body,
    heading: n.title,
    paragraphs: [n.body],
    button: url ? { label: buttonLabel(n.link), url } : null,
    siteUrl,
  })
}

/** Sent to someone who just applied to sell or to deliver. */
export function applicationReceivedEmail(kind: 'vendor' | 'rider', siteUrl: string): RenderedEmail {
  const shop = kind === 'vendor'
  return renderEmail({
    subject: shop ? 'We have your shop' : 'We have your application',
    preheader: 'A person at Creed looks at it now.',
    heading: shop ? 'Your shop is almost open' : 'Thank you for wanting to ride with us',
    paragraphs: shop
      ? [
          'A person at Creed looks at every new shop. We email you as soon as yours is open to customers.',
          'You can already add your items, so everything is ready on that day.',
        ]
      : ['A person at Creed looks at every application. We email you as soon as you can start.'],
    button: {
      label: shop ? 'Add my items' : 'See my application',
      url: `${root(siteUrl)}${shop ? '/vendor' : '/rider-apply'}`,
    },
    siteUrl,
  })
}

/** Sent when an administrator approves or declines an application. */
export function applicationDecisionEmail(
  d: { kind: 'vendor' | 'rider'; approved: boolean; reason?: string | null },
  siteUrl: string,
): RenderedEmail {
  const shop = d.kind === 'vendor'
  if (d.approved)
    return renderEmail({
      subject: shop ? 'Your shop is open on Creed' : 'You can start riding with Creed',
      preheader: shop
        ? 'Customers can find you from now on.'
        : 'Say yes to the terms and go online.',
      heading: shop ? 'Your shop is open' : 'You are in',
      paragraphs: shop
        ? [
            'Customers across Kaduna can find you from now on.',
            'Add your items with good photos, set your opening hours, and add the bank account we pay you on.',
          ]
        : [
            'Read and accept the rider terms, add the bank account we pay you on, then go online to see deliveries near you.',
            'You see what each trip pays before you take it.',
          ],
      button: {
        label: shop ? 'Open my shop' : 'Open my deliveries',
        url: `${root(siteUrl)}${shop ? '/vendor' : '/rider'}`,
      },
      siteUrl,
    })
  return renderEmail({
    subject: shop ? 'About your shop on Creed' : 'About your application to ride with Creed',
    preheader: 'We could not say yes this time.',
    heading: 'We could not say yes this time',
    paragraphs: [
      ...(d.reason ? [`The reason: ${d.reason}`] : []),
      'You can change your answers and send it again.',
    ],
    button: { label: 'Try again', url: `${root(siteUrl)}${shop ? '/apply' : '/rider-apply'}` },
    siteUrl,
  })
}
