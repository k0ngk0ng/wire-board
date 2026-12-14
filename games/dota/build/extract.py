import hashlib
import json
from pathlib import Path
import re
import struct
import zlib

from archive import AssetStore, MASK, CRYPT, name_hash, normalize
from ramp_layout import terrain_layout

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/assets'


def slk(data):
    cells = {}
    row = column = 0
    for line in data.decode('latin1').splitlines():
        match = re.fullmatch(r'C(?:;X(\d+))?(?:;Y(\d+))?;K(.*)', line)
        if match:
            x, y, value = match.groups()
            column = int(x) if x else column
            row = int(y) if y else row
            cells.setdefault(row, {})[column] = value.strip('"')
    headers = cells.pop(1)
    return {values[1]: {headers[x]: value for x, value in values.items()} for values in cells.values() if 1 in values}


def string_sections(data):
    result = {}
    for section in re.split(r'(?m)^\[', '\n'.join(data.decode('latin1').splitlines()))[1:]:
        ident, body = section.split(']', 1)
        result[ident] = dict(line.split('=', 1) for line in body.splitlines() if '=' in line)
    return result


def model_path(name):
    return re.sub(r'\.(?:mdl|mdx)$', '', name, flags=re.I) + '.mdx'


def root_facing(read):
    angle = None
    for path in (r'Units\MiscData.txt', r'Units\MiscGame.txt', 'war3mapMisc.txt'):
        value = string_sections(read(path)).get('Misc', {}).get('RootAngle')
        if value is not None:
            angle = int(value) % 360
    if angle is None:
        raise ValueError('Missing original RootAngle')
    return angle


def placed_root(abilities, target_types, angle, properties=()):
    root = next(iter(abilities), None) if 'structure' in target_types else None
    result = {'nativeRootAbility': root, 'animationProperties': list(properties)}
    if root:
        result['rootFacing'] = angle
        if 'alternate' not in result['animationProperties']:
            result['animationProperties'].append('alternate')
    return result


def model_dependencies(data):
    dependencies = []
    if data[:4] != b'MDLX':
        return dependencies
    cursor = 4
    while cursor < len(data):
        kind, size = struct.unpack_from('<4sI', data, cursor)
        payload = data[cursor + 8:cursor + 8 + size]
        if kind == b'TEXS':
            for replaceable, value, flags in struct.iter_unpack('<I260sI', payload):
                name = value.partition(b'\0')[0].decode('ascii')
                if name:
                    dependencies.append(name)
        elif kind == b'ATCH':
            position = 0
            while position < len(payload):
                size, generic_size = struct.unpack_from('<II', payload, position)
                if generic_size < 96 or size < generic_size + 268 or position + size > len(payload):
                    raise ValueError('Original model attachment record is invalid')
                start = position + 4 + generic_size
                name = payload[start:start + 260].partition(b'\0')[0].decode('ascii')
                if name:
                    dependencies.append(model_path(name))
                position += size
        cursor += 8 + size
    return dependencies


