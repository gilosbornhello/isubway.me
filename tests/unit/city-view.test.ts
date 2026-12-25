import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { loadLine, loadVehicle, toVehicleData } from '../../src/line/load.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { eyeOf, FRONT_GAZE } from '../../src/world/camera.ts'
import { createOutdoors, slotOpenAt, tunnelLidAt, zoomSceneOf } from '../../src/world/city-view.ts'
import { createDrivePath } from '../../src/world/exterior.ts'
import { createTrackFrame } from '../../src/world/frame.ts'
import { createZoomRig, cutOf, ZOOM } from '../../src/world/zoom.ts'

const read = <T>(path: string): T => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8')) as T
const line = await loadLine(read('lines/cn-shanghai-1/line.json')), vehicle = toVehicleData(await loadVehicle(read('vehicles/sh-01a06.json')))
const data = { network: read<ShanghaiNetwork>('shanghai/network.json'), city: read<ShanghaiCity>('shanghai/city.json'), corridor: read<ShanghaiCorridor>('shanghai/corridor.json') }
const outdoors = createOutdoors({ data, vehicle }), path = createDrivePath(line, data.network, outdoors.routes), frame = createTrackFrame(line)

test('还没拉远时，镜头就是司机的眼睛；一路拉远再回来，回到同一个位置', () => {
  const rig = createZoomRig(), where = zoomSceneOf(path, 12_300, eyeOf(frame, 12_300, FRONT_GAZE)), home = rig.pose(where)
  assert.deepEqual([home.x, home.y, home.z, home.yaw, home.pitch, home.roll, home.fovDeg], Object.values(eyeOf(frame, 12_300, FRONT_GAZE)))
  rig.goTo(1)
  for (let i = 0; i < 400; i++) rig.advance(1 / 60, where)
  assert.equal(rig.value, 1)
  rig.goTo(0)
  for (let i = 0; i < 600; i++) rig.advance(1 / 60, where)
  assert.deepEqual(rig.pose(where), home)
})

test('地面、隧道顶和台面都连续开合：来回同值，没有跳变；近处全开，远处合上', () => {
  let last = { open: slotOpenAt(0), lid: tunnelLidAt(0), cut: cutOf(0) }
  assert.equal(last.open, 0)
  for (let value = 0.001; value <= 1; value += 0.001) {
    const next = { open: slotOpenAt(value), lid: tunnelLidAt(value), cut: cutOf(value) }
    assert.ok(Math.abs(next.open - last.open) < 0.06 && Math.abs(next.lid - last.lid) < 0.12 && Math.abs(next.cut.train - last.cut.train) < 0.06, `${value.toFixed(3)} 处跳变`)
    last = next
  }
  assert.equal(slotOpenAt(ZOOM.outside), 1)
  assert.equal(slotOpenAt(1), 0)
  assert.ok(tunnelLidAt(ZOOM.outside) < 1.2, '车外看不到车身')
})

test('全程每一处都在路面以下，两头和三座站之间的镜头位置随里程平稳移动', () => {
  const rig = createZoomRig()
  rig.jump(0.3)
  let last = rig.pose(zoomSceneOf(path, 11_300, eyeOf(frame, 11_300, FRONT_GAZE)))
  for (let m = 11_301; m < 13_500; m++) {
    const where = zoomSceneOf(path, m, eyeOf(frame, m, FRONT_GAZE)), now = rig.pose(where)
    assert.ok(where.isBuried && where.train.y < where.groundY - 8)
    const movedM = Math.hypot(now.x - last.x, now.y - last.y, now.z - last.z)
    assert.ok(movedM < 2.5, `${m}：车走 1 m，镜头走了 ${movedM.toFixed(2)} m`)
    last = now
  }
})

test('分步搭好以后换线、拆下都不报错；没搭好时不显示', () => {
  assert.equal(outdoors.isReady, false)
  while (!outdoors.build(4)) assert.ok(outdoors.progress < 1)
  assert.equal(outdoors.isReady, true)
  outdoors.setPath(path)
  outdoors.dispose()
  outdoors.dispose()
})
