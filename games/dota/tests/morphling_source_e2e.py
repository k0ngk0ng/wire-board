import hashlib
import json
import os
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
base = root / '.local/dota'
out = base / 'validation/morphling'
out.mkdir(parents=True, exist_ok=True)
for key, folder in [('TMPDIR', 'runtime-tmp'), ('XDG_CONFIG_HOME', 'runtime-config'), ('XDG_CACHE_HOME', 'runtime-cache')]:
    target = out / folder
    target.mkdir(parents=True, exist_ok=True)
    os.environ[key] = str(target)

from archive import Archive, AssetStore
from combat_data import CombatData


class ValidationArchive(Archive):
    def read_range(self, offset, length):
        prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
        cache = base / 'cache/mpq'
        binary = cache / (prefix + '.bin')
        record = cache / (prefix + '.json')
        if binary.is_file() and record.is_file():
            payload = binary.read_bytes()
            metadata = json.loads(record.read_bytes())
            if len(payload) == length and hashlib.sha256(payload).hexdigest() == metadata['sha256'] and metadata.get('evidence_id'):
                self.evidence[prefix] = metadata['evidence_id']
                return payload
        return super().read_range(offset, length)


def source():
    reader = out / 'reader'
    (reader / '.local/dota/cache/mpq').mkdir(parents=True, exist_ok=True)
    supplied = base / 'provided/DotA v6.83d.w3x'
    original = supplied if supplied.is_file() else base / 'research/DotA v6.83d.w3x'
    archives = [original, *(base / 'source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
    store = AssetStore.__new__(AssetStore)
    store.archives = [ValidationArchive(path, reader) for path in archives]
    store.sources = {}
    store.root = root
    assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    return CombatData(store)


def verify(report):
    from morphling_data import build_morphling
    from hero_data import build_hero
    combat = source()
    kit = build_morphling(combat)
    report.update({'map': str(combat.store.archives[0].path.relative_to(root)), 'mapSha256': combat.store.archives[0].sha256})
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    spec = kit['heroSpec']
    assert spec['id'] == 'O00P' and spec['key'] == 'morphling' and spec['button'] == [1, 1] and spec['tavern'] == 'n01N'
    assert spec['abilities'] == ['A0FN', 'A0G6', 'A0KX', 'A0G8']
    hero = kit['resolvedHero']
    assert hero['name'] == 'Morphling' and hero['properName'] == 'Morphling'
    assert hero['attributesLevel1'] == {'STR': 19, 'AGI': 24, 'INT': 17} and hero['attributeGainHundredths'] == {'STR': 200, 'AGI': 300, 'INT': 150}
    assert hero['moveSpeed'] == 285 and hero['range'] == 350 and hero['castPointMs'] == 250
    assert hero['model'] == r'units\creeps\seaelemental\seaelemental.mdx'
    assert hero['projectile'] == r'abilities\weapons\seaelementalmissile\seaelementalmissile.mdx'
    assert build_hero(combat, spec)['baseHp'] == 2150 and hero['baseHp'] == 150 and hero['hpLevel1Derived'] == 511
    assert hero['spawnAdjustment'] == {'item': 'I00E', 'ability': 'A0GN', 'baseHp': 2150, 'adjustment': -2000}
    assert hero['attributeAbility']['id'] == 'A0NR' and all(hero['attributeAbility']['hiddenByRank'])
    assert [entry['abilityId'] for entry in hero['auxiliaryAbilities']] == ['A0KX', 'A0KW', 'A0GC']
    assert [entry['command'] for entry in hero['auxiliaryAbilities']] == [5, 6, 7]
    selected = [kit['abilities'][ident] for ident in hero['abilities']]
    assert [ability['hotkey'] for ability in selected] == ['W', 'E', 'D', 'R']
    assert [ability['target'] for ability in selected] == ['unit-or-point', 'unit', 'none', 'unit']
    wave, strike, morph, replicate = selected
    assert [level['mana'] for level in wave['levels']] == [140, 155, 160, 165]
    assert [level['damageHundredths'] for level in wave['levels']] == [10000, 17500, 25000, 32500]
    assert all(level['castRange'] == 1000 and level['cooldownMs'] == 11000 for level in wave['levels'])
    assert wave['periodMs'] == 40 and wave['step'] == 50 and wave['radius'] == 225 and wave['minimumSteps'] == 1
    assert wave['excludedAbility'] == 'A04R' and wave['flag'] == 225 and wave['interrupt'] == 'A0GC'
    assert wave['effect']['model'] == r'objects\spawnmodels\naga\nagadeath\nagadeath.mdx'
    assert wave['damageProfile']['damageType'] == 'DAMAGE_TYPE_MAGIC'
    report['cases'].append('O00P-JS3-I00E-A0GN-JY3-JI3-J03-40ms-before-move')
    assert [level['castRange'] for level in strike['levels']] == [600, 700, 800, 900]
    assert all(level['mana'] == 100 and level['cooldownMs'] == 10000 for level in strike['levels'])
    assert [level['baseHundredths'] for level in strike['levels']] == [2000, 4000, 6000, 8000]
    assert [level['maximumDamageBasisPoints'] for level in strike['levels']] == [5000, 10000, 15000, 20000]
    assert [level['maximumStunMs'] for level in strike['levels']] == [1250, 2250, 3250, 4250]
    assert strike['minimumDamageBasisPoints'] == 2500 and strike['minimumStunMs'] == 250
    assert strike['push'] == [100, 300] and strike['treeSquare'] == 200
    assert strike['excludedType'] == 'n00L' and strike['stunAbility'] == 'A0X6' and len(strike['tiers']) == 24
    assert [entry['stunMs'] for entry in strike['tiers']] == [250, 500, 750, 1000, 1200, 1250, 1400, 1500, 1650, 1750, 1800, 2000, 2200, 2250, 2400, 2500, 2600, 2750, 2800, 3000, 3250, 3500, 3750, 4000]
    assert strike['missile']['model'] == r'abilities\spells\other\crushingwave\crushingwavedamage.mdx' and strike['missile']['speed'] == 2000
    report['cases'].append('JT3-JR3-both-ratios-DD1-DB1-24-stun-tiers-and-UYI')
    strength = kit['abilities']['A0KW']
    assert morph['button'] == [1, 1] and morph['researchButton'] == [2, 0] and strength['button'] == [2, 1] and strength['hotkey'] == 'F'
    assert morph['transfer'] == 2 and morph['donorFloor'] == 2
    assert [level['bonus'] for level in morph['levels']] == [3, 1, 1, 1]
    assert [level['manualCostHundredths'] for level in morph['levels']] == [3000, 1500, 1000, 600]
    assert [level['autoCostHundredths'] for level in morph['levels']] == [3000, 1500, 1000, 750]
    assert [level['transfersPerSecond'] for level in morph['levels']] == [1, 2, 3, 5]
    for spell in [morph, strength]:
        assert [level['cooldownMs'] for level in spell['levels']] == [1000, 750, 500, 200]
    assert morph['orders'] == {'manual': 852548, 'on': 852549, 'off': 852550}
    assert strength['orders'] == {'manual': 852545, 'on': 852546, 'off': 852547}
    assert morph['effect']['model'] == r'war3mapimported\morph_agi_1.mdx'
    assert strength['effect']['model'] == r'war3mapimported\morph_str_1.mdx'
    report['cases'].append('JW3-JH3-JA3-two-orders-costs-rate-and-Asph-models')
    assert [level['castRange'] for level in replicate['levels']] == [700, 1100, 1500]
    assert [level['durationMs'] for level in replicate['levels']] == [30000, 45000, 60000]
    assert all(level['mana'] == 25 and level['cooldownMs'] == 80000 and level['outgoingBasisPoints'] == 5000 and level['incomingBasisPoints'] == 10000 for level in replicate['levels'])
    assert replicate['buff'] == 'B030' and replicate['targetKey'] == 228 and replicate['imageKey'] == 229
    assert replicate['returnAbility'] == 'A0GC' and replicate['error']['object'] == 'n0LF'
    assert replicate['availableValue'] == int.from_bytes(b'A0G8', 'big') and replicate['disableKey'] == 704
    assert replicate['countdown']['lifetimeMs'] == 900 and replicate['countdown']['fontSizeMillionths'] == 30000
    assert kit['abilities']['A0GC']['levels'][0]['mana'] == 150 and kit['abilities']['A0GC']['hotkey'] == 'R'
    report['cases'].append('J83-J53-J63-J13-JO3-J43-B030-ownership-and-return')
    required = 'WF1 Y51 JN3 JS3 JY3 Y61 YR3 JI3 J03 YP3 YU3 QAI PTI PUI Y71 JX3 JW3 JH3 JF3 JG3 JA3 Y81 JT3 JR3 NNI P6I DD1 DB1 UPI UYI Y91 J73 J83 J53 J63 J13 JO3 J33 J43 J93 PJI PZI'.split()
    assert set(required) <= set(combat.functions)
    assert all(combat.store.contains(path) for path in kit['resources'])
    assert kit['resourceClosure']['models'] and set(kit['explicitSounds']) >= {'morphlingError'}
    assert not kit['nativeRuntimeObserved'] and kit['pendingNativeChecks']
    (out / 'data.json').write_text(json.dumps({**kit, 'hero': hero}, indent=2) + '\n')
    (out / 'source-functions.j').write_text('\n\n'.join(combat.function(name) for name in sorted(combat.functions)) + '\n')
    report.update(passed=True, functions=combat.functions, members=combat.members, resources=kit['resources'], archiveEvidence={a.path.name:a.evidence for a in combat.store.archives})


if __name__ == '__main__':
    result = {'passed': False, 'cases': [], 'nativeRuntimeObserved': False}
    try:
        verify(result)
    finally:
        (out / 'source.json').write_text(json.dumps(result, indent=2) + '\n')
    print(json.dumps({'passed': result['passed'], 'cases': result['cases'], 'resources': len(result.get('resources', []))}))
