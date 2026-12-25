// 由种子生成 line.json 和车辆包。同样的种子得到逐字节相同的文件。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { profileAt } from '../src/line/alignment.ts'
import { endM, fitAlignment, MAX_DEVIATION_M, tracePath, TRANSITION_M, type CurveShape, type FitResult, type MapPoint } from '../src/line/fit.ts'
import { contentHash } from '../src/line/hash.ts'
import { loadLine, loadVehicle } from '../src/line/load.ts'
import type { Alignment, Curve, DERIVED_VEHICLE_NUMBERS, Line, Sample, Sourced, Sources, Vehicle } from '../src/line/schema.ts'

const FROM_M = 10700
const TO_M = 13900
const MIN_RADIUS_M = 300
const CURVE1_RADII_M = [500, 450, 400, 350, 300]
const DEGREE = Math.PI / 180
// 初值来自 docs/02 第 5.1 节；after 是弯道前一座站的序号
const INITIAL: (CurveShape & { after: number })[] = [
  { fromM: 11050, radiusM: 300, turnRad: 19.6 * DEGREE, after: 0 },
  { fromM: 12529, radiusM: 515, turnRad: -40.6 * DEGREE, after: 1 },
  { fromM: 13011, radiusM: 355, turnRad: 71.4 * DEGREE, after: 1 },
]

type LineSeed = Omit<Line, 'alignment' | 'curves' | 'samples' | 'hash'> & { alignment: string }
interface AlignmentSeed extends Pick<Alignment, 'origin' | 'attribution' | 'sourceUrl'> { polyline: MapPoint[] }

const lineDir = new URL('../data/lines/cn-shanghai-1/', import.meta.url)
const vehicleDir = new URL('../data/vehicles/', import.meta.url)
const read = (name: string, dir: URL) => JSON.parse(readFileSync(new URL(name, dir), 'utf8'))
const round = (value: number, digits: number) => Number(value.toFixed(digits))
const seed: LineSeed = read('line.seed.json', lineDir)
const mapSeed: AlignmentSeed = read(seed.alignment, lineDir)

function fitWithRadius(radiusM: number): FitResult {
  const [a, b] = mapSeed.polyline
  if (!a || !b) throw new Error('地图折线太短')
  const heading = Math.atan2(b.x - a.x, b.y - a.y)
  return fitAlignment({
    map: mapSeed.polyline, fromM: FROM_M, toM: TO_M, minRadiusM: MIN_RADIUS_M,
    start: { x: a.x + (FROM_M - a.m) * Math.sin(heading), y: a.y + (FROM_M - a.m) * Math.cos(heading), heading },
    curves: INITIAL.map((curve, k) => (k === 0 ? { ...curve, radiusM } : curve)),
    fixedRadius: INITIAL.map((_, k) => k === 0),
    windows: INITIAL.map(({ after }) => [seed.stations[after]?.platformToM.value ?? NaN, seed.stations[after + 1]?.platformFromM.value ?? NaN]),
  })
}

/** 从大到小试，第一个合格的就是最大半径；其余仍算完，供比较 */
function chooseFit(): FitResult {
  const fits = CURVE1_RADII_M.map(fitWithRadius)
  const chosen = fits.find((fit) => fit.deviation.maxM <= MAX_DEVIATION_M)
  fits.forEach((fit, i) => {
    const { maxM, atM, rmsM } = fit.deviation
    const curves = fit.curves.map((c) => `${c.fromM.toFixed(2)}–${endM(c).toFixed(2)} R${c.radiusM} ${(c.turnRad / DEGREE).toFixed(3)}°`)
    console.log(`弯道 1 半径 ${CURVE1_RADII_M[i]}：最大偏差 ${maxM.toFixed(3)} m（里程 ${atM}），均方根 ${rmsM.toFixed(3)} m ${fit === chosen ? '← 采用' : ''}\n  ${curves.join('；')}`)
  })
  if (!chosen) throw new Error(`没有半径能让偏差不超过 ${MAX_DEVIATION_M} m，停下报告`)
  return chosen
}