def scene_units(jass, unit_ui):
    scalars = {name: float(value) for name, value in re.findall(r'(?:real|integer) (\w+)=(-?[\d.]+)', jass[:jass.index('endglobals')])}
    players = {}
    rectangles = {}
    units = {}
    removed = set()
    retained = []
    generations = {}
    work = jass[jass.index('function main takes'):]
    work = work[:work.index('endfunction')]

    def number(value):
        if re.fullmatch(r'-?[\d.]+', value):
            return float(value)
        if value in scalars:
            return scalars[value]
        match = re.fullmatch(r'GetUnit([XY])\((\w+)\)', value)
        if match and match[2] in units:
            return units[match[2]][match[1].lower()]
        match = re.fullmatch(r'GetRectCenter([XY])\((\w+)\)', value)
        if match and match[2] in rectangles:
            rect = rectangles[match[2]]
            offset = 0 if match[1] == 'X' else 1
            return (rect[offset] + rect[offset + 2]) / 2
        raise ValueError('Unsupported static scene number ' + value)

    for line in work.splitlines():
        match = re.fullmatch(r'set (\w+(?:\[\d+\])?)=Player\((\d+)\)', line)
        if match:
            players[match[1]] = int(match[2])
        match = re.fullmatch(r'set (\w+)=Rect\(([^)]+)\)', line)
        if match:
            rectangles[match[1]] = list(map(number, match[2].split(',')))
        match = re.fullmatch(r'set (\w+)=(GetUnit[XY]\(\w+\)|GetRectCenter[XY]\(\w+\)|-?[\d.]+)', line)
        if match:
            scalars[match[1]] = number(match[2])
        match = re.fullmatch(r'set (\w+)=CreateUnit\((Player\(\d+\)|\w+(?:\[\d+\])?),(\d+),([^,]+),([^,]+),([^,]+)\)', line)
        if match:
            variable, owner, rawcode, x, y, facing = match.groups()
            team = int(owner[7:-1]) if owner.startswith('Player(') else players.get(owner, 15)
            ident = int(rawcode).to_bytes(4, 'big').decode('ascii')
            row = unit_ui.get(ident, {})
            model = model_path(row['file']) if row.get('file') and row['file'] != '_' else None
            if variable in units and variable not in removed:
                generations[variable] = generations.get(variable, 0) + 1
                retained.append({**units[variable], 'id': variable + '-' + str(generations[variable])})
            removed.discard(variable)
            units[variable] = {'id': variable, 'type': ident, 'x': number(x), 'y': number(y), 'facing': number(facing), 'team': team, 'model': model, 'scale': float(row.get('modelScale', 1)), 'fields': row}
        match = re.fullmatch(r'call RemoveUnit\((\w+)\)', line)
        if match:
            removed.add(match[1])
        match = re.fullmatch(r'call SetUnitColor\((\w+),ConvertPlayerColor\((\d+)\)\)', line)
        if match and match[1] in units:
            units[match[1]]['color'] = int(match[2])
        match = re.fullmatch(r'call SetUnitVertexColor\((\w+),(\d+),(\d+),(\d+),(\d+)\)', line)
        if match and match[1] in units:
            units[match[1]]['vertexColor'] = list(map(int, match.groups()[1:]))
    return [value for key, value in units.items() if key not in removed] + retained


def object_overrides(data, rows, metadata, extended):
    position = 4
    for table in range(2):
        count = struct.unpack_from('<I', data, position)[0]
        position += 4
        for _ in range(count):
            base = data[position:position + 4].decode('ascii')
            custom = data[position + 4:position + 8].decode('ascii')
            ident = custom if table else base
            row = dict(rows.get(base, {}))
            fields = struct.unpack_from('<I', data, position + 8)[0]
            position += 12
            for _ in range(fields):
                field = data[position:position + 4].decode('ascii')
                kind = struct.unpack_from('<I', data, position + 4)[0]
                position += 16 if extended else 8
                if kind == 3:
                    end = data.index(0, position)
                    value = data[position:end].decode('latin1')
                    position = end + 1
                else:
                    value = struct.unpack_from('<i' if kind == 0 else '<f', data, position)[0]
                    position += 4
                position += 4
                if field in metadata:
                    row[metadata[field]['field']] = str(value)
            rows[ident] = row
    if position != len(data):
        raise ValueError('Trailing object override data')


def doodad_types(store, tables):
    rows = {**tables[r'Doodads\Doodads.slk'], **tables[r'Units\DestructableData.slk']}
    for name, metadata, extended in [('war3map.w3b', r'Units\DestructableMetaData.slk', False), ('war3map.w3d', r'Doodads\DoodadMetaData.slk', True)]:
        if store.contains(name):
            object_overrides(store.read(name), rows, tables[metadata], extended)
    return rows


def doodad_paths(store, rows):
    data = store.read('war3map.doo')
    magic, version, subversion, count = struct.unpack_from('<4sIII', data)
    if (magic, version, subversion) != (b'W3do', 7, 11) or len(data) != 24 + count * 42:
        raise ValueError('Unsupported map doodad layout')
    paths = set()
    for index in range(count):
        offset = 16 + index * 42
        ident = data[offset:offset + 4].decode('ascii')
        variation = struct.unpack_from('<I', data, offset + 4)[0]
        row = rows[ident]
        base = re.sub(r'\.(?:mdl|mdx)$', '', row['file'], flags=re.I)
        candidates = [base + str(variation) + '.mdx', base + '.mdx']
        model = next((name for name in candidates if store.contains(name)), None)
        if model:
            paths.add(model)
        texture = row.get('texFile')
        if texture and texture != '_':
            paths.add(texture + '.blp')
    return paths


