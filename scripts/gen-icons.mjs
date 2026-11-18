import sharp from 'sharp'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

const LOGO_PATH = 'public/logo.svg'
const logo = await readFile(LOGO_PATH, 'utf8')

const padded = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-64 -64 640 640" width="512" height="512">${logo.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')}</svg>`

async function png(svg, size, out) {
  await sharp(Buffer.from(svg)).resize(size, size).png({ compressionLevel: 9 }).toFile(out)
}

await png(logo, 512, 'public/icons/icon-512.png')
await png(logo, 192, 'public/icons/icon-192.png')
await png(logo, 180, 'public/icons/apple-touch-icon.png')
await png(logo, 32, 'public/icons/favicon-32.png')

const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }
for (const [d, m] of Object.entries(dens)) {
  const dir = `android/app/src/main/res/mipmap-${d}`
  try {
    await mkdir(dir, { recursive: true })
    await png(padded, Math.round(48 * m), `${dir}/ic_launcher.png`)
    await png(padded, Math.round(48 * m), `${dir}/ic_launcher_round.png`)
    await png(padded, Math.round(108 * m), `${dir}/ic_launcher_foreground.png`)
  } catch { /* android folder not generated in this environment */ }
}

try {
  await writeFile('android/app/src/main/res/values/ic_launcher_background.xml',
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0B0C12</color>\n</resources>\n`)
} catch { /* ignore */ }

await writeFile('public/manifest.webmanifest', JSON.stringify({
  name: 'FF Fire Tour',
  short_name: 'FF Fire Tour',
  description: 'Free Fire tournament app — campaigns, custom rooms, per-kill prizes and wallet',
  start_url: '/',
  display: 'standalone',
  background_color: '#0b0c12',
  theme_color: '#0b0c12',
  icons: [
    { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
}, null, 2) + '\n')

await writeFile('public/favicon.svg', logo)
console.log('icons generated from logo.svg')
