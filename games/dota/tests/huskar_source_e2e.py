import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/huskar'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Supplied English 6.83d H00Q raw objects, hero functions, TFT variants and original effect resources', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import Archive, AssetStore, normalize
    from combat_data import CombatData
    from extract import model_dependencies
    from huskar_data import build_huskar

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
    foreign = combat.resource(r'Units\Human\HeroPaladin\HeroPaladin.mdx')
    kit = build_huskar(combat)
    hero, spells = kit['resolvedHero'], kit['abilities']
    assert hero['id'] == 'H00Q' and hero['properName'] == 'Huskar' and hero['tavern'] == 'n01P' and hero['button'] == [2, 0]
    assert kit['registrationOrder'] == ['S01', 'SI1', 'S11', 'SO1']
    assert hero['abilities'] == ['A0QP', 'A0QN', 'A0QQ', 'A0QR']
    assert hero['primary'] == 'STR' and hero['attackPointMs'] == 400 and hero['castPointMs'] == 300
    assert hero['range'] == 400 and hero['attackProjectileSpeed'] == 1400
    assert hero['model'] == r'units\orc\headhunter\headhunter_v1.mdx'
    assert hero['portrait'] == r'units\orc\headhunter\headhunter_v1_portrait.mdx'
    assert hero['animationProperties'] == ['alternate']
    assert hero['attachmentProperties'] == ['alternate']
    assert kit['appearance']['sequenceNames'][17] == 'Walk Alternate - 1'
    (out / 'hero.mdx').write_bytes(combat.read(hero['model']))
    assert 'Portrait Alternate AlternateEx' in kit['appearance']['portraitSequences']
    assert all(key in kit['explicitSounds'] for key in ['huskarSelect', 'huskarMove', 'huskarAttack', 'huskarReady'])
    assert combat.tables['UnitUI']['H00Q']['file'].lower().endswith('headhunter')
    assert foreign not in kit['resources'] and not any('heropaladin' in name for name in kit['resources'])
    report['cases'].append('H00Q-point42-tavern-button-TFT-v1-portrait-alternate-animation17-and-original-unit-sounds')
    heal, spear, blood, leap = [spells[key] for key in hero['abilities']]
    assert [spell['researchHotkey'] for spell in (heal, spear, blood, leap)] == ['V', 'R', 'B', 'F']
    assert blood['hotkey'] == ''
    assert [s['target'] for s in (heal, spear, blood, leap)] == ['unit', 'unit', 'passive', 'unit']
    assert [s['nativeFields']['code'] for s in (heal, spear, blood, leap)] == ['ANcl', 'AEpa', 'ANde', 'ANcl']
    assert [a['cooldownMs'] for a in heal['levels']] == [25000, 22000, 19000, 16000]
    assert all(a['mana'] == 170 and a['castRange'] == 550 for a in heal['levels'])
    assert heal['marker'] == 'A0QO' and heal['buff']['id'] == 'B080'
    assert heal['effect']['model'] == 'innervitality.mdx' and heal['effect']['attachment'] == 'chest'
    assert heal['periodUs'] == 125000 and heal['evaluations'] == 128 and heal['thresholdBasisPoints'] == 4000
    assert [a['highBasisPoints'] for a in heal['levels']] == [500, 1000, 1500, 2000]
    assert [a['lowBasisPoints'] for a in heal['levels']] == [2000, 4000, 6000, 8000]
    assert heal['baseHundredths'] == 1000 and heal['ticksPerSecond'] == 8
    report['cases'].append('HK3-HX3-captured-rank-and-current-attribute-128-pulses-at125ms')
    assert spear['projectile']['model'] == r'abilities\weapons\flamingarrow\flamingarrowmissile.mdx'
    assert spear['projectile']['speed'] == 1050 and spear['projectile']['homing']
    assert spear['marker'] == 'B081' and spear['costHundredths'] == 1500 and spear['minimumHundredths'] == 100
    assert spear['autocast']['onOrder'] == 'poisonarrows' and spear['autocast']['offOrder'] == 'unpoisonarrows'
    assert spear['autocast']['defaultEnabled'] is False
    assert spear['periodUs'] == 1000000 and spear['evaluations'] == 8
    assert [a['tickHundredths'] for a in spear['levels']] == [500, 1000, 1500, 2000]
    assert all(a['mana'] == 0 and a['castRange'] == 450 for a in spear['levels'])
    assert spear['effect']['model'] == r'abilities\spells\other\breathoffire\breathoffiredamage.mdx'
    report['cases'].append('HP3-on-hit-payment-with-one-HP-floor-and-HM3-live-rank-stack-timers')
    assert blood['minimum'] == 1 and blood['maximum'] == 14 and blood['stepPercent'] == 7
    assert blood['periodUs'] == 500000 and blood['disabledBuff'] == 'BNdo' and blood['lowLifePercent'] == 40
    assert [level['speedPerStack'] for level in blood['levels']] == [14, 16, 18, 20]
    assert [level['resistancePerStack'] for level in blood['levels']] == [4, 5, 6, 7]
    assert [bit['value'] for bit in blood['speedBits']] == [2 ** n for n in range(9)]
    assert len(blood['books']) == 24 and blood['bookDivisor'] == 4
    assert [book['takenBasisPoints'] for book in blood['books']] == [10000 - 400 * n for n in range(1, 25)]
    assert [v['attachment'] for v in blood['effects']] == ['left weapon', 'right weapon']
    report['cases'].append('Z23-G81-Z13-integer-stacks-AIas-bitbank-24-AIdd-books-and-both-weapon-models')
    assert leap['stepDistance'] == 15 and leap['periodUs'] == 15000 and leap['impactDistance'] == 125 and leap['displacementLimit'] == 1400
    assert leap['animationIndex'] == 17 and leap['timeScaleMilli'] == 3000
    assert leap['immunity'] == ['A0ST', 'A0SU'] and leap['proxy']['id'] == 'e00E' and leap['slow']['ability'] == 'A0QU'
    assert leap['slow']['buff']['id'] == 'B083' and leap['interruptIntegers'] == [4293, 4303]
    assert len(leap['interruptBuffs']) == 30 and leap['scepter']['ability'] == 'A1B3' and 'I0IO' in leap['scepter']['itemIds']
    assert leap['selfBasisPoints'] == 3500 and leap['targetBasisPoints'] == 3500 and leap['scepter']['targetBasisPoints'] == 6500
    assert all(level['cooldownMs'] == 12000 for level in leap['levels'])
    assert all(level['cooldownMs'] == 4000 for level in spells['A1B3']['levels'])
    assert [level['slowMs'] for level in leap['levels']] == [4000, 5000, 6000]
    assert [level['slowBasisPoints'] for level in leap['levels']] == [4000, 5000, 6000]
    assert leap['targetEffect']['model'] == r'effects\lifebreak.mdx'
    assert [e['attachment'] for e in leap['chargeEffects']] == ['hand right alternate', 'hand left alternate']
    report['cases'].append('HW3-HV3-HZ3-HG3-strict-boundaries-immunity-A0QU-current-LIFE-and-A1BI-upgrade')
    remaining = set(kit['resources'])
    members = {}
    while remaining:
        name = remaining.pop()
        content = combat.read(name)
        members[name] = combat.members[name]
        for dependency in model_dependencies(content):
            path = normalize(dependency)
            assert combat.store.contains(path), path
            if path not in members:
                remaining.add(path)
    assert members and set(kit['resources']) <= combat.resources and kit['pendingNativeChecks']
    assert kit['nativeRuntimeObserved'] is False
    report.update(passed=True, resources=members, functions=combat.functions, pendingNativeChecks=kit['pendingNativeChecks'])
    report['cases'].append('recursive-original-model-and-sound-resource-closure')
    (out / 'data.json').write_text(json.dumps(kit, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report['resources'])}))
