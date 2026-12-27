// 从仓库内事实子集算出全部运行时文件的文本。不联网，不写盘；shanghai-build 写，shanghai-check 比对。
import { readFileSync } from 'node:fs'
import { contentHash } from '../src/line/hash.ts'
import { loadLine } from '../src/line/load.ts'
import type { PackHead, ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../src/line/shanghai-schema.ts'
import { buildCity, buildCorridor, type SourceSet } from './shanghai-city.ts'
import { readBerths } from './shanghai-berths.ts'
import { CORRECTION_NAMES, type CorrectionFile, type Corrections } from './shanghai-corrections.ts'
import { buildSampleLink } from './shanghai-link.ts'
import { buildNetwork, type Draft } from './shanghai-network.ts'
import { ATTRIBUTION, LICENSE, SOURCE_NAMES, type SourceFile } from './shanghai-source.ts'
import { applyHeights, applySupplements, SUPPLEMENT_NAMES, type HeightFile, type SupplementFiles } from './shanghai-supplements.ts'
import { readStructures, withStructures } from './track-structures.ts'

const data = new URL('../data/', import.meta.url)
export const packUrl = (name: string) => new URL(`shanghai/${name}.json`, data)
const read = (path: string) => JSON.parse(readFileSync(new URL(path, data), 'utf8'))

/** 数据内容或格式有变就升版本 */
const HEAD = {
  version: '1.4.0', attribution: ATTRIBUTION, license: LICENSE,
  licenseUrl: 'https://opendatacommons.org/licenses/odbl/1-0/', dataUrl: 'https://www.openstreetmap.org/copyright',
}

/** 顶层每个字段分行，数组每个元素一行：看得出差异，又不撑大体积 */
function toText(pack: object): string {
  const fields = Object.entries(pack).map(([key, value]) => {
    const body = Array.isArray(value) && value.length > 0 ? `[\n${value.map((v) => JSON.stringify(v)).join(',\n')}\n]` : JSON.stringify(value)
    return `${JSON.stringify(key)}:${body}`
  })
  return `{\n${fields.join(',\n')}\n}\n`
}

const seal = async <T extends PackHead>(draft: Draft<T>) => ({ ...draft, hash: await contentHash(draft) }) as T // 补上 hash 就是完整的包

export interface Packs { network: ShanghaiNetwork; city: ShanghaiCity; corridor: ShanghaiCorridor; texts: Record<string, string> }

/** 停靠站纠错和它的证据，每次重新读，改动互不影响 */
export function readCorrections(): Corrections {
  const evidence = Object.fromEntries(CORRECTION_NAMES.map((name) => [name, read(`shanghai/source/corrections/${name}.json`) as SourceFile]))
  return { ...read('shanghai/corrections.json') as CorrectionFile, evidence }
}

const readFiles = (names: readonly string[], folder: string) => Object.fromEntries(names.map((name) => [name, read(`shanghai/source/${folder}${name}.json`) as SourceFile]))
export const readCitySources = () => readFiles(SOURCE_NAMES, '') as SourceSet // 键来自同一张表
export const readSupplements = () => readFiles(SUPPLEMENT_NAMES, 'supplements/') as SupplementFiles // 同上
export const readHeights = () => read('shanghai/source/supplements/heights.json') as HeightFile

export async function buildPacks(): Promise<Packs> {
  const { origin, polyline } = read('lines/cn-shanghai-1/alignment.seed.json')
  const files = readCitySources(), supplements = readSupplements()
  const corrections = readCorrections(), berths = readBerths()
  const draft = withStructures(buildNetwork(files.metro, origin, HEAD, corrections, berths), readStructures('shanghai'))
  const sampleLink = buildSampleLink(draft, polyline, await loadLine(read('lines/cn-shanghai-1/line.json')))
  const packs = {
    network: await seal<ShanghaiNetwork>({ ...draft, sampleLink }),
    city: await seal<ShanghaiCity>(applyHeights(applySupplements(buildCity(files, origin, HEAD), supplements), readHeights())),
    corridor: await seal<ShanghaiCorridor>(buildCorridor(files, origin, HEAD)),
  }
  const texts: Record<string, string> = Object.fromEntries(Object.entries(packs).map(([name, pack]) => [name, toText(pack)]))
  const manifest = {
    schema: 'itrain.shanghai-manifest/1', ...HEAD,
    osmBase: files.metro.snapshot.osmBase,
    files: Object.entries(packs).map(([name, { hash }]) => ({ name, bytes: Buffer.byteLength(texts[name] ?? ''), hash })),
    snapshots: [...SOURCE_NAMES.map((name) => files[name]), ...Object.values(corrections.evidence), berths.evidence, ...Object.values(supplements)].map(({ name, snapshot }) => ({ name, sha256: snapshot.sha256, osmBase: snapshot.osmBase })),
  }
  texts['manifest'] = toText(manifest)
  return { ...packs, texts }
}
