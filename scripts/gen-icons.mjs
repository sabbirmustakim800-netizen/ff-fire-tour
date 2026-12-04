import sharp from 'sharp'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

const LOGO = 'public/logo.svg'
const BG = { r: 10, g: 107, b: 60, alpha: 1 }
const PAPER = { r: 244, g: 247, b: 238, alpha: 1 }
const RES = 'android/app/src/main/res'

async function png(size, out, { pad = 0 } = {}) {
  const inner = Math.max(8, Math.round(size * (1 - pad * 2)))
  const art = await sharp(LOGO, { density: 400 }).resize(inner, inner, { fit: 'cover' }).png().toBuffer()
  await sharp({ create: { width: size, height: size, channels: 4, background: BG } })
    .composite([{ input: art, gravity: 'center' }])
    .png({ compressionLevel: 9 })
    .toFile(out)
}

/* The on-page logo is the same artwork as the app icon, so it can never drift. */
await sharp(LOGO, { density: 400 }).resize(512, 512, { fit: 'cover' })
  .png({ compressionLevel: 9 }).toFile('public/logo.png')

await png(512, 'public/icons/icon-512.png')
await png(192, 'public/icons/icon-192.png')
await png(180, 'public/icons/apple-touch-icon.png')
await png(32, 'public/icons/favicon-32.png')

const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }
for (const [d, m] of Object.entries(dens)) {
  const dir = `${RES}/mipmap-${d}`
  try {
    await mkdir(dir, { recursive: true })
    await png(Math.round(48 * m), `${dir}/ic_launcher.png`, { pad: 0.06 })
    await png(Math.round(48 * m), `${dir}/ic_launcher_round.png`, { pad: 0.1 })
    await png(Math.round(108 * m), `${dir}/ic_launcher_foreground.png`, { pad: 0.22 })
  } catch { /* android project not present */ }
}

/* Splash screens: new logo on the light alpona background, every density. */
const SPLASH = [
  ['drawable', 800, 480],
  ['drawable-port-mdpi', 320, 480], ['drawable-port-hdpi', 480, 800],
  ['drawable-port-xhdpi', 720, 1280], ['drawable-port-xxhdpi', 960, 1600],
  ['drawable-port-xxxhdpi', 1280, 1920],
  ['drawable-land-mdpi', 480, 320], ['drawable-land-hdpi', 800, 480],
  ['drawable-land-xhdpi', 1280, 720], ['drawable-land-xxhdpi', 1600, 960],
  ['drawable-land-xxxhdpi', 1920, 1280],
]

for (const [dir, w, h] of SPLASH) {
  try {
    await mkdir(`${RES}/${dir}`, { recursive: true })
    const side = Math.round(Math.min(w, h) * 0.34)
    const art = await sharp(LOGO, { density: 400 }).resize(side, side, { fit: 'cover' }).png().toBuffer()
    await sharp({ create: { width: w, height: h, channels: 4, background: PAPER } })
      .composite([{ input: art, gravity: 'center' }])
      .png({ compressionLevel: 9 })
      .toFile(`${RES}/${dir}/splash.png`)
  } catch { /* android project not present */ }
}

try {
  await mkdir(`${RES}/values`, { recursive: true })
  await writeFile(`${RES}/values/ic_launcher_background.xml`,
          `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0A6B3C</color>\n</resources>\n`)

  /* App name / package strings follow capacitor.config.json, so the admin build
     ("FF Fire Tour Admin" + com.fffiretour.admin) is labelled correctly too. */
  const cfg = JSON.parse(await readFile('capacitor.config.json', 'utf8'))
  const appName = cfg.appName || 'FF Fire Tour'
  const appId = cfg.appId || 'com.fffiretour.app'
  await writeFile(`${RES}/values/strings.xml`,
    `<?xml version='1.0' encoding='utf-8'?>\n<resources>\n` +
    `    <string name="app_name">${appName}</string>\n` +
    `    <string name="title_activity_main">${appName}</string>\n` +
    `    <string name="package_name">${appId}</string>\n` +
    `    <string name="custom_url_scheme">${appId}</string>\n` +
    `</resources>\n`)
} catch { /* android project not present */ }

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
