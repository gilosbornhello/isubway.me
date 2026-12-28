// 用法：node deploy/package.mjs [构建目录=dist] [输出目录=dist-release]
// 打出 <输出目录>/rel-<哈希>/：site/ 是要对外的文件，br/ 是同名的 brotli 压缩过的，SHA256SUMS 用来核对。最后一行打印发布目录。
// 哈希由全部文件的内容算出，同样的构建得到同样的名字。
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'

const TEXT = /\.(?:html|js|css|json|svg|txt|xml|webmanifest)$/
/** 构建清单、source map 和点文件只给开发用 */
const PRIVATE = /(?:^|\/)\.|\.map$/

const [from = 'dist', to = 'dist-release'] = process.argv.slice(2)
if (!existsSync(join(from, 'index.html'))) throw new Error(`${from} 里没有 index.html，先运行 npm run build`)

const files = readdirSync(from, { recursive: true, encoding: 'utf8' }).map((name) => name.split(sep).join('/'))
  .filter((name) => !PRIVATE.test(name) && statSync(join(from, name)).isFile()).sort()

// 除首页外都要缓存一年，名字里没有内容哈希的不能混进去
const bare = files.filter((name) => name !== 'index.html' && !/^assets\/.+-[\w-]{8}\.\w+$/.test(name))
if (bare.length > 0) throw new Error(`这些文件名没有内容哈希，不能长期缓存：${bare.join('、')}`)

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').trim()
/** 压缩后的脚本里没有 three.js 的版权说明，它的许可要求随附，所以单放一个文件 */
const LICENSES = 'LICENSES.txt'
const licenses = Buffer.from(`isubway.me\n\n${read('LICENSE')}\n\n----\nthree.js\n\n${read('node_modules/three/LICENSE')}\n\n----\n${read('data/LICENSE.md')}\n`)
files.push(LICENSES)

const out = new Map()
for (const name of files) {
  const bytes = name === LICENSES ? licenses : readFileSync(join(from, name))
  out.set(`site/${name}`, bytes)
  if (!TEXT.test(name)) continue
  const zipped = gzipSync(bytes, { level: 9 }), small = brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } })
  out.set(`site/${name}.gz`, zipped)
  // 单放一个目录，文件名不变：类型照扩展名认，也没有能直接取到压缩文件的网址。比 .gz 还大的不要，送 .gz
  if (small.length < zipped.length) out.set(`br/${name}`, small)
}
const sums = [...out].map(([name, bytes]) => `${sha256(bytes)}  ${name}\n`).join('')
// 不同机器的压缩结果可能不同，名字只按原文件算
const id = sha256(files.map((name) => `${sha256(out.get(`site/${name}`))}  ${name}\n`).join('')).slice(0, 12)

const release = join(to, `rel-${id}`), draft = `${release}.tmp`
rmSync(draft, { recursive: true, force: true })
// 修改时间就用现在的。nginx 的 ETag 由修改时间和大小算出，两版首页大小常常一样，时间不能写死
for (const [name, bytes] of out) {
  mkdirSync(dirname(join(draft, name)), { recursive: true })
  writeFileSync(join(draft, name), bytes)
}
writeFileSync(join(draft, 'SHA256SUMS'), sums)
rmSync(release, { recursive: true, force: true })
renameSync(draft, release)
const countOf = (test) => [...out.keys()].filter(test).length
console.log(`${files.length} 个文件，另有 ${countOf((name) => name.endsWith('.gz'))} 个 .gz，${countOf((name) => name.startsWith('br/'))} 个 brotli`)
console.log(release)
