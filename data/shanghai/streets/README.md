# 沿线真实街道

轨道沿线的楼、路、路口、过街、信号灯、公交站、行道树、用地、水面和国铁股道，按 1 km 一格存，开到哪读到哪。画法在别处，这里只有数据。形状见 `src/line/street-tiles.ts`，读法见 `src/line/street-tiles-load.ts`。

## 来源和许可

整套数据按 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供，**© OpenStreetMap contributors**。原始包的网址、日期、字节数、SHA-256 和取法都在 `source.json`，原始包不入库。

| 来源 | 许可 | 用在哪里 |
|---|---|---|
| OpenStreetMap，Geofabrik 的上海、江苏提取包 | ODbL 1.0 | 除下面两行以外的全部 |
| Qian Shi 等，*A First High-quality Vector Data of Buildings in East Asian Countries*，[doi:10.5281/zenodo.8174931](https://doi.org/10.5281/zenodo.8174931)，经 Overture Maps Foundation 取得 | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | 只补 OpenStreetMap 没画楼的地方的外框。改动：化简、去掉压着路、轨道和水面的，用途和高度是本项目推的 |
| ESA WorldCover 2020，经 Overture Maps Foundation 取得。© ESA WorldCover project 2020 / Contains modified Copernicus Sentinel data (2020) processed by ESA WorldCover consortium | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | 只补没人画用地的地方的农田、树林和草地。改动：化简、去掉碎块，裸地、建成区和湿地不用 |

后两份能放进 ODbL 成品：两家自己登记的都是 CC BY 4.0，Overture 也把含它们的图层整体按 ODbL 发布。署名写在 `index.json` 的 `attribution`，来源页也会列出。

提取包本来就不带编辑者的名字和编号。电话和网址不收。留路名、公交站名和水面名；楼和地的名字只写车站、公园、学校、商场、博物馆、教堂、体育场这类公众场所的，其余单位不写名字。

## 文件

| 文件 | 内容 |
|---|---|
| `source.json` | 城市配置：线网包、取多远、原始包登记 |
| `index.json` | 目录：每格的字节数、哈希、覆盖标记。网页先读它 |
| `tiles/t<列>_<行>.bin` | 一格。坐标 0.25 m 取整，deflate 压缩 |
| `coverage.md` | 逐线覆盖率和空白区间，自动生成 |
| `rail.md` | 国铁股道的长度、数目，和由股道外扩的用地逐处位置，自动生成 |
| `cleanup.json` | 清理时动过的要素，只供核对 |

取的范围：地面和高架段两侧 400 m，地下段 300 m，车站周围 500 m。

**内环一带**（北纬 31.19 到 31.275、东经 121.41 到 121.53）整片取，站与站之间不再是示意楼。沿线以外新收的这部分，机器认的外框小于 60 m² 的不要。写在 `source.json` 的 `more`。

**大片空地**：离轨道 1400 m 以内的水面、公园、花园和广场也取，和水中的岛一起算作画全，不放示意楼；里面的楼不取，空着。大楼只要有一角在范围里就整栋收下。写在 `source.json` 的 `open`。

## 怎么重建

```sh
export OSM_CACHE=<放原始包的目录>          # 里面的相对路径见 source.json 的 file
node --import tsx tools/street-build.ts data/shanghai/streets/source.json
node --import tsx tools/station-sources.ts  # 改了 source.json 才要
npm run data:check                          # 设了 OSM_CACHE 会另外重建并逐字节比对
```

机器外框和影像地表用 `tools/street-overture.py` 取，参数记在 `source.json` 的 `query`。Overture 只保留最近两个月的版本，原始文件要自己存好。

**换一座城市**：照 `source.json` 写一份，放在 `data/<城市>/streets/`，指明线网包（格式同 `data/shanghai/network.json`）、提取包和范围，工具不用改。没有 CC BY 或 ODbL 相容的外框来源，`footprints` 和 `landCover` 就写空数组。没有提取包和线网包的城市可以几层都从 Overture 取，照 `data/shenzhen/streets/source.json` 写。网页那边在 `street-tiles-load.ts` 照 `SHANGHAI_STREETS` 加一个来源。

## 哪些是公开的，哪些是推的

- **外框**：没写 `outlineLevel` 的是人画的；写 `inferred` 的是机器从影像上认的，边角不准。
- **用地**：没写 `outlineLevel` 的是人画的；写 `inferred` 的是 2020 年的卫星影像分出来的，边界能差几十米，现在也可能已经盖了房子，一律叠在最下面。只补在原来不算有数据的小格附近，切成 250 m 见方。
- **铁路用地**：`outlineReason` 写 `tracks` 的没人画，是由股道外扩的，见下面「国铁」。
- **高度**：写了 `height` 的用它；只写层数的按每层 3.2 m 加 0.6 m；整栋没写、分段写了的取最高一段。这三种标 `public`。其余是推的，标 `inferred`。
- **推高度的办法**：附近 400 m 同一用途、写了高度的楼有三栋以上，取中位数；不够就看这座城的片区规则，写在各城 `source.json` 的 `heights`，每条都有依据；还没有的用下表。片区规则按每层 3.2 m 加 0.6 m 算。然后按楼的窄边收一收：塔楼和办公楼不超过窄边的 5 倍，其他不超过 2.2 倍，最低 3.5 m；占地超过 6000 m² 又不是商场的，不超过 24 m。这座城的片区：内环一带的里弄按三层推，内环以外的小房子两层；依据在 `source.json` 的 `heights`。

| 用途 | 层数 × 层高 m | 用途 | 层数 × 层高 m |
|---|---|---|---|
| house 独栋 | 2 × 3.2 | school 学校 | 4 × 3.8 |
| lane 里弄 | 3 × 3.2 | hospital 医院 | 6 × 3.9 |
| slab 板楼 | 6 × 2.9 | works 厂房 | 2 × 5 |
| tower 塔楼 | 18 × 3 | station 车站 | 2 × 6 |
| office 办公 | 8 × 3.9 | public 公共 | 3 × 4.2 |
| shop 店铺 | 2 × 4.2 | shed 棚 | 1 × 3.5 |
| mall 商场 | 5 × 5 | other 不明 | 4 × 3.3 |

- **用途**：标签写明的标 `public`。没写明的看落在哪块用地里，再看大小和长宽比：住宅区里窄边不到 7.5 m 或不到 130 m² 的是独栋，周围 60 m 内小楼密集的改算里弄；窄长的是板楼，方正而大的是塔楼。看不出来的写 `other`，不猜。
- **车道数**：没写的，先用同名同级同向的路上写得最多的数，再按等级取。**路宽**没写的按车道数乘车道宽加路边，伸进两边楼里的收窄，最多收到六成。
- **只有中线的河沟**：河 20 m、运河 12 m、小河 5 m、沟 2.5 m。

## 国铁

`rail` 一项，只有沿线有国铁的格子才有。取 OpenStreetMap 里 `railway=rail` 的股道、道岔、菱形交叉、车挡和站台，范围同街道。地铁和轻轨在那边是另外的标签，不收，也逐条核对过和地铁线网不重合；军用专线不收。

- 用途 `usage`、`role`，接触网 `power`，方向 `direction`，股道号 `ref`，桥、隧道、上下次序和线名都照原文，没写的是 `unknown`。没写 `service` 的股道按 OpenStreetMap 的约定就是正线。从站房底下穿过的不算隧道。
- 道岔 `level` 为 `inferred` 的，是有三股以上相接、却没标道岔的点。
- 站台没写给谁用的，10 m 内有国铁股道、又比地铁股道近，才算国铁的。同一座站台画了面又画了边线的，留面；只画了线的，宽度不知道。
- **由股道外扩的用地**：地面股道旁边没人画用地的，最外一股往外 8 m、股道之间不到 30 m 的空当填满，不到 200 m² 的不要，标 `inferred`，叠在人画的下面、影像分的上面。桥上和隧道里的不补。
- 压着国铁地面股道的机器外框去掉；没写高度的棚子当雨棚，抬到 9 m，推定。逐个的编号和理由在 `rail.md` 末尾和 `cleanup.json`（`national-rail-dropped`、`canopy-raised`）。

## 哪里算有数据

`covers()` 按 125 m 的小格回答。把小格里的空地和路面去掉，空地是公园、草地、树林、农田、水面、球场、广场、铁路、工地和机场里面：

1. 空地和路面占到七成，算有数据，没有楼也是对的；
2. 否则剩下的地方，楼占到 3% 算有。站房和棚子不算楼。没有机器外框可补的城市用 8%，因为那时楼稀多半是没画完；
3. 自己不够，但周围八格有五格够，算中间的空当。

机场的跑道和停机坪没有对应的用地种类，格子里不画，只用来判断那里本来没有楼。

答否的地方多半是既没人画用地，影像也看不出是农田或树林。那里也会有真的路和零星的楼，示意要让开它们。

## 清理

- 与地面、高架轨道中线不到 4.5 m 的楼：是站房的留下，标 `station`；其他沿轨道裁开，剩下不到 25 m² 的去掉。
- 两栋重叠过半的，留大的；小的更高，当作裙房上的塔楼，都留。
- 外圈自交的，凸包与原面积相近就用凸包，否则去掉。带天井的楼切成几块不带洞的，所以同一栋可能是几个紧挨着的楼。
- 路在共用的点断开，一样的两段接回去。双向分开的大路口合成一个，信号灯和过街数在合并后统计。

## 已知的不足

- 少数路穿过楼：机场和虹桥枢纽的出发层高架、车库通道、过街楼。原始数据如此，没有改。
- 两套外框的边角精度不同，挨在一起时可能差一两米。
- 行道树、信号灯和过街在 OpenStreetMap 里标得很少，缺的不代表现场没有。