def encipher(data, key):
    result = bytearray(data)
    seed = 0xeeeeeeee
    for offset in range(0, len(data) - 3, 4):
        seed = (seed + CRYPT[1024 + (key & 255)]) & MASK
        value = struct.unpack_from('<I', data, offset)[0]
        struct.pack_into('<I', result, offset, value ^ ((key + seed) & MASK))
        key = (((~key << 21) + 0x11111111) | (key >> 11)) & MASK
        seed = (value + 33 * seed + 3) & MASK
    return bytes(result)


def scene_archive(store, names):
    records = {normalize(name): store.read(name) for name in names if store.contains(name)}
    records['(listfile)'] = '\r\n'.join(records).encode('ascii')
    count = 1
    while count < len(records) * 2:
        count *= 2
    hashes = bytearray(b'\xff' * (count * 16))
    blocks = bytearray()
    payload = bytearray()
    position = 32
    for index, (name, data) in enumerate(records.items()):
        compressed = b'\x02' + zlib.compress(data, 9)
        packed, flags = (compressed, 0x81000200) if len(compressed) < len(data) else (data, 0x81000000)
        slot = name_hash(name, 0) & (count - 1)
        while struct.unpack_from('<I', hashes, slot * 16 + 12)[0] != MASK:
            slot = (slot + 1) & (count - 1)
        struct.pack_into('<IIHHI', hashes, slot * 16, name_hash(name, 1), name_hash(name, 2), 0, 0, index)
        blocks += struct.pack('<IIII', position, len(packed), len(data), flags)
        payload += packed
        position += len(packed)
    hash_pos = position
    block_pos = position + len(hashes)
    header = struct.pack('<4sIIHHIIII', b'MPQ\x1a', 32, block_pos + len(blocks), 0, 3, hash_pos, block_pos, count, len(records))
    return header + payload + encipher(hashes, name_hash('(hash table)', 3)) + encipher(blocks, name_hash('(block table)', 3))


