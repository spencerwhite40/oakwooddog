import { createElement as h, type ReactElement } from 'react'
import { formatCents } from '@opc/core'
import { s } from './styles'
import { FOOTER, type Block, type Content } from './templates'

// Written with createElement rather than JSX so the same file runs in Next and in the plain test runner,
// whose TypeScript settings keep JSX untransformed.

function blockView(b: Block, key: number): ReactElement {
  switch (b.kind) {
    case 'p':
      return h('p', { key, style: s.p }, b.text)
    case 'muted':
      return h('p', { key, style: s.muted }, b.text)
    case 'quote':
      return h('div', { key, style: s.quote }, b.text)
    case 'list':
      return h(
        'ol',
        { key, style: { ...s.p, paddingLeft: s.card.padding } },
        b.items.map((t) => h('li', { key: t }, t)),
      )
    case 'button':
      return h('p', { key, style: s.p }, h('a', { href: b.href, style: s.button }, b.label))
    case 'lines':
      return h(
        'table',
        { key, role: 'presentation', style: s.table },
        h(
          'tbody',
          null,
          ...b.rows.map((r, i) => h('tr', { key: `${r.label}-${i}` }, h('td', { style: s.cell }, r.label), h('td', { style: s.amount }, formatCents(r.cents)))),
          b.total ? h('tr', { key: 'total' }, h('td', { style: s.total }, b.total.label), h('td', { style: s.totalAmount }, formatCents(b.total.cents))) : null,
        ),
      )
  }
}

/** The branded email frame: cream page, brand line with the gold rule, one white card, a short footer. */
export function Email({ content }: { content: Content }): ReactElement {
  return h(
    'html',
    { lang: 'en' },
    h(
      'head',
      null,
      h('meta', { charSet: 'utf-8' }),
      h('meta', { name: 'viewport', content: 'width=device-width, initial-scale=1' }),
      h('title', null, content.subject),
    ),
    h(
      'body',
      { style: s.body },
      h('div', { style: { display: 'none', overflow: 'hidden', maxHeight: 0, opacity: 0 } }, content.preview),
      h(
        'div',
        { style: s.column },
        h('p', { style: s.brand }, 'Oakwood Pet Care'),
        h('div', { style: s.rule }),
        h('div', { style: s.card }, h('h1', { style: s.heading }, content.heading), ...content.blocks.map((b, i) => blockView(b, i))),
        h('p', { style: s.footer }, FOOTER),
      ),
    ),
  )
}
