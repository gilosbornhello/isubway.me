import type { Fleet } from '../line/metro-fleet.ts'
import type { DoorFact } from '../line/metro-doors.ts'
import type { Line, Provenance } from '../line/schema.ts'
import type { Evidence } from '../ui/report.ts'

// 挑错时，眼前这个位置用了哪些资料、各是什么等级。只照资料包里写的抄，不另下判断。

/** 声音全是合成的，见 docs/01 第 9 节 */
const SOUND: Evidence = { field: 'sound', level: 'inferred', value: '合成' }
/** 一样东西由几项资料合成时，按最没把握的算 */
const WORST: readonly Provenance['level'][] = ['measured', 'public', 'inferred', 'unknown']
const worstOf = (...levels: readonly Provenance['level'][]): Provenance['level'] => WORST[Math.max(...levels.map((level) => WORST.indexOf(level)))] ?? 'unknown'

/** 三站任务。x 是线路里程，codeKmh 是现在的允许速度 */
export function evidenceAt({ blocks, profile, curves, alignment, speedCodesKmh, stations }: Line, x: number, codeKmh: number): Evidence[] {
  const curve = curves.find(({ fromM, toM }) => x >= fromM && x <= toM), after = profile.value.findIndex(([m]) => m > x), [fromM, fromE] = profile.value[after - 1] ?? [0, 0], [toM, toE] = profile.value[after] ?? [0, 0]
  const near = stations.reduce<Line['stations'][number] | undefined>((best, station) => (!best || Math.abs(station.stopM.value - x) < Math.abs(best.stopM.value - x) ? station : best), undefined)
  return [
    { field: 'speedLimit', level: blocks.level, value: `${codeKmh} km/h` },
    { field: 'grade', level: profile.level, ...(toM > fromM && { value: `${((toE - fromE) / (toM - fromM) * 1000).toFixed(1).replace(/^-(?=0\.0$)/, '').replace('-', '−')}‰` }) },
    { field: 'curve', level: curve?.level ?? alignment.level, value: curve ? `半径 ${curve.radiusM} m` : '直线' },
    { field: 'signal', level: worstOf(speedCodesKmh.level, blocks.level) },
    ...(near ? [{ field: 'station', level: worstOf(near.stopM.level, near.platformFromM.level, near.platformToM.level), value: near.name.zh } as const] : []),
    { field: 'vehicle', level: 'inferred' }, SOUND,
  ]
}

/** 全网驾驶。限速这一项由限速那条线给，没有就是未知；车速上限不是限速，不拿来充数 */
export function metroEvidence(door: Pick<DoorFact, 'level'> | null, station: string, fleet: Pick<Fleet, 'name' | 'facts'>, limit: Evidence = { field: 'speedLimit', level: 'unknown' }): Evidence[] {
  const { type, startAccelMs2, serviceBrakeMs2 } = fleet.facts
  return [
    limit, { field: 'grade', level: 'unknown' }, { field: 'curve', level: 'inferred', value: '按地图走向' }, { field: 'signal', level: 'unknown' },
    { field: 'station', level: worstOf(door?.level ?? 'unknown', 'inferred'), value: station }, { field: 'vehicle', level: worstOf(type.level, startAccelMs2.level, serviceBrakeMs2.level), value: fleet.name }, SOUND,
  ]
}
