import { loadLine, loadVehicle, toLineData, toVehicleData, type LineData, type VehicleData } from '../line/load.ts'
import type { Line } from '../line/schema.ts'
import { loosen } from '../line/tight.ts'

/** file 是没读到或没通过校验的那个文件，供界面说明 */
export class PackageError extends Error {
  readonly file: string
  constructor(file: string, cause: unknown) {
    super(`${file}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause })
    this.name = 'PackageError'
    this.file = file
  }
}

export interface Packages {
  /** 完整线路包，画面要用里面的采样 */
  readonly linePackage: Line
  readonly line: LineData
  readonly vehicle: VehicleData
}

export async function loadPackages({ lineUrl, vehicleUrl }: { readonly lineUrl: string; readonly vehicleUrl: string }, fetchFile: (url: string) => Promise<Response>): Promise<Packages> {
  const read = async <T>(url: string, parse: (raw: unknown) => Promise<T>): Promise<T> => {
    try {
      const response = await fetchFile(url)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return await parse(loosen(await response.json()))
    } catch (error) {
      throw new PackageError(url, error)
    }
  }
  const [linePackage, vehiclePackage] = await Promise.all([read(lineUrl, loadLine), read(vehicleUrl, loadVehicle)])
  return { linePackage, line: toLineData(linePackage), vehicle: toVehicleData(vehiclePackage) }
}
