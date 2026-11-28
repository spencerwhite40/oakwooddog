/**
 * Writes src/generated/{tokens.css,theme.css,native.ts} from tokens.json.
 *   node --experimental-strip-types scripts/generate.ts          write the files
 *   node --experimental-strip-types scripts/generate.ts --check  exit 1 if any file is stale
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildNativeTs, buildThemeCss, buildTokensCss } from '../src/build.ts'
import type { Tokens } from '../src/types.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const tokens = JSON.parse(readFileSync(join(root, 'tokens.json'), 'utf8')) as Tokens
const outDir = join(root, 'src', 'generated')

const files: Record<string, string> = {
  'tokens.css': buildTokensCss(tokens),
  'theme.css': buildThemeCss(tokens),
  'native.ts': buildNativeTs(tokens),
}

const check = process.argv.includes('--check')
let stale = 0
mkdirSync(outDir, { recursive: true })
for (const [name, content] of Object.entries(files)) {
  const path = join(outDir, name)
  const current = existsSync(path) ? readFileSync(path, 'utf8') : ''
  if (current === content) continue
  if (check) {
    console.error(`stale: src/generated/${name} (run pnpm --filter @opc/design-tokens generate)`)
    stale++
  } else {
    writeFileSync(path, content)
    console.log(`wrote src/generated/${name}`)
  }
}
if (stale > 0) process.exit(1)
