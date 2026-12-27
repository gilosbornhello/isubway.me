/** 键按字典序、无空白的 JSON，这样排版和字段顺序不影响哈希 */
export function canonicalJson(node: unknown): string {
  if (Array.isArray(node)) return `[${node.map(canonicalJson).join(',')}]`
  if (node === null || typeof node !== 'object') return JSON.stringify(node) ?? 'null'
  const entries = Object.entries(node).sort(([a], [b]) => (a < b ? -1 : 1))
  return `{${entries.map(([key, value]) => `${JSON.stringify(key)}:${canonicalJson(value)}`).join(',')}}`
}

export const sha256 = async (bytes: BufferSource): Promise<string> => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((byte) => byte.toString(16).padStart(2, '0')).join('')

/** 去掉顶层 hash 后求 SHA-256。用 Web Crypto，浏览器和 Node 是同一份代码 */
export async function contentHash(data: object): Promise<string> {
  const content = Object.fromEntries(Object.entries(data).filter(([key]) => key !== 'hash'))
  return sha256(new TextEncoder().encode(canonicalJson(content)))
}
