#!/usr/bin/env node
/**
 * The app icon and splash, drawn from the website's crest (apps/web/src/app/icon.svg) so the phone app
 * and the site carry the same mark.
 *
 *   icon.png    1024x1024, full-bleed navy, no transparency (iOS rounds the corners itself and rejects
 *               icons with an alpha channel)
 *   splash.png  1024x1024, the crest on ivory; app.json centres it on the same ivory
 *
 * Renders with the Chromium that Playwright uses, then strips the alpha channel with ImageMagick when
 * it is installed.
 *
 *   node scripts/make-assets.mjs
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, '..', 'assets')
const crest = readFileSync(join(here, '..', '..', 'web', 'src', 'app', 'icon.svg'), 'utf8')
const { chromium } = createRequire(import.meta.url)('playwright')

const NAVY = '#172648'
const IVORY = '#FBF8F1'
// The crest's inner artwork, without its rounded navy tile.
const art = crest.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/<rect width="48" height="48" rx="11" fill="#172648"\/>/, '')

const page = (bg, scale) => `<!doctype html><html><body style="margin:0;background:${bg}">
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 48 48">
<rect width="48" height="48" fill="${bg}"/>
<g transform="translate(24 24) scale(${scale}) translate(-24 -24)">${art}</g>
</svg></body></html>`

const browser = await chromium.launch()
const p = await browser.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 })
async function shot(file, bg, scale) {
  await p.setContent(page(bg, scale))
  await p.screenshot({ path: join(out, file), omitBackground: false })
  try {
    execFileSync('convert', [join(out, file), '-background', bg, '-alpha', 'remove', '-alpha', 'off', join(out, file)])
  } catch {
    // No ImageMagick: the screenshot is already opaque.
  }
}
// The icon crest sits inside the iOS safe area (about 80% of the tile).
await shot('icon.png', NAVY, 0.8)
// The splash crest on ivory: the gold rings read as a quiet frame.
await shot('splash.png', IVORY, 0.42)
await browser.close()
console.log('wrote assets/icon.png and assets/splash.png')
