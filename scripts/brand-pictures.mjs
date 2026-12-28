// Cuts every logo and icon Creed shows from the artwork in brand/. Run after the artwork changes:
//   node scripts/brand-pictures.mjs && node scripts/share-picture.mjs
import { writeFileSync } from 'node:fs'
import sharp from 'sharp'

/** The artwork as raw pixels, without the pure red specks its cut-out left behind, and with some parts wiped. */
async function art(file, wipe = () => false) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  for (let y = 0; y < info.height; y++)
    for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * 4
      const speck = data[i] > 190 && data[i + 1] < 45 && data[i + 2] < 45
      if (speck || data[i + 3] < 24 || wipe(x, y)) data[i + 3] = 0
    }
  return sharp(data, { raw: info }).png().toBuffer()
}

const trim = async (buf) => sharp(buf).trim({ threshold: 1 }).png().toBuffer()
const small = (img) => img.png({ palette: true, quality: 92, effort: 10 })

const full = await trim(await art('brand/logo.png'))
// for headers: the name with the gate above it, without the two lines under it
const word = await trim(await art('brand/logo.png', (x, y) => y > 618 || (x >= 405 && y >= 558)))
// the crocodile alone, without the neighbouring letters of the artwork it came with
const head = await trim(
  await art(
    'brand/head.png',
    (x, y) =>
      x > 930 ||
      y > 842 ||
      (x > 540 && y > 812 - (x - 540) * 0.45) || // the plate under the name
      (x > 716 && y > 420 && y < 697) || // the letter r
      (x > 846 && y > 318 && y < 697),
  ),
)

const fit = (buf, w, h) =>
  sharp(buf).resize(w, h, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
const rounded = (size, colour, radius) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${radius}" fill="${colour}"/></svg>`,
  )

/** The head on a square: `part` of the width is the head, the rest is room around it. */
async function icon(size, { part = 0.86, back = '#ffffff', radius = size * 0.22, ring } = {}) {
  const layers = []
  if (ring) {
    const inner = Math.round(size * 0.84)
    layers.push({ input: rounded(inner, '#ffffff', inner * 0.2), gravity: 'centre' })
  }
  const side = Math.round(size * (ring ? 0.74 : part))
  layers.push({ input: await fit(head, side, side).png().toBuffer(), gravity: 'centre' })
  return sharp(rounded(size, ring ?? back, radius))
    .composite(layers)
    .png()
    .toBuffer()
}

/** A logo on a white card, for places with a coloured background. */
async function card(buf, width, pad) {
  const logo = await sharp(buf)
    .resize({ width: width - pad * 2 })
    .png()
    .toBuffer()
  const height = (await sharp(logo).metadata()).height + pad * 2
  const back = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="${pad * 1.6}" fill="#ffffff"/></svg>`,
  )
  return sharp(back)
    .composite([{ input: logo, gravity: 'centre' }])
    .png()
    .toBuffer()
}

const out = async (path, buf) => writeFileSync(path, await small(sharp(buf)).toBuffer())

await out('public/brand/logo.png', await sharp(full).resize({ width: 900 }).png().toBuffer())
await out('public/brand/logo-word.png', await sharp(word).resize({ width: 600 }).png().toBuffer())
await out('public/brand/croc.png', await fit(head, 320, 320).png().toBuffer())
await out('public/brand/creed-email.png', await card(full, 360, 14))

await out('public/icons/icon-192.png', await icon(192))
await out('public/icons/icon-512.png', await icon(512))
await out('public/icons/icon-maskable-512.png', await icon(512, { part: 0.68, radius: 0 }))
await out('public/icons/apple-touch-icon.png', await icon(180, { radius: 0 }))
await out('src/app/apple-icon.png', await icon(180, { radius: 0 }))
await out('src/app/icon.png', await icon(192))
await out('public/icons/favicon-32.png', await icon(32, { part: 1 }))
await out('public/icons/favicon-48.png', await icon(48, { part: 0.96 }))
const tags = {
  order: '#1a5fd0',
  money: '#1d7a3a',
  problem: '#d11f1f',
  offer: '#54408a',
  other: '#b86e00',
}
for (const [name, ring] of Object.entries(tags))
  await out(`public/icons/tag-${name}.png`, await icon(192, { ring }))

// the small mark in a phone's status bar is one colour: only the shape counts
const shape = await fit(head, 96, 96).raw().toBuffer({ resolveWithObject: true })
for (let i = 0; i < shape.data.length; i += 4) {
  const pale = shape.data[i] > 200 && shape.data[i + 1] > 200 // teeth and the white of the eye are holes
  shape.data.fill(255, i, i + 3)
  if (pale) shape.data[i + 3] = 0
}
await out(
  'public/icons/badge-96.png',
  await sharp(shape.data, { raw: shape.info }).png().toBuffer(),
)

// favicon.ico: PNG pictures in the ico wrapper, which every browser in use reads
const sizes = [16, 32, 48]
const pngs = await Promise.all(sizes.map((s) => icon(s, { part: 1 })))
const head6 = Buffer.from([0, 0, 1, 0, sizes.length, 0])
let at = 6 + 16 * sizes.length
const dir = sizes.map((s, i) => {
  const e = Buffer.alloc(16)
  e.set([s, s, 0, 0, 1, 0, 32, 0])
  e.writeUInt32LE(pngs[i].length, 8)
  e.writeUInt32LE(at, 12)
  at += pngs[i].length
  return e
})
writeFileSync('src/app/favicon.ico', Buffer.concat([head6, ...dir, ...pngs]))

// the receipt is drawn on the server, where the public folder is not at hand
const receipt = await small(sharp(await card(full, 520, 18))).toBuffer()
writeFileSync(
  'src/server/modules/orders-and-state-machine/receipt-logo.ts',
  `// Made by scripts/brand-pictures.mjs. Do not edit by hand.\nexport const RECEIPT_LOGO =\n  '${receipt.toString('base64')}'\n`,
)
console.log('logo pictures written')
