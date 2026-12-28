import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import ts from 'typescript'
import type { Plugin } from 'vite'
import { outwardNames } from './outward-names.ts'
import { tablesIn, textsIn } from './slim-packs.ts'

// 压缩工具只把变量名换短，不敢换属性名：它看不出一个名字外面有没有人认。
// 这里照名字查：我们的程序里又写又读、外面没有人认的，整个构建里一起换成一两个字母。源码不动，开发时也不换。
// 办法是除了保留的全换，保留哪些全由构建时自己查，不靠人记：
// 一、照名字：浏览器和三维库提到的，资料文件里出现的词，写成文字的（着色器、样式、网页上的属性），文件往外交的。
// 二、照类型（tools/outward-names.ts）：存档、行程、导出、网址参数、线程消息里的，从外面读进来的，拿名字去取的。
// 三、核心、声音和存档那几个文件提到的，整个不换。
// 四、只读不写的，值一定从外面来；只写不读的，一定是给外面看的，都不换。
// 换完再拿成品核对一遍，撞上一个，或者有一处查不清交出去的是什么，构建就停。

/** 一处属性名。isShort 是「{ 甲 }」这种键和变量同名的写法，换的时候要补上变量名 */
interface Spot { readonly name: string; readonly from: number; readonly to: number; readonly isShort: boolean }
interface Seen { readonly spots: readonly Spot[]; readonly written: ReadonlySet<string>; readonly read: ReadonlySet<string>; /** 写成文字的，挂在网页元素 dataset 上的，和文件往外交的 */ readonly told: ReadonlySet<string> }

const WORD = /[A-Za-z_$][\w$]*/g
const isAssigned = (node: ts.Node): boolean => ts.isBinaryExpression(node.parent) && node.parent.left === node && node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
/** 「({ 甲 } = 乙)」拆开取，长得像写，其实是读 */
function isTakenApart(node: ts.Node): boolean {
  for (let own: ts.Node = node; ; own = own.parent) {
    if (ts.isObjectLiteralExpression(own) || ts.isArrayLiteralExpression(own) || ts.isPropertyAssignment(own) || ts.isShorthandPropertyAssignment(own)) { if (isAssigned(own)) return true; continue }
    return false
  }
}
const isDataset = (node: ts.Expression): boolean => (ts.isIdentifier(node) && node.text === 'dataset') || (ts.isPropertyAccessExpression(node) && node.name.text === 'dataset')

const isExported = (node: ts.HasModifiers): boolean => node.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword) ?? false

/** 一段程序里每一处属性名，和它们怎么用 */
export function propsIn(code: string): Seen {
  const file = ts.createSourceFile('own.js', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS), spots: Spot[] = [], written = new Set<string>(), read = new Set<string>(), told = new Set<string>()
  const put = (name: ts.Node, how: 'read' | 'write' | 'both', isShort = false): void => {
    if (ts.isStringLiteralLike(name)) told.add(name.text)
    if (!ts.isIdentifier(name)) return
    spots.push({ name: name.text, from: name.getStart(file), to: name.end, isShort })
    if (how !== 'write') read.add(name.text)
    if (how !== 'read') written.add(name.text)
  }
  const walk = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node)) { put(node.name, isAssigned(node) ? 'write' : 'read'); if (isDataset(node.expression)) told.add(node.name.text) }
    else if (ts.isPropertyAssignment(node)) put(node.name, isTakenApart(node.parent) ? 'read' : 'write')
    else if (ts.isShorthandPropertyAssignment(node)) put(node.name, isTakenApart(node.parent) ? 'read' : 'write', true)
    else if (ts.isMethodDeclaration(node) || ts.isAccessor(node) || ts.isPropertyDeclaration(node)) put(node.name, 'write')
    else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent) && !node.dotDotDotToken) { if (node.propertyName) put(node.propertyName, 'read'); else put(node.name, 'read', true) }
    else if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) { if (!ts.isImportDeclaration(node.parent) && !ts.isExportDeclaration(node.parent)) for (const [word] of node.text.matchAll(WORD)) told.add(word) }
    // 点开才下载的那几块，用的时候照名字从整个文件里取，交出来的名字是另一种写法，换不到
    if (ts.isExportSpecifier(node)) told.add(node.name.text)
    else if (ts.isVariableStatement(node) && isExported(node)) for (const { name } of node.declarationList.declarations) for (const [word] of name.getText(file).matchAll(WORD)) told.add(word)
    else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name && isExported(node)) told.add(node.name.text)
    ts.forEachChild(node, walk)
  }
  walk(file)
  return { spots, written, read, told }
}

