import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { brotliDecompressSync } from 'node:zlib'

// 发错编码会让整站打不开。真的响应头由 deploy/check-site.mjs 对着 nginx 核；这里核打包和配置里能先看出来的。

const fileOf = (path: string): string => new URL(`../../deploy/${path}`, import.meta.url).pathname
const CONF = readFileSync(fileOf('nginx/isubway.me.conf'), 'utf8')
const temp = (): string => mkdtempSync(join(tmpdir(), 'isubway-br-'))

test('文本各有一份 brotli，另放一个目录、名字不变，解开就是原文，也在校验和里；比 .gz 还大的不留', () => {
  const root = temp(), from = join(root, 'dist'), long = 'export const a = 1;\n'.repeat(400)
  mkdirSync(join(from, 'assets'), { recursive: true })
  const files = { 'index.html': `<p>${'首页'.repeat(200)}</p>`, 'assets/a-AbCd_-12.js': long, 'assets/b-AbCd_-12.png': 'png', 'assets/c-AbCd_-12.json': '' }
  for (const [name, text] of Object.entries(files)) writeFileSync(join(from, name), text)
  const release = execFileSync('node', [fileOf('package.mjs'), from, join(root, 'out')], { encoding: 'utf8' }).trim().split('\n').at(-1) ?? ''
  const sums = readFileSync(join(release, 'SHA256SUMS'), 'utf8')
  for (const name of ['index.html', 'assets/a-AbCd_-12.js'] as const) {
    assert.equal(brotliDecompressSync(readFileSync(join(release, 'br', name))).toString(), files[name])
    assert.match(sums, new RegExp(`^[0-9a-f]{64}  br/${name.replace('.', '\\.')}$`, 'm'))
  }
  assert.ok(!existsSync(join(release, 'br/assets/b-AbCd_-12.png')))
  for (const name of Object.keys(files)) assert.ok(!existsSync(join(release, 'site', `${name}.br`)), '旁边不放 .br，免得能直接取到')
})

test('只有浏览器写明要 br 才给', () => {
  const pattern = /map \$http_accept_encoding \$isubway_tree \{\s+default "site";\s+"~\*(.+)" "br";/.exec(CONF)?.[1] ?? assert.fail('配置里没有这一段')
  const isWanted = new RegExp(pattern, 'i')
  for (const yes of ['br', 'gzip, deflate, br', 'gzip, deflate, br, zstd', 'br;q=1.0, gzip;q=0.8, *;q=0.1', 'gzip,BR ; q=0.5', 'br;q=0.001']) assert.match(yes, isWanted)
  for (const no of ['', 'gzip', 'gzip, br;q=0', 'br;q=0.0', 'br;q=0.000, gzip', 'xbr', 'brotli', 'gzip, *', 'identity']) assert.doesNotMatch(no, isWanted)
})

test('送 brotli 的那一段：当场压缩关着，各个 location 不写 add_header，不然安全头全部失效', () => {
  const server = CONF.slice(CONF.lastIndexOf('\nserver {'))
  assert.match(server, /^ {4}gzip off;$/m)
  for (const [, body = ''] of server.matchAll(/^ {4}location [^{]+\{([^}]*)\}/gm)) assert.doesNotMatch(body, /add_header/)
  for (const name of ['Content-Encoding $isubway_encoding', 'Vary $isubway_vary', 'Cache-Control $isubway_cache']) assert.ok(server.includes(`add_header ${name}`), name)
})

test('试运行的配置从正式那份改出来：只听本机，不碰线上的目录和证书', () => {
  const root = temp(), web = join(root, 'web')
  execFileSync('node', [fileOf('trial.mjs'), web, '18099', join(root, 'run')])
  const out = readFileSync(join(root, 'run/nginx.conf'), 'utf8')
  assert.deepEqual(out.match(/^\s*listen .*$/gm)?.map((line) => line.trim()), ['listen 127.0.0.1:18099;'])
  assert.doesNotMatch(out.replaceAll(/^\s*#.*$/gm, ''), /srv\/isubway|srv\/isubway\\|etc\/nginx|ssl/)
  assert.ok(out.includes(`root ${web}/current/$isubway_tree;`) && out.includes(`root ${web}/previous/site;`))
})
