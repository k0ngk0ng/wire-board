import hashlib
import json
import os
from pathlib import Path
import re
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory

if not __debug__:
    raise RuntimeError('Run without -O')

ROOT = Path(__file__).resolve().parents[3]
LOCAL = ROOT / '.local/dota'
OUT = LOCAL / 'validation/sven-strength/native'
DLL = LOCAL / 'source/Game.dll'
ENGINE_HASH = '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
MAP_HASH = '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
PATCH_HASH = 'e57bc7ae2c39458bbdbb404b36f02c365151597bfb2de4a935d292767a8b7526'
JASS_HASH = '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import Archive
from combat_data import apply_abilities
from extract import slk, string_sections


class LocalArchive(Archive):
    def read_range(self, offset, length):
        assert 0 <= offset <= offset + length <= self.path.stat().st_size
        with self.path.open('rb') as source:
            source.seek(offset)
            data = source.read(length)
        assert len(data) == length
        return data


SLOTS = {
    'CAbilityAuraCommand': (0x8feeb4, {0x0c: 0x05fa30, 0x1c: 0x195c50, 0x80: 0x05f940, 0xa4: 0x022bf0, 0xcc: 0x0652f0, 0xe0: 0x02fb30, 0xe4: 0x053b30, 0x1a8: 0x0525f0, 0x1d8: 0x052670, 0x1dc: 0x052680, 0x1f4: 0x0526e0, 0x1f8: 0x0526f0, 0x340: 0x19f970, 0x348: 0x022cb0, 0x34c: 0x0438d0, 0x350: 0x1c99f0}),
    'CBuffAuraCommand': (0x8feb3c, {0x0c: 0x1b5fa0, 0xa4: 0x0d3610, 0x1a8: 0x0525f0, 0x2d4: 0x1b6080, 0x324: 0x0d4d60, 0x33c: 0x1b5f60, 0x34c: 0x0d30d0, 0x350: 0x0d5070, 0x35c: 0x1bc3a0, 0x360: 0x1b5f00, 0x368: 0x1b5f30, 0x36c: 0x1acb20}),
    'CAbilitySpellBook': (0x923fcc, {0xa4: 0x1ed2c0}),
    'CUnit': (0x931934, {0xb8: 0x28b0e0, 0x168: 0x29f3a0, 0x16c: 0x28d4f0}),
    'CInfoPanelIconDamage': (0x93b02c, {0x6c: 0x353820}),
    'CAgentTimer': (0x8784ac, {0x08: 0x477ff0, 0x0c: 0x477d70}),
    'CPoPoInterfLis@NIpse': (0x952e74, {0x0c: 0x4a79a0, 0x20: 0x4a8870, 0x48: 0x4a69b0})
}