/** 浏览器和语言自带的名字，照类型声明里写的 */
function builtIn(): Set<string> {
  const folder = dirname(createRequire(import.meta.url).resolve('typescript')), out = new Set<string>()
  for (const name of readdirSync(folder)) {
    if (!/^lib\..*\.d\.ts$/.test(name)) continue
    const walk = (node: ts.Node): void => { if ((ts.isTypeElement(node) || ts.isClassElement(node) || ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)) && node.name && ts.isIdentifier(node.name)) out.add(node.name.text); ts.forEachChild(node, walk) }
    walk(ts.createSourceFile(name, readFileSync(join(folder, name), 'utf8'), ts.ScriptTarget.Latest))
  }
  return out
}
const QUOTED = /"([A-Za-z_$][\w$]*)"/g
/** 资料文件里的键，和只有一个词的值：有的值是拿去当名字取东西的 */
export const wordsIn = (text: string): Set<string> => new Set([...text.matchAll(QUOTED)].map(([, name = '']) => name))
const filesIn = (folder: string, ending: string): string[] => readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith(ending)).map((name) => join(folder, name))

/** 外面认的名字：浏览器和语言自带的、资料文件里的词 */
export function outsideNames(src: string, data: string): Set<string> {
  const read = (file: string): string => readFileSync(file, 'utf8')
  // tools/slim-packs.ts 从源码里挪进资料的几张表和整句，键照原样
  const moved = [...filesIn(join(src, 'world'), '.ts').flatMap((file) => tablesIn(read(file))), ...filesIn(join(src, 'ui'), '.zh.ts').flatMap((file) => textsIn(read(file)))].map(({ value }) => JSON.stringify(value))
  return new Set([...builtIn(), ...[...moved, ...filesIn(data, '.json').map(read)].flatMap((text) => [...wordsIn(text)])])
}

/** 存进浏览器、导出成文件、算校验和的，键都从这些文件里来；改了，老存档就读不出。照类型查过一遍，这里再挡一道 */
export const KEPT = /\/src\/(?:core|audio)\/|\/src\/app\/(?:[\w-]*store|journal|passport|tape-key|debug-page|game|handbook)\.ts$|\/src\/ui\/report\.ts$|\/src\/line\/hash\.ts$/

