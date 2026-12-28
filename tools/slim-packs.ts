import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import type { Plugin, Rolldown } from 'vite'
import { shortenNumbers, tightenTemplates } from './slim-glsl.ts'

// 脚本里只是资料的两样东西，正式构建时另存成资料文件，运行到那里再读：
// 点开才看的几份界面文字里的整句，和画面用的大表。源码照旧写在原处，开发和单元测试也读原处的。
// 读法和 vite.config.ts 里别的资料一样：多试一次，还不行就说清缺哪一份；读回来的不是这一份也当场说。

/**
 * 挪哪几份文字，读不到时怎么称呼它。带数字的句子是程序，留在脚本里。
 * 读不到要重新载入这一页才好，所以只挪载入时就读、或者从首页点开的。成绩单不挪：它在开车途中预读，那时重新载入，这一趟就没了
 */
export const TEXTS: Readonly<Record<string, string>> = { practice: '练习的文字', 'metro-events': '路上的事的文字', 'metro-limits': '限速的文字', 'metro-weather': '天气的文字', 'metro-auto': '自动驾驶的文字', handbook: '司机手册的文字' }
export const TABLES = { file: 'world-tables', label: '画面用的表' } as const
/** 短的挪走不划算：多一处要跳着看，省不下几个字 */
const LEAST = { table: 300, text: 10 } as const
const SCHEMA = 'itrain.slim/1', PREFIX = '\0slim-pack:'

type Plain = string | number | boolean | null | readonly Plain[] | { readonly [key: string]: Plain }
const inner = (node: ts.Expression): ts.Expression => (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node) ? inner(node.expression) : node)
/** 只有数字、文字、数组、对象的一段写死的资料。里面有程序就是 undefined */
export function plainOf(node: ts.Expression): Plain | undefined {
  const own = inner(node)
  if (ts.isNumericLiteral(own)) return Number(own.text)
  if (ts.isStringLiteral(own) || ts.isNoSubstitutionTemplateLiteral(own)) return own.text
  if (own.kind === ts.SyntaxKind.TrueKeyword || own.kind === ts.SyntaxKind.FalseKeyword) return own.kind === ts.SyntaxKind.TrueKeyword
  if (own.kind === ts.SyntaxKind.NullKeyword) return null
  // 负零存成 JSON 会变成零
  if (ts.isPrefixUnaryExpression(own) && own.operator === ts.SyntaxKind.MinusToken) { const value = plainOf(own.operand); return typeof value === 'number' && value !== 0 ? -value : undefined }
  if (ts.isArrayLiteralExpression(own)) { const list = own.elements.map(plainOf); return list.some((value) => value === undefined) ? undefined : (list as Plain[]) } // 上一句刚查过
  if (!ts.isObjectLiteralExpression(own)) return undefined
  const out: Record<string, Plain> = {}
  for (const one of own.properties) {
    const value = ts.isPropertyAssignment(one) && !ts.isComputedPropertyName(one.name) ? plainOf(one.initializer) : undefined, key = one.name && !ts.isComputedPropertyName(one.name) ? one.name.text : ''
    if (value === undefined || key === '__proto__') return undefined
    out[key] = value
  }
  return out
}

interface Cut { readonly from: number; readonly to: number; readonly value: Plain }
const parse = (code: string): ts.SourceFile => ts.createSourceFile('pack.ts', code, ts.ScriptTarget.Latest, true)
/** 文件顶层的大表 */
export function tablesIn(code: string): Cut[] {
  const source = parse(code)
  return source.statements.flatMap((statement) => (ts.isVariableStatement(statement) ? statement.declarationList.declarations : [])).flatMap(({ initializer }): Cut[] => {
    const value = initializer && plainOf(initializer)
    if (!initializer || value === undefined || value === null || typeof value !== 'object' || JSON.stringify(value).length < LEAST.table) return []
    const own = inner(initializer)
    return [{ from: own.getStart(source), to: own.end, value }]
  })
}
/** 一份界面文字里的整句；键名、类型和带参数的句子不动 */
export function textsIn(code: string): Cut[] {
  const source = parse(code), out: Cut[] = []
  const walk = (node: ts.Node): void => {
    if (ts.isTypeNode(node) || ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return
    if (ts.isPropertyAssignment(node) && !ts.isComputedPropertyName(node.name)) { walk(node.initializer); return }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isArrayLiteralExpression(node) || ts.isObjectLiteralExpression(node)) {
      const value = plainOf(node), text = JSON.stringify(value) ?? ''
      if (value !== undefined && /[\u4e00-\u9fff]/.test(text) && text.length > LEAST.text) { out.push({ from: node.getStart(source), to: node.end, value }); return }
    }
    ts.forEachChild(node, walk)
  }
  walk(source)
  return out
}
/** 把挪走的几处换成 name[0]、name[1]…，写在圆括号里，挨着什么都不会连错 */
const withRefs = (code: string, cuts: readonly Cut[], name: (i: number) => string): string =>
  cuts.map((cut, i) => ({ ...cut, name: name(i) })).sort((a, b) => b.from - a.from).reduce((out, { from, to, name: own }) => `${out.slice(0, from)}(${own})${out.slice(to)}`, code)

