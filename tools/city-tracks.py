"""由纽约州开放数据的股道线形和车站表写出 data/newyork/source/metro.json，格式和 city-source.ts 写的一样。

纽约的 7 号线慢车写在 ROUTES 里，别的车次走哪几段股道写在 tools/city-tracks-newyork.json，pack.json 里有的线才取。
用法：<带 pyogrio、shapely 的 Python> -I tools/city-tracks.py <仓库> <放原包的目录>
原包是 Esri 文件地理数据库，Node 读不了，所以单独用 Python。只在换原包时跑，平时重建和核对都不用它。不联网。
原包的名字、大小、SHA-256 在 pack.json 的 extract 里。编号是这里自己编的，不是 OpenStreetMap 的编号。
"""
import hashlib, json, math, sys
from pathlib import Path
import numpy as np
import pyogrio.raw
import shapely
import shapely.ops

FOOT_M = 1200 / 3937  # 美国测量英尺
CROWD_FT = 1 / FOOT_M
# 原包里断开了的地方：前后在一条直线上，中间没有别的轨道，当作接着。数是断口多少米以内
BROKEN = {('SIR-44', 'SIR-43'): 6}
GDB = 'Subways_Track_LRS.gdb'
# 每个方向由哪几条股道接成；负号是倒着走。1 号股道往曼哈顿，2 号往法拉盛，靠右行车
ROUTES = {1: ('南向', ['-IRT-C-1', 'IRT-CC-1']), 2: ('北向', ['-IRT-CC-2', 'IRT-C-2'])}
STRUCTURES = {'Subway': 'underground', 'Elevated': 'elevated'}


def check(folder, item):
    path = folder / item['file']
    if hashlib.sha256(path.read_bytes()).hexdigest() != item['sha256']:
        raise SystemExit(f'原包与登记的 SHA-256 不符：{path}')
    return path


class Lambert:
    """EPSG:2263，纽约长岛区，GRS80 椭球，双标准纬线等角圆锥。NAD 83 和 WGS 84 差约 1 m，不改"""
    a, e2 = 6378137.0, 0.00669438002290
    def __init__(self):
        rad = math.radians
        self.e = math.sqrt(self.e2)
        p1, p2, p0, self.lon0 = rad(41 + 2 / 60), rad(40 + 40 / 60), rad(40 + 10 / 60), rad(-74)
        m = lambda p: math.cos(p) / math.sqrt(1 - self.e2 * math.sin(p) ** 2)
        self.n = math.log(m(p1) / m(p2)) / math.log(self.t(p1) / self.t(p2))
        self.f = m(p1) / (self.n * self.t(p1) ** self.n)
        self.rho0 = self.a * self.f * self.t(p0) ** self.n
    def t(self, p):
        s = self.e * math.sin(p)
        return math.tan(math.pi / 4 - p / 2) / ((1 - s) / (1 + s)) ** (self.e / 2)
    def to_feet(self, lat, lon):
        rho, theta = self.a * self.f * self.t(math.radians(lat)) ** self.n, self.n * (math.radians(lon) - self.lon0)
        return (300000 + rho * math.sin(theta)) / FOOT_M, (self.rho0 - rho * math.cos(theta)) / FOOT_M
    def to_degrees(self, x_ft, y_ft):
        x, y = x_ft * FOOT_M - 300000, self.rho0 - y_ft * FOOT_M
        t = (math.hypot(x, y) / (self.a * self.f)) ** (1 / self.n)
        p = math.pi / 2 - 2 * math.atan(t)
        for _ in range(8):
            s = self.e * math.sin(p)
            p = math.pi / 2 - 2 * math.atan(t * ((1 - s) / (1 + s)) ** (self.e / 2))
        return math.degrees(p), math.degrees(math.atan2(x, y) / self.n + self.lon0)


