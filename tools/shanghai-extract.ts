// 用法：node --import tsx tools/shanghai-extract.ts <快照目录> [--corrections | --supplements] [--check]
// 从 Overpass 快照提取仓库内事实子集。--corrections 提取停靠站纠错的证据，--supplements 提取 SH02 补录；--check 只比对，不写文件。快照目录始终只读。
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CORRECTION_NAMES } from './shanghai-corrections.ts'
import { ATTRIBUTION, compactElements, LICENSE, SOURCE_NAMES, sourceText, type RawElement, type SourceFile } from './shanghai-source.ts'
import { SUPPLEMENT_NAMES } from './shanghai-supplements.ts'

interface RawFile { generator: string; osm3s: { timestamp_osm_base: string }; elements: RawElement[] }

const [snapshotDir, ...flags] = process.argv.slice(2)
if (!snapshotDir) throw new Error('请给出快照目录')
const pick = (): [folder: string, names: readonly string[]] => {
  if (flags.includes('--corrections')) return ['corrections/', CORRECTION_NAMES]
  return flags.includes('--supplements') ? ['supplements/', SUPPLEMENT_NAMES] : ['', SOURCE_NAMES]
}
const [folder, names] = pick()
const outDir = new URL(`../data/shanghai/source/${folder}`, import.meta.url)
mkdirSync(outDir, { recursive: true })

for (const name of names) {
  const bytes = readFileSync(join(snapshotDir, `${name}.json`))
  const raw = JSON.parse(bytes.toString('utf8')) as RawFile
  const file: SourceFile = {
    schema: 'itrain.shanghai-source/1', name, attribution: ATTRIBUTION, license: LICENSE,
    snapshot: {
      file: `${name}.json`, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length,
      osmBase: raw.osm3s.timestamp_osm_base, generator: raw.generator,
      query: readFileSync(join(snapshotDir, `${name}.overpassql`), 'utf8').trim(),
    },
    elements: compactElements(raw.elements),
  }
  const text = sourceText(file)
  const target = new URL(`${name}.json`, outDir)
  if (flags.includes('--check')) {
    if (readFileSync(target, 'utf8') !== text) throw new Error(`${name}.json 与快照提取结果不同`)
  } else writeFileSync(target, text)
  console.log(`${name}：原件 ${raw.elements.length} 个要素 ${bytes.length} 字节 → ${file.elements.length} 个 ${Buffer.byteLength(text)} 字节`)
}
