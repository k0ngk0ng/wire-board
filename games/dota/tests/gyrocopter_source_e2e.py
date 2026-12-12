import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/gyrocopter'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Supplied English 6.83d E02N raw objects, hero functions, Flak Cannon variants and original effect resources', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import Archive, AssetStore, normalize
    from combat_data import CombatData
    from extract import model_dependencies
    from gyrocopter_data import build_gyrocopter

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
    kit = build_gyrocopter(combat)
    hero, spells = kit['resolvedHero'], kit['abilities']
    assert hero['id'] == 'E02N' and hero['name'] == 'Gyrocopter' and hero['properName'] == 'Aurel Vlaicu'
    assert hero['tavern'] == 'n01N' and hero['button'] == [3, 2] and hero['abilities'] == ['A1SO', 'A1SQ', 'A229', 'A1T5']
    assert hero['model'] == r'units\human\gyrocopter\gyrocopter_v1.mdx' and hero['portrait'].endswith(r'\gyrocopter_v1_portrait.mdx')
    assert hero['movementType'] == 'hover' and hero['defaultFlyHeightFixed'] == 230 * 256
    assert hero['primary'] == 'AGI' and hero['attackPointMs'] == 200 and hero['castPointMs'] == 300
    assert hero['range'] == 365 and hero['moveSpeed'] == 315 and hero['attackProjectileSpeed'] == 3000
    assert hero['projectile'] == r'abilities\weapons\rifle\rifleimpact.mdx'
    assert hero['shadow']['texture'].endswith(r'\shadowflyer.blp') and hero['shadow']['width'] == 160
    assert kit['registrationOrder'] == ['RK1', 'RL1', 'RM1', 'RN1']
    assert kit['appearance']['sequences']['stand 3']['durationMs'] == 2667 and kit['appearance']['sequences']['death']['durationMs'] == 1934
    assert all(key in kit['explicitSounds'] for key in ['gyrocopterSelect', 'gyrocopterMove', 'gyrocopterAttack', 'gyrocopterReady'])
    assert foreign not in kit['resources'] and not any('proudmoore' in name for name in kit['resources'])
    original = [spells[key] for key in hero['abilities']]
    assert [a['target'] for a in original] == ['none', 'unit', 'none', 'point']
    assert [a['researchHotkey'] for a in original] == ['R', 'E', 'F', 'C']
    assert [a['nativeFields']['code'] for a in original] == ['ANcl', 'AOcl', 'AEfk', 'AHbz']
    report['cases'].append('WF1 point 48, E02N E02O, base attack, original TFT hover model and voices')
    spray, missile, flak, down = original
    assert [a['cooldownMs'] for a in spray['levels']] == [7000, 6500, 6000, 5500]
    assert all(a['mana'] == 90 and a['damageRadius'] == 400 and a['periodUs'] == 100000 for a in spray['levels'])
    assert [a['damageHundredths'] for a in spray['levels']] == [1100, 1500, 1900, 2300]
    assert spray['marker'] == 'A1SP' and spray['durationUs'] == 3000000 and spray['sprayFields']['code'] == 'Apxf'
    assert spray['projectile']['model'] == r'war3mapimported\tinkerrocketmissile_2.mdx'
    assert spray['projectile']['speed'] == 900 and spray['projectile']['homing']
    assert len(spray['projectile']['nativeSequences']) == 11
    report['cases'].append('ML5, MK5 and Apxf lifetime, four levels and original projectile')
    assert [a['cooldownMs'] for a in missile['levels']] == [20000, 17000, 14000, 11000]
    assert [a['mana'] for a in missile['levels']] == [120, 130, 140, 150]
    assert all(a['castRange'] == 1050 for a in missile['levels'])
    assert [a['unit'] for a in missile['levels']] == ['h0CG', 'h0C1', 'h0CF', 'h0CH']
    assert [a['stunMs'] for a in missile['levels']] == [2200, 2400, 2600, 2800]
    assert [a['stunRank'] for a in missile['levels']] == [13, 15, 17, 19]
    assert [a['maximumHundredths'] for a in missile['levels']] == [12500, 25000, 37500, 50000]
    assert missile['offset'] == 150 and missile['margin'] == 50 and missile['periodUs'] == 20000
    assert missile['moveAt'] == 150 and missile['shareAt'] == 200 and missile['baseSpeed'] == 280 and missile['acceleration'] == 20
    assert missile['distanceCap'] == 1500 and missile['hitRadius'] == 20 and missile['minimumHundredths'] == 5000
    assert missile['targetEffect']['model'] == r'effects\snipe target.mdx' and missile['targetEffect']['attachment'] == 'overhead'
    assert missile['stun']['ability'] == 'A0X6' and missile['stun']['proxy'] == 'e00E' and missile['stun']['buff']['id'] == 'BPSE'
    units = [kit['summonedUnits'][rank['unit']] for rank in missile['levels']]
    assert [unit['hp'] for unit in units] == [3, 3, 4, 5]
    assert all(unit['model'] == r'war3mapimported\cleanerv5.mdx' and unit['defaultFlyHeightFixed'] == 65 * 256 and unit['sight']['day'] == 400 for unit in units)
    assert [missile['damageBlock'][key]['minimum'] for key in ('hero', 'structure', 'unit')] == [100, 50, 0]
    assert {row['ability'] for row in missile['damageBlock'].values()} == {'A1TZ', 'A1U1', 'A1U0'}
    assert all(row['reduction'] == 1000000 for row in missile['damageBlock'].values())
    report['cases'].append('MS5 and MN5, four targetable ward variants, Assk, motion, vision, DD1 and DB1')
    assert flak['durationUs'] == 15000000 and flak['watchUs'] == 2000000 and flak['minimumHundredths'] == 2000
    assert flak['initialCount'] == 1 and flak['form']['id'] == 'E02O' and flak['form']['model'] == hero['model']
    assert flak['form']['nativeAbilityIds'] == ['AInv', 'A1TW']
    assert [a['attacks'] for a in flak['levels']] == [3, 4, 5, 6]
    assert all(a['mana'] == 50 and a['cooldownMs'] == 30000 for a in flak['levels'])
    assert flak['inAbility'] == 'A22A' and flak['outAbility'] == 'A22B' and flak['barrage'] == 'A1TW' and flak['buff']['id'] == 'B0DJ'
    assert flak['radius'] == 1000 and flak['targetLimit'] == 100 and flak['sourceTargets'] == ['air', 'enemies', 'ground']
    assert flak['secondaryProjectile']['model'] == r'abilities\weapons\rocketmissile\rocketmissile.mdx'
    assert flak['secondaryProjectile']['speed'] == 800 and flak['secondaryProjectile']['arcBasisPoints'] == 800
    assert flak['blockedForms'] == ['BOhx', 'B00H'] and flak['restorePeriodUs'] == 100000
    report['cases'].append('N55, N45, NO5, N35, N25, E02O, Aroc and its original secondary missile')
    assert [a['cooldownMs'] for a in down['levels']] == [55000, 50000, 45000]
    assert all(a['mana'] == 125 and a['castRange'] == 1000 and a['aoe'] == 600 for a in down['levels'])
    assert down['timesUs'] == [100000, 800000, 1600000, 2000000, 3600000, 4000000]
    assert down['radius'] == 625 and down['visionRadius'] == 350 and down['excludedMarker'] == 'A04R'
    assert len(down['allowedAncientTypes']) == 8 and len(down['noSlowTypes']) == 13
    assert down['warning']['model'] == r'war3mapimported\calldown_4.mdx'
    assert down['launch']['model'] == r'war3mapimported\calldown_flyup.mdx' and down['launch']['attachment'] == 'chest'
    assert down['fall']['model'] == r'war3mapimported\calldown_flydown.mdx'
    assert down['impact']['model'].endswith(r'\demolisherfiremissile.mdx')
    assert [a['firstHundredths'] for a in down['levels']] == [25000, 30000, 35000]
    assert [a['secondHundredths'] for a in down['levels']] == [10000, 15000, 20000]
    assert [a['secondHundredths'] for a in spells['A235']['levels']] == [17500, 22500, 27500]
    assert all(a['castRange'] == 99999 for a in spells['A235']['levels'])
    assert [row['book'] for row in down['slows']] == ['A1SS', 'A1T4']
    assert [row['buff']['id'] for row in down['slows']] == ['B0DE', 'B0DG']
    assert [row['moveBasisPoints'] for row in down['slows']] == [3000, 6000] and [row['durationMs'] for row in down['slows']] == [2000, 3000]
    scepter = down['scepter']
    assert scepter['book'] == 'A237' and scepter['replacement'] == 'A236' and scepter['ability'] == 'A235'
    assert scepter['item'] == 'I0NU' and scepter['item'] in scepter['itemIds'] and 'I0IO' in scepter['itemIds']
    report['cases'].append('NI5, N05, MQ5, MU5, BJ1, slow containers and Aghanim replacement')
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
