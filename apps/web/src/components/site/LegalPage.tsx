import { Banner } from '@opc/ui'
import { getConfig } from '@/lib/config'
import { loadLegal, withToc, type LegalSlug } from '@/lib/legal'
import { PageTitle, Section } from './Chrome'

/** M-12 to M-14 and the cancellation policy: rendered from content/legal/*.md with live config values. */
export async function LegalPage({ slug }: { slug: LegalSlug }) {
  const doc = await loadLegal(slug, await getConfig())
  const { html, toc } = withToc(doc.html)
  return (
    <Section label={doc.title}>
      <div className="flex flex-col gap-sm">
        <PageTitle title={doc.title} />
        <p className="text-small text-secondary" data-testid="legal-version">
          Version {doc.version}
        </p>
      </div>
      {doc.reviewed ? null : (
        <Banner tone="warning" title="Draft pending legal review">
          This is a plain-language draft. A lawyer has not reviewed it yet, and it may change before launch.
        </Banner>
      )}
      {toc.length > 1 ? (
        <nav aria-label="On this page" className="flex flex-col gap-xs">
          <h2 className="text-label uppercase text-secondary">On this page</h2>
          <ul className="flex flex-col">
            {toc.map((t) => (
              <li key={t.id}>
                <a href={`#${t.id}`} className="inline-flex min-h-tap items-center text-body underline underline-offset-4">
                  {t.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
      <div className="prose-legal max-w-prose text-body" dangerouslySetInnerHTML={{ __html: html }} />
    </Section>
  )
}
