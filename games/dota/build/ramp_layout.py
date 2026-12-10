import struct


def terrain_layout(store, data, tables):
    tile_count = struct.unpack_from('<I', data, 13)[0]
    position = 17 + tile_count * 4
    cliff_count = struct.unpack_from('<I', data, position)[0]
    ids = [data[position + 4 + i * 4:position + 8 + i * 4].decode('ascii') for i in range(cliff_count)]
    types = [tables[r'TerrainArt\CliffTypes.slk'][ident] for ident in ids]
    position += 4 + cliff_count * 4
    width, height = struct.unpack_from('<II', data, position)
    position += 16
    if width < 3 or height < 3 or position + width * height * 7 != len(data):
        raise ValueError('Unexpected W3E corner raster')
    corners = []
    for i in range(width * height):
        _, _, flags, variation, cliff = struct.unpack_from('<HHBBB', data, position + i * 7)
        corners.append((cliff & 15, bool(flags & 16), cliff >> 4, variation >> 5))
    def at(x, y):
        return corners[y * width + x]
    def row(x, y):
        index = at(x, y)[2]
        return types[1 if index == 15 else index]
    known = {}
    def exists(path):
        if path not in known:
            known[path] = store.contains(path)
        return known[path]
    paths = set()
    covered = set()
    transitions = []
    for y in range(height - 1):
        for x in range(width - 1):
            if (x, y) in covered:
                continue
            for w, h in [(1, 2), (2, 1)]:
                if x + w >= width or y + h >= height:
                    continue
                poly = [at(x, y + h), at(x + w, y + h), at(x + w, y), at(x, y)]
                ends = [(poly[3], at(x, y + 1), poly[0]), (poly[2], at(x + 1, y + 1), poly[1])] if h == 2 else [(poly[3], at(x + 1, y), poly[2]), (poly[0], at(x + 1, y + 1), poly[1])]
                if ends[0][0][1] == ends[1][0][1]:
                    continue
                if not all(a[1] == b[1] == c[1] and b[0] == min(a[0], c[0]) for a, b, c in ends):
                    continue
                base = min(c[0] for c in poly)
                tag = ''.join(chr(76 - 4 * (c[0] - base)) if c[1] else chr(65 + c[0] - base) for c in poly)
                directory = row(x, y)['rampModelDir']
                path = f'Doodads\\Terrain\\{directory}\\{directory}{tag}0.mdx'
                cells = {(x + i, y + j) for i in range(w) for j in range(h)}
                if not exists(path) or cells & covered:
                    continue
                covered.update(cells)
                paths.add(path)
                transitions.append([x, y, w, h, base, path.lower()])
                break
    entrances = 0
    for y in range(1, height - 2):
        for x in range(1, width - 2):
            poly = [at(x, y + 1), at(x + 1, y + 1), at(x + 1, y), at(x, y)]
            low = min(c[0] for c in poly)
            if max(c[0] for c in poly) == low:
                continue
            if all(c[1] for c in poly) and (poly[0][0] != poly[2][0] or poly[1][0] != poly[3][0]):
                entrances += 1
                continue
            if (x, y) in covered:
                continue
            tag = ''.join(chr(65 + c[0] - low) for c in poly)
            directory = row(x, y)['cliffModelDir']
            prefix = f'Doodads\\Terrain\\{directory}\\{directory}{tag}'
            variant = at(x, y)[3]
            while variant > 0 and not exists(prefix + str(variant) + '.mdx'):
                variant -= 1
            path = prefix + str(variant) + '.mdx'
            if not exists(path):
                raise ValueError('Missing original cliff mesh: ' + path)
            paths.add(path)
    for item in types:
        directory = item['texDir'] + '\\'
        specific = directory + chr(data[8]) + '_' + item['texFile'] + '.blp'
        paths.add(specific if exists(specific) else directory + item['texFile'] + '.blp')
    return {'entrances': entrances, 'transitions': transitions}, paths
