// 用法：node tools/icons.mjs。照 src/styles/icon.svg 出主屏幕用的四张 PNG，改了画再跑一次。
// maskable 那张会被系统裁成圆或圆角，车头缩进中间直径八成的安全圆里，底色仍铺满。
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'

const drawing = readFileSync(new URL('../src/styles/icon.svg', import.meta.url), 'utf8').replace(/<!--.*?-->\s*/s, '')
const masked = drawing.replace('<g id="train">', '<g id="train" transform="translate(32 32) scale(.72) translate(-32 -33)">')
const browser = await chromium.launch({ channel: 'chrome' })
for (const [name, size, svg] of [['180', 180, drawing], ['192', 192, drawing], ['512', 512, drawing], ['mask-512', 512, masked]]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } })
  await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${svg}`)
  await page.screenshot({ path: new URL(`../src/styles/icon-${name}.png`, import.meta.url).pathname })
  await page.close()
}
await browser.close()