function buildLine(fit: FitResult): Omit<Line, 'hash'> {
  const samples = tracePath(fit.start, fit.curves, FROM_M, TO_M).map((p, i): Sample => [
    round(p.x, 3), round(p.y, 3), round(p.heading, 6), round(p.curvature * 1000, 3), round(profileAt(seed.profile.value, FROM_M + i).elevation, 3),
  ])
  const curves = fit.curves.map((c, k): Curve => ({
    id: `C${k + 1}`, fromM: c.fromM, toM: round(endM(c), 2), radiusM: c.radiusM, transitionM: TRANSITION_M,
    hand: c.turnRad > 0 ? 'right' : 'left', turnDeg: round(c.turnRad / DEGREE, 3), level: 'inferred', source: 'osm',
    note: `由开放地图折线拟合，非设计值；起止含两端各 ${TRANSITION_M} m 缓和段，缓和段长为推定${k === 0 ? '；半径取偏差允许的最大档' : ''}`,
  }))
  const alignment: Alignment = {
    seed: seed.alignment, attribution: mapSeed.attribution, sourceUrl: mapSeed.sourceUrl, origin: mapSeed.origin,
    fromM: FROM_M, stepM: 1, sampleFields: ['xM', 'yM', 'headingRad', 'curvaturePerKm', 'elevationM'],
    maxDeviationM: round(fit.deviation.maxM, 3), level: 'inferred', source: 'osm',
    note: '平面由地图折线拟合；高程取自 profile，同为推定。航向从正北顺时针，曲率右转为正',
  }
  return { ...seed, status: 'generated', alignment, curves, samples }
}

/** 种子的来源表里没有、补充常量要用的来源 */
const DERIVED_SOURCES: Sources = {
  'resistance-r1': {
    title: '城市轨道交通网：A 型车基本阻力公式', url: 'https://www.chinametro.net/index.php?m=newscon&id=539&aid=40698',
    caveat: '只见搜索摘要，具体是哪一页待核', accessed: '2026-12-22',
  },
  'tech-design': { title: '本项目技术设计', url: 'docs/02-技术设计.md', caveat: '设计选定，非实测', accessed: '2026-12-22' },
}

const fromR1 = (value: number, term: string): Sourced<number> => ({ value, level: 'public', source: 'resistance-r1', note: `docs/03 第 3 节基本阻力 ${term} 项，搜索摘要待核` })
const fromBrakeDesign = (value: number, meaning: string): Sourced<number> => ({ value, level: 'inferred', source: 'tech-design', note: `docs/02 第 4.5 节：${meaning}，只影响声音和仪表，非实测` })
const DERIVED: Pick<Vehicle, (typeof DERIVED_VEHICLE_NUMBERS)[number]> = {
  resistanceMassNPerT: fromR1(6.4, '6.4M'),
  resistanceAxleNPerAxle: fromR1(130, '130n'),
  resistanceSpeedNPerTKmh: fromR1(0.14, '0.14MV'),
  dragFirstCarNPerM2Kmh2: fromR1(0.046, '0.046AV²'),
  dragPerExtraCarNPerM2Kmh2: fromR1(0.0065, '0.0065(N−1)AV²'),
  curveResistanceFactorM: { value: 600 / 1000, level: 'inferred', source: 'design', note: 'docs/03 第 3 节 600/R 牛每千牛，除以 1000 得 0.6/R，R 为 m；常用经验式，未找到来源' },
  electricBrakeZeroKmh: fromBrakeDesign(3, '3 km/h 时电制动占 0'),
  electricBrakeFullKmh: fromBrakeDesign(8, '车速 ≥ 8 km/h 时电制动占 1'),
}

