import { cx, focusRing } from '@opc/ui'
import type { Faq } from '@/content/faq'

/** G-17: FAQ accordion. Native details/summary, so it works without JavaScript; each answer has an anchor. */
export function FaqAccordion({ items, headingLevel = 3 }: { items: Faq[]; headingLevel?: 2 | 3 }) {
  const H = headingLevel === 2 ? 'h2' : 'h3'
  return (
    <div className="flex flex-col rounded-card border border-default bg-surface">
      {items.map((f) => (
        <details key={f.id} id={f.id} className="group border-t border-default px-md first:border-t-0" data-faq={f.group}>
          <summary className={cx('flex min-h-tap cursor-pointer list-none items-center justify-between gap-md py-sm', focusRing)}>
            <H className="text-heading">{f.q}</H>
            <span aria-hidden="true" className="text-heading group-open:rotate-45">
              +
            </span>
          </summary>
          <p className="pb-md text-body text-secondary">{f.a}</p>
        </details>
      ))}
    </div>
  )
}