/** 从这几个文件出发，用得到的全部源文件 */
export function reachedFrom(files: readonly string[]): Set<string> {
  const seen = new Set<string>(), go = (file: string): void => {
    if (seen.has(file)) return
    seen.add(file)
    for (const { importClause, moduleSpecifier } of parse(readFileSync(file, 'utf8')).statements.filter(ts.isImportDeclaration)) {
      if (importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword || !ts.isStringLiteral(moduleSpecifier) || !/^\..*\.ts$/.test(moduleSpecifier.text)) continue
      go(resolve(dirname(file), moduleSpecifier.text))
    }
  }
  files.forEach(go)
  return seen
}

const AGAIN = fileURLToPath(new URL('../src/line/again.ts', import.meta.url)), [KIND, VERSION] = SCHEMA.split('/')
/** 名号和版本分开给：脚本里出现整串，就说明资料混进来了 */
const reader = (ref: string, file: string, label: string): string => `import { takeData } from ${JSON.stringify(AGAIN)}
const data = await takeData(import.meta.ROLLUP_FILE_URL_${ref}, '${label}没有读到（${file}.json）', (schema, own) => { const [kind, version, more] = schema.split('/'); return kind === '${KIND}' && version === '${VERSION}' && more === undefined && own.name === '${file}' })
export default data.own`
const WORLD = /\/src\/world\/([\w-]+)\.ts$/, TEXT = /\/src\/ui\/text\.([\w-]+)\.zh\.ts$/

/** 只在正式构建时用。src 是源码目录 */
export function slimPacks(src: string): Plugin {
  /** 每个文件里挪走的表，照文件名放 */
  let tables: Record<string, Plain[]> = {}
  const textFile = (name: string) => join(src, 'ui', `text.${name}.zh.ts`), read = (file: string) => readFileSync(file, 'utf8')
  return {
    name: 'itrain-slim-packs', apply: 'build', enforce: 'pre',
    buildStart() {
      const folder = join(src, 'world'), names = readdirSync(folder).filter((name) => name.endsWith('.ts'))
      // 后台线程一开起来就要收消息，中途停下来读文件，那一句就丢了：它们用得到的表留在脚本里
      const kept = reachedFrom(names.filter((name) => name.endsWith('-worker.ts')).map((name) => join(folder, name)))
      tables = Object.fromEntries(names.filter((name) => !kept.has(join(folder, name))).flatMap((name) => { const own = tablesIn(read(join(folder, name))); return own.length > 0 ? [[name.slice(0, -3), own.map(({ value }) => value)] as const] : [] }))
    },
    resolveId: (source) => (source.startsWith('slim-pack:') ? `${PREFIX}${source.slice('slim-pack:'.length)}.js` : null),
    load(id) {
      if (!id.startsWith(PREFIX)) return null
      const name = id.slice(PREFIX.length, -3), isTable = name === TABLES.file, own = isTable ? tables : textsIn(read(textFile(name))).map(({ value }) => value), file = isTable ? name : `text-${name}`
      const ref = this.emitFile({ type: 'asset', name: `${file}.json`, source: JSON.stringify({ schema: SCHEMA, name: file, own }) })
      return reader(ref, file, isTable ? TABLES.label : TEXTS[name] ?? name)
    },
    transform(code, id) {
      const world = WORLD.exec(id)?.[1], text = TEXT.exec(id)?.[1]
      const cuts = world !== undefined && tables[world] ? tablesIn(code) : text !== undefined && Object.hasOwn(TEXTS, text) ? textsIn(code) : []
      if (cuts.length === 0) return null
      // 别的插件先改过这个文件，次序就对不上了
      const own = world !== undefined ? tables[world] : textsIn(read(textFile(text ?? ''))).map(({ value }) => value)
      if (JSON.stringify(own) !== JSON.stringify(cuts.map(({ value }) => value))) this.error(`${id} 里要挪走的资料和原文对不上`)
      const from = world === undefined ? text : TABLES.file, key = world === undefined ? '__slim' : `__slim[${JSON.stringify(world)}]`
      return { code: `import __slimPack from 'slim-pack:${from}'\nconst __slim: any = __slimPack\n${withRefs(code, cuts, (i) => `${key}[${i}] as any`)}`, map: null }
    },
    generateBundle(_options, bundle) { for (const file of waitingWorkers(bundle)) this.error(`后台线程 ${file} 开起来先要读资料，会丢掉开工的那句消息`) },
  }
}
/** 后台线程和它静态引用的脚本里，有没有中途停下来读资料的 */
export function waitingWorkers(bundle: Rolldown.OutputBundle): string[] {
  const readsIn = (file: string, seen: Set<string>): boolean => {
    const own = bundle[file]
    if (seen.has(file) || own?.type !== 'chunk') return false
    seen.add(file)
    return Object.keys(own.modules).some((id) => id.startsWith(PREFIX)) || own.imports.some((next) => readsIn(next, seen))
  }
  return Object.values(bundle).flatMap((own) => (own.type === 'chunk' && /-worker\.ts$/.test(own.facadeModuleId ?? '') && readsIn(own.fileName, new Set()) ? [own.fileName] : []))
}

/** 我们自己写在模板里的着色器压紧。要排在去掉行首空白的那一步后面 */
export const slimShaders = (): Plugin => ({
  name: 'itrain-slim-shaders', apply: 'build', enforce: 'pre',
  transform: (code, id) => (WORLD.test(id) ? { code: tightenTemplates(code, shortenNumbers), map: null } : null),
})
