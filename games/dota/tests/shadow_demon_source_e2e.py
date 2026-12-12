import hashlib
import json
import os
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
base = root / '.local/dota'
out = base / 'validation/shadow-demon'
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
    from shadow_demon_data import build_shadow_demon
    from hero_data import build_hero
    combat = source()
    kit = build_shadow_demon(combat)
    report.update({'map': str(combat.store.archives[0].path.relative_to(root)), 'mapSha256': combat.store.archives[0].sha256})
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    spec = kit['heroSpec']
    assert spec['id'] == 'E02H' and spec['key'] == 'shadowDemon' and spec['button'] == [3, 2] and spec['tavern'] == 'n01D'
    assert spec['abilities'] == ['A1S8', 'A1SB', 'A1S4', 'A2XI']
    hero = build_hero(combat, spec)
    assert hero['name'] == 'Shadow Demon' and hero['properName'] == 'Eredar'
    assert hero['attributesLevel1'] == {'STR': 17, 'AGI': 18, 'INT': 23} and hero['attributeGainHundredths'] == {'STR': 190, 'AGI': 220, 'INT': 270}
    assert hero['moveSpeed'] == 295 and hero['range'] == 500 and hero['castPointMs'] == 300 and hero['portrait'] != hero['model']
    assert hero['model'] == r'units\demon\warlock\warlock.mdx' and hero['projectile'] == r'war3mapimported\eredarmissile.mdx'
    selected = [kit['abilities'][ident] for ident in hero['abilities']]
    assert [ability['hotkey'] for ability in selected] == ['D', 'C', 'W', 'G']
    assert [ability['target'] for ability in selected] == ['unit', 'point', 'point', 'unit']
    assert [ability['button'] for ability in selected] == [[0, 2], [1, 2], [2, 2], [3, 2]]
    disrupt, catcher, poison, purge = selected
    assert [level['cooldownMs'] for level in disrupt['levels']] == [25000, 22000, 19000, 16000]
    assert all(level['mana'] == 120 and level['castRange'] == 600 for level in disrupt['levels'])
    assert disrupt['durationMs'] == 2500 and disrupt['viewer']['durationMs'] == 2600
    assert disrupt['viewer']['id'] == 'o019' and disrupt['viewer']['sight'] == {'day': 1800, 'night': 800}
    assert disrupt['disableHelpKey'] == 139 and disrupt['hiddenKey'] == 4293 and disrupt['targetKey'] == 673
    assert disrupt['effect']['model'] == r'war3mapimported\willthealmighty-void5.mdx'
    assert disrupt['images']['id'] == 'A1S5' and disrupt['images']['buff'] == 'B0DA'
    assert disrupt['images']['count'] == 2 and disrupt['images']['orderId'] == 852274
    assert [level['outgoingBasisPoints'] for level in disrupt['images']['levels']] == [3000, 4000, 5000, 6000]
    assert [level['durationMs'] for level in disrupt['images']['levels']] == [5000, 6000, 7000, 8000]
    assert all(level['incomingBasisPoints'] == 15000 for level in disrupt['images']['levels'])
    report['cases'].append('E02H-M95-M85-M75-M55-viewer-pause-model-DF-and-two-A1S5')
    assert [level['mana'] for level in catcher['levels']] == [50, 60, 70, 80]
    assert [level['bonusBasisPoints'] for level in catcher['levels']] == [2000, 3000, 4000, 5000]
    assert all(level['castRange'] == 600 and level['cooldownMs'] == 13000 and level['aoe'] == 450 for level in catcher['levels'])
    assert catcher['radius'] == 475 and catcher['durationMs'] == 12000 and catcher['minimumHundredths'] == 500
    assert catcher['effect']['model'] == r'war3mapimported\desecrate.mdx'
    assert catcher['curse']['model'] == r'war3mapimported\void.mdx' and catcher['curse']['attachment'] == 'chest'
    assert catcher['damageProfile']['p6iMode'] == 3 and catcher['damageProfile']['damageType'] == 'DAMAGE_TYPE_MAGIC'
    report['cases'].append('MB5-MA5-disrupted-target-strict-threshold-and-recursion')
    assert hero['auxiliaryAbilities'] == [{'command': 5, 'abilityId': 'A1S9', 'rankSlot': 2, 'fixedRank': 1, 'cooldownSlot': 5}]
    release = kit['abilities']['A1S9']
    assert release['button'] == [2, 1] and release['hotkey'] == 'E' and release['target'] == 'none'
    assert release['levels'][0]['mana'] == 0 and release['levels'][0]['cooldownMs'] == 1000
    assert [level['stackHundredths'] for level in poison['levels']] == [2000, 3500, 5000, 6500]
    assert all(level['cooldownMs'] == 2750 and level['castRange'] == 1500 and level['mana'] == 50 for level in poison['levels'])
    assert poison['missile'] == 'h0C2' and poison['step'] == 20 and poison['periodMs'] == 20 and poison['endEvaluation'] == 75
    assert poison['radius'] == 215 and poison['durationMs'] == 10000 and poison['periodCheckMs'] == 50
    assert poison['stackKey'] == 627 and poison['expiresKey'] == 628 and poison['stackLimit'] == 5
    assert poison['impactHundredths'] == 5000 and poison['excessHundredths'] == 5000
    assert poison['heroMark']['model'] == kit['summonedUnits']['h0C2']['model'] == r'war3mapimported\shamanyouranus-shadowymissile.mdx'
    assert poison['heroMark']['attachment'] == 'chest' and poison['unitMark']['attachment'] == 'origin'
    assert poison['stackText']['colorRgba'] == [100, 0, 200, 216]
    assert poison['stackText']['lifetimeMs'] == 3000 and poison['releaseText']['lifetimeMs'] == 2000
    report['cases'].append('M35-M25-MO5-M15-M05-single-hit-h0C2-lease-A1S9-and-UYI')
    scepter = purge['scepter']
    assert scepter['ability'] == 'A2XE' and scepter['bookAbility'] == 'A2XG' and scepter['upgradeAbility'] == 'A2XF'
    assert scepter['itemIds'] and scepter['replacementFields']['DataC1'] == 'A2XI,A2XE'
    assert scepter['chargeIds'] == ['A2XH', 'A2XC', 'A2XB', 'A2Y4']
    assert scepter['maximum'] == 3 and scepter['periodMs'] == 1000 and scepter['rechargeSteps'] == 40 and scepter['nativeKey'] == 826
    assert [kit['abilities'][key]['icon'] for key in scepter['chargeIds']] == [r'icons\0\btndempurge.blp', r'icons\1\btndempurge.blp', r'icons\2\btndempurge.blp', r'icons\2\btndempurge.blp']
    assert purge['normalAbility'] == 'A1SA' and purge['evaluations'] == 5 and purge['periodMs'] == 1000
    assert purge['buff']['id'] == 'B0D9' and purge['buff']['model'] == r'war3mapimported\demonicpurge3.mdx'
    assert purge['buff']['attachment'] == 'overhead'
    normal = kit['abilities']['A1SA']
    assert all(level['mana'] == 200 and level['castRange'] == 800 and level['durationMs'] == 5000 and level['cooldownMs'] == 50000 for level in normal['levels'])
    assert [level['damageHundredths'] for level in normal['levels']] == [20000, 30000, 40000]
    assert [level['movementSteps'] for level in normal['levels']] == [5, 3, 2]
    assert [level['unitPauseMs'] for level in normal['levels']] == [3000, 3000, 3000]
    assert [level['heroPauseMs'] for level in normal['levels']] == [0, 0, 0]
    report['cases'].append('MZ5-XEI-MH5-MG5-ME5-MD5-Aprg-real-levels-and-three-charges')
    required = 'RX1 RY1 RW1 RJ1 M95 M85 M75 M55 MB5 MA5 MC5 M35 M25 MO5 M15 M05 M45 ME5 MF5 MD5 MJ5 MZ5 MG5 MH5 ED1 EF1 EH1 CE1 IC1 CI1 NNI RKI UYI PTI PUI P6I PJI PZI IO1 main'.split()
    assert set(required) <= set(combat.functions)
    assert all(combat.store.contains(path) for path in kit['resources'])
    assert kit['resourceClosure']['models'] and set(kit['explicitSounds']) >= {'shadowDemonImages', 'shadowDemonError'}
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
