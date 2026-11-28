#!/usr/bin/env node
// Design rule (WP-0.8): app code uses tokens, never raw hex colors. Token sources are exempt.
// A line can opt out with an `allow-raw-value` comment and a reason.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const roots = process.argv.slice(2).length ? process.argv.slice(2) : ['apps']
const skip = /node_modules|\.next|\.expo|dist|coverage|__tests__|\.test\./
const hex = /#[0-9a-fA-F]{3,8}\b/g
const bad = []
const walk = (dir) => {
  let entries = []
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const e of entries) {
    const p = join(dir, e)
    if (skip.test(p)) continue
    if (statSync(p).isDirectory()) walk(p)
    else if (/\.(tsx?|jsx?|css)$/.test(p)) {
      readFileSync(p, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (line.includes('allow-raw-value')) return
          const m = line.replace(/https?:\/\/\S+/g, '').match(hex)
          if (m) bad.push(`${p}:${i + 1} ${m.join(', ')}`)
        })
    }
  }
}
roots.forEach(walk)
if (bad.length) {
  console.error('Raw color values found. Use a design token instead:\n' + bad.join('\n'))
  process.exit(1)
}
console.log('No raw color values in app code.')
