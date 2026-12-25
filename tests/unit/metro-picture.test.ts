import assert from 'node:assert/strict'
import { test } from 'node:test'
import { guardPicture } from '../../src/app/metro-picture.ts'
import type { PictureTrouble } from '../../src/ui/pause.ts'

// 显卡收走画面以后：等、等太久、还回来、换不了新画布。画布用普通的事件对象代替。

const WAIT_MS = 15, after = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
function open(renewFails = false) {
  const canvases = [new EventTarget()], heard: PictureTrouble[] = []
  const current = (): EventTarget => canvases.at(-1) ?? assert.fail()
  const guard = guardPicture({ canvas: current, renew() { if (renewFails) throw new Error('没有画布了'); canvases.push(new EventTarget()) }, onChange: (trouble) => heard.push(trouble), waitMs: WAIT_MS })
  const send = (type: 'lost' | 'restored', canvas = current()): Event => { const event = new Event(`webglcontext${type}`, { cancelable: true }); canvas.dispatchEvent(event); return event }
  return { guard, heard, send, canvases }
}

test('收走再还回来：换一块新画布，接着盯新的那块；说过一次就收走', () => {
  const { guard, heard, send, canvases } = open(), [first] = canvases
  assert.deepEqual([guard.trouble, guard.isDark], [null, false])
  assert.equal(send('lost').defaultPrevented, true, '不拦住，浏览器就不再归还')
  assert.deepEqual([guard.trouble, guard.isDark], ['lost', true])
  send('restored')
  assert.deepEqual([guard.trouble, guard.isDark, canvases.length], ['back', false, 2])
  guard.settle()
  assert.equal(guard.trouble, null)
  send('lost', first) // 旧画布的事不再管
  assert.equal(guard.trouble, null)
  send('lost')
  assert.deepEqual(heard, ['lost', 'back', 'lost'])
  guard.close()
})

test('等太久就说没能恢复；没有画面时收不走这句话；后来还回来仍然接得上', async () => {
  const { guard, heard, send } = open()
  send('lost')
  guard.settle()
  assert.equal(guard.trouble, 'lost')
  await after(WAIT_MS * 4)
  assert.deepEqual([guard.trouble, guard.isDark], ['stuck', true])
  send('restored')
  assert.deepEqual([heard, guard.isDark], [['lost', 'stuck', 'back'], false])
  guard.close()
})

test('还回来了却换不了新画布：照样说没能恢复，不往外抛', () => {
  const { guard, heard, send } = open(true)
  send('lost')
  send('restored')
  assert.deepEqual([heard, guard.isDark], [['lost', 'stuck'], true])
  guard.close()
})

test('页面关掉以后不再说话', async () => {
  const { guard, heard, send } = open()
  send('lost')
  guard.close()
  await after(WAIT_MS * 4)
  send('restored')
  assert.deepEqual(heard, ['lost'])
})
