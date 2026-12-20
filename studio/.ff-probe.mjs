import { chromium } from '@playwright/test'
const b = await chromium.launch()
const p = await b.newPage({ viewport: { width: 1400, height: 1100 } })
await p.goto('https://www.fotofabriek.nl/pdf-uploader/', { waitUntil: 'networkidle', timeout: 60000 })
// accept cookies if present
for (const t of ['Accepteren', 'Alles accepteren', 'Akkoord']) { const c = p.getByRole('button', { name: t }); if (await c.count()) { await c.first().click().catch(()=>{}); break } }
const cat = p.locator('text=FOTOBOEKEN').first()
await cat.locator('xpath=ancestor::*[.//text()[contains(., "Selecteer")]][1]').getByText('Selecteer').first().click()
await p.waitForTimeout(2500)
await p.screenshot({ path: '/tmp/photobook-rebuild/ff/2.png', fullPage: true })
console.log((await p.evaluate(() => document.body.innerText)).split('Kies een')[1]?.slice(0, 2500))
await b.close()
