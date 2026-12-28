# 发布到 isubway.me

静态网站，只要一台装了 nginx 的机器。没有后台程序，没有数据库。

## 服务器上的目录

```
/srv/isubway.me/
  acme/                  证书验证文件
  releases/rel-<哈希>/   每次发布一份：site/ 是网页，br/ 是同名的 brotli，SHA256SUMS 用来核对
  current  → releases/rel-…   现在对外的
  previous → releases/rel-…   上一版
```

网站根目录是 `current/site`。浏览器写明要 brotli 时先看 `current/br`，没有再回到 `site/`；nginx 不用装 brotli 模块。`previous` 有两个用处：旧网页还开着的人，点开没载入过的部分时，从这里拿文件；要退回时换回来。

## 第一次

1. 建好上面的 `acme/` 和 `releases/`。
2. 先用 `nginx/isubway.me.http.conf`（只有 80），按下一节发一版。
3. 证书申请工具的网页目录填 `/srv/isubway.me/acme`，域名写 `isubway.me` 和 `www.isubway.me`。
4. 证书拿到后，在 `/etc/nginx/snippets/isubway.me.tls.conf` 写这几行，证书位置按实际填：

   ```nginx
   ssl_certificate     <证书链文件>;
   ssl_certificate_key <私钥文件>;
   ssl_protocols TLSv1.2 TLSv1.3;
   ssl_session_cache shared:isubway:10m;
   ssl_session_timeout 1d;
   ssl_session_tickets off;
   ```

5. 换成 `nginx/isubway.me.conf`，两份不要同时启用。`nginx -t` 通过再重新载入。

证书续期后要让 nginx 重新载入一次。

## 发一版

在自己电脑上：

```sh
npm ci && npm run check && npm test && npm run data:check
npm run build
node deploy/package.mjs        # 最后一行是发布目录，例如 dist-release/rel-0123456789ab
rsync -a dist-release/rel-<哈希> <服务器>:/srv/isubway.me/releases/
```

在服务器上：

```sh
cd /srv/isubway.me
NEW=releases/rel-<哈希>
(cd "$NEW" && sha256sum -c --quiet SHA256SUMS) || exit 1   # 不对就停，不要切换
OLD=$(readlink current || true)
[ "$OLD" = "$NEW" ] && exit 0                              # 已经是这一版，再切会丢掉上一版
[ -n "$OLD" ] && ln -sfn "$OLD" previous
ln -s "$NEW" current.new && mv -T current.new current      # 一步换好，中间不会断
```

把这几行存成脚本再运行，直接粘贴的话 `exit` 会关掉终端。不用重新载入 nginx。确认没问题以后，`releases/` 里除 `current` 和 `previous` 指着的，都可以删。

## 退回上一版

```sh
cd /srv/isubway.me
NOW=$(readlink current); BACK=$(readlink previous)
ln -s "$BACK" current.new && mv -T current.new current
ln -sfn "$NOW" previous
```

再做一次就又换回来。

## 改了站点配置，先试再换

发错压缩方式会让整站打不开，所以先单独跑一份只听本机的，不碰线上：

```sh
node deploy/trial.mjs /srv/isubway.me 18099 /tmp/isubway-trial   # 照 isubway.me.conf 改出一份
nginx -t -p /tmp/isubway-trial -c /tmp/isubway-trial/nginx.conf && nginx -p /tmp/isubway-trial -c /tmp/isubway-trial/nginx.conf
node deploy/check-site.mjs http://127.0.0.1:18099 /srv/isubway.me  # 八种写法各要一遍，全对才以 0 结束
nginx -s quit -p /tmp/isubway-trial -c /tmp/isubway-trial/nginx.conf
```

试的时候 `current` 最好指着有 `br/` 的那一版，`previous` 指着线上那一版。服务器上没有 Node，就把发布目录和这份 nginx.conf 拿到有的机器上试。

## 发完看一眼

```sh
node deploy/check-site.mjs https://isubway.me dist-release/rel-<哈希>
```

或者挑几个看：

```sh
curl -sI https://isubway.me/                          # 200，Cache-Control: no-cache，有 ETag 和安全头
curl -sI -H 'Accept-Encoding: gzip' https://isubway.me/assets/<任一脚本>   # immutable，Content-Encoding: gzip
curl -sI -H 'Accept-Encoding: gzip, br' https://isubway.me/assets/<任一脚本>   # 同上，Content-Encoding: br
curl -sI https://isubway.me/assets/none-00000000.js   # 404，no-store
```

再用浏览器打开首页，点一条线进驾驶室。

## 缓存怎么定

- `assets/` 里的文件名都带内容哈希，内容变了名字就变，让浏览器存一年。`package.mjs` 见到没带哈希的会停下。
- `index.html` 每次都向服务器核对，发了新版刷新就能看到。
- `LICENSES.txt` 是打包时放进去的许可说明，存一小时。
- 上上版以前的旧网页，要的文件已经没有了，页面会提示刷新。

访问日志是关的，不记访问者。
