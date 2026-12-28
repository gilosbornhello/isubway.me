import ts from 'typescript'

// 三维库的类里有几百个方法我们从来不叫，打包工具不敢去：它看不出一个对象有没有人叫它的某个方法。
// 这里照名字查：从我们的源码出发，走得到的程序里没有一处提到「.名字」，叫这个名字的方法就没人叫得到，去掉。
// 只看名字不看是谁的，所以宁可多留：别的东西有同名的方法，也算提到了。
// 另外，isXxx 这种记号，走得到的程序里没有一处把它设成真，那么问它的地方答案一定是假，直接写成假，后面那一支由打包工具去掉。

/** 浏览器自带的几样，提到它们的方法不算提到三维库的 */
const FOREIGN: ReadonlySet<string> = new Set(['Math', 'Number', 'Object', 'Array', 'JSON', 'Promise', 'performance', 'document', 'window', 'gl', '_gl', 'console'])
/** 语言自己会叫的，名字不会写出来 */
const IMPLIED: ReadonlySet<string> = new Set(['constructor', 'toString', 'valueOf', 'then'])
const FLAG = /^is[A-Z]\w*$/

export interface Source { readonly name: string; readonly code: string; /** 三维库自己的才动，我们的只看 */ readonly isLibrary: boolean }
interface Cut { readonly from: number; readonly to: number; readonly text: string }
interface Waiting { readonly node: ts.Node; readonly file: ts.SourceFile }

const isFunction = (node: ts.Node): boolean => ts.isFunctionExpression(node) || ts.isArrowFunction(node)
const nameOf = (name: ts.Node | undefined): string | undefined => (name && (ts.isIdentifier(name) || ts.isStringLiteral(name)) ? name.text : undefined)

/** 「this.名字 = 函数」这样挂上去的方法 */
function hungName(node: ts.Node): string | undefined {
  // 「if (甲) this.名字 = …」去掉后面那句就不成话了，只动自成一句的
  if (!ts.isExpressionStatement(node) || !ts.isBinaryExpression(node.expression) || !ts.isBlock(node.parent)) return undefined
  const { left, operatorToken, right } = node.expression
  return operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(left) && left.expression.kind === ts.SyntaxKind.ThisKeyword && isFunction(right) ? left.name.text : undefined
}
/** 「return { 名字: 函数 }」里的一项。交出去的是数就不动，说不定有人逐项读 */
function givenName(node: ts.Node, localFunctions: ReadonlySet<string>): string | undefined {
  if (!ts.isObjectLiteralExpression(node.parent) || !ts.isReturnStatement(node.parent.parent)) return undefined
  if (ts.isMethodDeclaration(node)) return nameOf(node.name)
  if (ts.isShorthandPropertyAssignment(node)) return localFunctions.has(node.name.text) ? node.name.text : undefined
  return ts.isPropertyAssignment(node) && (isFunction(node.initializer) || (ts.isIdentifier(node.initializer) && localFunctions.has(node.initializer.text))) ? nameOf(node.name) : undefined
}
/** 一个文件里全部写在函数里面的函数的名字；同名的变量也有一个，就不敢认 */
function functionsInside(file: ts.SourceFile): Set<string> {
  const found = new Set<string>(), others = new Set<string>()
  const walk = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name && node.parent !== file) found.add(node.name.text)
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && ts.isIdentifier(node.name)) others.add(node.name.text)
    ts.forEachChild(node, walk)
  }
  walk(file)
  return new Set([...found].filter((name) => !others.has(name)))
}

export class Reach {
  /** 走得到的程序里提到过的：变量名、「.名字」、对象里的键 */
  private readonly names = new Set<string>()
  private readonly props = new Set<string>()
  private readonly keys = new Set<string>()
  /** 设成过真的记号 */
  readonly flags = new Set<string>()
  private readonly waiting = { names: new Map<string, Waiting[]>(), props: new Map<string, Waiting[]>(), keys: new Map<string, Waiting[]>() }
  private readonly seen = new Set<ts.Node>()
  private readonly todo: Waiting[] = []
  /** 三维库的文件，和写在它的函数里面的函数 */
  private readonly inside = new Map<ts.SourceFile, ReadonlySet<string>>()
  /** 三维库里算出名字来叫的地方：名字查不出来，有一处就不敢去方法 */
  readonly odd: string[] = []

