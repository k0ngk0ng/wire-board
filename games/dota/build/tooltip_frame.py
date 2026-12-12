from decimal import Decimal
import hashlib
import re
import struct

from extract import string_sections


def build_tooltip_frame(combat, data):
    engine = (combat.store.root / '.local/dota/source/Game.dll').read_bytes()
    digest = hashlib.sha256(engine).hexdigest()
    if digest != '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c':
        raise ValueError('Unknown Warcraft III 1.26.0.6401 command tooltip layout')
    pe = struct.unpack_from('<I', engine, 60)[0]
    base = struct.unpack_from('<I', engine, pe + 52)[0]
    first = pe + 24 + struct.unpack_from('<H', engine, pe + 20)[0]
    sections = [struct.unpack_from('<8sIIII', engine, first + index * 40) for index in range(struct.unpack_from('<H', engine, pe + 6)[0])]

    def address(offset):
        pointer = struct.unpack_from('<I', engine, offset)[0] - base
        section = next(row for row in sections if row[2] <= pointer < row[2] + row[3])
        return pointer - section[2] + section[4]

    def key(offset):
        start = address(offset)
        return engine[start:engine.index(0, start)].decode('ascii')

    def pixels(offset, kind='f'):
        value = struct.unpack_from('<' + kind, engine, address(offset + 2))[0]
        thousandths = round(value * 2000000)
        return thousandths / 1000 if thousandths % 1000 else thousandths // 1000

    def color(offset):
        value = struct.unpack_from('<I', engine, offset)[0]
        if value >> 24 != 255:
            raise ValueError('Unexpected CToolTipWar3 color alpha')
        return '#' + format(value & 0xffffff, '06x')

    skin = string_sections(combat.read(r'UI\War3skins.txt'))['Default']
    custom = string_sections(combat.read('war3mapSkin.txt').removeprefix(b'\xef\xbb\xbf'))
    skin.update(custom['CustomSkin'])
    heights = string_sections(combat.read(r'UI\MiscUI.txt'))['FontHeights']
    master = data['topPanel']['font']
    for offset in [0x365c0d, 0x365cdb, 0x365edf, 0x366053]:
        if skin[key(offset)].lower() != master['source'].lower():
            raise ValueError('Command and resource panel MasterFont mismatch')

    def font_size(offset):
        height = Decimal(heights[key(offset)].split('//', 1)[0].strip())
        value = height * 2000
        if value != value.to_integral_value():
            raise ValueError('Unexpected fractional command font height')
        return int(value)

    if key(0x365cbe) != key(0x366036):
        raise ValueError('Original command tooltip paragraph fonts differ')
    font = {'file': master['file'], 'name': font_size(0x365bf0), 'desc': font_size(0x365cbe), 'cost': font_size(0x365ec6)}
    icons = {}
    table = address(0x3661ee)
    for index, name in enumerate(['mana', 'gold', 'lumber', 'supply']):
        field = key(table + index * 4)
        if field != 'ToolTip' + name.title() + 'Icon':
            raise ValueError('Unexpected command cost icon order')
        icons[name] = combat.resource(skin[field])

    if engine[0x2f48a4:0x2f48a6] != b'\xd9\xee' or engine[0x2f48b7:0x2f48bc] != b'\x6a\x08\x52\x6a\x08':
        raise ValueError('Expected CGameUI bottom-right zero-X anchor')
    padding = pixels(0x365c4f)
    text_width = pixels(0x3660d7)
    if text_width != pixels(0x3660ec) or text_width != pixels(0x3663e6, 'd') or padding != -pixels(0x365c3a):
        raise ValueError('Original CUberToolTipWar3 frame constraints changed')
    layout = {
        'right': 0, 'bottom': pixels(0x2f488d), 'textWidth': text_width,
        'minWidth': text_width + pixels(0x366406, 'd'), 'padding': padding,
        'edgeSize': pixels(0x365b52), 'inset': pixels(0x365b5c),
        'iconSize': pixels(0x365d8f), 'iconTop': -pixels(0x365dee),
        'iconTextGap': pixels(0x365e7f), 'costGap': pixels(0x365e23),
        'costHeight': pixels(0x36632e, 'd'), 'paragraphGap': pixels(0x36637e, 'd'),
    }
    colors = {'name': color(0x365c31), 'desc': color(0x365cff), 'cost': color(0x365d51), 'uber': color(0x366077)}
    if address(0x93ec20) != 0x34f740 or address(0x93ec24) != 0x337320 or engine[0x60b4d9:0x60b4de] != b'\x8b\x42\x5c\xff\xd0':
        raise ValueError('CCommandButton mouse focus dispatch changed')

    strings = combat.read(r'UI\FrameDef\GlobalStrings.fdf').decode('utf-8-sig')
    messages = string_sections(combat.read(r'Units\CommandStrings.txt'))['Errors']
    messages.update(custom['Errors'])

    def label(offset):
        name = key(offset)
        if name in custom['FrameDef']:
            return custom['FrameDef'][name].encode('latin1').decode('utf-8')
        entry = re.search(r'^\s*' + re.escape(name) + r'\s+"([^"]*)",', strings, re.M)
        if not entry:
            raise ValueError('Missing Warcraft command tooltip string ' + name)
        return entry[1]

    labels = {
        'requires': label(0x208ed7), 'requiredLevel': label(0x208ee7), 'levelFormat': key(0x208f05),
        'outOfStock': label(0x04e805), 'cooldownStock': label(0x04e7f0), 'level': label(0x34aefc),
        'itemUse': label(0x369dfd), 'itemPawn': label(0x369d65), 'itemNameHotkey': label(0x369dce),
    }
    errors = {name: messages[key(offset)].encode('latin1').decode('utf-8') for name, offset in [('gold', 0x2f3325), ('mana', 0x2f3335), ('lumber', 0x2f332d)]}
    data['tooltipFrame'] = {
        'background': combat.resource(skin[key(0x365b27)]), 'border': combat.resource(skin[key(0x365b17)]),
        'icons': icons, 'font': font, 'layout': layout, 'colors': colors, 'labels': labels, 'errors': errors,
        'delayMs': 0, 'hideDelayMs': 0, 'engineSha256': digest, 'nativeRuntimeObserved': False,
    }
    return data['tooltipFrame']
