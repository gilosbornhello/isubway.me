import { readFileSync } from 'node:fs'
import { defineConfig, type IndexHtmlTransformContext, type Plugin } from 'vite'

type Bundle = NonNullable<IndexHtmlTransformContext['bundle']>

/** 只有全网驾驶和车外城市用的纯资料：开门侧、车辆、开法、声音、街景、大桥，和署名、版本、来源哈希的清单。连同出处有几万字，不该算在脚本里 */
const PACKS: Readonly<Record<string, string>> = { 'metro-doors': '开门资料', 'metro-fleets': '车辆资料', 'metro-cabs': '驾驶方式资料', 'metro-drive': '开法资料', 'metro-limits': '限速资料', 'metro-sound': '声音资料', 'street-scenes': '街景资料', 'minpu-bridge': '大桥资料', manifest: '数据清单' }
const PREFIX = '\0json-pack:'

/** 生产构建时把它们原样输出成 JSON 文件，脚本运行到那里再读，文件名带内容哈希。开发和本地测试仍直接引用 */
function jsonPacks(): Plugin {
  const files = new Map<string, string>()
  return {
    name: 'itrain-json-packs', apply: 'build', enforce: 'pre',
    async resolveId(source, importer) {
      const name = /\/data\/shanghai\/([\w-]+)\.json$/.exec(source)?.[1]
      if (name === undefined || !Object.hasOwn(PACKS, name)) return null
      const found = await this.resolve(source, importer, { skipSelf: true })
      if (!found) return null
      files.set(name, found.id)
      return `${PREFIX}${name}.js`
    },
    load(id) {
      const name = id.startsWith(PREFIX) ? id.slice(PREFIX.length, -3) : '', file = files.get(name)
      if (file === undefined) return null
      const ref = this.emitFile({ type: 'asset', name: `${name}.json`, source: readFileSync(file) })
      // 断一下网不至于开不了，多试一次；还不行就说清楚缺哪一份
      return `const read = () => fetch(import.meta.ROLLUP_FILE_URL_${ref}).catch(() => null)
let answer = await read()
if (!answer?.ok) answer = await read()
if (!answer?.ok) throw new Error('${PACKS[name] ?? name}没有读到（${name}.json）')
export default await answer.json()`
    },
  }
}

/** 着色器写在模板字符串里，压缩工具不敢动。整行的注释、分号后的注释和行首空白去掉，对脚本和着色器都没有影响。注释后面还有引号的不碰，可能是字符串的结尾 */
export const squeezeShaders = (code: string): string =>
  code.replace(/^[ \t]*(?:\/\/[^\n]*|\/\*\*[^\n]*\*\/[ \t]*)\n/gm, '').replace(/;[ \t]+\/\/[^\n`'"]*$/gm, ';').replace(/^[ \t]+/gm, '')
function lightShaders(): Plugin {
  return {
    name: 'itrain-light-shaders', apply: 'build', enforce: 'pre',
    transform: (code, id) => (/\/src\/world\/[\w-]+\.ts$/.test(id) ? { code: squeezeShaders(code), map: null } : null),
  }
}

/** 一个脚本和它静态引用的全部脚本 */
function closureOf(bundle: Bundle, file: string, found = new Set<string>()): Set<string> {
  const chunk = bundle[file]
  if (found.has(file) || chunk?.type !== 'chunk') return found
  found.add(file)
  for (const next of chunk.imports) closureOf(bundle, next, found)
  return found
}
/**
 * 开全网要的文件名写进 index.html，src/app/warm.ts 照着提前下载，不用一层等一层。
 * 首页自己要的两份资料直接写成 preload，和脚本同时下载。
 */
function warmList(): Plugin {
  return {
    name: 'itrain-warm-list', apply: 'build',
    transformIndexHtml: { order: 'post', handler(_html, { bundle, chunk: entry }) {
      if (!bundle || !entry) return
      const chunkAt = (path: string) => Object.values(bundle).find((own) => own.type === 'chunk' && own.facadeModuleId?.endsWith(path)) ?? fail(path)
      const dataIn = (files: Iterable<string>): string[] => Object.keys(bundle).filter((name) => name.endsWith('.json') && [...files].some((file) => { const own = bundle[file]; return own?.type === 'chunk' && own.code.includes(name.replace(/^.*\//, '')) }))
      const home = closureOf(bundle, entry.fileName), metro = [...closureOf(bundle, chunkAt('/src/app/metro.ts').fileName)].filter((file) => !home.has(file))
      const styles = metro.flatMap((file) => { const own = bundle[file]; return own?.type === 'chunk' ? [...own.viteMetadata?.importedCss ?? []] : [] })
      const list = (name: string, files: readonly string[]) => ({ tag: 'meta', attrs: { name: `warm-${name}`, content: files.map((file) => `/${file}`).join(' ') }, injectTo: 'head' as const })
      return [
        ...dataIn([entry.fileName]).map((file) => ({ tag: 'link', attrs: { rel: 'preload', as: 'fetch', crossorigin: true, href: `/${file}` }, injectTo: 'head' as const })),
        list('metro', [...metro, ...styles, ...dataIn(metro)]),
        list('atlas', dataIn(closureOf(bundle, chunkAt('/src/app/city-load.ts').fileName))),
      ]
    } },
  }
}
const fail = (path: string): never => { throw new Error(`构建结果里没有 ${path}`) }

const CAB_COMMON = /\/src\/(?:app\/(?:metro-calls|city-input|city-guard)|ui\/(?:hud|pause|zoom)|world\/(?:zoom|city-frame))\.ts$/

export default defineConfig({
  plugins: [jsonPacks(), lightShaders(), warmList()],
  // 端口被占就报错，不悄悄换端口，免得测到别的服务
  server: { host: '127.0.0.1', port: 5183, strictPort: true },
  preview: { host: '127.0.0.1', port: 4183, strictPort: true },
  // 小文件默认会内联成 data: 地址，会被内容安全策略拦下
  // 构建清单写明哪些脚本点开才载入，tools/budget.ts 靠它分开计
  build: {
    assetsInlineLimit: 0, manifest: true,
    // 三站、全网、漫游都要用的操作界面合成一块，不然会碎成好几个小文件，名字还像是全网的
    rolldownOptions: { output: { codeSplitting: { includeDependenciesRecursively: false, groups: [{ name: 'cab-common', test: CAB_COMMON }] } } },
  },
})
