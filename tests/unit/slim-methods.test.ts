import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { slimMethods, type Source } from '../../tools/slim-methods.ts'

// 构建时去掉三维库里没人叫得到的方法：叫得到的一个不少，查不准的一律留着。
// 画面一样不一样由 tests/e2e/slim.test.ts 逐像素比。

const root = fileURLToPath(new URL('../../', import.meta.url))
const slim = (ours: string, library: string) => { const own = slimMethods([{ name: 'a.ts', code: ours, isLibrary: false }, { name: 'lib.js', code: library, isLibrary: true }]); return { ...own, code: own.files.get('lib.js') ?? assert.fail(), names: own.gone.map((line) => line.replace(/^.* /, '')).sort() } }

test('没人叫的方法去掉；叫得到的、它们再叫的都留着', () => {
  const library = 'class A { constructor() { this.x = 0 } used() { return this.inner() } inner() { return 1 } idle() { return this.deep() } deep() { return 2 } }\nexport { A }'
  const own = slim(`import { A } from 'three'\nnew A().used()`, library)
  assert.deepEqual(own.names, ['deep', 'idle'])
  assert.match(own.code, /inner\(\) \{ return 1 \}/)
})
test('别的写法也算叫到：拆开取、写成文字的名字、问有没有；浏览器自带的同名方法不算', () => {
  const library = 'class A { one() {} two() {} three() {} floor() {} }\nexport { A }'
  assert.deepEqual(slim(`import { A } from 'three'\nconst { one } = new A(), b = new A()['two']\nif (b.three) Math.floor(1)`, library).names, ['floor'])
})
test('有人写的取值、存值留着，写成对象里的键也算', () => {
  const library = 'class A { set hot(v) { this.h = v } get hot() { return this.h } set cold(v) { this.c = v } get cold() { return this.c } }\nexport { A }'
  assert.deepEqual(slim(`import { A } from 'three'\nconst a = new A({ hot: 1 })`, library).names, ['cold', 'cold'])
  assert.deepEqual(slim(`import { A } from 'three'\nconst a = new A()\na.cold = 1\na.hot = 2`, library).names, [])
})
test('挂上去的、交出去的函数也去；交出去的数不动；「如果」后面只有一句的不动', () => {
  const library = 'function A(x) { function f() {} function g() {} const n = 1; this.live = function () {}; this.dead = function () {}; if (x) this.odd = function () {}; return { f, g: g, n } }\nexport { A }'
  const own = slim(`import { A } from 'three'\nconst a = A(1)\na.f()\na.live()`, library)
  assert.deepEqual(own.names, ['dead', 'g', 'g'])
  assert.match(own.code, /if \(x\) this\.odd = function/)
  assert.match(own.code, /return \{ f,\s+n \}/)
})
test('没有一处设成真的记号当作假；设过的、和「没有」比的不动', () => {
  const library = 'class Used { constructor() { this.isUsed = true } }\nclass Idle { constructor() { this.isIdle = true } }\nfunction draw(o) { if (o.isIdle === true) o.a(); if (o.isUsed) o.b(); return o.isIdle === undefined }\nexport { Used, Idle, draw }'
  const own = slim(`import { Used, draw } from 'three'\ndraw(new Used())`, library)
  assert.deepEqual(own.flags, ['isIdle'])
  assert.match(own.code, /if \(false === true\) o\.a\(\); if \(o\.isUsed\) o\.b\(\); return o\.isIdle === undefined/)
})
test('三维库里算出名字来叫的地方要报出来，那样就查不准了', () => {
  assert.deepEqual(slim(`import { A } from 'three'\nnew A().go('x')`, 'class A { go(k) { return this[k]() } }\nexport { A }').odd, ['lib.js:1 this[k]'])
})
test('真的三维库：没有查不准的地方，去掉的够多，我们叫的每个名字都还在', () => {
  const src = join(root, 'src'), ours: Source[] = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts')).map((name) => ({ name, code: readFileSync(join(src, name), 'utf8'), isLibrary: false }))
  const library: Source[] = ['three.module.js', 'three.core.js'].map((name) => ({ name, code: readFileSync(join(root, 'node_modules/three/build', name), 'utf8'), isLibrary: true }))
  const { gone, odd } = slimMethods([...ours, ...library]), names = new Set(gone.map((line) => line.replace(/^.* /, '')))
  assert.deepEqual(odd, [])
  assert.ok(gone.length > 200, `只去掉 ${gone.length} 个`)
  for (const kept of ['render', 'setSize', 'applyMatrix4', 'computeBoundingSphere', 'dispose', 'lookAt', 'setMatrixAt']) assert.ok(!names.has(kept), kept)
})
test('没人提到的类，后面往它身上添东西的那几句也去；有人用的类，添的都留着', () => {
  const library = 'class Idle {}\nIdle.prototype.kind = 1\nIdle.extra = [Idle.prototype.kind]\nclass Used {}\nUsed.prototype.kind = 2\nclass Below extends Used {}\nBelow.prototype.deep = 3\nexport { Idle, Used, Below }'
  const own = slim(`import { Used } from 'three'\nnew Used()`, library)
  assert.doesNotMatch(own.code, /Idle\.prototype\.kind =|Idle\.extra|Below\.prototype/)
  assert.match(own.code, /Used\.prototype\.kind = 2/)
  assert.match(slim(`import { Below } from 'three'\nnew Below()`, library).code, /Used\.prototype\.kind = 2[\s\S]*Below\.prototype\.deep = 3/)
})
