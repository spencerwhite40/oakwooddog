#!/usr/bin/env node
/**
 * Checks the store drafts in docs/store against the stores' length limits, and checks that the permission
 * strings in app.json are the ones docs/store/permissions.md gives. Exits 1 with a list of problems.
 *
 *   node scripts/check-store.mjs
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const docs = join(here, '..', '..', '..', 'docs', 'store')
const problems = []

// Listing fields: "## Name [limit]" then the text up to the next heading.
const listing = readFileSync(join(docs, 'listing.md'), 'utf8')
const fields = [...listing.matchAll(/^## (.+?) \[(\d+)\]\n([\s\S]*?)(?=^## |(?![\s\S]))/gm)]
if (fields.length < 6) problems.push(`listing.md: expected at least 6 limited fields, found ${fields.length}`)
for (const [, name, limit, body] of fields) {
  const text = body.trim()
  if (!text) problems.push(`listing.md: "${name}" is empty`)
  if ([...text].length > Number(limit)) problems.push(`listing.md: "${name}" is ${[...text].length} characters, the limit is ${limit}`)
  if (/ [–—-] /.test(text)) problems.push(`listing.md: "${name}" uses a dash as punctuation`)
}

// Permission strings: each quoted line in permissions.md must appear in app.json, and the reverse.
const perms = readFileSync(join(docs, 'permissions.md'), 'utf8')
const quoted = new Set([...perms.matchAll(/^> (.+)$/gm)].map((m) => m[1].trim()))
const app = JSON.parse(readFileSync(join(here, '..', 'app.json'), 'utf8')).expo
const plist = app.ios?.infoPlist ?? {}
const used = new Set(Object.entries(plist).filter(([k]) => k.endsWith('UsageDescription')).map(([, v]) => v))
for (const p of app.plugins ?? []) {
  if (Array.isArray(p) && p[1]) for (const [k, v] of Object.entries(p[1])) if (/Permission$/.test(k) && typeof v === 'string') used.add(v)
}
for (const s of used) if (!quoted.has(s)) problems.push(`app.json permission string is not in permissions.md: "${s}"`)
for (const s of quoted) if (!used.has(s)) problems.push(`permissions.md string is not used in app.json: "${s}"`)

if (app.name && [...app.name].length > 30) problems.push(`app.json name is over 30 characters`)

if (problems.length) {
  console.error(problems.map((p) => `  ${p}`).join('\n'))
  process.exit(1)
}
console.log(`store drafts ok: ${fields.length} listing fields, ${used.size} permission strings`)
