from decimal import Decimal
import re
import struct

from extract import string_sections


def native_death_sequences(data):
    if data is None:
        return []
    if len(data) < 4 or data[:4] != b'MDLX':
        raise ValueError('Original death model header is invalid')
    offset = 4
    sequences = []
    while offset < len(data):
        if offset + 8 > len(data):
            raise ValueError('Original death model chunk header is truncated')
        kind, size = struct.unpack_from('<4sI', data, offset)
        end = offset + 8 + size
        if end > len(data):
            raise ValueError('Original death model chunk is truncated')
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Original death sequence record is malformed')
            for index, cursor in enumerate(range(offset + 8, end, 132)):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('latin1')
                if re.search(r'\b(death|decay|dissipate)\b', name, re.IGNORECASE):
                    begin, finish = struct.unpack_from('<II', data, cursor + 80)
                    if finish < begin:
                        raise ValueError('Original death sequence interval is reversed')
                    sequences.append({'index': index, 'name': name, 'beginMs': begin, 'endMs': finish, 'durationMs': finish - begin, 'nonLooping': struct.unpack_from('<I', data, cursor + 92)[0]})
        offset = end
    return sequences


def build_native_death_rules(combat):
    base_path, map_path = r'Units\MiscData.txt', 'war3mapMisc.txt'
    base = string_sections(combat.read(base_path)).get('Misc', {})
    overlay = string_sections(combat.read(map_path)).get('Misc', {})
    fields = {'boneDecayMs': 'BoneDecayTime', 'structureDecayMs': 'StructureDecayTime', 'decayMs': 'DecayTime', 'dissipateMs': 'DissipateTime', 'bulletDeathMs': 'BulletDeathTime', 'effectDeathMs': 'EffectDeathTime'}
    result = {'fields': {}, 'nativeTimingObserved': False}
    for key, field in fields.items():
        source = map_path if field in overlay else base_path
        row = overlay if field in overlay else base
        if field not in row:
            result[key] = None
            result['fields'][key] = {'field': field, 'source': None}
            continue
        result[key] = int(Decimal(row[field]) * 1000)
        result['fields'][key] = {'field': field, 'source': source}
    return result
