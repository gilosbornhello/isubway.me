import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCityUniforms, solidMaterial } from '../../src/world/city-material.ts'
import { slotAlong } from '../../src/world/exterior-path.ts'
import { styledPath } from './station-halls.shared.ts'

// 全城那份桥面让开列车跟前的近景桥：高低照每一处的轨面比，不照地面比，不然高架上从来不让。

test('每个取点都带着轨面比地面高多少：高架上是正的，跟着坡走；地下是负的', () => {
  const path = styledPath('3-north-jiangyang-road-to-shanghai-south-railway-station'), highM = path.stopsM[12] ?? 0
  const spots = slotAlong(path, highM - 700, highM + 700)
  assert.ok(spots.length > 8 && spots.every(({ railM }) => railM !== undefined && railM > 4), '赤峰路前后都在高架上')
  const deep = styledPath('1-xinzhuang-to-fujin-road'), [low] = slotAlong(deep, deep.stopsM[8] ?? 0, (deep.stopsM[8] ?? 0) + 200)
  assert.ok((low?.railM ?? 0) < -4)
})
test('着色器拿这一处的轨面比，不再拿镜头对着的地面比', () => {
  const { fragmentShader } = solidMaterial(createCityUniforms(), true)
  assert.match(fragmentShader, /abs\(vAt\.y - mix\(slotRailM\[i - 1\], slotRailM\[i\], t\)\) > 4\.0/)
  assert.doesNotMatch(fragmentShader, /vAt\.y - focusAt\.y/)
})
