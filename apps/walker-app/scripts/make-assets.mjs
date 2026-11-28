#!/usr/bin/env node
/**
 * Placeholder app icon and splash, drawn without any image tools: a navy square with a gold paw-like
 * mark (icon), and the page color with the same mark (splash). Colors are the design tokens'
 * bgInverse, accent and bgPage. Replace with the brand artwork before the store submission.
 *
 *   node scripts/make-assets.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'
import { colors } from '../../../packages/design-tokens/src/generated/native.ts'

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, '..', 'assets')
mkdirSync(out, { recursive: true })

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}

function png(size, bg, fg) {
  const raw = Buffer.alloc((size * 3 + 1) * size)
  const c = size / 2
  // One big pad and four toes.
  const blobs = [
    { x: c, y: c * 1.22, r: size * 0.19 },
    { x: c * 0.56, y: c * 0.8, r: size * 0.072 },
    { x: c * 0.8, y: c * 0.54, r: size * 0.072 },
    { x: c * 1.2, y: c * 0.54, r: size * 0.072 },
    { x: c * 1.44, y: c * 0.8, r: size * 0.072 },
  ]
  for (let y = 0; y < size; y++) {
    const row = y * (size * 3 + 1)
    raw[row] = 0
    for (let x = 0; x < size; x++) {
      const hit = blobs.some((b) => (x - b.x) ** 2 + (y - b.y) ** 2 <= b.r ** 2)
      const [r, g, b] = hit ? fg : bg
      raw.set([r, g, b], row + 1 + x * 3)
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}

writeFileSync(join(out, 'icon.png'), png(1024, rgb(colors.bgInverse), rgb(colors.accent)))
writeFileSync(join(out, 'splash.png'), png(1024, rgb(colors.bgPage), rgb(colors.bgInverse)))
console.log('wrote assets/icon.png and assets/splash.png')