def combat_resource_group(name):
    if name.endswith('.mdx'):
        return 'models'
    return 'audio' if name.endswith(('.wav', '.mp3')) else 'hud'


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    store = AssetStore(ROOT)
    manifest = {'version': 1, 'assets': {}, 'groups': {'hud': [], 'models': [], 'terrain': [], 'metadata': [], 'audio': []}}
    manifest['sources'] = {a.path.name: a.sha256 for a in store.archives}
    missing = []

    def add(name, group):
        name = normalize(name)
        if name in manifest['assets']:
            if name not in manifest['groups'][group]:
                manifest['groups'][group].append(name)
            return
        try:
            data = store.read(name)
        except KeyError:
            missing.append(name)
            return
        digest = hashlib.sha256(data).hexdigest()
        suffix = Path(name.replace('\\', '/')).suffix.lower() or '.bin'
        filename = digest + suffix
        (OUT / filename).write_bytes(data)
        manifest['assets'][name] = {'file': filename, 'bytes': len(data), 'sha256': digest, 'source': store.sources[name]}
        manifest['groups'][group].append(name)
        for dependency in model_dependencies(data):
            add(dependency, group)

    hud = []
    for race in ['NightElf']:
        hud.extend('UI\\Console\\' + race + '\\' + race + 'UITile0' + str(i) + '.blp' for i in range(1, 5))
        hud.extend(['UI\\Console\\' + race + '\\' + race + 'UI-TimeIndicator.mdx', 'Textures\\' + race + 'UITile-TimeIndicator.blp'])
    selection = string_sections(store.read(r'UI\MiscData.txt'))['SelectionCircle']
    hud.extend([r'UI\Cursor\NightElfCursor.mdx', r'UI\Cursor\NightElfCursor.blp', selection['Texture00'] + '.blp'])
    skins = string_sections(store.read(r'UI\War3skins.txt'))
    skin = next(section for section in skins.values() if 'UnitTipBackground' in section)
    unit_tip = skin['UnitTipBackground'] if store.contains(skin['UnitTipBackground']) else skin['ToolTipBackground']
    autocast_frame = normalize(model_path(next(row['CommandButtonAutocast'] for row in skins.values() if 'CommandButtonAutocast' in row)))
    cooldown_frame = normalize(model_path(next(row['CommandButtonCooldown'] for row in skins.values() if 'CommandButtonCooldown' in row)))
    hud.extend([unit_tip, skin['ToolTipBorder'], autocast_frame, cooldown_frame])
    for name in hud:
        add(name, 'hud')
    for name in ['BTNFelGuardBlue', 'BTNMove', 'BTNStop', 'BTNHoldPosition', 'BTNAttack', 'BTNSkillz']:
        add('ReplaceableTextures\\CommandButtons\\' + name + '.blp', 'hud')
    table_names = [r'TerrainArt\Terrain.slk', r'TerrainArt\CliffTypes.slk', r'TerrainArt\Water.slk', r'Doodads\Doodads.slk', r'Doodads\DoodadMetaData.slk', r'Units\DestructableData.slk', r'Units\DestructableMetaData.slk', r'Units\UnitData.slk', r'Units\UnitUI.slk', r'Units\ItemData.slk', r'Units\UnitMetaData.slk']
    for name in table_names[:3]:
        add(name, 'metadata')
    tables = {name: slk(store.read(name)) for name in table_names if store.contains(name)}
    unit_ui = tables[r'Units\UnitUI.slk']
    for ident in ['H001']:
        model = model_path(unit_ui[ident]['file'])
        add(model, 'models')
        portrait = model[:-4] + '_portrait.mdx'
        if store.contains(portrait):
            add(portrait, 'models')
    for name in [r'ReplaceableTextures\TeamColor\TeamColor' + str(i).zfill(2) + '.blp' for i in range(16)] + [r'ReplaceableTextures\TeamGlow\TeamGlow' + str(i).zfill(2) + '.blp' for i in range(16)]:
        add(name, 'hud')
    add(r'Fonts\NIM_____.ttf', 'hud')
    members = ['war3map.w3e', 'war3map.doo', 'war3map.w3i', 'war3map.w3b', 'war3map.w3d', 'war3mapUnits.doo', 'war3mapMap.blp', 'war3map.wpm']
    for name in members:
        add(name, 'metadata')
    (OUT / 'scene.w3x').write_bytes(scene_archive(store, members[:6]))
    jass = store.read(r'scripts\war3map.j').decode('latin1')
    units = scene_units(jass, unit_ui)
    unit_abilities = slk(store.read(r'Units\UnitAbilities.slk'))
    ability_data = slk(store.read(r'Units\AbilityData.slk'))
    rooted_angle = root_facing(store.read)
    for unit in units:
        abilities = unit_abilities.get(unit['type'], {}).get('abilList', '').split(',')
        roots = [ident for ident in abilities if ability_data.get(ident, {}).get('code') == 'Aroo']
        target_types = tables[r'Units\UnitData.slk'][unit['type']].get('targType', '').split(',')
        unit.update(placed_root(roots, target_types, rooted_angle))
    tavern_ids = ['n01B', 'n01P', 'n0GK', 'n0LJ', 'n01N', 'n007', 'n005', 'n0LI', 'n008', 'n0GJ', 'n01D', 'n0LH']
    names = string_sections(store.read(r'Units\NeutralUnitStrings.txt'))
    taverns = {}
    for unit in units:
        if unit['type'] in tavern_ids:
            raw = names[unit['type']]['Name'].strip(chr(34))
            unit['displayName'] = re.sub(r'\|c[0-9a-fA-F]{8}|\|r', '', raw)
            taverns[unit['type']] = {'id': unit['id'], 'displayName': unit['displayName']}
    if set(taverns) != set(tavern_ids):
        raise ValueError('Tavern name sources are incomplete')
    doodads = doodad_types(store, tables)
    doodad_data = store.read('war3map.doo')
    doodad_count = struct.unpack_from('<I', doodad_data, 12)[0]
    doodad_ids = {doodad_data[16 + i * 42:20 + i * 42].decode('ascii') for i in range(doodad_count)}
    terrain_bytes = store.read('war3map.w3e')
    ramps, terrain_models = terrain_layout(store, terrain_bytes, tables)
    day_model = re.search(r'call SetDayNightModels\("([^"]+)"', jass)
    if not day_model:
        raise ValueError('Missing terrain daylight model')
    ramps['light'] = normalize(model_path(day_model[1].replace(chr(92) * 2, chr(92))))
    terrain_models.add(ramps['light'])
    water = dict(tables[r'TerrainArt\Water.slk'][chr(terrain_bytes[8]) + 'Sha'])
    water['frames'] = [normalize(water['texFile'] + str(i).zfill(2) + '.blp') for i in range(int(water['numTex']))]
    scene = {'units': units, 'heroes': {ident: unit_ui[ident] for ident in ['H001']}, 'doodadTypes': {ident: doodads[ident] for ident in sorted(doodad_ids)}, 'water': water, 'taverns': taverns}
    from interaction_data import interaction_data
    interactions, interaction_resources = interaction_data(store,units)
    scene.update(interactions)
    for path in interaction_resources:
        add(path,'hud')
    from building_splat_data import building_splat_data
    building_marks, splat_resources = building_splat_data(store, units)
    scene.update(building_marks)
    for path in sorted(splat_resources):
        add(path, 'terrain')
    scene['ramps'] = ramps
    scene['selection'] = {'scaleFactor': int(selection['ScaleFactor']), 'baseZ': int(string_sections(store.read(r'Units\MiscData.txt'))['Misc']['SelectionCircleBaseZ']), 'texture': normalize(selection['Texture00'] + '.blp'), 'unitTip': normalize(unit_tip), 'tipBorder': normalize(skin['ToolTipBorder']), 'commandButtonAutocast': autocast_frame, 'commandButtonCooldown': cooldown_frame}
    (OUT / 'scene.json').write_text(json.dumps(scene, indent=2) + '\n')
    print('scene', len(units), flush=True)
    from loading_screen import build_loading_screen
    build_loading_screen(store, OUT)
    from combat_data import CombatData, write_combat
    builder = CombatData(store)
    combat = builder.build()
    for name, data in builder.generated_assets.items():
        digest = hashlib.sha256(data).hexdigest()
        filename = digest + Path(name).suffix
        (OUT / filename).write_bytes(data)
        manifest['assets'][name] = {'file': filename, 'bytes': len(data), 'sha256': digest, 'source': combat['topPanel']['font']['source']}
        manifest['groups']['hud'].append(name)
    write_combat(OUT / 'combat.json', combat)
    for name in combat['resources']:
        add(name, combat_resource_group(name))
    print('combat', len(combat['resources']), flush=True)
    initial_models = [unit['model'] for unit in units if unit['model']]
    for name in dict.fromkeys(initial_models):
        add(name, 'models')
    for name in sorted(doodad_paths(store, doodads)):
        add(name, 'models')
    terrain = store.read('war3map.w3e')
    offset = 13
    tile_count = struct.unpack_from('<I', terrain, offset)[0]
    tiles = [terrain[offset + 4 + i * 4:offset + 8 + i * 4].decode('ascii') for i in range(tile_count)]
    for ident in tiles:
        row = tables[r'TerrainArt\Terrain.slk'][ident]
        add(row['dir'] + '\\' + row['file'] + '.blp', 'terrain')
    for name in water['frames']:
        add(name, 'terrain')
    add(r'TerrainArt\Blight\Felwood_Blight.blp', 'terrain')
    for name in sorted(terrain_models):
        add(name, 'terrain')
    requests = ROOT / '.local/dota/assets/requests.json'
    if requests.is_file():
        for name in json.loads(requests.read_bytes()):
            add(name, 'models')
    manifest['missing'] = sorted(set(missing))
    manifest['summary'] = {'assets': len(manifest['assets']), 'bytes': sum(item['bytes'] for item in manifest['assets'].values()), 'uniqueBytes': sum(item['bytes'] for item in {record['file']: record for record in manifest['assets'].values()}.values())}
    from pathing import build as build_pathing
    build_pathing(store, manifest)
    manifest = json.loads((OUT / 'manifest.json').read_bytes())
    from resource_graph import build_resource_graph
    manifest['resourceGraph'] = build_resource_graph(manifest, combat, store.read, model_dependencies)
    manifest['groups'] = {group: sorted(set(paths)) for group, paths in manifest['groups'].items()}
    (OUT / 'manifest.json').write_text(json.dumps(manifest, sort_keys=True, indent=2) + '\n')
    report = ROOT / '.local/dota/validation/assets'
    report.mkdir(parents=True, exist_ok=True)
    (report / 'extraction.json').write_text(json.dumps({'sources': manifest['sources'], 'summary': manifest['summary'], 'evidence': {a.path.name: a.evidence for a in store.archives}, 'missing': manifest['missing']}, indent=2) + '\n')
    print(json.dumps(manifest['summary']), flush=True)


if __name__ == '__main__':
    main()
