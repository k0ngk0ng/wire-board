import math
import re
import struct

from economy_data import integer, rawcode
from extract import model_path
from pathing import texture_mask


def cells_for(rows, x, y, angle):
    cells = {}
    quarter = round((angle - 3 * math.pi / 2) / (math.pi / 2)) % 4
    for row, values in enumerate(rows):
        for column, flags in enumerate(values):
            if not flags:
                continue
            dx, dy = 2 * column + 1 - len(values), 2 * row + 1 - len(rows)
            for _ in range(quarter):
                dx, dy = -dy, dx
            cx = math.floor((x + dx * 16 + 8192) / 32)
            cy = math.floor((y + dy * 16 + 8192) / 32)
            if 0 <= cx < 512 and 0 <= cy < 512:
                index = cy * 512 + cx
                cells[index] = cells.get(index, 0) | flags
    return sorted(cells.items())


def encoded_cells(values):
    result = []
    index = 0
    while index < len(values):
        start, flags = index, values[index]
        while index < len(values) and values[index] == flags:
            index += 1
        if flags:
            result.append([start, index - start, flags])
    return result


def build_destructibles(combat):
    names = ['RJI', 'URI', 'UPI', 'N1I', 'AA2', 'A82', 'D51', 'AB2', 'IU2', 'IC1', 'CI1']
    bodies = {name: combat.function(name) for name in names}
    types = [rawcode(value) for value in re.findall(r'GetDestructableTypeId\(d\)==(\d+)', bodies['RJI'])]
    excluded = [rawcode(value) for value in re.findall(r'GetDestructableTypeId\(GetEnumDestructable\(\)\)!=(\d+)', bodies['AA2'])]
    period = re.search(r'TriggerRegisterTimerEvent\(R50,([\d.]+),true\)', bodies['IU2'])
    radius = re.search(r'GroupEnumUnitsInRange\(g,x,y,(\d+),Condition\(function D51\)\)', bodies['A82'])
    if len(types) != 6 or period is None or radius is None or 'IsUnitType(u,UNIT_TYPE_DEAD)==true' not in bodies['IC1'] or 'DestructableRestoreLife(GetEnumDestructable(),GetDestructableMaxLife(GetEnumDestructable()),false)' not in bodies['AA2']:
        raise ValueError('Original tree destruction/regrowth source changed')
    source = combat.read('war3map.wpm')
    if struct.unpack_from('<4sIII', source) != (b'MP3W', 0, 512, 512):
        raise ValueError('Unexpected original destructible pathing')
    static = bytearray(source[16:])
    templates = {}
    entries, occluders = [], {}
    raw = combat.read('war3map.doo')

    def footprint(name, x, y, angle):
        if name.lower() in ['', '_', 'none']:
            return []
        if name not in templates:
            templates[name] = texture_mask(combat.read(name))
        return cells_for(templates[name], x, y, angle)

    for index in range(struct.unpack_from('<I', raw, 12)[0]):
        offset = 16 + index * 42
        ident = raw[offset:offset + 4].decode('ascii')
        variation = struct.unpack_from('<I', raw, offset + 4)[0]
        x, y, _, angle = struct.unpack_from('<ffff', raw, offset + 8)
        life = raw[offset + 37]
        definition = combat.scene['doodadTypes'][ident]
        cells = footprint(definition.get('pathTex', ''), x, y, angle)
        vision = sorted({(cell // 512 // 2) * 256 + cell % 512 // 2 for cell, _ in cells}) if cells else [math.floor((y + 8192) / 64) * 256 + math.floor((x + 8192) / 64)]
        height = integer(definition.get('occH', 0))
        if ident in types:
            entries.append({'id': index, 'creationId': struct.unpack_from('<I', raw, offset + 38)[0], 'type': ident, 'x': round(x * 256), 'y': round(y * 256), 'hp': integer(definition.get('HP', 0)) * life, 'maxHp': integer(definition.get('HP', 0), 100), 'cells': cells, 'occlusionCells': vision, 'occlusionHeight': height})
            base = re.sub(r'\.(?:mdl|mdx)$', '', definition['file'], flags=re.I)
            suffix = str(min(variation, integer(definition.get('numVar', 1)) - 1)) if integer(definition.get('numVar', 1)) > 1 else ''
            combat.resource(model_path(base + suffix + '.mdx'))
        elif life:
            for cell, flags in cells:
                static[cell] |= flags
            for cell in vision:
                if 0 <= cell < 256 * 256:
                    occluders[cell] = max(occluders.get(cell, 0), height)
    for unit in combat.scene['units']:
        name = combat.tables['UnitData'].get(unit['type'], {}).get('pathTex', '')
        for cell, flags in footprint(name, unit['x'], unit['y'], math.radians(unit['facing'])):
            static[cell] |= flags
    return {'schema': 1, 'killTreeTypes': types, 'entries': entries, 'staticPathing': encoded_cells(static), 'staticOccluders': [[cell, height] for cell, height in sorted(occluders.items()) if height > 0], 'regrowth': {'periodMs': integer(period[1], 1000), 'excludedTypes': excluded, 'heroExclusionRadius': integer(radius[1]), 'deadUnitProfile': 'current-death-state-hp-zero', 'excludedMarker': rawcode(re.search(r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)', bodies['D51'])[1]), 'excludedUnitTypes': [rawcode(value) for value in re.findall(r'GetUnitTypeId\(GetFilterUnit\(\)\)!=(\d+)', bodies['D51'])], 'allowedAncientTypes': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])], 'birthAnimation': False}, 'simulationProfile': {'rectangleEdges': 'inclusive-center', 'footprints': 'original-template-bits-or-static-plus-living-destructibles', 'nativeObserved': False}, 'source': ['war3map.doo', 'war3map.wpm', 'Units\\DestructableData.slk', 'Units\\UnitData.slk', 'scripts\\war3map.j:RJI/URI/UPI/AA2/A82/D51/AB2/IU2']}