  constructor(files: readonly { readonly file: ts.SourceFile; readonly isLibrary: boolean }[]) {
    for (const { file, isLibrary } of files) {
      if (isLibrary) { this.inside.set(file, functionsInside(file)); file.statements.forEach((node) => this.top(node, file)) }
      else this.todo.push({ node: file, file })
    }
    for (let next = this.todo.pop(); next; next = this.todo.pop()) this.visit(next.node, next.file)
  }
  isLive(node: ts.Node): boolean { return this.seen.has(node) }

  /** 三维库文件顶层的一句：有人提到它的名字才算走得到 */
  private top(node: ts.Statement, file: ts.SourceFile): void {
    if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name) this.wait('names', node.name.text, node, file)
    else if (ts.isVariableStatement(node)) for (const own of node.declarationList.declarations) { const name = nameOf(own.name); if (name === undefined) this.todo.push({ node: own, file }); else this.wait('names', name, own, file) }
    else if (ts.isExpressionStatement(node) && ts.isBinaryExpression(node.expression)) { let base: ts.Expression = node.expression.left; while (ts.isPropertyAccessExpression(base)) base = base.expression; this.wait('names', ts.isIdentifier(base) ? base.text : '', node, file) }
    else if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) this.todo.push({ node, file })
  }
  private wait(kind: 'names' | 'props' | 'keys', name: string, node: ts.Node, file: ts.SourceFile): void {
    if (this[kind].has(name)) { this.todo.push({ node, file }); return }
    const list = this.waiting[kind].get(name)
    if (list) list.push({ node, file }); else this.waiting[kind].set(name, [{ node, file }])
  }
  private mention(kind: 'names' | 'props' | 'keys', name: string): void {
    if (this[kind].has(name)) return
    this[kind].add(name)
    this.todo.push(...this.waiting[kind].get(name) ?? [])
    this.waiting[kind].delete(name)
  }
  private visit(node: ts.Node, file: ts.SourceFile): void {
    if (this.seen.has(node)) return
    this.seen.add(node)
    this.read(node, file)
    const inside = this.inside.get(file)
    ts.forEachChild(node, (child) => { if (!inside || !this.later(child, file, inside)) this.visit(child, file) })
  }
  /** 先放着，有人提到名字再看 */
  private later(node: ts.Node, file: ts.SourceFile, inside: ReadonlySet<string>): boolean {
    if (ts.isClassElement(node) && (ts.isMethodDeclaration(node) || ts.isAccessor(node))) {
      const name = nameOf(node.name)
      if (name === undefined || IMPLIED.has(name)) return false
      this.wait('props', name, node, file)
      if (ts.isAccessor(node)) this.wait('keys', name, node, file)
      return true
    }
    if (ts.isFunctionDeclaration(node) && node.name && inside.has(node.name.text)) { this.wait('names', node.name.text, node, file); return true }
    const name = hungName(node) ?? givenName(node, inside)
    if (name === undefined || IMPLIED.has(name)) return false
    this.wait('props', name, node, file)
    return true
  }
  private read(node: ts.Node, file: ts.SourceFile): void {
    if (ts.isIdentifier(node)) {
      const { parent } = node, isKey = (ts.isPropertyAccessExpression(parent) && parent.name === node) || (ts.isPropertyAssignment(parent) && parent.name === node) || (ts.isMethodDeclaration(parent) && parent.name === node)
      if (!isKey) this.mention('names', node.text)
      if (ts.isShorthandPropertyAssignment(parent)) this.mention('keys', node.text)
    } else if (ts.isPropertyAccessExpression(node)) {
      if (!(ts.isIdentifier(node.expression) && FOREIGN.has(node.expression.text)) && !this.isWrite(node)) this.mention('props', node.name.text)
    } else if (ts.isBindingElement(node)) {
      const name = nameOf(node.propertyName ?? node.name)
      if (name !== undefined) this.mention('props', name)
    } else if (ts.isStringLiteralLike(node)) { if (/^[\w$]+$/.test(node.text)) { this.mention('props', node.text); this.mention('keys', node.text) } }
    else if (ts.isPropertyAssignment(node)) { const name = nameOf(node.name); if (name !== undefined) this.mention('keys', name) }
    else if (this.inside.has(file) && ts.isCallExpression(node) && ts.isElementAccessExpression(node.expression)) this.odd.push(`${file.fileName}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1} ${node.expression.getText(file)}`)
    this.flag(node)
  }
  /** 「甲.名字 = 值」只是写。有没有写入时要跑的程序，按键算 */
  private isWrite(node: ts.PropertyAccessExpression): boolean {
    if (!ts.isBinaryExpression(node.parent) || node.parent.left !== node || node.parent.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return false
    this.mention('keys', node.name.text)
    return true
  }
  private flag(node: ts.Node): void {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(node.left) && FLAG.test(node.left.name.text)) this.flags.add(node.left.name.text)
    if ((ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node) || ts.isShorthandPropertyAssignment(node) || ts.isMethodDeclaration(node) || ts.isAccessor(node)) && FLAG.test(nameOf(node.name) ?? '')) this.flags.add(nameOf(node.name) ?? '')
    // 「Object.defineProperty(甲, 'isXxx', …)」和「甲['isXxx']」
    if (ts.isStringLiteralLike(node) && FLAG.test(node.text)) this.flags.add(node.text)
  }
}

