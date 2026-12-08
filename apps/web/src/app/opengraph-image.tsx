import { ImageResponse } from 'next/og'
import { colors, space, strokes, typography } from '@opc/design-tokens/native'

export const alt = 'Oakwood Pet Care: private dog walking in Oakwood, Ohio'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

/** WP-1.8: the shared Open Graph image. Navy band, gold rule, the paw-and-lead crest. Colors from the tokens. */
export default function OpengraphImage() {
  const mark = space['2xl'] * 2
  return new ImageResponse(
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
          <circle cx="24" cy="24" r="23.2" fill="none" stroke={colors.accent} strokeWidth="1.1" />
          <circle cx="24" cy="24" r="20.8" fill="none" stroke={colors.accent} strokeWidth="0.45" />
          <g transform="translate(24 24) scale(0.86) translate(-24 -26.4)">
            <ellipse
              cx="16.2"
              cy="19.2"
              rx="2.05"
              ry="2.75"
              transform="rotate(-22 16.2 19.2)"
              fill={colors.accent}
            />
            <ellipse
              cx="20.5"
              cy="15.2"
              rx="2.1"
              ry="2.9"
              transform="rotate(-7 20.5 15.2)"
              fill={colors.accent}
            />
            <ellipse
              cx="27.5"
              cy="15.2"
              rx="2.1"
              ry="2.9"
              transform="rotate(7 27.5 15.2)"
              fill={colors.accent}
            />
            <ellipse
              cx="31.8"
              cy="19.2"
              rx="2.05"
              ry="2.75"
              transform="rotate(22 31.8 19.2)"
              fill={colors.accent}
            />
            <path
              fill="none"
              stroke={colors.accent}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2.0"
              d="M22.5 31.7 C19.2 31.7 15.8 31.4 15.2 29.1 C14.6 26.8 16.6 24.2 18.9 22.6 C20.6 21.4 22.3 20.8 24 20.8 C25.7 20.8 27.4 21.4 29.1 22.6 C31.4 24.2 33.4 26.8 32.8 29.1 C32.2 31.4 28.8 31.7 25.5 31.7"
            />
            <rect x="22.2" y="30.8" width="3.6" height="2.5" rx="0.6" fill={colors.accent} />
            <path
              fill="none"
              stroke={colors.accent}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.9"
              d="M24 33.3 L24 36.5"
            />
            <circle
              cx="24"
              cy="37.6"
              r="1.05"
              fill="none"
              stroke={colors.accent}
              strokeWidth="0.9"
            />
            <path
              fill="none"
              stroke={colors.accent}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.15"
              d="M24 38.65 L24 39.5 M22.95 39.5 L25.05 39.5 L25.05 41.0 C25.05 42.2 22.95 42.2 22.95 41.0 L22.95 40.2"
            />
          </g>
        </svg>
        <div style={{ display: 'flex', fontSize: typography.title.fontSize * 1.5 }}>
          Oakwood Pet Care
        </div>
      </div>
      <div
        style={{
          display: 'flex',
          width: '100%',
          borderTop: `${strokes.ruleHero}px solid ${colors.accent}`,
        }}
      />
      <div
        style={{ display: 'flex', fontSize: typography.display.fontSize * 1.6, lineHeight: 1.15 }}
      >
        Private dog walking for Oakwood.
      </div>
      <div style={{ display: 'flex', fontSize: typography.body.fontSize * 2 }}>
        Unhurried visits with live updates, photos and a route you can follow.
      </div>
    </div>,
    size,
  )
}
