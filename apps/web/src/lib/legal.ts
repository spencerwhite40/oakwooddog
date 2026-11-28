import 'server-only'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import matter from 'gray-matter'
import { marked } from 'marked'
import { formatCents, formatRate } from '@opc/core'
import type { Config } from '@opc/config'

export const LEGAL_PAGES = ['terms', 'privacy', 'cancellation', 'walker-terms'] as const
export type LegalSlug = (typeof LEGAL_PAGES)[number]

export type LegalDoc = { slug: LegalSlug; title: string; reviewed: boolean; version: number; html: string; text: string }

const dir = () => join(process.cwd(), 'content', 'legal')

/**
 * Fills {{path.to.value}} and {{path|money}} / {{path|rate}} from config, so every number in the legal
 * pages is the live one (WP-1.9). An unknown path throws, so a typo fails the build and the tests.
 */
export function fillTemplate(src: string, cfg: Config): string {
  return src.replace(/\{\{\s*([\w.]+)(?:\|(\w+))?\s*\}\}/g, (_, path: string, fmt?: string) => {
    let v: unknown = cfg
    for (const k of path.split('.')) v = (v as Record<string, unknown> | undefined)?.[k]
    if (v === undefined || v === null || typeof v === 'object') throw new Error(`Unknown config value in legal text: ${path}`)
    if (fmt === 'money') return formatCents(Number(v))
    if (fmt === 'rate') return formatRate(Number(v))
    if (fmt) throw new Error(`Unknown format ${fmt} for ${path}`)
    return String(v)
  })
}

export async function loadLegal(slug: LegalSlug, cfg: Config): Promise<LegalDoc> {
  const raw = await readFile(join(dir(), `${slug}.md`), 'utf8')
  const { data, content } = matter(raw)
  const text = fillTemplate(content, cfg)
  return {
    slug,
    title: String(data.title ?? slug),
    reviewed: data.reviewed === true,
    version: Number(data.version ?? 1),
    html: await marked.parse(text, { gfm: true }),
    text,
  }
}

export type TocEntry = { id: string; title: string }

/** Gives every section heading a stable anchor and returns the table of contents (M-12). */
export function withToc(html: string): { html: string; toc: TocEntry[] } {
  const toc: TocEntry[] = []
  const seen = new Map<string, number>()
  const out = html.replace(/<h2>([\s\S]*?)<\/h2>/g, (_, inner: string) => {
    const title = inner.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim()
    const base = title.toLowerCase().replace(/&[a-z]+;/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section'
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    const id = n ? `${base}-${n + 1}` : base
    toc.push({ id, title })
    return `<h2 id="${id}">${inner}</h2>`
  })
  return { html: out, toc }
}

/** Claims the site may not make until they are true (section I3, Operator Guide OG-B-04, OG-B-13). */
export const BANNED_CLAIMS = [/\binsured\b/i, /\bbonded\b/i, /background[- ]check(ed|s)?\b(?! form)/i, /\baward/i, /\b\d[\d,]*\+?\s+(happy\s+)?(customers|clients|families|dogs walked)\b/i]

export function findBannedClaims(text: string): string[] {
  return BANNED_CLAIMS.flatMap((re) => {
    const m = text.match(re)
    return m ? [m[0]] : []
  })
}
