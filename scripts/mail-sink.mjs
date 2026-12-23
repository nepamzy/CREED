// Local-only mail catcher for development and tests. It takes the emails of the local Supabase Auth container (SMTP) and the
// ones the app hands to Brevo (HTTP, see BREVO_API_URL), and shows them over HTTP. Nothing is ever sent to the internet.
import { SMTPServer } from 'smtp-server'
import { simpleParser } from 'mailparser'
import http from 'node:http'

const SMTP_PORT = Number(process.env.MAIL_SINK_SMTP_PORT ?? 54325)
const HTTP_PORT = Number(process.env.MAIL_SINK_HTTP_PORT ?? 54326)
const messages = []

const smtp = new SMTPServer({
  authOptional: true,
  allowInsecureAuth: true,
  onAuth(_auth, _session, cb) {
    cb(null, { user: 'local-sink' })
  },
  disabledCommands: ['STARTTLS'],
  onData(stream, _session, cb) {
    simpleParser(stream)
      .then((m) => {
        messages.push({
          to: (m.to?.value ?? []).map((a) => a.address),
          subject: m.subject,
          text: m.text,
          html: m.html || '',
          at: new Date().toISOString(),
        })
        cb()
      })
      .catch(cb)
  },
})
smtp.listen(SMTP_PORT, '0.0.0.0')

http
  .createServer((req, res) => {
    const u = new URL(req.url, 'http://x')
    if (req.method === 'POST' && u.pathname === '/v3/smtp/email') {
      let raw = ''
      req.on('data', (d) => (raw += d))
      req.on('end', () => {
        try {
          const m = JSON.parse(raw)
          messages.push({
            to: m.to.map((a) => a.email),
            subject: m.subject,
            text: m.textContent,
            html: m.htmlContent ?? '',
            at: new Date().toISOString(),
          })
          res.writeHead(201, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ messageId: `<local-${messages.length}>` }))
        } catch {
          res.writeHead(400, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ code: 'invalid_parameter', message: 'not an email' }))
        }
      })
      return
    }
    if (u.pathname === '/messages') {
      const to = u.searchParams.get('to')
      const out = to ? messages.filter((m) => m.to.includes(to)) : messages
      res.setHeader('content-type', 'application/json')
      return res.end(JSON.stringify(out))
    }
    if (u.pathname === '/clear') {
      messages.length = 0
      return res.end('ok')
    }
    res.statusCode = 404
    res.end()
  })
  .listen(HTTP_PORT, '127.0.0.1')
console.log(`mail sink: smtp :${SMTP_PORT}, http :${HTTP_PORT}`)
