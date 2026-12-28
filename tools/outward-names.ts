import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

// 哪些属性名会走到程序外面，或者被当成文字拿去取东西。tools/short-names.ts 换短名字时，这些一律不换。
// 照类型查，不靠人记：
// 一、交出去的：JSON.stringify（存档、行程、导出、挑错都走它）、后台线程的消息、网址参数。类型是「不知道」的参数，顺着谁叫它往上找。
// 二、从外面拿进来的：说不清类型的东西、浏览器给的东西，写了「当成某种类型」；后台线程收到的消息。
// 三、拿名字去取的：甲[名字]、Object.keys、entries、hasOwn、名字 in 甲；当成「任意名字都行」的表来用的对象。

const { SymbolFlags, SyntaxKind, TypeFlags } = ts
export interface Outward { readonly names: ReadonlyMap<string, string>; /** 交出去了，可是查不出里面有什么 */ readonly unclear: readonly string[] }

export function outwardNames(root: string, files: readonly string[], src: string): Outward {
  const config = ts.parseJsonConfigFileContent(ts.readConfigFile(join(root, 'tsconfig.json'), (path) => readFileSync(path, 'utf8')).config, ts.sys, root)
  const program = ts.createProgram([...files], { ...config.options, noEmit: true }), checker = program.getTypeChecker(), names = new Map<string, string>(), unclear = new Set<string>()
  const where = (node: ts.Node): string => { const file = node.getSourceFile(); return `${file.fileName.replace(src, '')}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}` }
  const keep = (name: string, why: string): void => { if (!names.has(name)) names.set(name, why) }
  const isVague = (type: ts.Type): boolean => (type.flags & (TypeFlags.Any | TypeFlags.Unknown | TypeFlags.TypeParameter)) !== 0
  const isForeign = (symbol: ts.Symbol | undefined): boolean => { const file = symbol?.declarations?.[0]?.getSourceFile(); return file !== undefined && (file.hasNoDefaultLib || file.fileName.includes('/node_modules/')) }
  const partsOf = (type: ts.Type): readonly ts.Type[] => (type.isUnionOrIntersection() ? type.types.flatMap(partsOf) : [type])
  const propsOf = (type: ts.Type): ts.Symbol[] => partsOf(type).flatMap((one) => ((one.flags & TypeFlags.Object) === 0 || checker.isArrayType(one) || checker.isTupleType(one) ? [] : one.getProperties().filter((own) => !isForeign(own))))
  const direct = (type: ts.Type, why: string): void => { for (const own of propsOf(type)) keep(own.name, why) }
  /** 连里面一层层都算 */
  const seen = new Set<ts.Type>()
  function deep(type: ts.Type, why: string): void {
    for (const one of partsOf(type)) {
      if (seen.has(one) || (one.flags & TypeFlags.Object) === 0) continue
      seen.add(one)
      for (const list of [ts.IndexKind.Number, ts.IndexKind.String]) { const inner = checker.getIndexTypeOfType(one, list); if (inner) deep(inner, why) }
      for (const inner of checker.getTypeArguments(one as ts.TypeReference) ?? []) deep(inner, why)
      for (const own of propsOf(one)) { keep(own.name, why); deep(checker.getTypeOfSymbol(own), why) }
    }
  }

  const sinks = new Map<ts.Symbol, Set<number>>(), calls: ts.CallExpression[] = []
  let hasMore = false
  /** 交出去的一样东西。类型不知道、又是别人传进来的，就把那个参数也当成出口 */
  function goesOut(own: ts.Expression, why: string): void {
    const type = checker.getTypeAtLocation(own)
    deep(type, why)
    if (!partsOf(type).some(isVague)) return
    const at = checker.getSymbolAtLocation(own)?.valueDeclaration, owner = at && ts.isParameter(at) ? at.parent : undefined, named = owner && nameOf(owner), index = owner && at && ts.isParameter(at) ? owner.parameters.indexOf(at) : -1
    if (!named || index < 0) { unclear.add(`${where(own)} ${own.getText().slice(0, 40)}`); return }
    const list = sinks.get(named) ?? new Set<number>()
    if (list.has(index)) return
    sinks.set(named, list.add(index))
    hasMore = true
  }
  function nameOf(own: ts.SignatureDeclaration): ts.Symbol | undefined {
    const at = ts.isFunctionDeclaration(own) || ts.isMethodDeclaration(own) ? own.name : ts.isVariableDeclaration(own.parent) || ts.isPropertyAssignment(own.parent) ? own.parent.name : undefined
    return at && checker.getSymbolAtLocation(at)
  }
  const realOf = (symbol: ts.Symbol | undefined): ts.Symbol | undefined => (symbol && (symbol.flags & SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(symbol) : symbol)
  /** 「甲[名字]」：名字写得死的算那几个，写不死的，甲里的全算 */
  function byName(table: ts.Type, key: ts.Type, why: string): void {
    for (const one of partsOf(key)) {
      if ((one.flags & (TypeFlags.NumberLike | TypeFlags.ESSymbolLike)) !== 0) continue
      if (one.isStringLiteral()) keep(one.value, why); else direct(table, why)
    }
  }
  function call(node: ts.CallExpression): void {
    calls.push(node)
    const text = node.expression.getText(), [first] = node.arguments
    if (first && (text === 'JSON.stringify' || text === 'structuredClone' || /\bpostMessage$/.test(text))) goesOut(first, `${where(node)} 交出去`)
    if (first && /^Object\.(?:keys|entries|values|hasOwn|getOwnPropertyNames)$/.test(text)) direct(checker.getTypeAtLocation(first), `${where(node)} 逐个取`)
  }
  function walk(node: ts.Node): void {
    if (ts.isTypeNode(node)) { if (ts.isTypeReferenceNode(node) && node.typeName.getText() === 'MessageEvent') for (const own of node.typeArguments ?? []) deep(checker.getTypeAtLocation(own), `${where(node)} 线程消息`); ts.forEachChild(node, walk); return }
    if (ts.isCallExpression(node)) call(node)
    else if (ts.isNewExpression(node) && node.expression.getText() === 'URLSearchParams' && node.arguments?.[0]) goesOut(node.arguments[0], `${where(node)} 网址参数`)
    else if (ts.isAsExpression(node)) { const from = checker.getTypeAtLocation(node.expression); if (partsOf(from).some((one) => isVague(one) || isForeign(one.symbol))) deep(checker.getTypeAtLocation(node), `${where(node)} 从外面拿来`) }
    else if (ts.isElementAccessExpression(node)) byName(checker.getTypeAtLocation(node.expression), checker.getTypeAtLocation(node.argumentExpression), `${where(node)} 拿名字取`)
    else if (ts.isBinaryExpression(node) && node.operatorToken.kind === SyntaxKind.InKeyword) byName(checker.getTypeAtLocation(node.right), checker.getTypeAtLocation(node.left), `${where(node)} 问有没有`)
    if (ts.isExpression(node) && !ts.isAsExpression(node)) meets(node)
    ts.forEachChild(node, walk)
  }
  /** 一样东西被当成另一种类型来用：当成「任意名字都行」的表，或者从说不清变成说得清 */
  function meets(node: ts.Expression): void {
    const wanted = checker.getContextualType(node)
    if (!wanted || isVague(wanted)) return
    const own = checker.getTypeAtLocation(node)
    if ((own.flags & TypeFlags.Any) !== 0) deep(wanted, `${where(node)} 从外面拿来`)
    else if (partsOf(wanted).some((one) => checker.getIndexInfoOfType(one, ts.IndexKind.String))) for (const one of propsOf(own)) if (!partsOf(wanted).some((type) => type.getProperty(one.name))) keep(one.name, `${where(node)} 当成表用`)
  }
  for (const file of program.getSourceFiles()) if (file.fileName.startsWith(src)) walk(file)
  // 一个出口找到叫它的地方，那里又可能是别人传进来的
  while (hasMore) {
    hasMore = false
    for (const node of calls) {
      const symbol = realOf(checker.getSymbolAtLocation(ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression)), list = symbol && sinks.get(symbol)
      for (const index of list ?? []) { const own = node.arguments[index]; if (own) goesOut(own, `${where(node)} 交出去`) }
    }
  }
  return { names, unclear: [...unclear] }
}
