import { readdirSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import ts from 'typescript'

// 执行 docs/02 第 1.3 节。用语法树而不是正则，注释和字符串里的字样才不会误报。

export interface Violation { file: string; line: number; message: string }

const ALLOWED_LAYERS: Record<string, readonly string[]> = {
  core: ['core'],
  line: ['line', 'core'],
  world: ['world', 'line', 'core'],
  audio: ['audio', 'line', 'core'],
  ui: ['ui', 'line', 'core'],
  input: ['input', 'line', 'core'],
  app: ['app', 'world', 'audio', 'ui', 'input', 'line', 'core', 'styles'],
}
const BANNED_GLOBALS = new Set(['Date', 'performance', 'window', 'document', 'eval'])
const BANNED_MATH = new Set(['random', 'sin', 'cos', 'tan', 'exp', 'log', 'pow', 'hypot', 'atan2'])
// 通过它们能拿到上面所有全局量，只允许直接写「根.名字」
const GLOBAL_ROOTS = new Set(['globalThis', 'self', 'global'])

export function checkTree(root: string): { files: string[]; violations: Violation[] } {
  const files = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.[cm]?[jt]sx?$/.test(name))
    .map((name) => posix.join('src', name))
    .sort()
  return { files, violations: files.flatMap((file) => checkSource(file, readFileSync(join(root, file), 'utf8'))) }
}

