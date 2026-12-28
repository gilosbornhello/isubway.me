import assert from 'node:assert/strict'
import { test } from 'node:test'
import { launchOf, withoutLaunch } from '../../src/app/launch.ts'
import { rides } from '../../src/line/metro-rides.ts'

const RIDES = rides()

// 地址里的 ?ride=：只认登记过的写法，别的当没有；回首页时把它从地址里拿掉。

test('19 趟短程和全网选线都能从地址直接进', () => {
  for (const ride of RIDES) assert.deepEqual(launchOf(`?ride=${ride.id}`), { kind: 'ride', ride })
  assert.deepEqual(launchOf('?ride=network'), { kind: 'network' })
  const maglev = launchOf('?ride=maglev')
  assert.ok(maglev?.kind === 'ride' && maglev.ride.line === 'maglev')
  assert.deepEqual(launchOf('?from=mum&ride=16'), { kind: 'ride', ride: RIDES.find(({ id }) => id === '16') })
})

test('没有、写错、写两次、夹带代码的，都当没写', () => {
  for (const search of ['', '?', '?ride', '?ride=', '?ride=0', '?ride=19', '?ride=03', '?ride=3%20', '?ride=NETWORK', '?ride=MAGLEV', '?ride=__proto__', '?ride=3&ride=5', '?RIDE=3', '?ride=%3Cimg%20src=x%20onerror=alert(1)%3E', '?rides=3']) assert.equal(launchOf(search), null, search)
})

test('拿掉的只有 ride，别的参数和锚点不动；本来没有就原样', () => {
  assert.equal(withoutLaunch('http://127.0.0.1:4183/?ride=3'), 'http://127.0.0.1:4183/')
  assert.equal(withoutLaunch('http://127.0.0.1:4183/?a=1&ride=3&b=2#x'), 'http://127.0.0.1:4183/?a=1&b=2#x')
  assert.equal(withoutLaunch('http://127.0.0.1:4183/?ride=%3Cb%3E&ride=5'), 'http://127.0.0.1:4183/')
  assert.equal(withoutLaunch('http://127.0.0.1:4183/?a=1'), null)
  assert.equal(withoutLaunch('http://127.0.0.1:4183/'), null)
})
