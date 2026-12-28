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
| `shanghai/stop-marks.json` | 停车点往前挪多少，和终点站前方的尾轨 |
| `shanghai/gate-gaps.json` | 哪些站台门先不画，由中线和站台算出 |
| `shanghai/city-sights.json` | 地标和街区的位置、外框 |
| `shanghai/streets/` | 沿线的楼、路、用地、水面、街具和国铁股道。部分楼房外框另取自 Qian Shi 等的[东亚楼房数据](https://doi.org/10.5281/zenodo.8174931)，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，经 Overture Maps Foundation 取得并化简过；部分农田、树林和草地另取自 [ESA WorldCover 2020](https://esa-worldcover.org/)，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，同样经 Overture 取得并化简过；用到时几家都要署名，写法见 `shanghai/streets/index.json` 的 `credits` 和 `attribution` |
| `shenzhen/streets/` | 深圳沿线街道。OpenStreetMap 的部分经 Overture Maps Foundation 和 Geofabrik 取得，另两家来源和上海相同；署名写法见 `shenzhen/streets/index.json` |
| `shenzhen/network.json` | 深圳线网、站位、交路 |
| `guangzhou/network.json` | 广州线网、站位、交路 |
| `beijing/network.json` | 北京线网、站位、交路 |
| `tokyo/network.json` | 东京线网、站位、交路 |
| `shenzhen/source/metro.json` | 深圳原始快照里留下的部分 |
| `guangzhou/source/metro.json` | 广州原始快照里留下的部分 |
| `guangzhou/streets/`、`beijing/streets/` | 两座城的沿线街道。OpenStreetMap 的部分经 Overture Maps Foundation 和 Geofabrik 取得，另两家来源和上海相同；署名写法见各自的 `index.json` |
| `beijing/source/metro.json` | 北京原始快照里留下的部分 |
| `tokyo/source/metro.json` | 东京原始快照里留下的部分 |
| `tokyo/streets/` | 东京的沿线街道。OpenStreetMap 的部分取自 Geofabrik 关东提取包（内容截至 2026-12-24）。部分楼房外框来自两家，分开署名：Qian Shi 等，CC BY 4.0；[Microsoft](https://github.com/microsoft/GlobalMLBuildingFootprints)，ODbL 1.0。部分地表来自 ESA WorldCover 2020，CC BY 4.0。后三份经 Overture Maps Foundation 取得并化简过；署名写法见 `index.json` |
| `newyork/streets/` | 纽约的沿线街道。全部取自 OpenStreetMap，BBBike 纽约提取包（内容截至 2026-12-19）；署名写法见 `index.json`。旁边的地铁线网不在内，见 `newyork/README.md` |
| `moscow/streets/` | 莫斯科的沿线街道。全部取自 OpenStreetMap：BBBike 莫斯科提取包（内容截至 2026-12-19），提取包切掉的四条边经 Overture Maps Foundation 补；署名写法见 `index.json`。旁边的地铁线网不在内，见 `moscow/README.md` |
| `nanjing/streets/`、`hangzhou/streets/`、`suzhou/streets/` | 三座城的沿线街道，还没进游戏。OpenStreetMap 的部分经 Overture Maps Foundation 和 Geofabrik（江苏、浙江、安徽提取包，内容截至 2026-12-23）取得，另两家来源和上海相同；署名写法见各自的 `index.json` |
| `shenzhen/city-sights.json` | 地标、桥、山和水面的位置、外框，还没进游戏。出处见同目录的 `city-sights.md` |
| `guangzhou/city-sights.json`、`beijing/city-sights.json`、`tokyo/city-sights.json`、`newyork/city-sights.json`、`moscow/city-sights.json` | 同上 |
| `shanghai/manifest.json` | 上面几个包的版本和哈希 |
| `shanghai/source/` 下除 `supplements/heights.json` 外的全部 JSON | 原始快照里留下的部分 |

没有单独列出的城市，`network.json`、`source/`、`streets/` 同样由 OpenStreetMap 改编，按 ODbL 1.0；只有纽约的线网例外，见下面。各文件里的 `attribution` 和 `license` 写了是哪一家。其余没有单独列出的文件，按第二、三节同名文件的办法。

**你要用这些文件或由它们画出来的东西时：**

1. 在看得到的地方写「© OpenStreetMap contributors」，链接到 <https://www.openstreetmap.org/copyright>。
2. 说明数据按 ODbL 1.0 提供，链接到 <https://opendatacommons.org/licenses/odbl/1-0/>。
3. 改了数据再公开使用的，改过的数据库也要按 ODbL 1.0 提供。

### 纽约的线网是另一家的

`newyork/source/metro.json`、`network.json`、`metro-limits.json`、`manifest.json` 里的轨道和站位由 **MTA 开放数据**（经 [data.ny.gov](https://data.ny.gov/) 公开）改编，按 [OPEN NY 使用条款](https://data.ny.gov/download/77gx-ii52/application%2Fpdf)使用，里面没有 OpenStreetMap 的坐标，MTA 没有认可本项目。`newyork/metro-doors.json` 里由地图量出来的开门侧，`pack.json` 和 `metro-limits.json` 里标 `map-cap` 的限速，取自 OpenStreetMap，按 ODbL 1.0。两家的名都要署，画面角上和来源页已经写了。

### 山脚海拔另有一条声明

深圳、广州、北京的 `source/hill-feet.json` 和 `city-sights.json` 里的山脚海拔，由 Copernicus DEM GLO-90 高程推出，原件不在仓库里。它的[许可](https://dataspace.copernicus.eu/sites/default/files/media/files/2025-06/copernicus_contributing_mission_data_access_v2_cop_dem_licenses.pdf)（COP-DEM-GLO-90-F，2025-02-21 版，2026-12-25 取用）允许免费复制、分发和改编，要求照原句写明：

> produced using Copernicus WorldDEM™-90 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved

> The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM™-90

再分发这些文件的人也要照写，并且不能让人以为得到了上述机构的认可。只有用到它的城市需要写，上海没有用。

## 二、从公开页面整理的事实

开门侧、站台形式、车辆指标、供电方式、开通日期这类资料，是从公开页面查来的单条事实，加上本项目自己的推定。每个文件的 `sources` 写了标题、网址和查阅日期。原页面的文字、图片和其他权利归原作者，这里不转授。

- `vehicles/`
- `stations/research.json`
- `shanghai/research/`
- `shanghai/source/supplements/heights.json`
- `shanghai/metro-cabs.json`、`metro-doors.json`、`metro-forms.json`、`metro-gates.json`、`metro-power.json`、`minpu-bridge.json`
- `shenzhen/metro-cabs.json`、`metro-doors.json`、`metro-forms.json`、`metro-power.json`
- `guangzhou/metro-cabs.json`、`metro-doors.json`、`metro-forms.json`、`metro-power.json`
- `beijing/metro-cabs.json`、`metro-doors.json`、`metro-forms.json`、`metro-power.json`
- `tokyo/metro-cabs.json`、`metro-doors.json`、`metro-forms.json`、`metro-power.json`
- `newyork/pack.json`、`metro-cabs.json`、`metro-fleets.json`、`metro-forms.json`、`metro-power.json`、`metro-traffic.json`
- `moscow/metro-cabs.json`、`metro-fleets.json`、`metro-forms.json`、`metro-power.json`、`metro-traffic.json`

## 三、本项目整理的混合资料，按 ODbL 1.0

下面这些混了前两类内容，或由第一类算出来。为了不让人猜，统一按 ODbL 1.0 提供，署名和使用方法同第一节。其中来自公开页面的单条事实，出处见各文件，原页面的权利仍归原作者。

| 文件 | 内容从哪来 |
|---|---|
| `shanghai/metro-limits.json` | 弯道限速由线网包的轨道走向算出，另用了公开的设计半径 |
| `shanghai/metro-rides.json` | 选段和标题是本项目定的，站名、里程取自线网包 |
| `shanghai/street-scenes.json` | 画法是本项目定的，分段和位置依据线网包和城市包 |
| `shanghai/corrections.json` | 依据是政府网页，对应到 OpenStreetMap 的编号 |
| `shanghai/metro-traffic.json` | 行车间隔的数取自上海地铁官网的时刻表页（搜索服务转述，原页未直接打开），只取数，不抄表；其余为推定 |
| `shanghai/metro-fleets.json` | 车辆资料来自公开页面，16 号线大站车停站用 OpenStreetMap 关系核对过 |
| `stations/cn-shanghai-1.json`、`lines/cn-shanghai-1/line.seed.json` | 多数来自公开页面，有的项取自 OpenStreetMap |
| `stations/sources.json` | 全部来源的目录 |
| `shanghai/metro-drive.json`、`metro-sound.json`、`metro-stations.json` | 主要是本项目自己定的玩法、声音和造型 |
| `shenzhen/pack.json`、`metro-fleets.json` | 线路和车辆资料来自公开页面，站位用地图核对过；没查到的写未知或推定 |
| `shenzhen/metro-limits.json` | 全部由线网包的轨道走向推定 |
| `shenzhen/metro-rides.json` | 选段和标题是本项目定的，站名、里程取自线网包 |
| `shenzhen/city-trees.json` | 树种依据公开页面，大小和颜色是本项目推定 |
| `shenzhen/street-scenes.json` | 画法是本项目定的，分段依据线网包 |
| `shenzhen/metro-sound.json`、`metro-stations.json` | 本项目自己定的声音和造型，全部推定 |
| `shenzhen/manifest.json`、`sources.json` | 各份的版本和哈希，全部来源的目录 |
| `guangzhou/pack.json`、`metro-fleets.json` | 线路和车辆资料来自公开页面，站位用地图核对过；没查到的写未知或推定 |
| `guangzhou/metro-limits.json` | 全部由线网包的轨道走向推定 |
| `guangzhou/metro-rides.json` | 选段和标题是本项目定的，站名、里程取自线网包 |
| `guangzhou/city-trees.json` | 树种依据公开页面，大小和颜色是本项目推定 |
| `beijing/`、`tokyo/`、`newyork/`、`moscow/` 下的 `city-trees.json` | 同上 |
| `guangzhou/street-scenes.json` | 画法是本项目定的，分段依据线网包 |
| `guangzhou/metro-sound.json`、`metro-stations.json` | 本项目自己定的声音和造型，全部推定 |
| `guangzhou/manifest.json`、`sources.json` | 各份的版本和哈希，全部来源的目录 |
| `beijing/pack.json`、`metro-fleets.json` | 线路和车辆资料来自公开页面，站位用地图核对过；没查到的写未知或推定 |
| `beijing/metro-limits.json` | 全部由线网包的轨道走向推定 |
| `beijing/metro-rides.json` | 选段和标题是本项目定的，站名、里程取自线网包 |
| `beijing/city-trees.json` | 树种依据公开页面，大小和颜色是本项目推定 |
| `beijing/street-scenes.json` | 画法是本项目定的，分段依据线网包 |
| `beijing/metro-sound.json`、`metro-stations.json` | 本项目自己定的声音和造型，全部推定 |
| `beijing/manifest.json`、`sources.json` | 各份的版本和哈希，全部来源的目录 |
| `tokyo/pack.json`、`metro-fleets.json` | 线路和车辆资料来自公开页面；都营的部分署名“東京都交通局”，CC BY 4.0。没查到的写未知或推定 |
| `tokyo/metro-limits.json` | 由线网包的轨道走向推定，几段用了公开写明的限速 |
| `tokyo/metro-traffic.json` | 都营四条线由東京都交通局的班次文件数出来，CC BY 4.0；东京地下铁的由国土交通省公布的数算出来 |
| `tokyo/metro-rides.json` | 选段和标题是本项目定的，站名、里程取自线网包 |
| `tokyo/street-scenes.json` | 画法是本项目定的，分段依据线网包 |
| `tokyo/metro-sound.json`、`metro-stations.json` | 本项目自己定的声音和造型，全部推定 |
| `tokyo/manifest.json`、`sources.json` | 各份的版本和哈希，全部来源的目录 |
| `newyork/metro-doors.json` | 多数站的开门侧在公开地图上量得，其余由站台形式推定 |
| `newyork/metro-rides.json`、`street-scenes.json` | 选段、标题和画法是本项目定的，站名、里程和分段取自线网包 |
| `newyork/metro-sound.json`、`metro-stations.json` | 本项目自己定的声音和造型，全部推定 |
| `newyork/sources.json` | 全部来源的目录 |
| `moscow/metro-doors.json` | 多数站的开门侧在公开地图上量得，其余由线路条目和站台形式推定 |
| `moscow/metro-rides.json`、`street-scenes.json` | 选段、标题和画法是本项目定的，站名、里程和分段取自线网包 |
| `moscow/metro-sound.json`、`metro-stations.json` | 本项目自己定的声音和造型，全部推定 |
| `moscow/sources.json` | 全部来源的目录 |