/** file 为相对仓库根目录的路径，以 src/ 开头 */
export function checkSource(file: string, text: string): Violation[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const layer = layerOf(file)
  const violations: Violation[] = []
  const report = (node: ts.Node, message: string) => {
    violations.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, message })
  }
  if (!Object.hasOwn(ALLOWED_LAYERS, layer)) report(source, `${layer} 不是登记过的层`)

  const visit = (node: ts.Node): void => {
    for (const specifier of specifiersOf(node)) {
      const problem = importProblem(file, layer, specifier)
      if (problem) report(node, problem)
    }
    if (layer === 'core') {
      for (const name of bannedNames(node)) report(node, `core 不得使用 ${name}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return violations
}

function layerOf(path: string): string {
  return path.split('/')[1] ?? ''
}

function importProblem(file: string, layer: string, specifier: string | undefined): string | null {
  if (specifier === undefined) return '引用路径必须是字面量，否则无法检查'
  const path = specifier.replace(/\?.*$/, '')
  if (!/^[./]/.test(path)) {
    const allowed = layer !== 'core' && (path === 'three' || path.startsWith('three/'))
    return allowed ? null : `${layer} 不得引用外部包 ${specifier}`
  }
  // Vite 把 / 开头的路径当作仓库根目录
  const target = path.startsWith('/') ? posix.normalize(path).slice(1) : posix.join(posix.dirname(file), path)
  if (target.startsWith('src/')) {
    const targetLayer = layerOf(target)
    return ALLOWED_LAYERS[layer]?.includes(targetLayer) ? null : `${layer} 不得引用 ${targetLayer}（${specifier}）`
  }
  return layer !== 'core' && target.startsWith('data/') ? null : `${layer} 不得引用 src 以外的 ${target}`
}

/** 取出一个节点引用的全部路径；不是字面量的记为 undefined */
function specifiersOf(node: ts.Node): (string | undefined)[] {
  if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
    return [literalText(node.moduleSpecifier)]
  }
  if (ts.isExternalModuleReference(node)) return [literalText(node.expression)]
  if (ts.isImportTypeNode(node)) {
    return [ts.isLiteralTypeNode(node.argument) ? literalText(node.argument.literal) : undefined]
  }
  if (!ts.isCallExpression(node)) return []
  const callee = node.expression
  const isGlob = ts.isPropertyAccessExpression(callee) && ts.isMetaProperty(callee.expression) && callee.name.text === 'glob'
  const isRequire = ts.isIdentifier(callee) && callee.text === 'require'
  if (callee.kind !== ts.SyntaxKind.ImportKeyword && !isRequire && !isGlob) return []
  const argument = node.arguments[0]
  return isGlob && argument && ts.isArrayLiteralExpression(argument)
    ? argument.elements.map(literalText)
    : [literalText(argument)]
}

function literalText(node: ts.Node | undefined): string | undefined {
  return node && ts.isStringLiteralLike(node) ? node.text : undefined
}

function bannedNames(node: ts.Node): string[] {
  if (node.kind === ts.SyntaxKind.AsteriskAsteriskToken || node.kind === ts.SyntaxKind.AsteriskAsteriskEqualsToken) {
    return ['** 运算符']
  }
  if ((ts.isCallExpression(node) || ts.isNewExpression(node)) && globalName(node.expression) === 'Function') {
    return ['Function 构造']
  }
  if (ts.isIdentifier(node)) {
    if (isPropertyName(node)) return []
    if (BANNED_GLOBALS.has(node.text)) return [node.text]
  }
  const name = ts.isIdentifier(node) || isAccess(node) ? globalName(node) : undefined
  if (name === undefined || (name !== 'Math' && !GLOBAL_ROOTS.has(name))) return []
  return bannedMembers(node, name)
}

/** 检查 Math 或 globalThis 这一处是怎么用的：能看清取了哪个成员就按名单判，看不清就拦 */
function bannedMembers(node: ts.Node, owner: string): string[] {
  const banned = owner === 'Math' ? BANNED_MATH : BANNED_GLOBALS
  let user = node
  while (isWrapper(user.parent)) user = user.parent
  const parent = user.parent
  if (isAccess(parent) && parent.expression === user) {
    const key = memberKey(parent)
    if (key === undefined) return [`${owner}[变量]`]
    return banned.has(key) ? [`${owner}.${key}`] : []
  }
  if (ts.isVariableDeclaration(parent) && parent.initializer === user && ts.isObjectBindingPattern(parent.name)) {
    return parent.name.elements.flatMap((element) => {
      const keyNode = element.propertyName ?? element.name
      const key = ts.isIdentifier(keyNode) ? keyNode.text : literalText(keyNode)
      if (element.dotDotDotToken || key === undefined) return [`${owner} 的不明成员`]
      // 从全局根里解构出 Math 等于起别名，之后就跟不住了
      const isAlias = owner !== 'Math' && (key === 'Math' || key === 'Function' || GLOBAL_ROOTS.has(key))
      return banned.has(key) || isAlias ? [`${owner}.${key}`] : []
    })
  }
  return [`${owner} 的别名`]
}

type Access = ts.PropertyAccessExpression | ts.ElementAccessExpression

function isAccess(node: ts.Node): node is Access {
  return ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)
}

function memberKey(node: Access): string | undefined {
  return ts.isPropertyAccessExpression(node) ? node.name.text : literalText(node.argumentExpression)
}

/** `Math`、`(Math as any)`、`globalThis.Math` 都得到 'Math' */
function globalName(node: ts.Node): string | undefined {
  if (isWrapper(node)) return globalName(node.expression)
  if (ts.isIdentifier(node)) return node.text
  if (!isAccess(node)) return undefined
  const owner = globalName(node.expression)
  return owner !== undefined && GLOBAL_ROOTS.has(owner) ? memberKey(node) : undefined
}

function isWrapper(node: ts.Node): node is ts.ParenthesizedExpression | ts.AsExpression | ts.SatisfiesExpression | ts.NonNullExpression {
  return ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node)
}

/** `o.window`、`{ window: 1 }` 里的名字只是属性名，不是全局量 */
function isPropertyName(node: ts.Identifier): boolean {
  const parent = node.parent
  if (ts.isPropertyAccessExpression(parent)) return parent.name === node
  if (ts.isQualifiedName(parent)) return parent.right === node
  if (ts.isBindingElement(parent)) return parent.propertyName === node
  return (
    (ts.isPropertyAssignment(parent) || ts.isPropertySignature(parent) || ts.isPropertyDeclaration(parent) ||
      ts.isMethodDeclaration(parent) || ts.isMethodSignature(parent) || ts.isAccessor(parent) || ts.isEnumMember(parent)) &&
    parent.name === node
  )
}
