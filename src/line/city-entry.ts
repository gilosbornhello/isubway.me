import { receiveTwice } from './again.ts'
import { openCity, type CityCentre, type CityFile } from './city-facts.ts'
import { contentHash } from './hash.ts'
import { setOpenedCity, type OpenedCity } from './opened-city.ts'
import type { PackHead } from './shanghai-schema.ts'

// 上海以外的城市怎么打开：每座城在 cities/ 里有一个入口，只写自己的文件在哪里。选了那座城才下载，读齐、核对过才交出去。

export type ReadJson = (url: string) => Promise<unknown>
export interface CityEntry {
  readonly id: string
  readonly name: string
  /** 首页“几条”什么。不写是地铁 */
  readonly lineWord?: string
  /** 列的是车次、不是线，如“个车次”。写了就不用 lineWord */
  readonly runWord?: string
  /** 线名后面都带括号别名、写全了顶栏放不下的，开车时只写括号前那截 */
  readonly cutsAlias?: true
  /** 选线键上的短名，线号 → 字。照线名截得好的不写 */
  readonly shorts?: Readonly<Record<string, string>>
  readonly manifest: string; readonly network: string
  /** 城市密度从这里往外降，只影响示意街区 */
  readonly centre: CityCentre
  /** 真实街道的目录。没有就全用示意 */
  readonly streets?: string
  /** 桥墩怎么让开街道，由 tools/piers.ts 生成；有自己桥资料的城由 tools/bents.ts 生成。没有就照等距立 */
  readonly piers?: string
  /** 来源总表，由 tools/station-sources.ts 生成 */
  readonly sources: string
  readonly files: Readonly<Partial<Record<CityFile, string>>>
}
/** 由 tools/city-packs.ts 生成 */
export interface CityManifest extends Pick<PackHead, 'version' | 'attribution' | 'license' | 'licenseUrl' | 'dataUrl'> {
  readonly schema: string; readonly id: string; readonly status: 'draft' | 'held' | 'open'
  /** 线网以外另取自别家的，各署各的名 */
  readonly credits?: readonly { readonly scope: string; readonly attribution: string; readonly license: string; readonly licenseUrl: string; readonly dataUrl: string }[]
  readonly extract: { readonly dataUntil: string }
  /** 路上的车靠哪边走。靠右的不写 */
  readonly roadSide?: 'left'
  /** 先只能看的线和原因 */
  readonly viewOnly?: Readonly<Record<string, string>>
  /** 只收了一段的线，和那句说明 */
  readonly partial?: Readonly<Record<string, string>>
  readonly counts: { readonly lines: number; readonly routes: number; readonly stations: number }
  readonly files: readonly { readonly name: string; readonly bytes: number; readonly hash: string }[]
}
export { openedCity } from './opened-city.ts'

export async function readJson(url: string): Promise<unknown> {
  return (await receiveTwice(url)).json()
}

const said = (error: unknown): string => (error instanceof Error ? error.message : String(error))
async function readFrom(id: string, name: string, url: string, read: ReadJson): Promise<object> {
  const raw = await read(url).catch((cause: unknown) => { throw new Error(`${id} 的 ${name}.json 没有读到：${said(cause)}`, { cause }) })
  if (typeof raw !== 'object' || raw === null) throw new Error(`${id} 的 ${name}.json 不是对象`)
  return raw
}
/** 内容和清单对得上才用。资料和程序不是同一版时，里程会对不上 */
async function check({ id, files }: CityManifest, name: string, raw: object): Promise<object> {
  if (files.find((own) => own.name === name)?.hash !== await contentHash(raw)) throw new Error(`${id} 的 ${name}.json 与程序不是同一版本，请刷新`)
  return raw
}
export async function readPack({ entry, manifest }: OpenedCity, name: string, url: string, read: ReadJson = readJson): Promise<object> {
  return check(manifest, name, await readFrom(entry.id, name, url, read))
}

/** 把一座城的资料读齐，交给各模块。要在读任何资料以前做，见 city-facts.ts */
export async function openEntry(entry: CityEntry, read: ReadJson = readJson): Promise<void> {
  const [manifest, ...packs] = await Promise.all([
    readFrom(entry.id, 'manifest', entry.manifest, read) as Promise<CityManifest>, // 下一行核对
    ...Object.entries(entry.files).map(async ([name, url]) => [name, await readFrom(entry.id, name, url, read)] as const),
  ])
  if (manifest.schema !== 'itrain.city-manifest/1' || manifest.id !== entry.id) throw new Error(`${entry.id} 的清单不对`)
  const files = Object.fromEntries(await Promise.all(packs.map(async ([name, raw]) => [name, await check(manifest, name, raw)] as const)))
  openCity({ id: entry.id, name: entry.name, credit: [manifest, ...manifest.credits ?? []].map(({ attribution }) => attribution).join('；'), lines: manifest.counts.lines, ...(manifest.viewOnly && { viewOnly: manifest.viewOnly }), ...(manifest.partial && { partial: manifest.partial }), centre: entry.centre, ...(entry.lineWord !== undefined && { lineWord: entry.lineWord }), ...(entry.runWord !== undefined && { runWord: entry.runWord }), ...(entry.cutsAlias && { cutsAlias: true }), ...(entry.shorts && { shorts: entry.shorts }), files })
  setOpenedCity({ entry, manifest })
}