def track_points(gdb, more=()):
    meta, _, shapes, data = pyogrio.raw.read(str(gdb), layer='DOS_Track_Network')
    if meta['crs'] != 'EPSG:2263':
        raise SystemExit('坐标系变了')
    names = data[list(meta['fields']).index('RouteId')]
    wanted, found = {own.lstrip('-') for _, parts in ROUTES.values() for own in parts}, {}
    for name, shape in zip(names, shapely.from_wkb(shapes)):
        if name in wanted:
            parts = shapely.get_parts(shape)
            if len(parts) != 1 or name in found:
                raise SystemExit(f'{name} 不是一整条')
            found[name] = shapely.get_coordinates(parts[0])
    # 清单里的股道：同一个名字有几段的，后面几段写成 名字#1、名字#2，次序和原表一样
    rest = {}
    for name, shape in zip(names, shapely.from_wkb(shapes)):
        for part in shapely.get_parts(shape):
            points = shapely.get_coordinates(part)
            if len(points) > 1:
                rest.setdefault(name, []).append(points)
    return found, {f'{name}#{i}' if i else name: points for name, all_of in rest.items() if any(name == own.split('#')[0] for own in more) for i, points in enumerate(all_of)}


NEAR_M = 80  # 中心离股道这么近的车站，才拿来推这一段在地下还是高架
OPEN = {'Subway': 'underground', 'Elevated': 'elevated', 'Viaduct': 'elevated', 'At Grade': 'surface', 'Embankment': 'surface', 'Open Cut': 'surface'}
# 两头都是地下站，中间却过大桥：迪卡尔布大道往曼哈顿的两对股道
BRIDGES = [{a, b} for a in ('Grand St', 'Canal St') for b in ('DeKalb Av', 'Atlantic Av-Barclays Ctr')]


class Shared:
    """几个车次共用的股道只存一份：在每座停的站、每处换股道的地方剪开，一段是一条 way"""
    def __init__(self, plane, tracks, rows, names, relation, node, way):
        self.plane, self.tracks, self.rows, self.names, self.relation, self.node, self.way = plane, tracks, rows, names, relation, node, way
        self.lines, self.along = {}, {}
        for name, points in tracks.items():
            self.lines[name] = shapely.LineString(points)
            self.along[name] = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(points, axis=0).T))])
        self.same, self.cuts, self.node_ids, self.way_ids, self.places, self.nodes, self.ways = {}, {}, {}, {}, {}, [], []

    def root(self, key):
        while self.same.get(key, key) != key:
            key = self.same[key]
        return key

    def prepare(self, routes):
        for route in routes:
            for name, start, stop in route['parts']:
                self.cuts.setdefault(name, set()).update((start, stop))
            for _, name, at in route['stops']:
                self.cuts.setdefault(name, set()).add(at)
            for (a, _, end), (b, begin, _) in zip(route['parts'], route['parts'][1:]):
                one, two = self.root((a, end)), self.root((b, begin))
                gap = math.dist(self.lines[a].interpolate(end).coords[0], self.lines[b].interpolate(begin).coords[0]) * FOOT_M
                if gap > BROKEN.get((a, b), 2):
                    raise SystemExit(f'{a} 和 {b} 接不上，差 {gap:.1f} m')
                if one != two:
                    self.same[two] = one

    def node_of(self, key):
        key = self.root(key)
        return self.node_ids.setdefault(key, self.node + len(self.node_ids))

    def at_node(self, name, at):
        """两条股道相接的地方只有一个点，免得原包里差的几厘米成了断口"""
        return self.places.setdefault(self.node_of((name, at)), self.lines[name].interpolate(at).coords[0])

    def geo(self, point):
        return tuple(round(v * 1e7) for v in self.plane.to_degrees(*point))

    def way_of(self, name, start, stop, structure):
        key = (name, min(start, stop), max(start, stop))
        if key in self.way_ids:
            return self.way_ids[key]
        way = self.way_ids[key] = self.way + len(self.way_ids)
        inner, last = [], key[1]
        for point, m in zip(self.tracks[name], self.along[name]):
            if last + CROWD_FT < m < key[2] - CROWD_FT:
                inner.append(point)
                last = m
        points = [self.geo(p) for p in [self.at_node(name, key[1]), *inner, self.at_node(name, key[2])]]
        if start > stop:
            points.reverse()
        self.ways.append({'type': 'way', 'id': way, 'tags': {'structure': structure}, 'marks': [[0, self.node_of((name, start))], [len(points) - 1, self.node_of((name, stop))]], 'line': pack_line(points)})
        return way

    def flanks(self, route):
        """沿这条交路依次经过哪些站（不停的也算），各是地下还是高架"""
        lines, out, base = {self.rows[stop]['line'] for stop, _, _ in route['stops']}, [], 0
        for name, start, stop in route['parts']:
            piece = shapely.ops.substring(self.lines[name], min(start, stop), max(start, stop))
            for row in self.rows.values():
                if row['line'] in lines:
                    centre = shapely.Point(row['feet'])
                    if piece.distance(centre) * FOOT_M <= NEAR_M:
                        own = piece.project(centre)
                        out.append((base + (own if stop > start else piece.length - own), row['stop_name'], OPEN.get(row['structure'], 'unknown')))
            base += piece.length
        return sorted(out)

    def route(self, route, ref):
        flanks, ways, base, stops = self.flanks(route), [], 0, []
        for name, start, stop in route['parts']:
            low, high = sorted((start, stop))
            cuts = sorted(cut for cut in self.cuts[name] if low <= cut <= high)
            for a, b in zip(cuts, cuts[1:]) if stop > start else zip(cuts[::-1], cuts[::-1][1:]):
                middle = base + abs((a + b) / 2 - start)
                before = [own for own in flanks if own[0] <= middle][-1:]
                after = [own for own in flanks if own[0] > middle][:1]
                kinds, between = {own[2] for own in before + after}, {own[1] for own in before + after}
                bridge = between in BRIDGES
                ways.append(self.way_of(name, a, b, 'bridge' if bridge else kinds.pop() if len(kinds) == 1 else 'unknown'))
            base += abs(stop - start)
        for stop, name, at in route['stops']:
            node, centre = self.node_of((name, at)), shapely.Point(self.rows[stop]['feet'])
            if not any(own['id'] == node for own in self.nodes):
                point = shapely.Point(self.at_node(name, at))
                self.nodes.append({'type': 'node', 'id': node, 'tags': {'name': self.names[stop], 'placed': f'{point.distance(centre) * FOOT_M:.1f}'}, 'at': list(self.geo(point.coords[0]))})
            stops.append([node, 'stop'])
        relation, self.relation = self.relation, self.relation + 1
        first, last = self.names[route['stops'][0][0]], self.names[route['stops'][-1][0]]
        print(ref, first, '→', last, f'{base * FOOT_M / 1000:.2f} km')
        return {'type': 'relation', 'id': relation, 'tags': {'type': 'route', 'route': 'subway', 'ref': ref, 'name': f'{ref} {first} to {last}', 'from': first, 'to': last}, 'stops': stops, 'ways': ways}


