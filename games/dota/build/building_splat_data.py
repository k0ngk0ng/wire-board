from decimal import Decimal

from archive import normalize
from extract import slk


def building_splat_data(store, units):
    selected = [unit for unit in units if unit['fields'].get('uberSplat') in ['ESMA', 'EMDA']]
    if not selected:
        return {'buildingSplats': []}, set()
    rows = slk(store.read(r'Splats\UberSplatData.slk'))
    definitions = []
    resources = set()
    identifiers = set()
    for unit in selected:
        if unit['id'] in identifiers:
            raise ValueError('Duplicate original building splat source id: ' + unit['id'])
        identifiers.add(unit['id'])
        ident = unit['fields']['uberSplat']
        row = rows[ident]
        texture = normalize(row['Dir'] + '\\' + row['file'] + '.blp')
        if texture != r'replaceabletextures\splats\ancientubersplat.blp':
            raise ValueError('Original ancient ubersplat texture changed: ' + ident)
        colors = [[int(row.get(phase + channel, 0)) for channel in ['R', 'G', 'B', 'A']] for phase in ['Start', 'Middle', 'End']]
        times = [int(Decimal(row.get(name, '0')) * 1000) for name in ['BirthTime', 'PauseTime', 'Decay']]
        scale = int(Decimal(row['Scale']))
        if scale <= 0 or any(value < 0 for value in times) or any(value < 0 or value > 255 for color in colors for value in color):
            raise ValueError('Invalid original ancient ubersplat fields: ' + ident)
        definitions.append({'id': unit['id'], 'type': unit['type'], 'ubersplat': ident, 'texture': texture, 'x': unit['x'], 'y': unit['y'], 'scale': scale, 'birthMs': times[0], 'pauseMs': times[1], 'decayMs': times[2], 'phaseColors': colors, 'initialPhase': 'middle', 'nativeFields': dict(row)})
        resources.add(texture)
    return {'buildingSplats': definitions}, resources