/** 交出去的东西类型写的是「不知道」、程序查不清，人看过、监督同意的。添一处就要在这里写清为什么不要紧 */
const SEEN: readonly RegExp[] = [
  // 拿资料里的一个值去和别的比。值来自 data 下的文件，那里的键和单个词本来就一概不换
  /^line\/city-pack\.ts:\d+ claim\.value$/,
  // 算校验和时一层层往里走，每进一层类型就不清楚了。最外面交进来的那一层有类型，查过；这个文件自己也整个不换
  /^line\/hash\.ts:\d+ value$/,
]
/** 我们自己源码里会走到外面的名字。有查不清的就停下 */
export function outwardIn(src: string): Set<string> {
  const { names, unclear } = outwardNames(join(src, '..'), filesIn(src, '.ts'), src), left = unclear.filter((one) => !SEEN.some((known) => known.test(one)))
  if (left.length > 0) throw new Error(`这几处交到外面的东西类型写的是“不知道”，查不出有哪些名字，请把类型写清楚：${left.join('；')}`)
  return new Set(names.keys())
}
/** 成品里不该有的：换掉的名字还当属性用着，写成文字，或者往外交 */
export function leftIn(code: string, names: ReadonlyMap<string, string>): string[] {
  const { spots, told } = propsIn(code)
  return [...new Set([...spots.map(({ name }) => name), ...told])].filter((name) => names.has(name))
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ', LEAST = 3
function* shorts(taken: ReadonlySet<string>): Generator<string, never> {
  for (let n = 0; ; n++) {
    let name = ''
    for (let left = n; ; left = Math.floor(left / LETTERS.length) - 1) { name = (LETTERS[left % LETTERS.length] ?? '') + name; if (left < LETTERS.length) break }
    if (!taken.has(name)) yield name
  }
}
export interface Part { readonly id: string; readonly code: string }
/** 哪个名字换成什么。用得多的给一个字母。src 是源码目录，它以外的程序提到的名字一概不换；outside 是另外不许换的 */
export function namesFor(parts: readonly Part[], src: string, outside: ReadonlySet<string>): Map<string, string> {
  const kept = new Set(outside), all = new Set<string>(), written = new Set<string>(), read = new Set<string>(), uses = new Map<string, number>()
  for (const { id, code } of parts) {
    const own = propsIn(code), isOurs = id.startsWith(src) && !KEPT.test(id)
    for (const name of own.told) kept.add(name)
    for (const { name } of own.spots) { all.add(name); if (isOurs) uses.set(name, (uses.get(name) ?? 0) + 1); else kept.add(name) }
    for (const name of own.written) written.add(name)
    for (const name of own.read) read.add(name)
  }
  const next = shorts(new Set([...all, ...kept]))
  return new Map([...uses].filter(([name]) => name.length >= LEAST && !kept.has(name) && written.has(name) && read.has(name))
    .sort(([a, m], [b, n]) => n * b.length - m * a.length || (a < b ? -1 : 1)).map(([name]) => [name, next.next().value]))
}
export function shorten(code: string, names: ReadonlyMap<string, string>): string {
  let out = '', last = 0
  for (const { name, from, to, isShort } of [...propsIn(code).spots].sort((a, b) => a.from - b.from)) {
    const short = names.get(name)
    if (short === undefined) continue
    out += `${code.slice(last, from)}${isShort ? `${short}: ${name}` : short}`
    last = to
  }
  return out + code.slice(last)
}

/** 只在正式构建时用。src 是源码目录，data 是资料目录。要等所有文件都读完才知道哪些名字能换，所以换在每块输出上 */
export function shortNames(src: string, data: string): Plugin {
  const parts = new Map<string, string>()
  let names: ReadonlyMap<string, string> | null = null, outside: ReadonlySet<string> = new Set()
  return {
    name: 'itrain-short-names', apply: 'build', enforce: 'post',
    buildStart() {
      parts.clear()
      names = null
      outside = new Set([...outsideNames(src, data), ...outwardIn(src)])
    },
    transform(code, id) { parts.set(id, code); return null },
    renderChunk(code) {
      names ??= namesFor([...parts].map(([id, own]) => ({ id, code: own })), src, outside)
      return { code: shorten(code, names), map: null }
    },
    generateBundle(_options, bundle) {
      const made = names
      if (!made) { this.error('没有一块脚本经过换短'); return }
      for (const own of Object.values(bundle)) {
        const text = own.type === 'chunk' ? own.code : typeof own.source === 'string' ? own.source : /\.(?:json|html|webmanifest)$/.test(own.fileName) ? Buffer.from(own.source).toString('utf8') : ''
        const wrong = own.type === 'chunk' ? leftIn(text, made) : [...wordsIn(text)].filter((name) => made.has(name))
        if (wrong.length > 0) this.error(`${own.fileName} 里还有换短了的名字：${wrong.slice(0, 5).join('，')}`)
      }
    },
  }
}
