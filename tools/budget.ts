// 用法：node --import tsx tools/budget.ts <构建目录>
// 上限来自 docs/05 第 5 节。1 KB 按 1000 字节算。
// 有构建清单时，打开首页就要下载的脚本和点开才载入的分开计；没有清单，全部算首次下载。总下载量两种情况都计全部文件，取较严的口径。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const FIRST_SCRIPT_LIMIT_BYTES = 350_000
/** 首次加按需，全部脚本 */
const ALL_SCRIPT_LIMIT_BYTES = 700_000
const TOTAL_LIMIT_BYTES = 8_000_000
/** 只给工具看，页面不下载 */
const MANIFEST = join('.vite', 'manifest.json')

interface Chunk { readonly file: string; readonly isEntry?: boolean; readonly imports?: readonly string[] }

const dir = process.argv[2]
if (!dir) throw new Error('请给出构建目录')

const scripts = new Map<string, number>()
const problems: string[] = []
let totalBytes = 0
for (const name of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
  const path = join(dir, name)
  if (name === MANIFEST || !statSync(path).isFile()) continue
  const bytes = gzipSync(readFileSync(path)).length
  totalBytes += bytes
  if (/\.[cm]?js$/.test(name)) scripts.set(name, bytes)
}

/** 点开才载入的脚本。清单里没有的不算在内，按首次下载计 */
function lazyScripts(manifest: Readonly<Record<string, Chunk>>): Set<string> {
  const first = new Set<string>()
  const visit = (key: string): void => {
    if (first.has(key)) return
    first.add(key)
    const chunk = manifest[key]
    if (chunk) chunk.imports?.forEach(visit)
    else problems.push(`构建清单缺少 ${key}`)
  }
  const entries = Object.keys(manifest).filter((key) => manifest[key]?.isEntry)
  if (entries.length === 0) problems.push('构建清单里没有入口')
  entries.forEach(visit)
  const firstFiles = new Set([...first].map((key) => manifest[key]?.file))
  return new Set(Object.values(manifest).map(({ file }) => file).filter((file) => !firstFiles.has(file)))
}

const manifestPath = join(dir, MANIFEST)
const hasManifest = existsSync(manifestPath)
const lazy = hasManifest ? lazyScripts(JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, Chunk>) : new Set<string>()
const sum = (list: readonly (readonly [string, number])[]) => list.reduce((bytes, [, own]) => bytes + own, 0)
const kb = (bytes: number) => (bytes / 1000).toFixed(1)
const bySize = [...scripts].sort(([, a], [, b]) => b - a)
const firstList = bySize.filter(([name]) => !lazy.has(name)), lazyList = bySize.filter(([name]) => lazy.has(name))
const firstBytes = sum(firstList), allBytes = sum(bySize)

console.log(`压缩后体积：${hasManifest ? '首次' : ''}脚本 ${kb(firstBytes)} / ${FIRST_SCRIPT_LIMIT_BYTES / 1000} KB，${hasManifest ? '全部文件' : '首次下载'} ${kb(totalBytes)} / ${TOTAL_LIMIT_BYTES / 1000} KB`)
if (hasManifest) {
  console.log(`按需脚本 ${kb(allBytes - firstBytes)} KB，全部脚本合计 ${kb(allBytes)} / ${ALL_SCRIPT_LIMIT_BYTES / 1000} KB`)
  for (const [title, list] of [['首次', firstList], ['按需', lazyList]] as const) for (const [name, bytes] of list) console.log(`  ${title} ${kb(bytes).padStart(6)} KB  ${name}`)
}

if (scripts.size === 0) problems.push('没有找到脚本，构建结果不对')
if (firstBytes > FIRST_SCRIPT_LIMIT_BYTES) problems.push('脚本超出预算')
if (allBytes > ALL_SCRIPT_LIMIT_BYTES) problems.push('全部脚本合计超出预算')
if (totalBytes > TOTAL_LIMIT_BYTES) problems.push('首次下载超出预算')
for (const problem of problems) console.error(problem)
if (problems.length > 0) process.exitCode = 1
