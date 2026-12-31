// Draws public/brand/share.jpg: the picture people see when somebody sends a link to Creed on WhatsApp, Facebook or X.
// Run after changing the words or the brand:  node scripts/share-picture.mjs
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { chromium } from '@playwright/test'
import sharp from 'sharp'

const HEADLINE = 'Everything Kaduna sells, signed for at your door.'
const OUT = 'public/brand/share.jpg'
const TYPES = { woff2: 'font/woff2', png: 'image/png' }
const html = `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:Unbounded;src:url(/fonts/unbounded-latin.woff2);font-weight:500 900}
@font-face{font-family:Unbounded;src:url(/fonts/unbounded-ng.woff2);font-weight:500 900;unicode-range:U+20A6}
@font-face{font-family:Archivo;src:url(/fonts/archivo-latin.woff2);font-weight:400 800}
@font-face{font-family:Archivo;src:url(/fonts/archivo-ng.woff2);font-weight:400 800;unicode-range:U+20A6}
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;overflow:hidden;background:#B5124E;color:#fff;font-family:Archivo;position:relative}
.word{position:absolute;left:72px;top:50px;height:190px;background:#fff;border-radius:26px;padding:14px 22px}
h1{position:absolute;left:72px;bottom:66px;width:640px;font:800 62px/1.09 Unbounded;letter-spacing:-.045em}
.bill{position:absolute;right:76px;top:58px;width:400px;color:#2A0F1C;transform:rotate(4deg);filter:drop-shadow(0 26px 34px rgb(42 15 28/.4))}
.paper{background:#fff;border-radius:22px 22px 0 0;padding:32px 38px 58px;--z:20px;
-webkit-mask:conic-gradient(from -45deg at bottom,#0000,#000 1deg 89deg,#0000 90deg) 50%/var(--z) 100% repeat-x}
.t{font:700 25px Unbounded;letter-spacing:-.045em;margin-bottom:12px}
.l{display:flex;justify-content:space-between;font-size:22px;padding:9px 0;border-bottom:1.5px solid #ecdfe5}
.l b{font-weight:600}.l:nth-of-type(5){border:0}
.s{display:flex;justify-content:space-between;align-items:baseline;border-top:3px solid #2A0F1C;padding-top:16px;font-size:22px;font-weight:700}
.s span{font:800 31px Unbounded;letter-spacing:-.045em}
svg.sig{display:block;width:250px;margin-top:16px;color:#B5124E}
.at{border-top:1.5px solid #947b88;padding-top:8px;font-size:18px;color:#6a5460}
</style>
<img class="word" src="/brand/logo.png">
<h1>${HEADLINE}</h1>
<div class="bill"><div class="paper"><p class="t">Your order</p>
<p class="l">Atamfa, 6 yards<b>₦15,500</b></p><p class="l">Zobo, 1 litre<b>₦2,000</b></p><p class="l">Delivery to Barnawa<b>₦900</b></p><p class="l">Payment charge<b>₦381.73</b></p>
<p class="s">You pay<span>₦18,781.73</span></p>
<svg class="sig" viewBox="0 0 210 60" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"><path d="${
  /d="(M40[^"]+)"/.exec(readFileSync('src/components/shop/signature-art.tsx', 'utf8'))[1]
}"/></svg><p class="at">Signed at the door</p></div></div>`

const server = createServer((req, res) => {
  if (req.url === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(html)
  try {
    const body = readFileSync(`public${new URL(req.url, 'http://x').pathname}`)
    res
      .writeHead(200, { 'content-type': TYPES[req.url.split('.').pop()] ?? 'text/plain' })
      .end(body)
  } catch {
    res.writeHead(404).end()
  }
}).listen(0, '127.0.0.1')
await new Promise((r) => server.once('listening', r))
// a browser that is already installed (cloud sessions) or the one Playwright brings along
const installed = process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium'
const browser = await chromium.launch(existsSync(installed) ? { executablePath: installed } : {})
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 630 },
    deviceScaleFactor: 2,
  })
  await page.goto(`http://127.0.0.1:${server.address().port}/`)
  await page.evaluate(() => document.fonts.ready)
  const png = await page.screenshot()
  // WhatsApp leaves out pictures over 300 KB
  const { size } = await sharp(png)
    .resize(1200, 630)
    .jpeg({ quality: 88, mozjpeg: true })
    .toFile(OUT)
  console.log(`${OUT}: ${Math.round(size / 1024)} KB`)
} finally {
  await browser.close()
  server.close()
}
