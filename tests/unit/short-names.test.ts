import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import ts from 'typescript'
import { outwardNames } from '../../tools/outward-names.ts'
import { leftIn, namesFor, outsideNames, outwardIn, propsIn, shorten, wordsIn, type Part } from '../../tools/short-names.ts'

// 构建时把只在自己程序里用的属性名换短：外面有人认的一个也不换，换了的处处换到。
// 画面一样不一样由 tests/e2e/slim.test.ts 逐像素比。

const SRC = '/src/', own = (code: string): Part => ({ id: `${SRC}world/a.ts`, code })
const short = (code: string, more: readonly Part[] = [], outside: readonly string[] = []) => shorten(code, namesFor([own(code), ...more], SRC, new Set(outside)))

test('又写又读的名字换短：对象里的键、「.名字」、拆开取、同名简写，换完照样跑', () => {
  const code = `const wallM = 2, own = { wallM, roofM: 3, count() { return this.roofM } }
const { wallM: a, roofM } = own; let left; ({ wallM: left } = own)
own.roofM += 1
return [a, roofM, left, own.roofM, own.count(), own?.wallM].join()`
  const out = short(code)
  assert.doesNotMatch(out, /\.wallM|\.roofM|\.count/)
  assert.ok(out.length < code.length)
  assert.equal(new Function(out)(), new Function(code)())
})
test('外面认的不换：资料里的键、写成文字的、别人的程序提到的、挂在网页元素上的、存档用的', () => {
  const code = `const own = { wallM: 1, tiles: 2, level: 3, state: 4, speed: 5 }; own.wallM + own.tiles + own.level + own.state + own.speed; own['tiles']; node.dataset.state = 1`
  const out = short(code, [{ id: '/node_modules/three.js', code: 'a.level = b.level' }, { id: `${SRC}core/run.ts`, code: 'const run = { speed: 1 }' }])
  assert.match(out, /tiles: 2, level: 3, state: 4, speed: 5/)
  assert.doesNotMatch(out, /wallM/)
  assert.match(short(code, [], ['wallM']), /own\.wallM/)
})
test('文件往外交的名字不换：点开才下载的那几块，是照名字从整个文件里取的', () => {
  const code = "const page = { openWall: () => 1, wallM: 2 }; page.openWall(); page.wallM; const { openWall } = await import('./b.ts')"
  for (const other of ['export function openWall() {}', 'export const openWall = 1', 'const own = 1; export { own as openWall }', 'export class openWall {}']) {
    const out = short(code, [{ id: `${SRC}ui/b.ts`, code: other }])
    assert.match(out, /const \{ openWall \}/)
    assert.doesNotMatch(out, /wallM/)
  }
})
test('只读不写的，值从外面来；只写不读的，给外面看：都不换', () => {
  assert.equal(short('navigator.connection.saveData'), 'navigator.connection.saveData')
  assert.equal(short('open({ keepBuffer: true })'), 'open({ keepBuffer: true })')
})
test('短名字不和已有的属性名撞上', () => {
  const out = short('const own = { wallM: 1, a: 2, b: 3 }; own.wallM + own.a + own.b')
  assert.deepEqual([...new Set(propsIn(out).spots.map(({ name }) => name))].sort(), ['a', 'b', 'c'])
})
test('资料里的键和单个词的值认得全', () => assert.deepEqual([...wordsIn('{"a":1,"bM" : [{"c-d":2}],"e":"f: g","h":"film"}')], ['a', 'bM', 'e', 'h', 'film']))

const root = fileURLToPath(new URL('../../', import.meta.url)), src = join(root, 'src/')
const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts')).map((name) => join(src, name))
const libraries = ['three.module.js', 'three.core.js'].map((name) => join(root, 'node_modules/three/build', name))
const plain = (file: string): string => ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true } }).outputText