/** 补上文档给定的常量；种子里的 sources 是指向线路种子的链接，这里展开用到的几条，让车辆包能单独核对 */
function buildVehicle(): Omit<Vehicle, 'hash'> {
  const vehicle: Omit<Vehicle, 'hash'> = { ...read('sh-01a06.seed.json', vehicleDir), ...DERIVED }
  const cited = new Set(Object.values(vehicle).map((item) => (typeof item === 'object' && 'source' in item ? item.source : '')))
  return { ...vehicle, sources: Object.fromEntries(Object.entries({ ...seed.sources, ...DERIVED_SOURCES }).filter(([key]) => cited.has(key))) }
}

/** 采样每点一行，其余缩进一格，方便看差异 */
function toText(data: Line | Vehicle): string {
  const rows = 'samples' in data ? data.samples.map((row) => JSON.stringify(row)) : []
  const text = JSON.stringify('samples' in data ? { ...data, samples: '@samples' } : data, null, 1)
  return `${text.replace('"@samples"', `[\n${rows.join(',\n')}\n ]`)}\n`
}

function debugSvg(line: Line): string {
  const points = (list: readonly (readonly number[])[]) => list.map(([x = 0, y = 0]) => `${x.toFixed(1)},${(-y).toFixed(1)}`).join(' ')
  const smooth = (from: number, to: number, style: string) => `<polyline ${style} points="${points(line.samples.slice(Math.round(from) - FROM_M, Math.round(to) - FROM_M + 1))}"/>`
  const label = (m: number, dx: number, text: string) => {
    const [x, y] = line.samples[Math.round(m) - FROM_M] ?? [0, 0]
    return `<text x="${x + dx}" y="${-y}">${text}</text>`
  }
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1000 -1300 2000 2950" width="1000" height="1475" font-size="22"><rect x="-1000" y="-1300" width="2000" height="2950" fill="#fff"/><g fill="none">',
    ...line.stations.map((s) => smooth(s.platformFromM.value, s.platformToM.value, 'stroke="#f90" stroke-width="26"')),
    ...line.blocks.value.map((b, i) => smooth(b.fromM, b.toM, `stroke="${b.clearCodeKmh < 80 ? '#c33' : '#393'}" stroke-opacity="${i % 2 ? 1 : 0.5}" stroke-width="10"`)),
    `<polyline stroke="#000" stroke-width="2" stroke-dasharray="8 4" points="${points(mapSeed.polyline.map((p) => [p.x, p.y]))}"/>`,
    `${smooth(FROM_M, TO_M, 'stroke="#06f" stroke-width="2"')}</g>`,
    ...line.stations.map((s) => label(s.centreM.value, 40, s.name.zh)),
    ...line.blocks.value.map((b) => label(b.fromM, -150,`${b.fromM} / ${b.clearCodeKmh}`)),
    ...line.curves.map((c) => label((c.fromM + c.toM) / 2, 40, `${c.id} R${c.radiusM}`)),
    '<text x="-960" y="-1240">黑虚线：地图折线；蓝：平顺线；橙：站台；绿：80 码；红：65 码</text></svg>',
  ].join('\n')
}

const lineDraft = buildLine(chooseFit())
const vehicleDraft = buildVehicle()
// 先校验再写，坏数据不落盘
const line = await loadLine({ ...lineDraft, hash: await contentHash(lineDraft) })
const vehicle = await loadVehicle({ ...vehicleDraft, hash: await contentHash(vehicleDraft) })
writeFileSync(new URL('line.json', lineDir), toText(line))
writeFileSync(new URL('sh-01a06.json', vehicleDir), toText(vehicle))
console.log(`线路 ${line.hash}\n车辆 ${vehicle.hash}`)

const scratch = process.env['OSSTACK_SCRATCH_ROOT']
if (!scratch) console.log('没有设 OSSTACK_SCRATCH_ROOT，跳过调试图')
else {
  const dir = join(scratch, 'itrain/evidence/T02')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'line-debug.svg'), debugSvg(line))
}
