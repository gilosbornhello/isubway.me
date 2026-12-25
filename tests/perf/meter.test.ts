import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { megabytes, METER, startSampling, stopSampling, type Memory } from './meter.ts'

// 量显存的办法自己先要靠得住：在空白页上按已知的大小要、很快又还，看峰值抓不抓得到。

let browser: Browser | undefined
before(async () => { browser = await chromium.launch({ channel: 'chrome' }) })
after(() => browser?.close())

async function open(): Promise<Page> {
  assert.ok(browser)
  const page = await browser.newPage()
  await page.addInitScript({ content: METER })
  await page.goto('about:blank')
  await page.evaluate(`(() => {
    const canvas = document.body.appendChild(document.createElement('canvas')), gl = canvas.getContext('webgl2')
    window.own = {
      canvas, gl,
      stored(size, levels = 1) { const texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texture); gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, size, size); return texture },
      image(size) { const texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, texture); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); return texture },
      sampled(size, samples) { const item = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, item); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, size, size); return item },
    }
  })()`)
  return page
}
const run = (page: Page, code: string) => page.evaluate(`(() => { const { gl, canvas, stored, image, sampled } = window.own; ${code} })()`)
const mb = async (page: Page) => {
  const { textureBytes, targetBytes, peakBytes, clipPeakBytes } = await page.evaluate<Memory>('window.meterByTest.memory()')
  return { now: megabytes(textureBytes + targetBytes), peak: megabytes(peakBytes), clip: megabytes(clipPeakBytes) }
}

test('要了 16 MB 马上还掉：结束值是 0，峰值还是 16', async () => {
  const page = await open()
  await run(page, 'gl.deleteTexture(stored(2048))')
  assert.deepEqual(await mb(page), { now: 0, peak: 16, clip: 16 })
  await page.close()
})

test('一个还了再要一个：峰值不累加；同时存在才加在一起', async () => {
  const page = await open()
  await run(page, 'for (let i = 0; i < 5; i++) gl.deleteTexture(stored(2048))')
  assert.equal((await mb(page)).peak, 16)
  await run(page, 'const a = stored(2048), b = stored(1024); gl.deleteTexture(a); gl.deleteTexture(b)')
  assert.deepEqual(await mb(page), { now: 0, peak: 20, clip: 20 })
  // 同一张反复改大小，只算现在的
  await run(page, 'const item = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, item); for (const size of [1024, 2048, 512]) gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, size, size)')
  assert.deepEqual(await mb(page), { now: 1, peak: 20, clip: 20 })
  await page.close()
})

test('多重采样乘样点数；各级缩小图、立方体六面、三维贴图、从画面抄来的都算', async () => {
  const page = await open(), third = 4 * (1 + 1 / 4 + 1 / 16)
  const cases: readonly [string, number][] = [
    ['gl.deleteRenderbuffer(sampled(1024, 4))', 16],
    ['gl.deleteTexture(stored(1024, 3))', third],
    ['const t = image(1024); gl.generateMipmap(gl.TEXTURE_2D); gl.deleteTexture(t)', (4 ** 11 - 1) / 3 * 4 / 1024 / 1024],
    ['const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_CUBE_MAP, t); gl.texStorage2D(gl.TEXTURE_CUBE_MAP, 1, gl.RGBA16F, 512, 512); gl.deleteTexture(t)', 12],
    ['const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_3D, t); gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 128, 128, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); gl.deleteTexture(t)', 4],
    ['canvas.width = canvas.height = 1024; const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 0, 0, 1024, 1024, 0); gl.deleteTexture(t)', 4],
  ]
  for (const [code, wanted] of cases) {
    await startSampling(page) // 每段从现在存活的重新起算
    await run(page, code)
    const { peakBytes } = await stopSampling(page), { now } = await mb(page)
    assert.ok(Math.abs(megabytes(peakBytes) - wanted) < 1e-3, `${code}：${megabytes(peakBytes)}，应为 ${wanted}`)
    assert.equal(now, 0)
  }
  await page.close()
})

test('各段分开记：上一段的峰值不带到下一段，整趟的留着；没还的带过去', async () => {
  const page = await open()
  await run(page, 'gl.deleteTexture(stored(2048)); window.kept = stored(512)')
  await startSampling(page)
  await run(page, 'gl.deleteTexture(stored(1024))')
  assert.equal(megabytes((await stopSampling(page)).peakBytes), 5)
  assert.equal((await mb(page)).peak, 16)
  await page.close()
})

test('画布的上下文丢了，里面的东西就都没了，不再算存活；旧的重复删除不会减成负数', async () => {
  const page = await open()
  await run(page, 'window.lost = stored(1024); window.more = sampled(512, 4)')
  await page.evaluate(`new Promise((resolve) => { const { gl, canvas } = window.own; canvas.addEventListener('webglcontextlost', () => setTimeout(resolve, 0)); gl.getExtension('WEBGL_lose_context').loseContext() })`)
  await run(page, 'gl.deleteTexture(window.lost); gl.deleteTexture(window.lost); gl.deleteRenderbuffer(window.more)')
  assert.deepEqual(await mb(page), { now: 0, peak: 8, clip: 8 })
  await page.close()
})
