import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CLIPS, faultsOf, PEOPLE, type Scene } from './scene.ts'

const S = 20, at = Array.from({ length: 1200 }, (_, i) => 1000 + i * 16.67)
const tunnel: Scene = { name: CLIPS.tunnel, fromM: 11585, toM: 12006, speedsKmh: [75, 76, 75], stations: ['下一站 衡山路', '下一站 衡山路'], areDoorsOpen: [false, false], people: null }
const platform: Scene = { name: CLIPS.platform, fromM: 12524, toM: 12524, speedsKmh: [0, 0], stations: ['衡山路', '衡山路'], areDoorsOpen: [true, true], people: [PEOPLE, PEOPLE] }
const curve: Scene = { name: CLIPS.curve, fromM: 13051, toM: 13388, speedsKmh: [60, 61, 60], stations: ['下一站 常熟路', '下一站 常熟路'], areDoorsOpen: [false, false], people: null }

test('三段真的是那三段：没有可挑的', () => {
  assert.equal(PEOPLE, 30)
  for (const scene of [tunnel, platform, curve]) assert.deepEqual(faultsOf(scene, at, S), [])
})

test('换掉任何一样都认得出来：慢了、停着、没到弯道、碰到站台、站名不对、门关了、人少一个、采短了', () => {
  const cases: readonly [Scene, RegExp][] = [
    [{ ...tunnel, speedsKmh: [75, 60, 75] }, /车速 60/],
    [{ ...tunnel, toM: tunnel.fromM }, /走了 0 m/],
    [{ ...tunnel, fromM: 12100, toM: 12520 }, /碰到了站台/],
    [{ ...tunnel, stations: ['下一站 衡山路', '下一站 常熟路'] }, /下一站是/],
    [{ ...curve, fromM: 12990, toM: 13327 }, /不全在弯道里/],
    [{ ...curve, fromM: 13200, toM: 13537 }, /不全在弯道里/],
    [{ ...curve, areDoorsOpen: [false, true] }, /车门开着/],
    [{ ...platform, speedsKmh: [0, 3] }, /车在动/],
    [{ ...platform, areDoorsOpen: [true, false] }, /没有一直开着/],
    [{ ...platform, people: [PEOPLE, PEOPLE - 1] }, /个乘客/],
    [{ ...platform, people: null }, /没有数/],
    [{ ...platform, stations: ['徐家汇', '徐家汇'] }, /站名是/],
  ]
  for (const [scene, what] of cases) assert.match(faultsOf(scene, at, S).join('\n'), what)
  assert.match(faultsOf(platform, at.slice(0, 600), S).join(), /采了 9\.\d+ 秒/)
  assert.match(faultsOf(platform, [], S).join(), /采了 NaN 秒/)
})
