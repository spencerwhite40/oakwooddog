import type { Metadata } from 'next'
import { Button, Card, TextField, buttonClasses, cx, focusRing } from '@opc/ui'
import { requireRole } from '@/lib/auth'
import { getConfig } from '@/lib/config'
import { FAQ_GROUPS, faqs } from '@/content/faq'
import { FaqAccordion } from '@/components/site/FaqAccordion'
import { HELP_ARTICLES, HELP_TOPICS } from './articles'
import { HelpChat } from '@/components/help/HelpChat'
import { supportAgentReady } from '@/server/supportAgent'

export const metadata: Metadata = { title: 'Help', robots: { index: false } }

const matches = (q: string, ...text: string[]) => text.join(' ').toLowerCase().includes(q)

/** O-16 help center (WP-2.13): search, topics, account articles, the FAQ, and a way to reach us. */
export default async function HelpPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const s = await requireRole('owner')
  const q = ((await searchParams).q ?? '').trim().slice(0, 100)
  const needle = q.toLowerCase()
  const cfg = await getConfig()
  const allFaq = faqs(cfg)
  const faqHits = needle ? allFaq.filter((f) => matches(needle, f.q, f.a)) : allFaq
  const articleHits = needle ? HELP_ARTICLES.filter((a) => matches(needle, a.title, ...a.body)) : HELP_ARTICLES
  const nothing = needle && faqHits.length === 0 && articleHits.length === 0

  return (
    <>
      <h1 className="font-serif text-title">Help</h1>
      {supportAgentReady() && !needle ? <HelpChat firstName={s.firstName} /> : null}
      <form method="get" role="search" className="flex flex-col gap-sm md:flex-row md:items-end">
        <TextField id="help-q" name="q" type="search" label="Search help" defaultValue={q} />
        <div>
          <Button type="submit" variant="secondary">
            Search
          </Button>
        </div>
      </form>

      {nothing ? (
        <Card className="flex flex-col gap-sm">
          <p className="text-body">Nothing matched “{q}”. Try other words, or send us a message.</p>
          <a href="/app/help/contact" className={buttonClasses('primary')}>
            Contact us
          </a>
        </Card>
      ) : null}

      {!needle ? (
        <ul className="grid grid-cols-1 gap-md md:grid-cols-3">
          {HELP_TOPICS.map((t) => (
            <li key={t.id}>
              <a href={`#topic-${t.id}`} className={cx('block h-full rounded-card border border-default bg-surface p-md hover:bg-accent-tint', focusRing)}>
                <span className="block text-heading">{t.label}</span>
                <span className="block text-small text-secondary">{t.blurb}</span>
              </a>
            </li>
          ))}
        </ul>
      ) : null}

      {HELP_TOPICS.map((t) => {
        const list = articleHits.filter((a) => a.topic === t.id)
        if (!list.length) return null
        return (
          <section key={t.id} id={`topic-${t.id}`} aria-labelledby={`topic-${t.id}-h`} className="flex flex-col gap-sm">
            <h2 id={`topic-${t.id}-h`} className="text-heading">
              {t.label}
            </h2>
            <div className="flex flex-col rounded-card border border-default bg-surface">
              {list.map((a) => (
                <details key={a.id} id={a.id} className="border-t border-default px-md first:border-t-0">
                  <summary className={cx('flex min-h-tap cursor-pointer items-center py-sm text-body font-bold', focusRing)}>{a.title}</summary>
                  <div className="flex flex-col gap-sm pb-md">
                    {a.body.map((p, i) => (
                      <p key={i} className="text-body text-secondary">
                        {p}
                      </p>
                    ))}
                  </div>
                </details>
              ))}
            </div>
          </section>
        )
      })}

      {FAQ_GROUPS.map((g) => {
        const list = faqHits.filter((f) => f.group === g.id)
        if (!list.length) return null
        return (
          <section key={g.id} aria-labelledby={`faq-${g.id}`} className="flex flex-col gap-sm">
            <h2 id={`faq-${g.id}`} className="text-heading">
              {g.label}
            </h2>
            <FaqAccordion items={list} />
          </section>
        )
      })}

      <Card className="flex flex-col gap-sm">
        <h2 className="text-heading">Still stuck?</h2>
        <p className="text-body">Send us a message about a walk, a charge or anything else. We reply within {cfg.support.replyBusinessDays === 1 ? 'one business day' : `${cfg.support.replyBusinessDays} business days`}.</p>
        <a href="/app/help/contact" className={buttonClasses('primary')}>
          Contact us
        </a>
      </Card>
    </>
  )
}
