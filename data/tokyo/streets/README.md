# 东京沿线真实街道

还没进游戏，等城市框架。格式、清理办法、推定规则和 `covers()` 的标准同上海，见 `data/shanghai/streets/README.md`。这里只写这座城自己的。

## 来源和许可

整套数据按 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供。网址、字节数、SHA-256 和取法在 `source.json`，原始文件不入库。

| 用在哪里 | 来源 | 许可 | 署名 |
|---|---|---|---|
| 楼、路、用地、水面、街具，JR 和私铁的股道、道岔、站台 | OpenStreetMap，Geofabrik 关东提取包 kanto-261224，内容截至 2026-12-24，2026-12-25 取得 | ODbL 1.0 | © OpenStreetMap contributors |
| 部分楼房外框，先补 | [Qian Shi 等](https://doi.org/10.5281/zenodo.8174931)，经 Overture 2026-12-16.0 版 | CC BY 4.0 | Qian Shi 等，经 Overture Maps Foundation |
| 部分楼房外框，前两家都没有的地方再补 | [Microsoft](https://github.com/microsoft/GlobalMLBuildingFootprints)，经 Overture 2026-12-16.0 版 | ODbL 1.0 | Microsoft，经 Overture Maps Foundation |
| 部分农田、树林、草地 | [ESA WorldCover 2020](https://esa-worldcover.org/)，经 Overture 2026-12-16.0 版 | CC BY 4.0 | © ESA WorldCover project 2020 / Contains modified Copernicus Sentinel data (2020) processed by ESA WorldCover consortium |

提取包和 `data/tokyo/network.json` 用的是同一个文件，没有为街道再下载。没有从 Overture 取道路和楼，因为它不带股道的经营者和道岔，分不出 JR 和私铁。

## 取的范围

地面和高架段两侧 400 m，地上站周围 500 m，地下站周围 300 m。地下区间不取，所以各站之间是断开的。范围照 `network.json` 算，原点和一度多少米也用它写的。

构建时会拿提取包里的轨道去比线网的中线，对不上就停；差多少写在 `coverage.md`。

## 和上海不一样的地方

- **靠左行驶**：`pack.json` 的 `roadSide` 写了 `left`。这里的路只存中线、车道数和单行方向，单行照地图写的方向走，双向的不分左右。画车和标线的程序要读 `roadSide`，现在的画法按靠右算，**接东京之前要改**。
- **名字用日文原文**，和路牌一致，不挑中文译名。楼和地的名字只写车站、公园、学校、商场、博物馆、教堂、体育场这类公众场所的，其余单位不写名字。
- **车道和路宽**：没写的按 `source.json` 的 `roads` 推，都标推定。车道数取沿线写明了的里面最多的那个。车道宽取日本[《道路構造令》](https://laws.e-gov.go.jp/law/345CO0000000320)第五条的 3.25 m 和 3 m，哪级路用哪个是推的。住宅区小路合 4 m，和写明了路宽的中位数相同。
- **小楼**：东京没有里弄，密集的小楼当独栋；没写用途的，25 m² 以下才当棚子，上海是 45 m²。

## JR 和私铁

`rail` 里的股道有一项 `owner`：`national` 是 JR 各公司，`private` 是私铁和第三部门的铁路，照地图写的经营者分。没写经营者的，照同名的股道；还认不出的，照画，没有这一项。各有多少公里见 `rail.md`。

归属只作资料和文字说明用，不带任何经营者的标志、车身颜色或线路符号。直通运转的地方，地铁自己的股道有的在地图上也标作 `railway=rail`，按编号去掉了，不重复。单轨、有轨电车和新交通系统没有收，地铁的车辆段也没有收。

## 楼高

211561 栋里，51389 栋（24%）写明了高度或层数，标 `public`。其余 76% 是推的，标 `inferred`：附近 400 m 同一用途、写了高度的楼有三栋以上，取中位数；不够就按用途取固定的层数乘层高；再按楼的窄边收一收。层数和层高的表在上海那份说明里，没有为东京另改。

国土交通省的 PLATEAU 三维城市模型有逐栋的高度，许可也允许，这次没有用，理由和以后怎么用写在 `coverage.md`。

**大片空地**：离轨道 1400 m 以内的水面、公园、花园和广场也取，和水中的岛一起算作画全，不放示意楼；里面的楼不取，空着。剧院、会堂一类大楼，只要有一角在范围里就整栋收下。写在 `source.json` 的 `open`。

## 缺什么

- **车道数**：车行路里有 821 km 是写明的，2099 km 是推的。
- **楼的用途**：多数只写了“是楼”，用途靠推。
- **海面**：河和运河都有。地图上海只画了一条岸线，没有画成面，所以范围里碰到海的地方没有水面，只有新木场旁边一小段。
- **信号灯、过街、行道树、公交站**标得不全，缺的不代表现场没有。
- 覆盖率和空白见 `coverage.md`。