CHECKS = {
    'AOac': '''
        1c4b20=8feeb4 195c50=414f6163 05f951=01f7d0 01f7eb=a6f278 05f9a6=01fa50 01fa6b=a6f294
        05f9cc=0d1c80 0d1c8e=052b10 052b31=02e6a0 052b36=0x4c 052b43=052a60 052a7d=0xe4
        265946=a6f2bc 2659a3=a6f274 2659cb=255250 2659d1=[esi],eax 255290=a6f478 2552e2=a6f47c
        265b51=0x20 265b85=0x24 265bb8=0x28 265bec=0x2c 02ea98=0x24 02eb08=0x28 02eb78=0x2c
    ''',
    'targets': '''
        04377a=0x340 19f97a=02fd60 02fd69=0x4c 02fd7b=26d590 26d59b=25d6f0 25d7b6=25d280
        25d2cd=0x24c 25d7ef=25d560 25d59e=2552f0 255355=0x7fe 255383=0xc00000 255393=0xc00000
        25d5a7=andesi,edi 25d5a9=0x7fe 25d5c2=0x3000000 25d644=25d390 25d655=0xc00000
        25d3ca=cmpebp,esi 25d3d0=0x1000 25d3ed=cmpesi,edi 25d3f3=0x2000 25d44b=0x4000
        19f98f=02eac0 19f9b9=02ea50 19f9e1=195ef0 195ef1=0x1e8 195f08=0c9710 195f13=0c9770
        0c9719=0c6f90 0c9779=0c6f90 0c9798=0x06 043808=cmpebx,edi 04380e=IllusionsBestowAuras
        043830=InvisibleUnitsBestowAuras 1acc17=IllusionsGetAttackBonus
    ''',
    'alliance': '''
        25d414=3a3400 3a3411=0x38 25d440=3a36d0 3a36e1=0x78 3d723e=GetPlayerAlliance
        3d7243=3c9d70 3c9d9b=0x04 3c9d9e=0x38 02fd94=28d750 28d758=28d610 28d761=28d6d0
        28d653=0x1d8 28d663=0x1f8 28d66f=28d614 28d6fa=0x1dc 28d70a=0x1f4 28d716=28d6d4
        052670=xoreax,eax 052680=xoreax,eax 0526e0=xoreax,eax 0526f0=xoreax,eax
    ''',
    'clocks': '''
        065219=0418e0 041916=8784ac 05fa1d=053c80 053b66=edx,0x02 053b6f=6ef350 053b76=push0x01
        053b79=0xd01c1 053b89=4778f0 053b9a=aae510 84def0=edx,0x04 84def5=aae510 84defa=6ef350
        053ba9=6efe10 6efe24=6ef100 6efe2e=6eee20 053bb0=0x90 053bc2=0xd01c7 053bd7=474720
        053c5c=043770 05fab0=053c80 05faa3=053cb0 053c91=479160 053ca7=043770 053ccc=043770
        470c89=46e9d0 470c8f=0x14 470c92=46f390 46e9d6=46e520 46e55c=46e370 46e3af=46d520
        46d532=0x0c 46d54c=46cc80 478068=477f80 47807b=0x01 477ddb=0x0c
        46f396=46e9e0 46ea1c=46e910 46e94f=46e480 46e492=0x48 46e4ac=46d570
    ''',
    'sampling': '''
        474787=4794c0 4794fe=4793d0 4794a1=4a7980 47950a=4790c0 4a798c=[eax],edx 4a798e=4a6890
        4a68b3=483270 48327b=0x14 4a68ba=4a66e0 4a68c4=0x4e 4a68cd=0x10 4a79c5=0x190400
        4a69d2=0x400 4a69e0=0x5e736967 4a69e5=4a6010 4a604e=0x20 479178=0x02 4a8878=0x5e736967
        4a8884=shr 4a8889=0xfffffffd 4a8891=4a87f0 4a883e=4a8640 4a8845=4a87a0 4a8852=4a7f70
        4a7fab=4a7d70 4a7db2=0x01 4a7fe1=4a49c0 4a8097=4a7e10 4a811f=0x01 4a8127=0x2c
        4a812c=4a814c 4a8131=4a7e10 4a8147=4a7dd0 4a7e32=0x60706965 472b95=0x60706965
        472bb6=4725d0 472638=0x48 47265d=471fd0
    ''',
    'radius': '''
        263f2d=collision 263f32=0x3f8 260329=0x3f8 2a710b=260320 2a7116=0x19c 29c133=0x19c
        29f3aa=29c110 28b0e0=0x164 28d4f6=0x168 28d50a=aae4f4 28d514=0x05 28d51d=aae4f4
        84de80=edx,0x01 84de85=aae4f4 28d528=0x164 28d535=4766a0 4766b3=0xfd800000
        4766d0=4a7350 4a7359=0x90 47912c=0xfd800000 479133=0x50 4a87e4=4a8580 4a8615=4a8240
        4a82be=4a79e0 4a79f7=0x40 4a79fa=4a7a83 4a7a09=0x90 4a7a26=0x50 4a7a36=6ef000
        4a7a46=6eee20 4a7a5c=38b140 4a7a67=020100 4a7a6e=020000 4a7a75=00c110 00c118=fcompp
        00c11c=0x41 00c11f=00c129 00c129=xoreax,eax
    ''',
    'buffs': '''
        043874=02ee20 043894=0787d0 0788a4=0x34 0788b6=cmpedi,edx 0438a1=0x350 0438ad=0x348
        0438c0=0x34c 042beb=02ee20 0d4d9a=0x34 1c9ab7=0x36c 1acb2e=0d5010 022cbd=0x360
        0438ee=0x350 0d501d=cmpedi,ebx 0d5024=0x04 0d502e=6ef350 0d5037=0d4cb0
        0d4cd2=0x1000000 0d4d0b=0x34c 0d5083=0d2290 0d508a=0d50de 0d508c=0x04
        0d5095=6ef350 0d50a2=0d4ef0 0d4f64=0x34c 0d50ab=07c450 0d50b8=0d2380
        0d50c3=0x35c 1bc3ac=0x33 0d50d3=0x368 1b5f33=1ace70 1b5f51=1acc40
        0d30dc=477d30 0d3101=0xd01c4 0d3109=477a80 1b601d=0d3650 0d3661=0d3130
        0d3134=0xd01c4 0d3159=079cc0
    ''',
    'removal': '''
        3d68b6=UnitRemoveAbility 3d68bb=3c8310 3c8333=0787d0 3c833f=079cc0 079d08=0x1a8
        0525f0=ret 079f34=021250 021255=0xa4 1ed2e5=1e8b90 1e8bb2=0x0b 1e8bf1=079cc0
        022bf4=0d1cd0 022bff=477d30 0d1d12=05f550 05f56e=0xe0 02fb39=477d30
        0d3613=0d2f20 0d2f25=0x33c 0d2f3a=477d30 1b5f64=1ace70 1aced8=negecx
        1acede=0c6c10 3d68ca=UnitMakeAbilityPermanent 3c827f=0x38
    ''',
    'damage': '''
        1c9a27=02eb30 1c9a59=02eac0 1c9a86=02ea50 1acb56=0x400 1b5f1c=1acc40
        1acc6f=0x1e8 1accab=0x0a 1acd6b=1acd73 1acd73=aae4d0 84ddf0=0x3f000000
        1acd82=26d5f0 26d614=0c6d00 0c6d04=0xa0 0c6d0f=0x94 0c6d17=0x88
        0c6d28=aae4d0 0c6d2d=aae4d0 0c6d43=6eee20 0c6d4e=6ef000 0c6d65=6eee20
        0c6d72=6ef000 1acd90=6eee20 1acd9b=6ef000 1acda2=6eec20 6eec4c=shr
        1acdb0=1ace06 1acdd4=0x01 1ace4b=0c6c10 0c6c1d=0xac 0c6bdd=0xa0
    ''',
    'panel': '''
        35fbe2=077fa0 07818e=0x2d4 0781cf=add 1b60b9=0xe4 1b60ce=[edx],esi
        35fd27=0x6c 353895=0c6cb0 35389a=subeax,[ebp] 3538a4=0c6cd0 3538a9=subeax,[ebp]
        0c6cb4=0xac 0c6cbb=0xa0 0c6cc2=0x88 0c6cd4=0x94 0c6cdb=imul 0c6ce3=0xac 0c6cea=0xa0
        3538f5=0x2c 3538ff=0x28 3539f7=push 353a14=addedi,[ebp] 353a23=338ca0
        338cb0=338ce7 338cb2=CFF00FF00 338cb9=CFFFF0000 338cc7=push
    '''
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def inspect_pe(data):
    def u32(offset):
        return struct.unpack_from('<I', data, offset)[0]

    def ptr(offset):
        return u32(offset) - 0x6f000000

    def text(offset):
        start = ptr(offset)
        return data[start:data.index(b'\0', start)].decode('ascii')

    pe = u32(0x3c)
    assert data[pe:pe + 6] == b'PE\0\0L\x01' and ptr(pe + 52) == 0
    section = pe + 24 + struct.unpack_from('<H', data, pe + 20)[0]
    for i, name in enumerate((b'.text', b'.rdata', b'.data')):
        start = section + 40 * i
        assert data.startswith(name, start) and u32(start + 12) == u32(start + 20)
    for name, (table, slots) in SLOTS.items():
        descriptor = ptr(ptr(table - 4) + 12) + 8
        assert data.startswith(('.?AV' + name + '@@\0').encode(), descriptor), name
        for offset, target in slots.items():
            assert ptr(table + offset) == target, (name, hex(offset))
    names = [text(i) for i in (0xa6f274, 0xa6f278, 0xa6f294, 0xa6f298, 0xa6f29c, 0xa6f2a0, 0xa6f2bc)]
    assert names == ['targs', 'Area', 'DataA', 'DataB', 'DataC', 'DataD', 'BuffID']
    flags = {text(i): u32(i + 4) for i in range(0xa6f478, 0xa6f610, 8)}
    assert len(flags) == 51 and flags['friend'] == flags['player'] | flags['allies'] == 0x6000
    assert [flags[key] for key in ('self', 'hero', 'nonhero', 'structure', 'ward', 'ground', 'air')] == [0x1000, 0x400000, 0x800000, 8, 16, 2, 4]
    assert u32(0x9774c8) == 0x800000 and u32(0x84ddf6) == 0x3f000000
    formats = [text(i) for i in (0x3539f8, 0x338cb3, 0x338cba, 0x338cc8)]
    assert formats == ['%d - %d', ' |CFF00FF00+', ' |CFFFF0000', '%d|R']
    return flags, formats


def inspect_code(data, tmp):
    env = dict(os.environ, HOME=str(tmp), TMPDIR=str(tmp), XDG_CACHE_HOME=str(tmp), XDG_CONFIG_HOME=str(tmp))
    anchors = [(group, *token.split('=')) for group, row in CHECKS.items() for token in row.split()]
    evidence = []
    for i in range(0, len(anchors), 100):
        batch = anchors[i:i + 100]
        queries = [f'pd 1 @ 0x6f{offset}' for _, offset, _ in batch]
        command = ';'.join(['e scr.color=0', 'e asm.sub.var=false', *queries])
        raw = subprocess.check_output(['rea', 'execute-rizin-command', str(DLL), command, '--format', 'json'], cwd=ROOT, env=env, timeout=90)
        record = json.loads(raw)
        result = record['normalized_result']
        assert record['subject']['digest']['sha256'] == result['artifact_sha256_after'] == ENGINE_HASH
        assert result['completion_status'] == 'complete' and result['exit_code'] == 0
        assert not result['output_truncated'] and not result['artifact_changed']
        calls = 0
        for group, offset, token in batch:
            match = re.search('0x6f' + offset + r'\s+([a-z][^;\n]*)', result['stdout'])
            assert match, (group, offset)
            instruction = ''.join(match[1].split()).replace('dword', '')
            assert token in instruction, (group, offset, token, instruction)
            if re.fullmatch(r'(call|jmp)0x6f[0-9a-f]{6}', instruction):
                start = int(offset, 16)
                assert data[start] == (0xe8 if instruction.startswith('call') else 0xe9)
                target = start + 5 + struct.unpack_from('<i', data, start + 1)[0]
                assert target == int(instruction[-6:], 16) and token == instruction[-6:], (group, offset)
                calls += 1
        evidence.append({'id': record['evidence_id'], 'checks': len(batch), 'directBranches': calls, 'stdoutSha256': digest(result['stdout'].encode())})
    return {'count': len(anchors), 'evidence': evidence, 'groups': {key: len(row.split()) for key, row in CHECKS.items()}}


def inspect_map(flags, tmp):
    world = LocalArchive(LOCAL / 'provided/DotA v6.83d.w3x', tmp)
    patch = LocalArchive(LOCAL / 'source/War3Patch.mpq', tmp)
    assert (world.sha256, patch.sha256) == (MAP_HASH, PATCH_HASH)
    tables = {key: slk(world.read('Units\\' + key + '.slk')) for key in ('UnitBalance', 'UnitWeapons', 'UnitData', 'AbilityData')}
    abilities = tables['AbilityData']
    apply_abilities(world.read('war3map.w3a'), abilities, slk(patch.read(r'Units\AbilityMetaData.slk')))
    for book, skill, level, rate in [('A0WO', 'A0WM', 1, '1'), ('A0WO', 'A0WE', 2, '1.5'), ('A0WO', 'A0WN', 3, '2'),
                                    ('A31V', 'A31R', 1, '1'), ('A31U', 'A31S', 1, '1.5'), ('A31W', 'A31T', 1, '2'),
                                    ('A2Z7', 'A2Z4', 1, '0.5'), ('A2Z9', 'A2Z5', 1, '0.75'), ('A2Z8', 'A2Z6', 1, '1')]:
        assert abilities[book]['DataA' + str(level)] == skill and abilities[book]['code'] == 'Aspb'
        aura = abilities[skill]
        buff = 'B009' if book == 'A0WO' else 'B0HE' if book.startswith('A2Z') else 'B0HO'
        assert aura['code'] == 'AOac' and aura['BuffID1'] == buff and aura['DataA1'] == rate
        assert aura['DataB1'] == aura['DataC1'] == '1' and 'DataD1' not in aura
        if buff == 'B0HE':
            assert aura['targs1'] == 'air,friend,ground,invulnerable,vulnerable' and aura['Area1'] == '900'
            assert sum(flags[name] for name in aura['targs1'].split(',')) == 0x306006
        else:
            assert aura['targs1'] == 'self'
    base = string_sections(patch.read(r'Units\MiscGame.txt'))['Misc']
    base.update(string_sections(world.read('war3mapMisc.txt'))['Misc'])
    rules = {key: value for key, value in base.items() if 'BestowAuras' in key or key in ('IllusionsGetAttackBonus', 'StrAttackBonus')}
    assert rules['InvisibleUnitsBestowAuras'] == rules['BurrowedUnitsBestowAuras'] == '0'
    assert rules['IllusionsBestowAuras'] == rules['PolymorphedUnitsBestowAuras'] == rules['IllusionsGetAttackBonus'] == '1'
    assert rules['StrAttackBonus'] == '1.0'
    jass = world.read(r'scripts\war3map.j')
    assert digest(jass) == JASS_HASH
    lines = jass.decode('latin1').split('\r')
    for a, b in [('BO', 'BO'), ('CO', 'CO'), ('BO', 'CO'), ('CO', 'BO')]:
        for bit in (0, 4):
            state = 'true' if a == b else 'false'
            assert f'call SetPlayerAlliance({a}[x],{b}[y],ConvertAllianceType({bit}),{state})' in lines[8341:8373]
    assert lines[52419].startswith('function SS3 ') and lines[52432] == 'if IC1(SFI)==false then'
    assert lines[52484:52486] == ['call TriggerRegisterTimerEvent(t,25,false)', 'call TriggerRegisterTimerEvent(t,0.31,false)']
    codes = re.findall(r'call UnitRemoveAbility\(SFI,(\d+)\)', '\n'.join(lines[52419:52478]))
    removed = [int(code).to_bytes(4, 'big').decode() for code in codes]
    assert removed == ['A2Z7', 'A2Z9', 'A2Z8', 'A0WO', 'A31E', 'B009', 'B0DP', 'B0HN', 'B0HO']
    units = {}
    for group, radius in {'H001 H0CQ Usyl': 24, 'esen ugho ebal umtw efon': 16, 'edry unec': 8, 'e00R e011': 144}.items():
        for unit in group.split():
            collision = int(tables['UnitBalance'][unit]['collision'])
            target = tables['UnitData'][unit]['targType']
            weapon = tables['UnitWeapons'][unit]
            assert collision == radius and target == ('structure' if radius == 144 else 'ground')
            assert int(weapon['weapsOn']) > 0
            units[unit] = {'targetType': target, 'collision': collision, 'excludedDistance': 900 + max(1, collision) if target == 'ground' else None,
                           'attack': [int(weapon[key]) for key in ('dmgplus1', 'dice1', 'sides1')]}
    assert units['H001']['attack'] == [36, 1, 3] and tables['UnitBalance']['H001']['STR'] == '23'
    return {'map': MAP_HASH, 'patch': PATCH_HASH, 'jass': JASS_HASH, 'removedAt25s': removed, 'samples': units, 'misc': rules}


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    data = DLL.read_bytes()
    assert digest(data) == ENGINE_HASH
    flags, formats = inspect_pe(data)
    with TemporaryDirectory(dir=OUT) as tmp:
        original = inspect_map(flags, tmp)
        native = inspect_code(data, tmp)
    keys = ('self', 'player', 'allies', 'friend', 'hero', 'nonhero', 'air', 'ground', 'structure', 'ward')
    report = {'passed': True, 'nativeRuntimeObserved': False, 'engine': ENGINE_HASH, 'source': original,
              'vtableSlots': sum(len(slots) for _, slots in SLOTS.values()), 'targetBits': {key: flags[key] for key in keys},
              'formats': formats, 'code': native, 'scriptSha256': digest(Path(__file__).read_bytes())}
    (OUT / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps({'passed': report['passed'], 'nativeRuntimeObserved': False, 'vtableSlots': report['vtableSlots'],
                      'checks': native['count'], 'directBranches': sum(row['directBranches'] for row in native['evidence']),
                      'report': str((OUT / 'result.json').relative_to(ROOT))}))


if __name__ == '__main__':
    main()
