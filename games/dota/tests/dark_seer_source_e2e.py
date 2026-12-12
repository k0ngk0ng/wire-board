import hashlib
import json
import os
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
base = root / '.local/dota'
out = base / 'validation/dark-seer'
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
    from dark_seer_data import build_dark_seer
    from hero_data import build_hero
    combat = source()
    kit = build_dark_seer(combat)
    report.update({'map': str(combat.store.archives[0].path.relative_to(root)), 'mapSha256': combat.store.archives[0].sha256})
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert kit['heroSpec'] == {'id': 'H00N', 'key': 'darkSeer', 'tavern': 'n01D', 'button': [1, 0], 'abilities': ['A0QE', 'A0QG', 'A0R7', 'A0QK']}
    hero = build_hero(combat, kit['heroSpec'])
    assert hero['name'] == 'Dark Seer' and hero['properName'] == "Ish'kafel"
    assert hero['attributesLevel1'] == {'STR': 22, 'AGI': 12, 'INT': 29} and hero['attributeGainHundredths'] == {'STR': 230, 'AGI': 120, 'INT': 270}
    assert hero['moveSpeed'] == 300 and hero['range'] == 128 and hero['castPointMs'] == 400 and hero['portrait'] != hero['model']
    assert hero['model'] == r'units\other\dranaimage\dranaimage.mdx'
    selected = [kit['abilities'][ident] for ident in hero['abilities']]
    assert [ability['hotkey'] for ability in selected] == ['C', 'E', 'R', 'W']
    assert [ability['target'] for ability in selected] == ['point', 'unit', 'unit', 'point']
    vacuum, shell, surge, wall = selected
    for damaging in [vacuum, shell, wall]:
        assert damaging['damageProfile'] == {'p6iMode': 1, 'attack': True, 'ranged': True, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE'}
    assert [level['mana'] for level in vacuum['levels']] == [100, 130, 160, 190]
    assert [level['aoe'] for level in vacuum['levels']] == [250, 350, 450, 550]
    assert [level['radius'] for level in vacuum['levels']] == [275, 375, 475, 575]
    assert [level['damageHundredths'] for level in vacuum['levels']] == [4000, 8000, 12000, 16000]
    assert all(level['cooldownMs'] == 28000 and level['castRange'] == 500 for level in vacuum['levels'])
    assert vacuum['steps'] == 20 and vacuum['periodMs'] == 25 and vacuum['divisor'] == 12 and vacuum['treeSquare'] == 200
    assert vacuum['effect']['model'] == r'war3mapimported\star aura.mdx'
    assert vacuum['castError']['object'] == 'n03K' and vacuum['castError']['text'] == 'Cannot use Vacuum here'
    assert len(vacuum['excludedRegions']) == 95 and len(vacuum['allowedAncients']) == 8
    assert set(vacuum['blockedBuffs']) == {'B02J', 'BUsp', 'Bust', 'Bcyc', 'Bcy2'}
    report['cases'].append('H00N-command-order-ZA4-Z84-CE1-Z74-Z64-captured-distance-timer-and-error')
    assert [level['mana'] for level in shell['levels']] == [70, 90, 110, 130]
    assert [level['damageHundredths'] for level in shell['levels']] == [300, 500, 700, 900]
    assert all(level['cooldownMs'] == 9000 and level['castRange'] == 600 for level in shell['levels'])
    assert shell['periodMs'] == 100 and shell['ticks'] == 200 and shell['radius'] == 275
    assert shell['effect']['model'] == r'war3mapimported\newsoularmor.mdx' and shell['effect']['attachment'] == 'chest'
    report['cases'].append('Z34-Z24-CA1-host-exclusion-live-rank-and-spell-event-counter')
    assert [level['mana'] for level in surge['levels']] == [20, 30, 40, 50]
    assert [level['durationMs'] for level in surge['levels']] == [3000, 4500, 6000, 7500]
    assert [level['cooldownMs'] for level in surge['levels']] == [12000, 11000, 10000, 9000]
    assert all(level['castRange'] == 600 and level['moveBasisPoints'] == 100000 for level in surge['levels'])
    assert surge['buff']['id'] == 'B07W' and surge['effect']['model'] == r'effects\surge.mdx'
    assert surge['autocast']['orderOn'] == 'bloodluston' and surge['autocast']['orderOff'] == 'bloodlustoff'
    assert surge['removeBuffs'] == ['B07W', 'Bblo', 'B062', 'B065', 'Bcrs', 'B016', 'B05R']
    report['cases'].append('ZD4-ZC4-bloodlust-autocast-and-seven-cleanup-buffs')
    assert wall['scepter']['ability'] == 'A21Q' and wall['scepter']['itemIds']
    assert wall['scepter']['replacementFields']['DataC1'] == 'A0QK,A21Q'
    for form in [wall, wall['scepter']]:
        assert [rank['mana'] for rank in form['levels']] == [200, 300, 400]
        assert [rank['durationMs'] for rank in form['levels']] == [15000, 30000, 45000]
        assert [rank['castRange'] for rank in form['levels']] == [500, 900, 1300]
        assert all(rank['cooldownMs'] == 100000 for rank in form['levels'])
    assert wall['centerUnit'] == 'h00O' and wall['detectorUnit'] == 'h00P' and wall['proxyUnit'] == 'e01S'
    assert kit['summonedUnits']['h00O']['model'] == r'doodads\dungeon\props\forcewall45\forcewall45.mdx'
    assert wall['detectors'] == 40 and wall['radius'] == 17 and wall['first'] == 500 and wall['spacing'] == 25
    assert wall['replica']['id'] == 'A0QL' and wall['replica']['opacityByte'] == 100
    assert wall['replica']['orderId'] == 852274 and wall['damageHundredths'] == 15000
    assert set(wall['excludedTypes']) == {'H00J', 'N0MM'}
    assert [rank['outgoingBasisPoints'] for rank in wall['replica']['levels']] == [7000, 8000, 9000, 10000, 12000, 14000]
    assert all(rank['incomingBasisPoints'] == 30000 for rank in wall['replica']['levels'])
    assert wall['effect']['model'] == r'abilities\spells\orc\mirrorimage\mirrorimagecaster.mdx'
    report['cases'].append('ZP4-ZV4-ZZ4-ZF4-ZX4-ZW4-ZK4-wall-detectors-images-and-Scepter')
    required = 'NR1 NP1 NQ1 NU1 Z54 Z64 Z74 Z84 Z94 ZA4 ZB4 Z24 Z34 Z44 ZO4 ZC4 ZD4 ZE4 ZF4 ZP4 ZU4 ZJ4 ZK4 ZV4 ZW4 ZX4 ZZ4 CE1 CA1 IC1 CI1 PII QNI UPI URI UQI V51 N1I IO1 RKI P6I PJI PZI ED1 EF1 EH1 P25 main'.split()
    assert set(required) <= set(combat.functions)
    labels = {sound['source']['label'] for sound in kit['explicitSounds'].values()}
    assert {'DivineShieldDeath', 'MarkOfChaos', 'DevourMagicLaunch', 'SoulGem'} <= labels
    assert all(combat.store.contains(path) for path in kit['resources'])
    assert kit['resourceClosure']['models'] and set(kit['explicitSounds']) >= {'darkSeerVacuum', 'darkSeerShell', 'darkSeerSurge', 'darkSeerWall', 'darkSeerError'}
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
