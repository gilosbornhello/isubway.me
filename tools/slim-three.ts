import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Plugin } from 'vite'
import { prune, tighten, type Off } from './slim-glsl.ts'
import { slimMethods, type Source } from './slim-methods.ts'
import { cutCore, cutParts } from './slim-parts.ts'

// 三维库里的着色器有一大半我们从来不用：清漆、绒面、骨骼、点光源……构建时去掉，源码和开发时都用原样的库。
// 没人叫得到的方法也去掉，见 slim-methods.ts。那是每次构建照源码现查的，源码里用到哪个就留哪个，不用另列清单。
// 去掉的东西以后有人用到，开发时一切正常，正式构建才坏，所以三道拦：
// 源码里出现下面 UNUSED 里的名字，构建失败；三维库换了版本，构建失败；tests/e2e/slim.test.ts 逐像素比瘦和不瘦。

/** 只认这一版。换版本要重新核对下面的清单，再改这里 */
export const THREE_VERSION = '0.187.0'

/** 去掉的开关，按用途分组；names 是源码里会用到它们的名字，出现一个就不许构建 */
export const UNUSED: readonly { readonly what: string; readonly defines: string; readonly names: string; readonly shaders?: string }[] = [
  { what: '物理材质的各种涂层', names: 'MeshPhysicalMaterial clearcoat clearcoatMap clearcoatRoughness sheenColor iridescence transmission thicknessMap dispersion retroreflection diffuseRoughness specularIntensity specularColorMap anisotropyMap', defines: 'PHYSICAL USE_CLEARCOAT USE_CLEARCOATMAP USE_CLEARCOAT_NORMALMAP USE_CLEARCOAT_ROUGHNESSMAP USE_SHEEN USE_SHEEN_COLORMAP USE_SHEEN_ROUGHNESSMAP USE_ANISOTROPY USE_ANISOTROPYMAP USE_IRIDESCENCE USE_IRIDESCENCEMAP USE_IRIDESCENCE_THICKNESSMAP USE_RETROREFLECTION USE_DIFFUSE_ROUGHNESS USE_DIFFUSE_ROUGHNESSMAP USE_SPECULAR_COLORMAP USE_SPECULAR_INTENSITYMAP USE_TRANSMISSION USE_TRANSMISSIONMAP USE_THICKNESSMAP USE_DISPERSION' },
  { what: '别的几种材质', names: 'MeshLambertMaterial MeshPhongMaterial MeshToonMaterial MeshMatcapMaterial MeshNormalMaterial MeshDistanceMaterial PointsMaterial LineDashedMaterial SpriteMaterial ShadowMaterial', defines: 'PHONG LAMBERT USE_MATCAP USE_GRADIENTMAP USE_SPECULARMAP USE_POINTS_UV USE_SIZEATTENUATION', shaders: 'lambert phong toon matcap points dashed normal sprite shadow distance' },
  { what: '拿贴图当天空', names: 'CubeTexture CubeTextureLoader WebGLCubeRenderTarget CubeRefractionMapping EquirectangularRefractionMapping refractionRatio backgroundBlurriness', defines: 'ENVMAP_TYPE_CUBE ENVMAP_MODE_REFRACTION', shaders: 'background backgroundCube cube equirect' },
  { what: '骨骼、形变、成批的物体', names: 'SkinnedMesh SkeletonHelper BatchedMesh morphAttributes morphTargetInfluences setMorphAt morphTexture', defines: 'USE_BATCHING USE_BATCHING_COLOR USE_SKINNING USE_INSTANCING_MORPH USE_MORPHTARGETS USE_MORPHNORMALS USE_MORPHCOLORS USE_MORPHTARGETS_TEXTURE' },
  { what: '凹凸、位移、烘焙和环境遮蔽贴图', names: 'bumpMap displacementMap lightMap aoMap specularMap ObjectSpaceNormalMap computeTangents', defines: 'USE_BUMPMAP USE_DISPLACEMENTMAP USE_LIGHTMAP USE_AOMAP USE_TANGENT USE_PACKED_NORMALMAP USE_NORMALMAP_OBJECTSPACE' },
  { what: '别的雾、阴影、深度和透明的算法', names: 'FogExp2 VSMShadowMap BasicShadowMap reversedDepthBuffer logarithmicDepthBuffer alphaHash alphaToCoverage VideoTexture', defines: 'FOG_EXP2 SHADOWMAP_TYPE_VSM SHADOWMAP_TYPE_BASIC USE_REVERSED_DEPTH_BUFFER USE_LOGARITHMIC_DEPTH_BUFFER USE_ALPHAHASH ALPHA_TO_COVERAGE DECODE_VIDEO_TEXTURE DECODE_VIDEO_TEXTURE_EMISSIVE' },
  { what: '眼镜设备、成组的统一变量、浮点画布、压缩贴图、全景图反射，见 slim-parts.ts', defines: '', names: 'WebXRManager VRButton XRButton getSession setSession uniformsGroups UniformsGroup outputBufferType setEffects CompressedTexture CompressedArrayTexture CompressedCubeTexture DDSLoader KTX2Loader EquirectangularReflectionMapping CubeReflectionMapping fromEquirectangular fromCubemap CubeCamera Data3DTexture DataArrayTexture WebGL3DRenderTarget WebGLArrayRenderTarget copyTextureToTexture' },
  { what: '点光源、面光源、光照探头', names: 'PointLight RectAreaLight SunLight LightProbe LightProbeGrid', defines: 'USE_LIGHT_PROBES' },
]
const words = (key: 'defines' | 'names' | 'shaders'): string[] => UNUSED.flatMap((own) => (own[key] ?? '').split(' ').filter(Boolean))
/** 灯的数目一直是 0 的几种。平行光有，但不投影 */
const COUNTS = ['NUM_SUN_LIGHTS', 'NUM_SUN_LIGHT_SHADOWS', 'NUM_POINT_LIGHTS', 'NUM_POINT_LIGHT_SHADOWS', 'NUM_DIR_LIGHT_SHADOWS', 'NUM_RECT_AREA_LIGHTS', 'NUM_LIGHT_PROBE_GRIDS', 'NUM_SPOT_LIGHT_MAPS'] as const
export const OFF: Off = { defines: new Set(words('defines')), counts: new Set(COUNTS) }

