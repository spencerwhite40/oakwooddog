import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ImageResponse } from 'next/og'
import { colors } from '@opc/design-tokens/native'

export const size = { width: 180, height: 180 }
export const contentType = 'image/png'

/** The home-screen icon for iPhones: the crest from icon.svg on a full navy square (iOS rounds the corners). */
export default function AppleIcon() {
  const svg = readFileSync(join(process.cwd(), 'src', 'app', 'icon.svg'))
  const src = `data:image/svg+xml;base64,${svg.toString('base64')}`
  return new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: colors.bgInverse }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} width={size.width} height={size.height} alt="" />
    </div>,
    size,
  )
}
