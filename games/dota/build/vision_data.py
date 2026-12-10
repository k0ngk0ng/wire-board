import math
import re
import struct

from extract import string_sections
from pathing import texture_mask


def build_vision(combat):
    info = combat.read('war3map.w3i')
    info_position = 12
    for _ in range(4):
        info_position = info.index(b'\0', info_position) + 1
    map_flags = struct.unpack_from('<I', info, info_position + 56)[0]
    data = combat.read('war3map.w3e')
    tile_count = struct.unpack_from('<I', data, 13)[0]
    position = 17 + tile_count * 4
    cliff_count = struct.unpack_from('<I', data, position)[0]
    position += 4 + cliff_count * 4
    width, height, origin_x, origin_y = struct.unpack_from('<IIff', data, position)
    position += 16
    if width != 129 or height != 129 or position + width * height * 7 != len(data):
        raise ValueError('Unexpected original vision terrain')
    origin = [int(origin_x), int(origin_y)]
    levels = [data[position + index * 7 + 6] & 15 for index in range(width * height)]
    blockers = {}
    templates = {}
    doodads = combat.read('war3map.doo')
    count = struct.unpack_from('<I', doodads, 12)[0]
    for index in range(count):
        offset = 16 + index * 42
        ident = doodads[offset:offset + 4].decode('ascii')
        definition = combat.scene['doodadTypes'][ident]
        occlusion = int(definition.get('occH', 0))
        if occlusion <= 0 or doodads[offset + 37] == 0:
            continue
        x, y, _, angle = struct.unpack_from('<ffff', doodads, offset + 8)
        name = definition.get('pathTex', '')
        if name.lower() in ('', '_', 'none'):
            cells = [(math.floor((x - origin[0]) / 64), math.floor((y - origin[1]) / 64))]
        else:
            if name not in templates:
                templates[name] = texture_mask(combat.read(name))
            rows = templates[name]
            quarter = round((angle - 3 * math.pi / 2) / (math.pi / 2)) % 4
            cells = []
            for row, values in enumerate(rows):
                for column, flags in enumerate(values):
                    if not flags:
                        continue
                    dx = 2 * column + 1 - len(values)
                    dy = 2 * row + 1 - len(rows)
                    for _ in range(quarter):
                        dx, dy = -dy, dx
                    cells.append((math.floor((x + dx * 16 - origin[0]) / 64), math.floor((y + dy * 16 - origin[1]) / 64)))
        for column, row in cells:
            if 0 <= column < 256 and 0 <= row < 256:
                key = row * 256 + column
                blockers[key] = max(blockers.get(key, 0), occlusion)
    main = combat.function('main')
    rectangles = {tuple(map(int, value.split(','))) for value in re.findall(r'(?m)^set MS=Rect\(([-\d,]+)\)$', combat.jass)}
    if len(rectangles) != 1 or 'DestroyFogModifier(CreateFogModifierRect(BO[0],FOG_OF_WAR_VISIBLE,MS,true,true))' not in main:
        raise ValueError('Missing original explored map initialization')
    circles = sorted({tuple(map(int, values)) for values in re.findall(r'DestroyFogModifier\(CreateFogModifierRadius\(BO\[0\],FOG_OF_WAR_VISIBLE,(-?\d+),(-?\d+),(\d+),true,true\)\)', main)})
    colors = string_sections(combat.read(r'UI\MiscData.txt'))['FogOfWar']
    return {'schema': 1, 'origin': origin, 'cornerWidth': width, 'cornerHeight': height, 'cellSize': 64, 'cornerLevels': levels, 'occluders': [[key, value] for key, value in sorted(blockers.items())], 'mapFlags': map_flags, 'maskedAreasPartiallyVisible': bool(map_flags & 16), 'initialExplored': {'rectangles': [], 'circles': []}, 'declaredFogModifiers': {'rectangles': [list(value) for value in sorted(rectangles)], 'circles': [list(value) for value in circles], 'immediateDestroyWithoutStart': True, 'executionObserved': False}, 'fogColors': {key: list(map(int, colors[key].split(','))) for key in ['FoggedTerrain', 'BlackMaskedTerrain', 'FoggedObject', 'BlackMaskedObject']}, 'source': ['war3map.w3i', 'war3map.w3e', 'war3map.doo', 'Units\\DestructableData.slk', 'UI\\MiscData.txt', 'scripts\\war3map.j:main']}
