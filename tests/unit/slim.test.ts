import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { build, type Plugin, type Rolldown } from 'vite'
import { prune, shortenNumbers, simplify, tighten, tightenTemplates, type Off } from '../../tools/slim-glsl.ts'
import { reachedFrom, slimPacks, tablesIn, TEXTS, textsIn, waitingWorkers } from '../../tools/slim-packs.ts'
import { cutCore, cutParts } from '../../tools/slim-parts.ts'
import { slimThree, slimThreePlugin, THREE_VERSION, usedNames } from '../../tools/slim-three.ts'

// 构建时的瘦身：只去掉用不到的，留下的一个意思不变；用到了去掉的东西、三维库换了版本，都要构建失败。
// 画面一样不一样由 tests/e2e/slim.test.ts 逐像素比。

const root = fileURLToPath(new URL('../../', import.meta.url)), src = join(root, 'src'), three = join(root, 'node_modules/three')
const OFF: Off = { defines: new Set(['GONE', 'OLD']), counts: new Set(['NUM_GONE']) }
const sources = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts')).map((name) => [name, readFileSync(join(src, name), 'utf8')] as const)

test('条件里关掉的开关代成假，其余照留；看不懂的条件当场报错', () => {
  for (const [from, to] of [['defined( GONE )', false], ['! defined( GONE )', true], ['NUM_GONE > 0', false], ['defined( A ) || defined( GONE )', 'defined( A )'], ['defined( A ) && defined( GONE )', false], ['( defined( A ) || defined( B ) ) && ! defined( OLD )', '( defined( A ) || defined( B ) )'], ['NUM_DIR_LIGHTS > 0', 'NUM_DIR_LIGHTS > 0']] as const) assert.equal(simplify(from, OFF), to, from)
  assert.throws(() => simplify('( defined( A )', OFF), /看不懂/)
  assert.throws(() => simplify('defined( A ) ||', OFF), /看不懂/)
})
test('只去掉走不到的分支：嵌套、#elif、#else 都对，少一个 #endif 就报错', () => {
  assert.equal(prune('a\n#ifdef GONE\nb\n#ifdef A\nc\n#endif\n#else\nd\n#endif\ne', OFF), 'a\nd\ne')
  assert.equal(prune('#ifdef GONE\na\n#elif defined( A )\nb\n#else\nc\n#endif', OFF), '#if defined( A )\nb\n#else\nc\n#endif')
  assert.equal(prune('#ifdef A\na\n#elif defined( GONE )\nb\n#else\nc\n#endif', OFF), '#ifdef A\na\n#else\nc\n#endif')
  assert.equal(prune('#ifndef GONE\na\n#elif defined( A )\nb\n#endif', OFF), 'a')
  assert.throws(() => prune('#ifdef A\na', OFF), /#endif/)
})
test('压紧：两个加号、减号不粘在一起，# 开头的行自占一行，引入的那行一个字不变', () => {
  assert.equal(tighten('float a = b + + c; // 说明\nfloat d = e - - f;'), 'float a=b+ +c;float d=e- -f;')
  assert.equal(tighten('\t#include <fog_fragment>\n\tx = 1.0;\n#define A( x ) x\ny = 2.0;'), '#include <fog_fragment>\nx=1.0;\n#define A(x) x\ny=2.0;')
  assert.equal(tighten('/* 一\n二 */ vec3 a\n  = b;'), 'vec3 a\n=b;')
})
test('模板里只动着色器的文字：夹着的程序、普通文字、带反斜线的都不动', () => {
  assert.equal(tightenTemplates('const a = `\nvoid main() {\n  float x = ${y + 1} * 2.0;\n}`'), 'const a = `\nvoid main(){float x= ${y + 1} *2.0;}`')
  for (const kept of ['const a = `第 ${n} 站 ,  到了`', 'const a = `void main() { \\n  x ; }`', 'const a = `float x = 1.0; // ${why}\nfloat y = 2.0;`']) assert.equal(tightenTemplates(kept), kept)
})

test('数字写短，值不变；挨着看不见的字符就不动', () => {
  assert.equal(shortenNumbers('x=0.5*2.0+10.0-0.25/0.0;v=vec2(1.0,100.0);'), 'x=.5*2.+10.-.25/0.;v=vec2(1.,100.);')
  for (const kept of ['0.5', '1.0', 'a=1.05;', 'a=10.5;', 'a=1.0e4;', 'a=b0.xy;', 'a=2;', 'a=1.50;', ' * 2.0']) assert.equal(shortenNumbers(kept), kept)
})
test('源码里没有用到去掉的三维功能；用到一个就报出文件和行；写在注释里的不算', () => {
  assert.deepEqual(usedNames(sources), [])
  assert.deepEqual(usedNames([['a.ts', 'const x = 1\nnew MeshPhysicalMaterial({ clearcoat: 1 })\n// PointLight\n']]), ['a.ts:2 MeshPhysicalMaterial', 'a.ts:2 clearcoat'])
})
test('三维库里该留的段都在：我们引入的、留下的材质一层层引入的', () => {
  const ours = new Set(sources.flatMap(([, code]) => [...code.matchAll(/#include <(\w+)>/g)].map(([, key = '']) => key)))
  const whole = slimThree(readFileSync(join(three, 'build/three.module.js'), 'utf8'), ours), wordsIn = new Map<string, number>()
  for (const [word] of whole.replace(/"(?:[^"\\]|\\.)*"/g, '').matchAll(/[\w$]+/g)) wordsIn.set(word, (wordsIn.get(word) ?? 0) + 1)
  // 没人再提起的那几段文字，打包时会自己去掉，不算
  const slim = whole.replace(/^(?:var|const) ([\w$]+) = "(?:[^"\\]|\\.)*";/gm, (own, name: string) => (wordsIn.get(name) === 1 ? '' : own)), table = /^const ShaderChunk = \{[\s\S]*?^\};/m.exec(slim)?.[0] ?? assert.fail()
  const kept = new Set([...table.matchAll(/^\t(\w+): /gm)].map(([, key]) => key)), wanted = new Set([...ours, ...[...slim.matchAll(/#include <(\w+)>/g)].map(([, key = '']) => key)])
  assert.ok(kept.size > 40, `只剩 ${kept.size} 段`)
  assert.deepEqual([...wanted].filter((key) => !kept.has(key)), [])
  assert.throws(() => slimThree('const ShaderChunk = {\n};', []), /没找到/)
})

test('整块没用上的几样都断开了；原文对不上就报错，不悄悄放过', () => {
  const whole = readFileSync(join(three, 'build/three.module.js'), 'utf8'), out = cutParts(whole)
  for (const gone of ['new WebXRManager(', 'new WebGLOutput(', 'new WebGLUniformsGroups(', 'new WebGLMorphtargets(', 'COMPRESSED_', 'xr.isPresenting', '.isData3DTexture', '.isDataArrayTexture']) {
    assert.ok(whole.includes(gone), `原文里本来就没有 ${gone}`)
    assert.ok(!out.includes(gone), `还留着 ${gone}`)
  }
  assert.throws(() => cutParts(whole.replace('this.xr = xr;', '')), /该正好有一处/)
  assert.throws(() => cutParts(out), /该正好有一处/)
  const core = readFileSync(join(three, 'build/three.core.js'), 'utf8')
  assert.equal(cutCore(core).split('_colorKeywords').length, 2)
  assert.throws(() => cutCore(''), /该正好有一处/)
})

/** 用一个小小的工程走一遍真的构建 */
async function tryBuild(files: Readonly<Record<string, string>>, plugins: (src: string) => Plugin[], version = THREE_VERSION): Promise<Rolldown.OutputBundle> {
  const folder = mkdtempSync(join(tmpdir(), 'slim-unit-')), at = (name: string) => join(folder, name)
  try {
    mkdirSync(at('src/world'), { recursive: true })
    mkdirSync(at('src/ui'))
    mkdirSync(at('node_modules/three/build'), { recursive: true })
    for (const name of ['three.module.js', 'three.core.js']) cpSync(join(three, 'build', name), at(`node_modules/three/build/${name}`))
    writeFileSync(at('node_modules/three/package.json'), JSON.stringify({ name: 'three', version, type: 'module', main: './build/three.module.js' }))
    for (const [name, code] of Object.entries(files)) writeFileSync(at(`src/${name}`), code)
    const out = await build({ root: folder, configFile: false, logLevel: 'silent', plugins: plugins(at('src')), build: { write: false, target: 'esnext', rolldownOptions: { input: at('src/main.ts') } } }) as Rolldown.RolldownOutput
    return Object.fromEntries(out.output.map((own) => [own.fileName, own]))
  } finally { rmSync(folder, { recursive: true, force: true }) }
}
const USES_THREE = `import { WebGLRenderer } from 'three'\nconsole.log(new WebGLRenderer())\n`
test('正式构建的两道拦：源码用到了去掉的功能，失败；三维库换了版本，失败；都对就构建得成', async () => {
  const plugins = (folder: string) => [slimThreePlugin(folder)]
  assert.ok(Object.keys(await tryBuild({ 'main.ts': USES_THREE }, plugins)).length > 0)
  await assert.rejects(tryBuild({ 'main.ts': `${USES_THREE}export const glass = { transmission: 1 }\n` }, plugins), /用到了瘦身时去掉的三维功能：main\.ts:3 transmission/)
  await assert.rejects(tryBuild({ 'main.ts': USES_THREE }, plugins, '0.188.0'), /三维库是 0\.188\.0，瘦身的清单只核对过 0\.187\.0/)
})

test('只认写死的资料：有程序的、负零、动态键名都不挪', () => {
  const values = (code: string) => tablesIn(code).map(({ value }) => value), long = JSON.stringify(Array.from({ length: 120 }, (_, i) => -i - 1))
  assert.deepEqual(values(`const a: readonly number[] = ${long} as const`), [JSON.parse(long)])
  for (const part of ['f()', '-0', '...b', '{ [k]: 1 }', '`${b}`', 'b']) assert.deepEqual(values(`const a = [${part}, ${long.slice(1)}`), [], part)
  assert.deepEqual(textsIn("export const t = { a: '这里是一句够长的中文文字', b: (n: number) => `第 ${n} 站到了到了到了到了`, c: 'short' }").map(({ value }) => value), ['这里是一句够长的中文文字'])
})
test('每一份挪走的文字都真的有整句可挪；后台线程用得到的表都留在脚本里', () => {
  for (const name of Object.keys(TEXTS)) assert.ok(textsIn(readFileSync(join(src, `ui/text.${name}.zh.ts`), 'utf8')).length > 0, name)
  const worker = sources.map(([name]) => name).filter((name) => name.endsWith('-worker.ts')).map((name) => join(src, name))
  assert.ok(worker.length > 0)
  assert.ok([...reachedFrom(worker)].some((file) => tablesIn(readFileSync(file, 'utf8')).length > 0), '后台线程一张表也用不到，这条拦就试不出来了')
})
test('挪出去的表和原来一样，一个数不差；后台线程要等着读资料，构建就失败', async () => {
  const rows = Array.from({ length: 90 }, (_, i) => ({ id: `件${i}`, atM: i * 1.25 - 40 })), code = `export const ROWS = ${JSON.stringify(rows)} as const\n`
  const bundle = await tryBuild({ 'world/rows.ts': code, 'main.ts': `import { ROWS } from './world/rows.ts'\nconsole.log(ROWS)\n` }, (folder) => [slimPacks(folder)])
  const pack = Object.values(bundle).find(({ fileName }) => /world-tables-.*\.json$/.test(fileName)), scripts = Object.values(bundle).flatMap((own) => (own.type === 'chunk' ? [own.code] : [])).join('\n')
  assert.ok(pack?.type === 'asset')
  assert.deepEqual(JSON.parse(String(pack.source)), { schema: 'itrain.slim/1', name: 'world-tables', own: { rows: [rows] } })
  assert.ok(!scripts.includes('件7'), '脚本里还留着一份')
  assert.match(scripts, /画面用的表没有读到（world-tables\.json）/)
  assert.deepEqual(waitingWorkers(bundle), [])
  const chunk = (fileName: string, facadeModuleId: string, imports: string[], modules: string[]) => ({ type: 'chunk', fileName, facadeModuleId, imports, modules: Object.fromEntries(modules.map((id) => [id, {}])) })
  // 只造出这个函数看的几样
  const bad = { 'w.js': chunk('w.js', '/src/world/x-worker.ts', ['t.js'], []), 't.js': chunk('t.js', '', [], ['\0slim-pack:world-tables.js']) } as unknown as Rolldown.OutputBundle
  assert.deepEqual(waitingWorkers(bad), ['w.js'])
})
