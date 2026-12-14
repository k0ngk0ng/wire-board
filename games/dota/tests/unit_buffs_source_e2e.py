import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/unit-panel/buffs'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Supplied English 6.83d Visible unit status icons and tooltip map source', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import Archive, AssetStore, normalize
    from combat_data import CombatData
    from extract import string_sections
    import re
    from extract import slk
    import struct
    import zlib
    from combat_data import clean
    from economy_data import rawcode

    class LocalArchive(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            shared = root / '.local/dota/cache/mpq'
            cached, metadata = shared / (prefix + '.bin'), shared / (prefix + '.json')
            if cached.is_file() and metadata.is_file():
                data, record = cached.read_bytes(), json.loads(metadata.read_bytes())
                if len(data) == length and hashlib.sha256(data).hexdigest() == record['sha256']:
                    self.evidence[prefix] = record['evidence_id']
                    return data
            return super().read_range(offset, length)

    class LocalStore(AssetStore):
        def __init__(self):
            self.root = root
            paths = [root / '.local/dota/provided/DotA v6.83d.w3x', *(root / '.local/dota/source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
            self.archives = [LocalArchive(path, out / 'archive-workspace') for path in paths if path.is_file()]
            self.sources = {}

    combat = CombatData(LocalStore())
    source = combat.store.archives[0]
    assert source.sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    script = combat.read(r'scripts\war3map.j')
    assert hashlib.sha256(script).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    report['map'] = {'path': str(source.path.relative_to(root)), 'sha256': source.sha256, 'reaRangeEvidence': source.evidence}
    data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
    assert len(data['heroes']) == 112 and len(data['abilities']) >= 642 and len(data['itemCatalog']) >= 313
    script_keys = ['SL3', 'SK3', 'SS3', 'S33', 'NS3', 'DO4', 'DI4']
    source_code = {key: combat.function(key) for key in script_keys}
    assert 'call AX1(GetEnumUnit(),E1I,1,8,1110458966)' in source_code['SK3']
    assert 'call IA1(SFI,1093687119)' in source_code['SS3']
    assert 'call IA1(P8I,1093818699)' in source_code['S33'] and 'call IA1(I01,1093744966)' in source_code['NS3']
    assert 'Defensive Barrier big.mdx' in source_code['DO4'] and 'DestroyEffect' in source_code['DI4']
    abilities = combat.tables['AbilityData']
    assert all('A1F4' in abilities[key]['DataA1'].split(',') for key in ['A1F6', 'A1F7', 'A1F3', 'A1F5'])
    assert abilities['A1F4']['BuffID1'] == 'B0BV'
    assert abilities['A1WH']['BuffID1'] == 'B0DP'
    assert all(abilities[abilities['A0WO']['DataA' + str(n)]]['BuffID1'] == 'B009' for n in [1, 2, 3])
    assert abilities[abilities['A2YK']['DataA1']]['BuffID1'] == 'B0HD' and abilities['A19F']['BuffID1'] == 'B0BB'
    assert not any('B05S' in value.split(',') for row in abilities.values() for field, value in row.items() if field.startswith('BuffID'))
    report['jass'] = {key: combat.functions[key] for key in script_keys}
    report['cases'].append('Original spellbooks, script timers, attack aura, sniper slows and model-only Aphotic Shield')
    engine = (root / '.local/dota/source/Game.dll').read_bytes()
    digest = hashlib.sha256(engine).hexdigest()
    assert digest == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'

    def pointer(offset):
        return struct.unpack_from('<I', engine, offset)[0] - 0x6f000000

    def immediate(method):
        assert engine[method] == 0xb8 and engine[method + 5] == 0xc3
        return struct.unpack_from('<I', engine, method + 1)[0]

    def call(offset):
        assert engine[offset] == 0xe8
        return offset + 5 + struct.unpack_from('<i', engine, offset + 1)[0]

    def verify_type(table, code, name):
        assert rawcode(immediate(pointer(table + 0x1c))) == code
        address = immediate(pointer(table + 0x58)) - 0x6f000000
        assert engine[address:address + len(name) + 1] == name.encode('ascii') + b'\0'

    assert engine[0x372af9:0x372afc] == bytes.fromhex('8b7e34')
    assert engine[0x372b13:0x372b1b] == bytes.fromhex('39bd340100007410')
    assert engine[0x372b21:0x372b26] == bytes.fromhex('83f90872dc')
    assert engine[0x372b53:0x372b6b] == bytes.fromhex('8b82e40100008bceffd085c0b8509e936f7505b8449e936f')
    assert engine[0x939e50:0x939e5a] == b'|cff00ff00' and engine[0x939e44:0x939e4e] == b'|cffff0000'
    assert engine[0x0d4d9a:0x0d4d9d] == bytes.fromhex('894634')
    assert abilities['A1F4']['code'] == abilities['A2YL']['code'] == 'Aasl'
    assert all(abilities[code]['code'] == 'AOac' for code in ['A0WM', 'A0WE', 'A0WN'])
    verify_type(0x9010c4, 'Aasl', 'CAbilityAuraSlow')
    verify_type(0x8feeb4, 'AOac', 'CAbilityAuraCommand')
    assert pointer(0x9010c4 + 0x350) == 0x1c9de0 and call(0x1c9dee) == 0x042b20
    assert call(0x1c9df3) == 0x1c7b70 and rawcode(immediate(call(0x1c7ba8))) == 'Basl'
    assert pointer(0x8feeb4 + 0x350) == 0x1c99f0 and call(0x1c99ff) == 0x042b20
    assert call(0x1c9a04) == 0x1c7760 and rawcode(immediate(call(0x1c7798))) == 'BOac'
    classes = [('Basl', 'CBuffAuraSlow', 0x900d4c, ['B0BV', 'B0HD'], False),
               ('BOac', 'CBuffAuraCommand', 0x8feb3c, ['B009', 'B0HO', 'B0HE'], True),
               ('BPSE', 'CBuffPause', 0x8b3bec, ['BPSE'], False),
               ('BSTN', 'CBuffStun', 0x8b3884, ['BSTN'], False)]
    report['native'] = {'sha256': digest, 'selection': '0x6f372af9', 'aliasComparison': '0x6f372b13', 'limit': 8,
                        'titleBranch': '0x6f372b53', 'classes': {}}
    for code, name, table, aliases, positive in classes:
        verify_type(table, code, name)
        assert pointer(table + 0x1c8) == 0x0d1ae0 and pointer(table + 0x324) == 0x0d4d60
        signed = pointer(table + 0x1e4)
        if positive:
            assert immediate(signed) == 1
        else:
            assert engine[signed:signed + 3] == bytes.fromhex('33c0c3') and immediate(pointer(table + 0x1e0)) == 1
        report['native']['classes'][name] = {'code': code, 'table': hex(0x6f000000 + table), 'aliases': aliases,
                                             'polarity': hex(0x6f000000 + signed), 'color': '#00ff00' if positive else '#ff0000'}
    report['cases'].append('1.26 status aliases, eight slots, AuraSlow, AuraCommand, Pause and Stun title colors')
    source_rows = slk(combat.read(r'Units\AbilityBuffData.slk'))
    assert len(source_rows) >= 830
    art, tips = {}, {}
    for kind in ['Common', 'Item', 'Human', 'Orc', 'Undead', 'NightElf', 'Neutral', 'Campaign']:
        for name, result in [('Func', art), ('Strings', tips)]:
            path = 'Units\\' + kind + 'Ability' + name + '.txt'
            if combat.store.contains(path):
                result.update({key: {field.lower(): value for field, value in row.items()} for key, row in string_sections(combat.read(path)).items() if key.startswith('B')})
    assert 'buffart' not in art.get('BNss', {}) and tips['BNss']['bufftip'] == 'Spell Shield'
    report['internalIndicators'] = {}
    for id in ['BOac', 'Bdcm', 'Bdtm', 'B090', 'BOww', 'BNin', 'BUsp', 'Bust', 'Bdcl', 'Bdtl']:
        icon = clean(art.get(id, {}).get('buffart', ''))
        name = clean(tips.get(id, {}).get('bufftip', ''))
        assert not icon or not name, id
        report['internalIndicators'][id] = {'iconPresent': bool(icon), 'namePresent': bool(name)}
    assert tips['B0DP']['bufftip'] == tips['B009']['bufftip'] and art['B0DP']['buffart'] != art['B009']['buffart']
    assert not combat.store.contains(art['B0DW']['buffart']) and not combat.store.contains(art['B054']['buffart'])
    report['cases'].append('Separate Common and Item profiles, no invented icon for hidden or absent original art')
    from unit_buffs import build_unit_buffs
    before = set(combat.resources)
    body = build_unit_buffs(combat, data)
    rows = body['rows']
    assert body['timers'] == {'warcry': 'B0BV', 'strength': 'B009', 'shrapnel': 'B0BB', 'headshot': 'B0HD'}
    assert body['regeneration'] == {'4000/0': 'B02Z', '0/375': 'BIrm', '4500/2333': 'B04A'}
    assert all(id in rows for id in ['B009', 'B0BV', 'B07U', 'B07V', 'B0BB', 'B0HD', 'B0BI', 'B014', 'B041', 'B0BT', 'B0BU', 'B01P', 'B01Q', 'B01R', 'B01S', 'B0FP', 'BNsi', 'B031', 'B01W', 'B0A9', 'BCtc', 'B04A', 'B02Z', 'BIrm', 'BPSE', 'BSTN'])
    assert all(id not in rows for id in ['B05S', 'B0DP', 'B0BZ', 'BTLF', 'B054', 'B0DW', 'BNss', 'A1WH', 'A0WO', 'A2IS', 'A0X6', 'A1F4'])
    assert rows['BPSE'][1:] == ['Stunned', 'This unit will not move.']
    assert rows['B0HO'] == rows['B0HE'] == rows['B009']
    assert rows['B009'][1:] == ["God's Strength", "This unit's damage is increased."]
    assert rows['B01R'][1:] == ['Haste'] and rows['B01Q'][1:] == ['Invisibility']
    assert rows['B0BI'][1:] == ['Linken Sphere', 'The next spell cast on you will be blocked.']
    assert rows['B07U'][0].endswith(r'\btnsilencersilence.blp')
    report['cases'].append('Registered visible statuses, no hidden timers or transform duplicates, original empty tooltip retained')
    def plain(value):
        return clean(value).replace('|n', '\n').strip()
    icons = {}
    for id, values in rows.items():
        assert re.fullmatch(r'B[a-zA-Z0-9]{3}', id) and id in art and id in tips, id
        if id not in source_rows:
            assert id in ['Bdbb', 'Bdbl', 'Bdbm', 'Bsta'] and id in json.dumps(data['abilities']), id
        assert len(values) in [2, 3] and all(isinstance(value, str) and value for value in values), id
        path = art[id]['buffart'].lower()
        if not combat.store.contains(path):
            path = path.removesuffix('.tga') + '.blp'
        assert values[0] == normalize(path) and values[0].endswith('.blp'), id
        assert values[1] == plain(tips[id]['bufftip']), id
        assert (values[2] if len(values) == 3 else '') == plain(tips[id].get('buffubertip', '')), id
        assert not re.search(r'\|[crn]|TRIGSTR_', ''.join(values[1:]), re.I), id
        if path not in icons:
            obj = combat.read(path)
            assert obj[:4] == b'BLP1', path
            width, height = struct.unpack_from('<II', obj, 12)
            assert width > 0 and height > 0
            icons[path] = {'bytes': len(obj), 'width': width, 'height': height, 'sha256': hashlib.sha256(obj).hexdigest(), 'archive': combat.members[path]['archive']}
    effects = body['regenerationEffects']
    expected = {'B02Z': (r'effects\sapphiricboost.mdx', 'chest', 67, 533),
                'BIrm': (r'abilities\spells\other\anrl\anrltarget.mdx', 'origin', 0, 1200),
                'B04A': (r'abilities\spells\items\scrollofrejuvenation\scrollmanahealth.mdx', 'chest', 2133, 100)}
    assert set(effects) == set(expected)
    for buff, (model, attachment, birth, stand) in expected.items():
        entry = effects[buff]
        assert entry['model'] == model and entry['attachment'] == attachment
        sequences = entry['nativeSequences']
        assert sequences.get('birth', {}).get('durationMs', 0) == birth
        assert sequences['stand']['durationMs'] == stand and sequences['death']['durationMs'] == 100
        assert combat.read(model).startswith(b'MDLX')
    assert combat.resources - before == (set(icons) | {profile[0] for profile in expected.values()}) - before
    encoded = json.dumps(body, separators=(',', ':')).encode()
    assert len(rows) < len(source_rows) // 2 and len(encoded) < 80000
    existing = set(data['resources'])
    added = sorted(set(icons) - existing)
    assert len(added) < 15
    report['resources'] = {'registered': len(rows), 'sourceObjects': len(source_rows), 'uniqueIcons': len(icons), 'newIcons': added,
                           'newBytes': sum(icons[path]['bytes'] for path in added), 'jsonBytes': len(encoded), 'compressedBytes': len(zlib.compress(encoded, 9))}
    report['cases'].append('All declared BLP members and tooltip fields verified, compact subset and three native regeneration models')
    report['icons'] = icons
    report['sourceMembers'] = {key: info for key, info in combat.members.items() if key.endswith('AbilityBuffData.slk') or re.search(r'Ability(?:Strings|Func).txt$', key)}
    report['skills'] = {'heroes': len(data['heroes']), 'abilities': len(data['abilities']), 'items': len(data['itemCatalog'])}
    report['currentMainMatches'] = data.get('unitBuffs') == body
    (out / 'data.json').write_bytes(encoded + b'\n')
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': len(report['cases']), 'resources': report['resources'], 'main': report['currentMainMatches']}))
