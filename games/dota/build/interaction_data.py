import hashlib
import struct
from archive import normalize
from extract import string_sections


def unit_shadow(row):
    name = row.get('unitShadow', '_')
    if not name or name == '_':
        return None
    return {'texture': normalize(r'ReplaceableTextures\Shadows' + '\\' + name + '.blp'), 'width': int(row.get('shadowW', 0)), 'height': int(row.get('shadowH', 0)), 'offsetX': int(row.get('shadowX', 0)), 'offsetY': int(row.get('shadowY', 0)), 'onWater': row.get('shadowOnWater') == '1'}


def building_origin(body):
    if body[:4] != b'BLP1' or struct.unpack_from('<II', body, 4) != (1, 8):
        raise ValueError('Unexpected original building shadow encoding')
    width, height = struct.unpack_from('<II', body, 12)
    offset = struct.unpack_from('<I', body, 28)[0]
    if width > 128 or height > 128 or offset + 2 * width * height > len(body):
        raise ValueError('Unexpected original building shadow shape')
    origins = []
    for index, palette in enumerate(body[offset:offset + width * height]):
        blue, green, red, _ = body[156 + palette * 4:160 + palette * 4]
        if red == 255 and green == 0 and blue == 0:
            origins.append([index % width, index // width])
    if len(origins) != 1:
        raise ValueError('Missing unique red building shadow origin')
    return width, height, origins[0]


def interaction_data(store, units):
    commands = string_sections(store.read(r'Units\CommandFunc.txt'))
    skins = string_sections(store.read(r'UI\War3skins.txt'))
    common = next(v for v in skins.values() if 'CommandAttack' in v)
    rows = {}
    resources = set()
    for name in ['CmdMove','CmdStop','CmdHoldPos','CmdAttack','CmdPatrol','CmdSelectSkill','CmdCancel']:
        row = commands[name]
        pos = row.get('Buttonpos', row.get('ButtonPos'))
        icon = normalize(common[row['Art']])
        resources.add(icon)
        rows[name] = {'button':list(map(int,pos.split(','))),'icon':icon}
    cursor = {
        'normal':{'sequence':'Normal','frames':[[0,96,32,32]],'hotspot':[8,0]},
        'target':{'sequence':'Target','frames':[[32,96,32,32]],'hotspot':[16,16]},
        'enemy':{'sequence':'TargetSelect','frames':[[i*32,64,32,32]for i in range(8)],'hotspot':[16,16]},
        'invalid':{'sequence':'InvalidTarget','frames':[[64,96,32,32]],'hotspot':[16,16]},
    }
    cursor_model = r'UI\Cursor\NightElfCursor.mdx'
    cursor_source = {'model': cursor_model, 'sha256': hashlib.sha256(store.read(cursor_model)).hexdigest()}
    shadows = []
    unit_shadows = []
    for unit in units:
        shadow = unit_shadow(unit['fields'])
        if shadow and shadow['width'] > 0 and shadow['height'] > 0:
            resources.add(shadow['texture'])
            unit_shadows.append({'id': unit['id'], **shadow})
        name = unit['fields'].get('buildingShadow', '_')
        if name == '_':
            continue
        texture = normalize(r'ReplaceableTextures\Shadows'+'\\'+name+'.blp')
        if not store.contains(texture):
            raise ValueError('Missing original building shadow '+name)
        body = store.read(texture)
        width, height, origin = building_origin(body)
        resources.add(texture)
        shadows.append({'id':unit['id'],'texture':texture,'x':unit['x'],'y':unit['y'],'width':width*32,'height':height*32,'originPixel':origin})
    area = normalize(next(v['PlacementCursor']for k,v in skins.items()if 'nightelf' in k.lower() and 'PlacementCursor' in v))
    resources.add(area)
    shadow_color = next(value['ShadowImageColor'] for value in string_sections(store.read(r'UI\MiscData.txt')).values() if 'ShadowImageColor' in value)
    resources.add('war3map.shd')
    return {'commands':rows,'cursors':cursor,'cursorSource':cursor_source,'shadows':shadows,'unitShadows':unit_shadows,'shadowColor':list(map(int,shadow_color.split(','))),'targetAreaTexture':area}, resources
