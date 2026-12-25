import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { checkSource, checkTree } from './rules.ts'

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}/`, import.meta.url))

test('src/ 没有越界', () => {
  const { files, violations } = checkTree(repoRoot)
  // 防止扫描落空却显示通过
  assert.ok(files.includes('src/core/index.ts'), '应扫描到内核入口')
  assert.ok(files.includes('src/app/main.ts'), '应扫描到页面入口')
  assert.deepEqual(violations, [])
})

for (const [name, expected] of [
  ['bad-core-import', /core 不得引用 .*world/],
  ['bad-core-nondeterministic', /core 不得使用 Math\.random/],
  ['bad-ui-imports-audio', /ui 不得引用 audio/],
] as const) {
  test(`坏样例 ${name} 会被拦下`, () => {
    const { violations } = checkTree(fixture(name))
    assert.equal(violations.length, 1)
    assert.match(violations[0]?.message ?? '', expected)
  })
}

const bad: [name: string, file: string, code: string][] = [
  ['静态引用', 'src/core/a.ts', `import { x } from '../line/x'`],
  ['仅类型引用', 'src/core/a.ts', `import type { X } from '../line/x'`],
  ['副作用引用', 'src/core/a.ts', `import '../world/x'`],
  ['具名转出', 'src/core/a.ts', `export { x } from '../line/x'`],
  ['整体转出', 'src/core/a.ts', `export * from '../line/x'`],
  ['动态引用', 'src/core/a.ts', `const x = import('../line/x')`],
  ['动态引用用模板字符串', 'src/core/a.ts', 'const x = import(`../line/x`)'],
  ['动态引用用变量', 'src/core/a.ts', `const p = './b'; const x = import(p)`],
  ['类型位置的 import()', 'src/core/a.ts', `type X = import('../line/x').X`],
  ['import = require', 'src/core/a.ts', `import x = require('../line/x')`],
  ['require', 'src/core/a.ts', `const x = require('../line/x')`],
  ['import.meta.glob', 'src/core/a.ts', `const x = import.meta.glob('../line/*.ts')`],
  ['外部包', 'src/core/a.ts', `import * as three from 'three'`],
  ['Node 内置模块', 'src/core/a.ts', `import fs from 'node:fs'`],
  ['引用 data', 'src/core/a.ts', `import x from '../../data/x.json'`],
  ['绕路径进别层', 'src/core/a.ts', `import x from './../core/../line/x'`],
  ['从根开始的路径', 'src/core/a.ts', `import x from '/src/line/x'`],
  ['名字相近的目录', 'src/core/a.ts', `import x from '../core-extra/x'`],
  ['子目录里的内核文件', 'src/core/sub/a.ts', `import x from '../../line/x'`],
  ['line 引用 world', 'src/line/a.ts', `import x from '../world/x'`],
  ['world 引用 ui', 'src/world/a.ts', `import x from '../ui/x'`],
  ['audio 转出 world', 'src/audio/a.ts', `export * from '../world/x'`],
  ['ui 动态引用 world', 'src/ui/a.ts', `void import('../world/x')`],
  ['ui 引用 input', 'src/ui/a.ts', `import x from '../input/x'`],
  ['input 引用 ui', 'src/input/a.ts', `import x from '../ui/x'`],
  ['world 引用 app', 'src/world/a.ts', `import x from '../app/x'`],
  ['大小写不同的层名', 'src/ui/a.ts', `import x from '../World/x'`],
  ['未登记的层', 'src/misc/a.ts', `export const x = 1`],
  ['未获准的包', 'src/world/a.ts', `import x from 'lodash'`],
  ['引用 reference', 'src/line/a.ts', `import x from '../../reference/expected.json'`],
  ['Date', 'src/core/a.ts', `const t = Date.now()`],
  ['new Date', 'src/core/a.ts', `const t = new Date()`],
  ['performance', 'src/core/a.ts', `const t = performance.now()`],
  ['window', 'src/core/a.ts', `const w = window`],
  ['document', 'src/core/a.ts', `document.title = 'x'`],
  ...['random', 'sin', 'cos', 'tan', 'exp', 'log', 'pow', 'hypot', 'atan2'].map(
    (fn): [string, string, string] => [`Math.${fn}`, 'src/core/a.ts', `const x = Math.${fn}(1, 2)`],
  ),
  ['乘方', 'src/core/a.ts', `const x = 3 ** 2`],
  ['乘方赋值', 'src/core/a.ts', `let x = 3; x **= 2`],
  ['方括号取函数', 'src/core/a.ts', `const x = Math['sin'](1)`],
  ['方括号用变量', 'src/core/a.ts', `const k = 'sin'; const x = Math[k](1)`],
  ['可选链', 'src/core/a.ts', `const x = Math?.sin(1)`],
  ['括号和断言', 'src/core/a.ts', `const x = (Math as any).sin(1)`],
  ['解构', 'src/core/a.ts', `const { sin } = Math`],
  ['解构改名', 'src/core/a.ts', `const { sin: s } = Math`],
  ['解构剩余', 'src/core/a.ts', `const { abs, ...rest } = Math`],
  ['Math 起别名', 'src/core/a.ts', `const M = Math`],
  ['globalThis.Date', 'src/core/a.ts', `const t = globalThis.Date.now()`],
  ['globalThis 方括号', 'src/core/a.ts', `const t = globalThis['performance']`],
  ['globalThis.Math.sin', 'src/core/a.ts', `const x = globalThis.Math.sin(1)`],
  ['globalThis 解构', 'src/core/a.ts', `const { Date: D } = globalThis`],
  ['globalThis 起别名', 'src/core/a.ts', `const g = globalThis`],
  ['self.document', 'src/core/a.ts', `const d = self.document`],
  ['eval', 'src/core/a.ts', `const x = eval('1')`],
  ['Function 构造', 'src/core/a.ts', `const x = new Function('return 1')`],
]
for (const [name, file, code] of bad) {
  test(`拦下：${name}`, () => assert.notDeepEqual(checkSource(file, code), []))
}

const good: [name: string, file: string, code: string][] = [
  ['内核引用同层', 'src/core/a.ts', `import { x } from './x'; export * from './sub/y.ts'`],
  ['文档没禁的 Math', 'src/core/a.ts', `const x = Math.sqrt(2) + Math.abs(-1) + Math.PI; const { floor } = Math`],
  ['注释和字符串', 'src/core/a.ts', `// Math.sin Date window **\nconst s = 'document import("../line/x")'`],
  ['同名属性', 'src/core/a.ts', `const o = { window: 1, performance: 2 }; const x = o.window + o.performance`],
  ['line 引用内核和 data', 'src/line/a.ts', `import '../core/index'; import x from '../../data/lines/a/line.json'`],
  ['world 引用下层和 three', 'src/world/a.ts', `import 'three'; import 'three/addons/x.js'; import '../line/x'; import '../core/x'`],
  ['app 引用各层', 'src/app/a.ts', `import '../ui/x'; import '../world/x'; import '../audio/x'; import '../input/x'; import '../styles/x.css'`],
  ['内核以外可用三角函数', 'src/world/a.ts', `const x = Math.sin(performance.now())`],
]
for (const [name, file, code] of good) {
  test(`放行：${name}`, () => assert.deepEqual(checkSource(file, code), []))
}
