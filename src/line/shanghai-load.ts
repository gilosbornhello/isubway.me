// 上海数据的唯一载入入口。三个包互不依赖，按需载入；全部在本站，不访问外部服务。
import { receiveTwice } from './again.ts'
import manifest from '../../data/shanghai/manifest.json'
import { contentHash } from './hash.ts'
import { loosen } from './tight.ts'
import type { PackHead, ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from './shanghai-schema.ts'
import { validateCity, validateCorridor, validateNetwork, type ShanghaiProblem } from './shanghai-validate.ts'

type PackName = 'network' | 'city' | 'corridor'
export type ReadJson = (url: string) => Promise<unknown>

// 地址要写成字面量，Vite 才会把它们当独立文件输出，而不是塞进脚本
const PACKS: Record<PackName, { label: string; url: string }> = {
  network: { label: '线网数据', url: new URL('../../data/shanghai/network.json', import.meta.url).href },
  city: { label: '城市数据', url: new URL('../../data/shanghai/city.json', import.meta.url).href },
  corridor: { label: '沿线数据', url: new URL('../../data/shanghai/corridor.json', import.meta.url).href },
}

/** 给界面显示的署名、许可和数据下载入口。用到任何一个包都必须显示 attribution，并链接到 copyrightUrl */
export const SHANGHAI_DATA = {
  attribution: manifest.attribution, license: manifest.license,
  licenseUrl: manifest.licenseUrl, copyrightUrl: manifest.dataUrl,
  osmBase: manifest.osmBase, version: manifest.version,
  files: manifest.files.map(({ name, bytes }) => ({ name, bytes, url: PACKS[name as PackName].url })), // 名称由构建工具写入，测试核对
}

async function readJson(url: string): Promise<unknown> {
  return (await receiveTwice(url)).json()
}

async function load<T extends PackHead>(name: PackName, validate: (raw: unknown) => ShanghaiProblem[], read: ReadJson): Promise<T> {
  const { label, url } = PACKS[name]
  let raw: unknown
  try {
    raw = loosen(await read(url)) // 谁来读都在这里还原
  } catch (cause) {
    throw new Error(`${label}没有读到（${name}.json）：${cause instanceof Error ? cause.message : String(cause)}`, { cause })
  }
  const problems = validate(raw)
  if (problems.length > 0) throw new Error(`${label}不合格：\n${problems.slice(0, 20).map((p) => `[${p.rule}] ${p.path}：${p.message}`).join('\n')}`)
  const pack = raw as T // 没有问题就说明结构符合
  if (pack.hash !== await contentHash(pack)) throw new Error(`${label}内容与哈希不符（${name}.json）`)
  if (pack.hash !== manifest.files.find((f) => f.name === name)?.hash) throw new Error(`${label}与程序不是同一版本，请刷新（${name}.json）`)
  return pack
}

export const loadShanghaiNetwork = (read: ReadJson = readJson) => load<ShanghaiNetwork>('network', validateNetwork, read)
export const loadShanghaiCity = (read: ReadJson = readJson) => load<ShanghaiCity>('city', validateCity, read)
export const loadShanghaiCorridor = (read: ReadJson = readJson) => load<ShanghaiCorridor>('corridor', validateCorridor, read)
