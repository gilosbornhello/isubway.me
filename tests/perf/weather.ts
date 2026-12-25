import { execFileSync } from 'node:child_process'
import os from 'node:os'

// 机况：量性能时机器上有没有别的重活。只读系统的总数，只记数字，不记程序名、不碰别的程序。
// 单独看用 weather.test.ts；性能专测每趟前后自动记，写在同一份报告里。

export interface Weather {
  readonly at: string
  readonly load1: number
  /** 整块显卡的占用，百分数，含自己。读不到是 null */
  readonly gpu: number | null
  /** 浏览器和本测试以外，占处理器超过半个核的程序有几个、合计多少（一个核是 100） */
  readonly busyOthers: number | null
  readonly othersCpu: number | null
}

const read = (command: string, args: readonly string[]): string | null => {
  try { return execFileSync(command, args, { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }) } catch { return null }
}
export const gpuOf = (report: string): number | null => {
  const found = /"Device Utilization %"=(\d+)/.exec(report)
  return found ? Number(found[1]) : null
}
const OURS = /chrome|^node$|^ps$|^ioreg$/i
export function othersOf(list: string): { readonly busyOthers: number; readonly othersCpu: number } {
  const cpus = list.split('\n').flatMap((row) => {
    const [, cpu, name] = /^\s*([\d.]+)\s+(.+?)\s*$/.exec(row) ?? []
    return cpu && name && !OURS.test(name) ? [Number(cpu)] : []
  })
  return { busyOthers: cpus.filter((cpu) => cpu >= 50).length, othersCpu: Math.round(cpus.reduce((sum, cpu) => sum + cpu, 0)) }
}

export function weatherNow(): Weather {
  const report = read('ioreg', ['-r', '-c', 'AGXAccelerator']), list = read('ps', ['-acxo', 'pcpu,comm'])
  return { at: new Date().toISOString(), load1: os.loadavg()[0] ?? NaN, gpu: report === null ? null : gpuOf(report), ...(list === null ? { busyOthers: null, othersCpu: null } : othersOf(list)) }
}

/** 自己什么都没跑时量：显卡占用的中位数超过两成，就是有别的程序在用 */
export const MOST_IDLE_GPU = 20
export interface Calm { readonly isCalm: boolean; readonly gpuMedian: number | null; readonly samples: readonly Weather[] }
export async function watchWeather(seconds: number): Promise<Calm> {
  const samples: Weather[] = []
  for (let i = 0; i < seconds; i++) {
    samples.push(weatherNow())
    await new Promise<void>((resolve) => { setTimeout(resolve, 1000) })
  }
  const known = samples.flatMap(({ gpu }) => gpu ?? []).sort((a, b) => a - b), gpuMedian = known[Math.floor(known.length / 2)] ?? null
  return { isCalm: gpuMedian !== null && gpuMedian <= MOST_IDLE_GPU, gpuMedian, samples }
}
export const tellWeather = ({ isCalm, gpuMedian, samples }: Calm): string => {
  const last = samples.at(-1)
  return `${isCalm ? '机器空着' : '有别的重活，结果受干扰'}：显卡占用中位 ${gpuMedian ?? '读不到'}%，别的程序 ${last?.busyOthers ?? '?'} 个占半核以上、合计 ${last?.othersCpu ?? '?'}%，负载 ${last?.load1.toFixed(1)}`
}