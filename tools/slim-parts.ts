// 三维库里整块没用上、打包工具又看不出来的几样：眼镜设备、成组的统一变量、形变、浮点画布、压缩贴图格式、从全景图和天空盒算反射。
// 构建时把通向它们的那几句改掉，剩下的由打包工具去掉。每一处都要正好找到一次，不然就报错，不会悄悄改错。
// 我们的源码一旦用到，tools/slim-three.ts 的 UNUSED 会让构建失败。

/** 从 from 到 to（含两头）换成 text */
interface Part { readonly from: string; readonly to?: string; readonly text?: string }

/** 眼镜设备：没有接口打开它，正在戴着这个条件永远是假 */
const HEADSET: readonly Part[] = [
  { from: 'const xr = new WebXRManager( _this, _gl );' },
  { from: 'this.xr = xr;', text: 'this.xr = { enabled: false };' }, // 拍反射的那台相机会先关上它、拍完再开
  { from: 'if ( xr.isPresenting ) {', text: 'if ( false ) {' },
  { from: 'xr.dispose();' },
  { from: `xr.removeEventListener( 'sessionstart', onXRSessionStart );` },
  { from: `xr.removeEventListener( 'sessionend', onXRSessionEnd );` },
  { from: 'xr.setAnimationLoop( callback );' },
  { from: `xr.addEventListener( 'sessionstart', onXRSessionStart );` },
  { from: `xr.addEventListener( 'sessionend', onXRSessionEnd );` },
  { from: 'if ( xr.enabled === true && xr.isPresenting === true && (', to: 'camera = xr.getCamera(); // use XR camera for rendering\n\n\t\t\t}' },
  { from: 'const isXRPresenting = xr.enabled === true && xr.isPresenting === true;', text: 'const isXRPresenting = false;' },
  { from: 'if ( xr.enabled === true && xr.isPresenting === true ) {', to: 'projectObject( depthSensingMesh, camera, - Infinity, _this.sortObjects );\n\n\t\t\t\t}\n\n\t\t\t}' },
  { from: '_renderBackground = xr.enabled === false || xr.isPresenting === false || xr.hasDepthSensing() === false;', text: '_renderBackground = true;' },
  { from: 'const environmentBlendMode = renderer.xr.getEnvironmentBlendMode();', text: 'const environmentBlendMode = undefined;' },
]
/** 画到浮点画布再转：只在开三维库时另给格式才有 */
const FLOAT_CANVAS: readonly Part[] = [
  { from: 'output = new WebGLOutput( _outputBufferType,', to: ');' },
  { from: 'let output = null;', text: 'const output = null;' },
]
const GROUPS: readonly Part[] = [
  { from: 'uniformsGroups = new WebGLUniformsGroups(', to: ');' },
  { from: 'uniformsGroups.dispose();' },
  { from: 'if ( material.uniformsGroups !== undefined ) {', text: 'if ( false ) {' },
]
const MORPHS: readonly Part[] = [
  { from: 'morphtargets = new WebGLMorphtargets(', to: ');' },
  { from: 'morphtargets.update( object, geometry, program );' },
]
/** 贴图都是画出来的，没有压缩过的 */
const PACKED: readonly Part[] = [{ from: '// S3TC\n', to: '// RGTC\n' }, { from: 'if ( p === RED_RGTC1_Format ||', to: 'return null;\n\n\t\t\t}\n\n\t\t}' }]
/** 反射都是当场搭个小场景拍的，不从全景图或天空盒来 */
const PANORAMA: readonly Part[] = [
  { from: 'return getCube( texture );', text: 'return texture;' },
  { from: 'return getPMREM( texture );', text: 'return texture;' },
]
/** 一格一格摞起来的贴图也没有。上传它们的几支都由这两个记号挡着 */
const STACKED = /\b\w+\.is(?:Data3D|DataArray)Texture\b/g
/** 天空盒的贴图只有显卡自己画出来的，不用从图片传上去 */
const SKY_BOX: readonly Part[] = [{ from: 'uploadCubeTexture( textureProperties, texture, slot );' }]
/** 颜色都写成 #rrggbb 或数，不写英文名。写了会在控制台报不认识，用例拦得住 */
const COLOR_NAMES: readonly Part[] = [{ from: 'const hex = _colorKeywords[ style.toLowerCase() ];', text: 'const hex = undefined;' }, { from: 'Color.NAMES = _colorKeywords;' }]

export const cutCore = (code: string): string => cut(code, COLOR_NAMES)
/** three.module.js 的原文，去掉这几样 */
export const cutParts = (code: string): string => cut(code, [...HEADSET, ...FLOAT_CANVAS, ...GROUPS, ...MORPHS, ...PACKED, ...PANORAMA, ...SKY_BOX]).replace(STACKED, 'false')
function cut(code: string, parts: readonly Part[]): string {
  let out = code
  for (const { from, to, text = '' } of parts) {
    if (out.split(from).length !== 2) throw new Error(`三维库里该正好有一处「${from}」，瘦身的办法要重新核对`)
    const at = out.indexOf(from), end = to === undefined ? at + from.length : out.indexOf(to, at) + to.length
    if (end < at + from.length) throw new Error(`三维库里没找到「${to ?? ''}」，瘦身的办法要重新核对`)
    out = out.slice(0, at) + text + out.slice(end)
  }
  return out
}
