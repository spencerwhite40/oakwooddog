import { ImageResponse } from 'next/og'
import { colors, space, strokes, typography } from '@opc/design-tokens/native'

export const alt = 'Oakwood Pet Care: Oakwood residents caring for Oakwood dogs'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

/** WP-1.8: the shared Open Graph image. Navy band, gold rule, the paw monogram. Colors from the tokens. */
export default function OpengraphImage() {
  const mark = space['2xl'] * 2
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: space.xl,
          padding: space['2xl'] * 1.5,
          background: colors.bgInverse,
          color: colors.textInverse,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: space.lg }}>
          <svg width={mark} height={mark} viewBox="0 0 48 48">
            <circle cx="24" cy="24" r="24" fill={colors.accent} />
            <g fill={colors.bgInverse}>
              <ellipse cx="24" cy="30" rx="8.5" ry="7" />
              <ellipse cx="13.5" cy="20" rx="3.4" ry="4.4" transform="rotate(-20 13.5 20)" />
              <ellipse cx="20" cy="13.5" rx="3.4" ry="4.6" transform="rotate(-6 20 13.5)" />
              <ellipse cx="28" cy="13.5" rx="3.4" ry="4.6" transform="rotate(6 28 13.5)" />
              <ellipse cx="34.5" cy="20" rx="3.4" ry="4.4" transform="rotate(20 34.5 20)" />
            </g>
          </svg>
          <div style={{ display: 'flex', fontSize: typography.title.fontSize * 1.5 }}>Oakwood Pet Care</div>
        </div>
        <div style={{ display: 'flex', width: '100%', borderTop: `${strokes.ruleHero}px solid ${colors.accent}` }} />
        <div style={{ display: 'flex', fontSize: typography.display.fontSize * 1.6, lineHeight: 1.15 }}>Oakwood residents caring for Oakwood dogs.</div>
        <div style={{ display: 'flex', fontSize: typography.body.fontSize * 2 }}>Neighborhood dog walks with live updates, photos, and a route you can follow.</div>
      </div>
    ),
    size,
  )
}
