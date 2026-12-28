// 核对服务器送出来的东西：四种浏览器各要一遍，看响应头对不对、解压以后和发布的是不是同一个文件。
// 用法：node deploy/check-site.mjs <网址，例如 http://127.0.0.1:8099 或 https://isubway.me> <网站目录或发布目录> [每类最多看几个，默认 2，0 是全看]
// 网站目录里有 current、previous 时，连上一版的文件一起核对。有一处不对，最后以 1 退出。
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { get as getPlain } from 'node:http'
import { get as getSafe } from 'node:https'
import { extname, join, sep } from 'node:path'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'

const [base = '', folder = '', most = '2'] = process.argv.slice(2)
if (!/^https?:\/\//.test(base) || !existsSync(folder)) throw new Error('用法：node deploy/check-site.mjs <网址> <网站目录或发布目录> [每类几个]')
const isWeb = existsSync(join(folder, 'current')), now = isWeb ? join(folder, 'current') : folder, old = isWeb && existsSync(join(folder, 'previous')) ? join(folder, 'previous') : null
const EACH = Number(most) || Infinity

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.bin': 'application/octet-stream' }
const SAFE = ['content-security-policy', 'x-content-type-options', 'referrer-policy', 'permissions-policy', 'cache-control']
/** 浏览器说自己会什么，服务器最多能给什么 */
const ASKS = [[null, 'none'], ['gzip', 'gzip'], ['gzip, deflate, br, zstd', 'br'], ['br;q=1.0, gzip;q=0.8', 'br'], ['gzip, br;q=0', 'gzip'], ['br;q=0.000,gzip', 'gzip'], ['gzip, xbr', 'gzip'], ['identity', 'none']]

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const listOf = (release) => readdirSync(join(release, 'site'), { recursive: true, encoding: 'utf8' }).map((name) => name.split(sep).join('/')).filter((name) => !name.endsWith('.gz') && statSync(join(release, 'site', name)).isFile())
/** 不自动解压，原样收下 */
const ask = (path, headers = {}) => new Promise((done, fail) => {
  (base.startsWith('https') ? getSafe : getPlain)(base.replace(/\/$/, '') + path, { headers }, (answer) => {
    const parts = []
    answer.on('data', (part) => parts.push(part)).on('error', fail).on('end', () => done({ status: answer.statusCode, headers: answer.headers, raw: answer.rawHeaders.filter((_, i) => i % 2 === 0).map((name) => name.toLowerCase()), body: Buffer.concat(parts) }))
  }).on('error', fail)
})

let checks = 0
const wrong = []
function expect(isRight, what) { checks++; if (!isRight) wrong.push(what) }

async function checkFile(release, name) {
  const path = name === 'index.html' ? '/' : `/${name}`, bytes = readFileSync(join(release, 'site', name)), has = { br: existsSync(join(release, 'br', name)), gzip: existsSync(join(release, 'site', `${name}.gz`)) }
  for (const [accept, best] of ASKS) {
    const { status, headers, raw, body } = await ask(path, accept === null ? {} : { 'accept-encoding': accept }), at = `${path}（${accept ?? '没写'}）`
    const wanted = best === 'br' && has.br ? 'br' : best !== 'none' && has.gzip ? 'gzip' : undefined, sent = headers['content-encoding']
    expect(status === 200, `${at}：状态 ${status}`)
    expect(sent === wanted, `${at}：编码是 ${sent}，该是 ${wanted}`)
    let plain = Buffer.alloc(0)
    try { plain = sent === 'br' ? brotliDecompressSync(body) : sent === 'gzip' ? gunzipSync(body) : body } catch (error) { expect(false, `${at}：解不开，${error.message}`) }
    expect(sha256(plain) === sha256(bytes), `${at}：内容不对`)
    expect(headers['content-type'] === (TYPES[extname(name)] ?? 'application/octet-stream'), `${at}：类型是 ${headers['content-type']}`)
    expect(headers['cache-control'] === (name === 'index.html' ? 'no-cache' : name.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=3600'), `${at}：缓存是 ${headers['cache-control']}`)
    expect(!has.gzip || headers.vary === 'Accept-Encoding', `${at}：Vary 是 ${headers.vary}`)
    for (const key of [...SAFE, 'content-type', 'etag', ...(sent ? ['content-encoding'] : []), ...(has.gzip ? ['vary'] : [])]) expect(raw.filter((own) => own === key).length === 1, `${at}：${key} 有 ${raw.filter((own) => own === key).length} 条`)
    const again = await ask(path, { ...(accept !== null && { 'accept-encoding': accept }), 'if-none-match': headers.etag ?? '' })
    expect(again.status === 304 && again.body.length === 0, `${at}：没变也没回 304，而是 ${again.status}`)
  }
}

const seen = new Map(), pick = (name) => { const kind = `${name.split('/')[0]} ${extname(name)}`, times = seen.get(kind) ?? 0; seen.set(kind, times + 1); return times < EACH }
const files = listOf(now)
for (const name of files.filter(pick)) await checkFile(now, name)
if (old) {
  const known = new Set(files), left = listOf(old).filter((name) => name.startsWith('assets/') && !known.has(name))
  seen.clear()
  for (const name of left.filter(pick)) await checkFile(old, name)
  console.log(`上一版独有的文件 ${left.length} 个，其中 brotli ${left.filter((name) => existsSync(join(old, 'br', name))).length} 个`)
}
const script = files.find((name) => name.endsWith('.js')) ?? 'assets/none.js'
for (const path of [`/${script}.gz`, `/${script}.br`, `/br/${script}`, `/site/${script}`, '/index.html.br', '/assets/none-00000000.js', '/none', '/.vite/manifest.json', '/SHA256SUMS']) {
  const { status, headers, raw } = await ask(path, { 'accept-encoding': 'gzip, br' })
  expect(status === 404, `${path}：该是 404，却是 ${status}`)
  expect(headers['cache-control'] === 'no-store', `${path}：出错的也存了，${headers['cache-control']}`)
  expect(headers['content-encoding'] === undefined, `${path}：出错页写了编码 ${headers['content-encoding']}`)
  for (const key of SAFE) expect(raw.includes(key), `${path}：没有 ${key}`)
}
for (const line of wrong.slice(0, 40)) console.error(`不对　${line}`)
console.log(`核对 ${checks} 处，不对 ${wrong.length} 处`)
process.exitCode = wrong.length > 0 ? 1 : 0
