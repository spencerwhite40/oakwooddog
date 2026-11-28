'use client'

import { useEffect, useState } from 'react'
import { TextField } from '@opc/ui'
import type { Faq, FaqGroup } from '@/content/faq'
import { FaqAccordion } from './FaqAccordion'

/** Every word of the query must appear in the question or the answer. */
export function matchFaq(f: Faq, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const hay = `${f.q} ${f.a}`.toLowerCase()
  return words.every((w) => hay.includes(w))
}

/** M-08: search box over the grouped FAQ accordions. Each answer keeps its anchor (/faq#id). */
export function FaqSearch({ items, groups, initialQuery = '' }: { items: Faq[]; groups: { id: FaqGroup; label: string }[]; initialQuery?: string }) {
  const [query, setQuery] = useState(initialQuery)

  // Opening /faq#some-question opens that answer.
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1))
    const el = id ? document.getElementById(id) : null
    if (el instanceof HTMLDetailsElement) {
      el.open = true
      el.scrollIntoView()
    }
  }, [])

  const shown = items.filter((f) => matchFaq(f, query))
  return (
    <div className="flex flex-col gap-xl">
      <form role="search" action="/faq" onSubmit={(e) => e.preventDefault()} className="max-w-prose">
        <TextField
          label="Search the questions"
          type="search"
          name="q"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoComplete="off"
        />
      </form>
      <p aria-live="polite" className="sr-only">
        {query ? `${shown.length} ${shown.length === 1 ? 'question matches' : 'questions match'}` : ''}
      </p>
      {shown.length === 0 ? (
        <div className="flex flex-col gap-sm">
          <p className="text-body">No questions match that. Try another word, or ask us directly.</p>
          <p>
            <a href="/contact" className="text-body underline underline-offset-4">
              Contact us
            </a>
          </p>
        </div>
      ) : (
        groups.map((g) => {
          const inGroup = shown.filter((f) => f.group === g.id)
          if (inGroup.length === 0) return null
          return (
            <section key={g.id} aria-labelledby={`group-${g.id}`} className="flex flex-col gap-md">
              <h2 id={`group-${g.id}`} className="font-serif text-title">
                {g.label}
              </h2>
              <FaqAccordion items={inGroup} />
            </section>
          )
        })
      )}
    </div>
  )
}