const isPlainChain = (node: ts.Expression): boolean => ts.isIdentifier(node) || node.kind === ts.SyntaxKind.ThisKeyword || (ts.isPropertyAccessExpression(node) && isPlainChain(node.expression))
/** 问记号的地方：和真、假比，或者直接当条件。拿去和「没有」比的不认，那时假和没有不是一回事 */
function isAsked(node: ts.PropertyAccessExpression): boolean {
  const { parent } = node
  if (ts.isBinaryExpression(parent)) {
    const { kind } = parent.operatorToken, other = parent.left === node ? parent.right : parent.left
    if (kind === ts.SyntaxKind.EqualsEqualsEqualsToken || kind === ts.SyntaxKind.ExclamationEqualsEqualsToken) return other.kind === ts.SyntaxKind.TrueKeyword
    return kind === ts.SyntaxKind.AmpersandAmpersandToken || kind === ts.SyntaxKind.BarBarToken
  }
  return (ts.isPrefixUnaryExpression(parent) && parent.operator === ts.SyntaxKind.ExclamationToken) || (ts.isIfStatement(parent) && parent.expression === node) || (ts.isConditionalExpression(parent) && parent.condition === node)
}

/** 每个三维库文件去掉没人叫得到的之后的样子，照文件名放 */
export function slimMethods(sources: readonly Source[]): { readonly files: ReadonlyMap<string, string>; readonly gone: readonly string[]; readonly flags: readonly string[]; readonly odd: readonly string[] } {
  const parsed = sources.map(({ name, code, isLibrary }) => ({ name, code, isLibrary, file: ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true) })), reach = new Reach(parsed), files = new Map<string, string>(), gone: string[] = [], flags = new Set<string>()
  for (const { name, code, isLibrary, file } of parsed) {
    if (!isLibrary) continue
    const cuts: Cut[] = [], inside = functionsInside(file)
    const walk = (node: ts.Node): void => {
      if (!reach.isLive(node) && node !== file) {
        const own = ts.isMethodDeclaration(node) || ts.isAccessor(node) ? nameOf(node.name) : ts.isFunctionDeclaration(node) ? node.name?.text : hungName(node) ?? givenName(node, inside)
        if (own !== undefined && node.parent !== file) {
          const isItem = ts.isObjectLiteralExpression(node.parent), end = isItem && code[node.end] === ',' ? node.end + 1 : node.end
          cuts.push({ from: node.getStart(file), to: end, text: '' })
          gone.push(`${name}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1} ${own}`)
        }
        return
      }
      if (ts.isPropertyAccessExpression(node) && FLAG.test(node.name.text) && !reach.flags.has(node.name.text) && isPlainChain(node.expression) && isAsked(node)) { cuts.push({ from: node.getStart(file), to: node.end, text: 'false' }); flags.add(node.name.text); return }
      ts.forEachChild(node, walk)
    }
    // 整个没人提到的类和函数，打包工具自己会去。可是跟在后面的「类.prototype.名字 = 值」它不敢去，类就一起留下了，所以那一句由这里去
    for (const one of file.statements) if (ts.isExpressionStatement(one) && !reach.isLive(one)) { cuts.push({ from: one.getStart(file), to: one.end, text: '' }); gone.push(`${name}:${file.getLineAndCharacterOfPosition(one.getStart(file)).line + 1} ${one.getText(file).split(/\s*=/)[0]}`) } else if (ts.isVariableStatement(one)) one.declarationList.declarations.filter((own) => reach.isLive(own)).forEach(walk); else if (reach.isLive(one)) walk(one)
    files.set(name, cuts.sort((a, b) => b.from - a.from).reduce((out, { from, to, text }) => out.slice(0, from) + text + out.slice(to), code))
  }
  return { files, gone, flags: [...flags].sort(), odd: reach.odd }
}
