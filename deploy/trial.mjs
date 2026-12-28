// 上线前先试站点配置：照 isubway.me.conf 原文改出一份能单独跑的，只听本机、用自己的端口，不碰线上那个 nginx。
// 用法：node deploy/trial.mjs <网站目录，里面有 current、previous> <端口> <放临时文件的空目录>
//   nginx -t -c <临时目录>/nginx.conf && nginx -c <临时目录>/nginx.conf      试完 nginx -s quit -c <临时目录>/nginx.conf
//   node deploy/check-site.mjs http://127.0.0.1:<端口> <网站目录>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [web = '', port = '', temp = ''] = process.argv.slice(2)
if (!/^\d+$/.test(port) || web === '' || temp === '') throw new Error('用法：node deploy/trial.mjs <网站目录> <端口> <临时目录>')
const from = resolve(web), to = resolve(temp), source = readFileSync(new URL('nginx/isubway.me.conf', import.meta.url), 'utf8')

const starts = [...source.matchAll(/^server \{$/gm)].map(({ index }) => index), maps = source.slice(0, starts[0])
const server = starts.map((at, i) => source.slice(at, starts[i + 1])).find((own) => /server_name isubway\.me;/.test(own) && /443/.test(own))
if (!server) throw new Error('isubway.me.conf 里没找到主站那一段')
/** 每一处都要正好改到，改不到就是配置变了，这里要跟着改 */
function swap(text, old, next, times) {
  const parts = text.split(old)
  if (parts.length - 1 !== times) throw new Error(`「${old}」该有 ${times} 处，实际 ${parts.length - 1} 处`)
  return parts.join(next)
}
let own = swap(server, 'listen 443 ssl http2;', `listen 127.0.0.1:${port};`, 1)
own = swap(own, '    include /etc/nginx/snippets/isubway.me.tls.conf;\n', '', 1)
own = swap(own, '/var/log/nginx/isubway.me.error.log crit', `${to}/error.log warn`, 1)
own = own.replaceAll('/srv/isubway.me', from)
mkdirSync(join(to, 'temp'), { recursive: true })
writeFileSync(join(to, 'nginx.conf'), `# 由 deploy/trial.mjs 从 isubway.me.conf 改出来，只为试
worker_processes 1;
pid ${to}/nginx.pid;
error_log ${to}/error.log warn;
events { worker_connections 64; }
http {
    # 和 Ubuntu 自带的 nginx.conf 一样开着，好试出会不会重复压缩
    gzip on;
${['client_body', 'proxy', 'fastcgi', 'uwsgi', 'scgi'].map((name) => `    ${name}_temp_path ${to}/temp/${name};`).join('\n')}
${maps.replaceAll('/srv/isubway\\.me', from.replace(/[.\\+*?()[\]{}^$|]/g, '\\$&'))}
${own}}
`)
console.log(join(to, 'nginx.conf'))
