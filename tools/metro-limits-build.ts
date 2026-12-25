// 用法：node --import tsx tools/metro-limits-build.ts [--check | --radii]
// 重建 data/shanghai/metro-limits.json；--check 只与仓库文件逐字节比对，并逐线打印；--radii 把算出的半径和公开的设计最小半径逐段对照。
import { readFileSync, writeFileSync } from 'node:fs'
import { buildLimits, curveKmh, LIMITS_URL, limitsText, METHOD, radiiOf, readDrivable } from './metro-limits.ts'

if (process.argv.includes('--radii')) {
  const { routes } = readDrivable()
  for (const { route, topKmh, floors } of routes) {
    const radii = radiiOf(route)
    for (const { from, to, fromM, toM, radiusM, isSurveyed } of floors) {
      const own = radii.filter((_, i) => (i + 0.5) * METHOD.stepM >= fromM && (i + 0.5) * METHOD.stepM <= toM), leastM = Math.round(Math.min(...own))
      const lowM = own.filter((r) => r < radiusM).length * METHOD.stepM
      console.log([route.id, `${from}→${to}`, isSurveyed ? '区间' : '标准', radiusM, leastM, `${((leastM / radiusM - 1) * 100).toFixed(0)}%`, `${lowM} m`, `${Math.min(topKmh, curveKmh(leastM))}→${Math.min(topKmh, curveKmh(Math.max(leastM, radiusM)))}`].join('\t'))
    }
  }
  process.exit()
}
const pack = buildLimits(), text = limitsText(pack)
if (process.argv.includes('--check')) {
  if (readFileSync(LIMITS_URL, 'utf8') !== text) throw new Error('metro-limits.json 与重建结果不同，请运行 metro-limits-build.ts')
  for (const [id, { topKmh, lengthM, rows }] of Object.entries(pack.routes)) {
    const slowM = rows.reduce((sum, [toM, kmh], i) => sum + (kmh < topKmh ? toM - (rows[i - 1]?.[0] ?? 0) : 0), 0)
    console.log(`${id}：上限 ${topKmh}，${rows.length} 段，最低 ${Math.min(...rows.map(([, kmh]) => kmh))}，低于上限的占 ${(slowM / lengthM * 100).toFixed(1)}%`)
  }
  console.log('重建逐字节一致')
} else {
  writeFileSync(LIMITS_URL, text)
  console.log(`metro-limits.json ${Buffer.byteLength(text)} 字节`)
}
