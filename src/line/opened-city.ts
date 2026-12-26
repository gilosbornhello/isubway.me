import type { CityEntry, CityManifest } from './city-entry.ts'

// 现在开的城的入口和清单。首页和来源页只要这一点，不必为它下载读资料、核对资料的程序。

export interface OpenedCity { readonly entry: CityEntry; readonly manifest: CityManifest }

let opened: OpenedCity | null = null
/** 现在开的城，上海是 null */
export const openedCity = (): OpenedCity | null => opened
/** 只由 city-entry.ts 在资料核对过以后写一次 */
export function setOpenedCity(own: OpenedCity): void { opened = own }

/** 上海以外的城给界面显示的署名、许可和下载入口 */
export function openedCredit({ entry, manifest: { attribution, license, licenseUrl, dataUrl, credits = [], version, extract, files } }: OpenedCity) {
  return { attribution, license, licenseUrl, copyrightUrl: dataUrl, more: credits.map((own) => ({ attribution: own.attribution, copyrightUrl: own.dataUrl, scope: own.scope, license: own.license, licenseUrl: own.licenseUrl })), osmBase: extract.dataUntil, version, files: files.flatMap(({ name, bytes }) => (name === 'network' ? [{ name, bytes, url: entry.network }] : [])) }
}
