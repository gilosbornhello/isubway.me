# data/ 的许可

仓库根目录的 MIT 许可只管代码，不管 `data/`。

## 一、由 OpenStreetMap 改编，按 ODbL 1.0

**© OpenStreetMap contributors**

线路走向、站位、江河、道路、公园、建筑外框和地标位置取自 [OpenStreetMap](https://www.openstreetmap.org/copyright)，经过筛选、投影、化简和拼接。这些文件是它的派生数据库，按 [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供：

| 文件 | 内容 |
|---|---|
| `sources/osm-line1-northbound.json` | 1 号线轨道快照 |
| `lines/cn-shanghai-1/alignment.seed.json`、`line.json` | 三站线路的走向和采样 |
| `shanghai/network.json` | 线网、站位、交路 |
| `shanghai/city.json` | 江河、海岸、快速路、高架、公园、地标 |
| `shanghai/corridor.json` | 三站沿线的道路、公园、水面、建筑外框 |
| `shanghai/city-sights.json` | 地标和街区的位置、外框 |
| `shanghai/manifest.json` | 上面几个包的版本和哈希 |
| `shanghai/source/` 下除 `supplements/heights.json` 外的全部 JSON | 原始快照里留下的部分 |

**你要用这些文件或由它们画出来的东西时：**

1. 在看得到的地方写「© OpenStreetMap contributors」，链接到 <https://www.openstreetmap.org/copyright>。
2. 说明数据按 ODbL 1.0 提供，链接到 <https://opendatacommons.org/licenses/odbl/1-0/>。
3. 改了数据再公开使用的，改过的数据库也要按 ODbL 1.0 提供。

## 二、从公开页面整理的事实

开门侧、站台形式、车辆指标、供电方式、开通日期这类资料，是从公开页面查来的单条事实，加上本项目自己的推定。每个文件的 `sources` 写了标题、网址和查阅日期。原页面的文字、图片和其他权利归原作者，这里不转授。

- `vehicles/`
- `stations/research.json`
- `shanghai/research/`
- `shanghai/source/supplements/heights.json`
- `shanghai/metro-cabs.json`、`metro-doors.json`、`metro-forms.json`、`metro-power.json`、`minpu-bridge.json`

## 三、本项目整理的混合资料，按 ODbL 1.0

下面这些混了前两类内容，或由第一类算出来。为了不让人猜，统一按 ODbL 1.0 提供，署名和使用方法同第一节。其中来自公开页面的单条事实，出处见各文件，原页面的权利仍归原作者。

| 文件 | 内容从哪来 |
|---|---|
| `shanghai/metro-limits.json` | 弯道限速由线网包的轨道走向算出，另用了公开的设计半径 |
| `shanghai/metro-rides.json` | 选段和标题是本项目定的，站名、里程取自线网包 |
| `shanghai/street-scenes.json` | 画法是本项目定的，分段和位置依据线网包和城市包 |
| `shanghai/corrections.json` | 依据是政府网页，对应到 OpenStreetMap 的编号 |
| `shanghai/metro-fleets.json` | 车辆资料来自公开页面，16 号线大站车停站用 OpenStreetMap 关系核对过 |
| `stations/cn-shanghai-1.json`、`lines/cn-shanghai-1/line.seed.json` | 多数来自公开页面，有的项取自 OpenStreetMap |
| `stations/sources.json` | 全部来源的目录 |
| `shanghai/metro-drive.json`、`metro-sound.json`、`metro-stations.json` | 主要是本项目自己定的玩法、声音和造型 |