test('真的源码：换得够多；存档、行程、导出、线程消息、拿名字取的，一个也没有换', () => {
  const kept = outwardIn(src), names = namesFor([...files.map((id) => ({ id, code: plain(id) })), ...libraries.map((id) => ({ id, code: readFileSync(id, 'utf8') }))], src, new Set([...outsideNames(src, join(root, 'data')), ...kept]))
  assert.ok(names.size > 700, `只换了 ${names.size} 个`)
  assert.deepEqual([...kept].filter((name) => names.has(name)), [])
  // 几样一定走到外面的，查得到才算查对了：成绩、行程、护照、挑错、线程消息、拿名字取的表
  for (const name of ['total', 'stopErrorM', 'stamps', 'canRestartSection', 'departS', 'dormer', 'saveData']) assert.ok(kept.has(name) || !names.has(name), name)
})

/** 写一小份源码，照类型查 */
function outwardOf(code: string): ReturnType<typeof outwardNames> {
  const folder = mkdtempSync(join(tmpdir(), 'names-')), file = join(folder, 'src/a.ts')
  try {
    mkdirSync(join(folder, 'src'))
    writeFileSync(join(folder, 'tsconfig.json'), '{"compilerOptions":{"strict":true,"target":"es2023","lib":["es2023","dom"],"types":[],"module":"esnext","moduleResolution":"bundler"}}')
    writeFileSync(file, code)
    return outwardNames(folder, [file], join(folder, 'src/'))
  } finally { rmSync(folder, { recursive: true, force: true }) }
}
const kept = (code: string): string[] => [...outwardOf(code).names.keys()].sort()
test('存档里的键一层层都算；类型写着不知道的参数，顺着谁叫它往上找', () => {
  assert.deepEqual(kept(`interface Run { readonly doors: readonly { readonly openS: number }[] }
const write = (value: unknown): void => { localStorage.setItem('a', JSON.stringify(value)) }
export const keep = (run: Run, other: { readonly wallM: number }): number => { write(run); return other.wallM }`), ['doors', 'openS'])
})
test('线程消息、网址参数、从外面拿来的、拿名字取的、当成表用的都算；只在里面用的不算', () => {
  assert.deepEqual(kept('export const send = (own: Worker, order: { readonly farM: number }) => own.postMessage(order)'), ['farM'])
  assert.deepEqual(kept('self.onmessage = ({ data }: MessageEvent<{ readonly nearM: number }>) => data'), ['nearM'])
  assert.deepEqual(kept('export const query = () => new URLSearchParams({ ride: "3" }).toString()'), ['ride'])
  assert.deepEqual(kept('export const load = (text: string) => JSON.parse(text) as { readonly speedKmh: number }'), ['speedKmh'])
  assert.deepEqual(kept('export const net = () => navigator as Navigator & { readonly connection?: { readonly saveData?: boolean } }'), ['connection', 'saveData'])
  assert.deepEqual(kept('const KIND = { solar: 1, vent: 2 }; export const at = (name: string) => KIND[name as keyof typeof KIND]'), ['solar', 'vent'])
  assert.deepEqual(kept('const KIND = { solar: 1, vent: 2 }; export const all = Object.keys(KIND)'), ['solar', 'vent'])
  assert.deepEqual(kept('const put = (own: Readonly<Record<string, number>>) => own; export const made = put({ rxM: 1 })'), ['rxM'])
  assert.deepEqual(kept('const wall = { wallM: 1 }; export const twice = wall.wallM * 2'), [])
})
test('交出去的东西查不清有什么，要报出来', () => {
  assert.equal(outwardOf('declare const own: { readonly thing: unknown }; export const text = JSON.stringify(own.thing)').unclear.length, 1)
})
test('成品里还留着换掉的名字，查得出来', () => {
  const names = new Map([['wallM', 'a']])
  assert.deepEqual(leftIn('own.wallM', names), ['wallM'])
  assert.deepEqual(leftIn("own['wallM']", names), ['wallM'])
  assert.deepEqual(leftIn('export { a as wallM }', names), ['wallM'])
  assert.deepEqual(leftIn('own.a + wallM', names), [])
})
