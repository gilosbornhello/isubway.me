import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMapper } from '../../src/input/mapper.ts'
import { attachLever, handleAt, LEVER_SNAP, pinchStep, positionOf, watchTouchView } from '../../src/input/touch.ts'

/** 只有监听和捕获的假节点 */
class FakeNode extends EventTarget { setPointerCapture(): void { /* 假节点不用捕获 */ } }
const fire = (node: EventTarget, type: string, id: number, x: number, y: number, timeStamp = 0): void => {
  const event = Object.assign(new Event(type), { pointerId: id, pointerType: 'touch', button: 0, clientX: x, clientY: y })
  Object.defineProperty(event, 'timeStamp', { value: timeStamp })
  node.dispatchEvent(event)
}
const asElement = (node: FakeNode): HTMLElement => node as unknown as HTMLElement // 只用到这两样

test('拉杆：两头到底，中间吸在 0，每格 5%，画的位置和读的位置一致', () => {
  assert.deepEqual([handleAt(1), handleAt(-1), handleAt(3), handleAt(0), handleAt(LEVER_SNAP * 0.99), handleAt(-LEVER_SNAP * 0.99)], [1000, -1000, 1000, 0, 0, 0].map((n) => n + 0))
  for (let handle = -1000; handle <= 1000; handle += 50) assert.equal(handleAt(positionOf(handle)), handle)
})

test('碰一下不动；按相对位移走；拉过头往回马上有反应；松手停在原位', () => {
  const node = new FakeNode(), seen: number[] = []
  let handle = 300
  const lever = attachLever(asElement(node), { handle: () => handle, travelPx: () => 100, onMove(next) { handle = next; seen.push(next); return true } })
  fire(node, 'pointerdown', 1, 0, 500)
  assert.deepEqual(seen, [])
  fire(node, 'pointermove', 1, 0, 300)
  assert.equal(handle, 1000)
  fire(node, 'pointermove', 1, 0, 320)
  assert.ok(handle < 1000)
  fire(node, 'pointermove', 2, 0, 0)
  const at = handle
  fire(node, 'pointerup', 1, 0, 320)
  fire(node, 'pointermove', 1, 0, 500)
  assert.equal(handle, at)
  fire(node, 'pointerdown', 1, 0, 0)
  lever.stop()
  fire(node, 'pointermove', 1, 0, 90)
  assert.equal(handle, at)
})

test('拉杆从全牵引一下拉到全制动：中间有一步在 0；暂停中不收', () => {
  const mapper = createMapper({ onShellAction: () => undefined })
  mapper.move({ type: 'lever', handle: 1000 }, 1)
  assert.equal(mapper.next(20).handle, 1000)
  mapper.move({ type: 'lever', handle: -1000 }, 21)
  assert.deepEqual([mapper.next(40).handle, mapper.next(60).handle, mapper.next(80).handle], [0, -1000, -1000])
  mapper.suspend()
  assert.equal(mapper.move({ type: 'lever', handle: 0 }, 81), false)
  assert.equal(mapper.next(100).handle, -1000)
})

test('一指转头，两指缩放；张开是拉近，并拢是拉远', () => {
  const node = new FakeNode(), drags: number[][] = [], pinches: number[] = []
  let ends = 0
  watchTouchView(asElement(node), { canStart: () => true, onDrag: (...by) => drags.push(by), onDragEnd: () => ends++, onPinch: (step) => pinches.push(step) })
  fire(node, 'pointerdown', 1, 0, 0)
  fire(node, 'pointermove', 1, 10, 5)
  assert.deepEqual(drags, [[10, 5]])
  fire(node, 'pointerdown', 2, 110, 5)
  assert.equal(ends, 1)
  fire(node, 'pointermove', 2, 210, 5)
  fire(node, 'pointermove', 2, 60, 5)
  assert.ok((pinches[0] ?? 0) < 0 && (pinches[1] ?? 0) > 0)
  assert.equal(drags.length, 1)
  assert.equal(pinchStep(0, 5), 0)
})
