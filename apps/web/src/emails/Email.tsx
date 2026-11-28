import { formatCents } from '@opc/core'
import { s } from './styles'
import { FOOTER, type Block, type Content } from './templates'

function BlockView({ b }: { b: Block }) {
  switch (b.kind) {
    case 'p':
      return <p style={s.p}>{b.text}</p>
    case 'muted':
      return <p style={s.muted}>{b.text}</p>
    case 'quote':
      return <div style={s.quote}>{b.text}</div>
    case 'list':
      return (
        <ol style={{ ...s.p, paddingLeft: s.card.padding }}>
          {b.items.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ol>
      )
    case 'button':
      return (
        <p style={s.p}>
          <a href={b.href} style={s.button}>
            {b.label}
          </a>
        </p>
      )
    case 'lines':
      return (
        <table role="presentation" style={s.table}>
          <tbody>
            {b.rows.map((r, i) => (
              <tr key={`${r.label}-${i}`}>
                <td style={s.cell}>{r.label}</td>
                <td style={s.amount}>{formatCents(r.cents)}</td>
              </tr>
            ))}
            {b.total ? (
              <tr>
                <td style={s.total}>{b.total.label}</td>
                <td style={s.totalAmount}>{formatCents(b.total.cents)}</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      )
  }
}

/** The branded email frame: cream page, brand line with the gold rule, one white card, a short footer. */
export function Email({ content }: { content: Content }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{content.subject}</title>
      </head>
      <body style={s.body}>
        <div style={{ display: 'none', overflow: 'hidden', maxHeight: 0, opacity: 0 }}>{content.preview}</div>
        <div style={s.column}>
          <p style={s.brand}>Oakwood Pet Care</p>
          <div style={s.rule} />
          <div style={s.card}>
            <h1 style={s.heading}>{content.heading}</h1>
            {content.blocks.map((b, i) => (
              <BlockView key={i} b={b} />
            ))}
          </div>
          <p style={s.footer}>{FOOTER}</p>
        </div>
      </body>
    </html>
  )
}
