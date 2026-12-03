import sharp from 'sharp'
import { mkdir, writeFile } from 'node:fs/promises'

const LOGO = 'public/logo.svg'
const BG = { r: 10, g: 107, b: 60, alpha: 1 }

async function png(size, out, { pad = 0 } = {}) {
  const inner = Math.max(8, Math.round(size * (1 - pad * 2)))
  const art = await sharp(LOGO, { density: 400 }).resize(inner, inner, { fit: 'cover' }).png().toBuffer()
  await sharp({ create: { width: size, height: size, channels: 4, background: BG } })
    .composite([{ input: art, gravity: 'center' }])
    .png({ compressionLevel: 9 })
    .toFile(out)
}

await png(512, 'public/icons/icon-512.png')
await png(192, 'public/icons/icon-192.png')
await png(180, 'public/icons/apple-touch-icon.png')
await png(32, 'public/icons/favicon-32.png')

const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }
for (const [d, m] of Object.entries(dens)) {
  const dir = `android/app/src/main/res/mipmap-${d}`
  try {
    await mkdir(dir, { recursive: true })
    await png(Math.round(48 * m), `${dir}/ic_launcher.png`, { pad: 0.06 })
    await png(Math.round(48 * m), `${dir}/ic_launcher_round.png`, { pad: 0.1 })
    await png(Math.round(108 * m), `${dir}/ic_launcher_foreground.png`, { pad: 0.22 })
  } catch { /* android project not present */ }
}

try {
  await writeFile('android/app/src/main/res/values/ic_launcher_background.xml',
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0A6B3C</color>\n</resources>\n`)
} catch { /* ignore */ }

await writeFile('public/manifest.webmanifest', JSON.stringify({
  name: 'FF Fire Tour',
  short_name: 'FF Fire Tour',
  description: 'Free Fire tournament app — arenas, custom rooms, per-kill prizes, challenges and wallet',
  start_url: '/',
  display: 'standalone',
  background_color: '#f4f7ee',
  theme_color: '#0f8a4d',
  icons: [
    { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
}, null, 2) + '\n')

console.log('icons generated from logo.svg')