def joined(tracks, parts):
    lines = [tracks[own.lstrip('-')][::-1 if own.startswith('-') else 1] for own in parts]
    for before, after in zip(lines, lines[1:]):
        if math.dist(before[-1], after[0]) > 1:
            raise SystemExit('两条股道接不上')
    return np.vstack([lines[0]] + [line[1:] for line in lines[1:]])


def pack_line(points):
    flat, last = [], (0, 0)
    for point in points:
        flat += [point[0] - last[0], point[1] - last[1]]
        last = point
    return flat


def main(repo, folder):
    pack = json.loads((repo / 'data/newyork/pack.json').read_text())
    extract, line = pack['extract'], pack['lines']['7']
    check(folder, extract)
    tables = {item['file']: json.loads(check(folder, item).read_text()) for item in extract['also'] if item['file'].endswith('json')}
    rows = {row['stop_name']: row for row in tables['stations.json'] if row['line'] == 'Flushing'}
    colour = next(row['hex_color'] for row in tables['colours.json'] if row['service'] == '7')
    known = [route for route in json.loads((repo / 'tools/city-tracks-newyork.json').read_text())['routes'] if route['line'] in pack['lines']]
    plane, elements, node_elements, way_elements = Lambert(), [], [], []
    tracks, more = track_points(folder / GDB, {name for route in known for name, _, _ in route['parts']})
    order = line['stationOrder']['value']
    geo = lambda p: tuple(round(v * 1e7) for v in plane.to_degrees(*p))
    for relation, (label, parts) in ROUTES.items():
        path = shapely.LineString(joined(tracks, parts))
        names = order if relation == 1 else order[::-1]
        cuts = []
        for name in names:
            row = rows[name]
            centre = shapely.Point(plane.to_feet(float(row['gtfs_latitude']), float(row['gtfs_longitude'])))
            along = path.project(centre)
            cuts.append((along, int(row['gtfs_stop_id']) * 10 + relation, name, path.distance(centre) * FOOT_M, row['structure']))
        if [cut[0] for cut in cuts] != sorted(cut[0] for cut in cuts):
            raise SystemExit('站序和股道不符')
        for along, node, name, offset, _ in cuts:
            node_elements.append({'type': 'node', 'id': node, 'tags': {'name': name, 'placed': f'{offset:.1f}'}, 'at': list(geo(path.interpolate(along).coords[0]))})
        ends = [(0.0, relation * 10 + 1, None)] + [(cut[0], cut[1], cut[4]) for cut in cuts] + [(path.length, relation * 10 + 2, None)]
        ways = []
        vertex = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(np.asarray(path.coords), axis=0).T))])
        for i, ((start, from_node, a), (stop, to_node, b)) in enumerate(zip(ends, ends[1:])):
            # 挤在一起的点会折出假的急弯，离得不到 1 m 的只留一个
            inner, last = [], start
            for c, m in zip(path.coords, vertex):
                if last + CROWD_FT < m < stop - CROWD_FT:
                    inner.append(c)
                    last = m
            points = [geo(c) for c in [path.interpolate(start).coords[0], *inner, path.interpolate(stop).coords[0]]]
            kinds = {STRUCTURES.get(own, 'unknown') for own in (a, b) if own is not None}
            way = relation * 100 + i
            ways.append(way)
            way_elements.append({'type': 'way', 'id': way, 'tags': {'structure': kinds.pop() if len(kinds) == 1 else 'unknown'}, 'marks': [[0, from_node], [len(points) - 1, to_node]], 'line': pack_line(points)})
        elements.append({'type': 'relation', 'id': relation, 'tags': {'type': 'route', 'route': 'subway', 'ref': '7', 'name': f'7 line {names[0]} to {names[-1]}', 'from': names[0], 'to': names[-1], 'colour': colour},
                         'stops': [[cut[1], 'stop'] for cut in cuts], 'ways': ways})
        print(label, f'{path.length * FOOT_M / 1000:.2f} km，首末站之间 {(cuts[-1][0] - cuts[0][0]) * FOOT_M / 1000:.2f} km，站点离股道最远 {max(cut[3] for cut in cuts):.1f} m')
    if known:
        island = next(own for own in tables['lines.geojson']['features'] if own['properties']['service'] == 'SIR')
        more.update({f'SIR-{i}': np.array([plane.to_feet(lat, lon) for lon, lat in part]) for i, part in enumerate(island['geometry']['coordinates'])})
        rows = {row['gtfs_stop_id']: {**row, 'feet': plane.to_feet(float(row['gtfs_latitude']), float(row['gtfs_longitude']))} for row in tables['stations.json']}
        # 官方站名在别处重名的，名字后面带着线名，照 pack.json 的写法
        names = {stop: name for route in known if route['to'] == 'south' for (stop, _, _), name in zip(route['stops'], pack['lines'][route['line']]['stationOrder']['value'], strict=True)}
        shared = Shared(plane, more, rows, names, relation=11, node=100000000, way=1000)
        shared.prepare(known)
        elements += [shared.route(route, pack['lines'][route['line']].get('ref', route['line'])) for route in known]
        node_elements += shared.nodes
        way_elements += shared.ways
    credit = extract['credit']
    head = {'schema': 'itrain.city-source/1', 'name': 'metro', 'attribution': credit['attribution'], 'license': credit['license'],
            'snapshot': {key: value for key, value in extract.items() if key not in ('file', 'relations', 'credit')}}
    lines = ',\n'.join(json.dumps(own, ensure_ascii=False, separators=(',', ':')) for own in elements + node_elements + way_elements)
    text = json.dumps(head, ensure_ascii=False, indent=1)[:-2] + ',\n "elements": [\n' + lines + '\n ]\n}\n'
    (repo / 'data/newyork/source/metro.json').write_text(text)


main(Path(sys.argv[1]), Path(sys.argv[2]))
