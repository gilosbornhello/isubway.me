import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Mesh, MeshBasicMaterial } from 'three'
import { cabLabels, type CabWords } from '../../src/world/cab.ts'
import { createSpeedGauge, needleAngle } from '../../src/world/gauges.ts'
import { layoutLabels } from '../../src/world/materials.ts'

const words: CabWords = {
  keys: { traction: '牵引', neutral: '回零', brake: '制动', openLeft: '左门', close: '关门', openRight: '右门', requestOverride: '辅助', creep: '对位', releaseEmergency: '暂停', emergency: '紧急制动' },
  lamps: { overspeed: '超速', aligned: '停准', locked: '门关好', braking: '制动' }, detents: { traction: '全牵引', coast: '惰行', brake: '全制动' },
  unit: 'km/h', limit: '限速', ahead: '离站', aheadLimit: '最快', plate: '示意驾驶台', virtualPlate: '虚拟台 手动体验',
}
const plain = new MeshBasicMaterial()

test('限速从高变低再变高：给了车速上限，量程不变，红针跟着转；不给时照旧按限速换', () => {
  const gauge = createSpeedGauge({ metal: plain, dark: plain, text: plain, lens: plain }, layoutLabels(cabLabels(words)))
  const mesh = (name: string): Mesh => { const found = gauge.object.getObjectByName(name); assert.ok(found instanceof Mesh, name); return found }
  gauge.update({ speedKmh: 70, limitKmh: 120, topKmh: 120 })
  const dial = mesh('print').geometry
  for (const limitKmh of [100, 75, 30, 120]) {
    gauge.update({ speedKmh: 70, limitKmh, topKmh: 120 })
    assert.equal(mesh('print').geometry, dial, `${limitKmh}`)
    assert.ok(Math.abs(mesh('needle-limit').rotation.z + needleAngle(limitKmh, 140)) < 1e-9)
    assert.ok(Math.abs(mesh('needle-speed').rotation.z + needleAngle(70, 140)) < 1e-9)
  }
  gauge.update({ speedKmh: 70, limitKmh: 75 })
  assert.notEqual(mesh('print').geometry, dial)
  assert.ok(Math.abs(mesh('needle-limit').rotation.z + needleAngle(75, 90)) < 1e-9)
})