/** 源码里不该有的名字，和它们在哪。只看程序，不看整行的注释 */
export function usedNames(files: Iterable<readonly [name: string, code: string]>): string[] {
  const own = new RegExp(`(?<![\\w$-])(?:${[...words('names'), ...words('defines')].join('|')})(?![\\w$-])`, 'g'), out: string[] = []
  for (const [name, code] of files) for (const [i, line] of code.split('\n').entries()) if (!/^\s*(?:\/\/|\/?\*)/.test(line)) for (const [word] of line.matchAll(own)) out.push(`${name}:${i + 1} ${word}`)
  return out
}
const LONG_TEXT = /^((?:var|const) ([\w$]+) = )("(?:[^"\\]|\\.)*");/gm
const INCLUDE = /#include <(\w+)>/g
const must = <T>(found: T | null | undefined, what: string): T => { if (found === null || found === undefined) throw new Error(`三维库里没找到${what}，瘦身的办法要重新核对`); return found }

/** 整份 three.module.js：去掉没用的材质和只有它们用的段，再把留下的着色器压紧。ours 是我们自己的着色器里引入的段 */
export function slimThree(code: string, ours: Iterable<string>): string {
  let out = code
  for (const name of words('shaders')) {
    const own = must(new RegExp(`^\\t${name}: \\{\\n[\\s\\S]*?\\n\\t\\},?\\n`, 'm').exec(out), `材质 ${name}`)
    out = out.replace(own[0], '')
  }
  const table = must(/^const ShaderChunk = \{[\s\S]*?^\};/m.exec(out), '着色器的目录')[0]
  const texts = new Map([...out.matchAll(LONG_TEXT)].map(([, , name = '', text = '""']) => [name, JSON.parse(text) as string])), nameOf = new Map([...table.matchAll(/^\t(\w+): ([\w$]+)/gm)].map(([, key = '', name = '']) => [key, name]))
  const kept = new Set<string>(), keep = (key: string): void => {
    if (kept.has(key)) return
    kept.add(key)
    for (const [, next = ''] of must(texts.get(must(nameOf.get(key), `段 ${key}`)), `段 ${key} 的文字`).matchAll(INCLUDE)) if (nameOf.has(next)) keep(next)
  }
  for (const [, key = ''] of out.replace(table, '').matchAll(/ShaderChunk(?:\.|\[ ')(\w+)/g)) keep(key)
  // 库里别处直接写着的着色器，和我们自己的
  for (const text of [out.replace(LONG_TEXT, ''), ...[...ours].map((key) => `#include <${key}>`)]) for (const [, key = ''] of text.matchAll(INCLUDE)) if (nameOf.has(key)) keep(key)
  out = out.replace(table, table.replace(/^\t(\w+): [\w$]+,?\n/gm, (line, key: string) => (kept.has(key) ? line : '')))
  return out.replace(LONG_TEXT, (own, head: string, _name, text: string) => { const glsl = JSON.parse(text) as string; return /[\n#;]/.test(glsl) ? `${head}${JSON.stringify(tighten(prune(glsl, OFF)))};` : own })
}

const filesIn = (folder: string): (readonly [string, string])[] => readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts')).map((name) => [name, readFileSync(join(folder, name), 'utf8')] as const)
const ADDON = /from 'three\/addons\/([\w/.-]+)'/g
const LIBRARY = ['three.module.js', 'three.core.js'] as const
/** 我们的源码和用到的附件只看，三维库的两份才动。folder 是三维库放程序的目录 */
function sourcesFor(files: readonly (readonly [string, string])[], folder: string): Source[] {
  const addons = [...new Set(files.flatMap(([, code]) => [...code.matchAll(ADDON)].map(([, name = '']) => name)))]
  const own = [...files.map(([name, code]) => ({ name, code, isLibrary: false })), ...addons.map((name) => ({ name, code: readFileSync(join(folder, '../examples/jsm', name), 'utf8'), isLibrary: false }))]
  // 附件再引别的附件，那一份里叫的方法就漏看了
  const deeper = own.slice(files.length).find(({ code }) => /from '\.{1,2}\//.test(code))
  if (deeper) throw new Error(`三维库的附件 ${deeper.name} 还引了别的附件，瘦身没有看那一份`)
  return [...own, ...LIBRARY.map((name) => ({ name, code: (name === 'three.module.js' ? cutParts : cutCore)(readFileSync(join(folder, name), 'utf8')), isLibrary: true }))]
}

/** 只在正式构建时用。src 是源码目录 */
export function slimThreePlugin(src: string): Plugin {
  let files: ReturnType<typeof filesIn> = [], ours = new Set<string>(), isDone = false, slim: ReadonlyMap<string, string> | null = null
  return {
    name: 'itrain-slim-three', apply: 'build', enforce: 'pre',
    buildStart() {
      files = filesIn(src)
      const used = usedNames(files)
      if (used.length > 0) this.error(`用到了瘦身时去掉的三维功能：${used.slice(0, 8).join('，')}。要用就先从 tools/slim-three.ts 的 UNUSED 里拿掉`)
      ours = new Set(files.flatMap(([, code]) => [...code.matchAll(INCLUDE)].map(([, key = '']) => key)))
      isDone = false
      slim = null
    },
    transform(_code, id) {
      const file = id.split('?')[0] ?? ''
      const name = /\/three\/build\/(three\.(?:module|core)\.js)$/.exec(file)?.[1]
      if (name === undefined) return null
      const about = join(dirname(file), '../package.json'), version = existsSync(about) ? (JSON.parse(readFileSync(about, 'utf8')) as { version?: string }).version : undefined
      if (version !== THREE_VERSION) this.error(`三维库是 ${version ?? '不知道哪一版'}，瘦身的清单只核对过 ${THREE_VERSION}。核对 tools/slim-three.ts 再改版本`)
      if (!slim) {
        const own = slimMethods(sourcesFor(files, dirname(file)))
        if (own.odd.length > 0) this.error(`三维库里有算出名字来叫的方法，查不出叫的是哪个：${own.odd.slice(0, 5).join('，')}`)
        slim = own.files
      }
      const own = must(slim.get(name), name)
      if (name === 'three.core.js') return { code: own, map: null }
      isDone = true
      return { code: slimThree(own, ours), map: null }
    },
    generateBundle(_options, bundle) { if (!isDone && Object.values(bundle).some((own) => own.type === 'chunk' && /\/three\//.test(Object.keys(own.modules).join()))) this.error('三维库没有经过瘦身') },
  }
}
