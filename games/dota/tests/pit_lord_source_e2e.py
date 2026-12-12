import hashlib
import json
import os
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
base = root / '.local/dota'
out = base / 'validation/pit-lord'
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
    from pit_lord_data import build_pit_lord
    from hero_data import build_hero
    combat = source()
    kit = build_pit_lord(combat)
    report.update({'map': str(combat.store.archives[0].path.relative_to(root)), 'mapSha256': combat.store.archives[0].sha256})
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    spec = kit['heroSpec']
    assert spec['id'] == 'N00R' and spec['key'] == 'pitLord' and spec['button'] == [3, 1] and spec['tavern'] == 'n0GK'
    assert spec['abilities'] == ['A01I', 'A0RA', 'AIcd', 'A0R0']
    hero = build_hero(combat, spec)
    assert hero['name'] == 'Pit Lord' and hero['properName'] == 'Azgalor'
    assert hero['attributesLevel1'] == {'STR': 25, 'AGI': 12, 'INT': 17} and hero['attributeGainHundredths'] == {'STR': 260, 'AGI': 130, 'INT': 260}
    assert hero['moveSpeed'] == 305 and hero['range'] == 128 and hero['castPointMs'] == 600 and hero['portrait'] != hero['model']
    assert hero['model'] == r'units\demon\heropitlord\heropitlord.mdx'
    selected = [kit['abilities'][ident] for ident in hero['abilities']]
    assert [ability['hotkey'] for ability in selected] == ['F', 'T', 'R', 'D']
    assert [ability['target'] for ability in selected] == ['point', 'point', 'passive', 'unit-or-point']
    assert [ability['button'] for ability in selected] == [[0, 2], [1, 2], [2, 2], [3, 2]]
    assert [ability['researchButton'] for ability in selected] == [[0, 0], [1, 0], [2, 0], [3, 0]]
    fire, pit, aura, rift = selected
    assert [level['mana'] for level in fire['levels']] == [100, 110, 120, 130]
    assert [level['waveHundredths'] for level in fire['levels']] == [2500, 4000, 5500, 7000]
    assert [level['burnHundredths'] for level in fire['levels']] == [500, 1000, 1500, 2000]
    assert all(level['cooldownMs'] == 14000 and level['castRange'] == 750 and level['aoe'] == 400 and level['waves'] == 6 and level['shards'] == 7 and level['periodMs'] == 1000 and level['burnMs'] == 2000 for level in fire['levels'])
    assert fire['proxy'] == 'e00E' and fire['proxyAbility'] == 'A262' and fire['proxyOrder'] == 'rainoffire'
    assert fire['burn']['id'] == 'BNrd' and fire['effect']['model'] == r'abilities\spells\demon\rainoffire\rainoffiretarget.mdx'
    assert fire['emptyAllyChecks'] == 5 and fire['allyRadius'] == 475
    report['cases'].append('N00R-command-grid-IL5-A262-six-waves-empty-IJ5-XErf-audio')
    assert [level['mana'] for level in pit['levels']] == [100, 115, 130, 145]
    assert [level['cooldownMs'] for level in pit['levels']] == [24000, 21000, 18000, 15000]
    assert [level['rootMs'] for level in pit['levels']] == [1000, 1500, 2000, 2500]
    assert all(level['castRange'] == 750 and level['aoe'] == 275 for level in pit['levels'])
    assert pit['radius'] == pit['markerRadius'] == 300 and pit['markers'] == 16
    assert pit['checks'] == 71 and pit['periodMs'] == 100 and pit['damageHundredths'] == 10000
    assert pit['proxy'] == 'e00E' and pit['rootAbility'] == 'A0RI' and pit['rootOrder'] == 'ensnare'
    assert pit['damageProfile'] == {'p6iMode': 1, 'attack': True, 'ranged': True, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE'}
    assert pit['effect']['model'] == r'abilities\spells\undead\graveyard\gravemarker.mdx'
    assert {entry['id'] for entry in pit['roots']} == {'B08F', 'B08E'}
    assert all(entry['model'] == r'effects\entanglingbonestarget.mdx' for entry in pit['roots'])
    report['cases'].append('I35-I25-IO5-sixteen-markers-71-checks-A0RI-owner-damage')
    assert aura['kind'] == 'passive' and aura['buff']['id'] == 'B01L'
    assert [level['damageBasisPoints'] for level in aura['levels']] == [-1800, -2600, -3400, -4200]
    assert [level['bonusMs'] for level in aura['levels']] == [30000, 35000, 40000, 45000]
    assert all(level['aoe'] == 900 for level in aura['levels'])
    assert aura['deathRadius'] == 925 and aura['periodMs'] == 250 and aura['nativeKey'] == 783
    assert aura['heroBonus'] == 30 and aura['unitBonus'] == 5
    assert set(aura['excludedTypes']) == {'n0F5', 'H00J', 'N0MM'}
    assert [entry['amount'] for entry in aura['damageAbilities']] == [1, 2, 4, 8, 16, 32, 64, 128, 256]
    assert aura['caster']['model'] == r'abilities\spells\orc\wardrums\drumscasterheal.mdx'
    report['cases'].append('OX5-OW5-OZ5-OV5-OH5-G21-Atrophy-native-and-trigger-radii')
    assert [level['mana'] for level in rift['levels']] == [75, 150, 225]
    assert [level['delayMs'] for level in rift['levels']] == [5000, 4000, 3000]
    assert [level['followLimit'] for level in rift['levels']] == [160, 120, 90]
    assert all(level['castRange'] == 99999 and level['cooldownMs'] == 130000 for level in rift['levels'])
    assert rift['searchRadius'] == 4000 and rift['radius'] == 475
    assert rift['cameraKey'] == 4406 and rift['cameraGateMs'] == 1000 and rift['factionPlayers'] == [0, 6]
    assert rift['followMs'] == 30 and rift['showAfter'] == 30 and rift['followUnit'] == 'h098'
    assert rift['effect']['model'] == r'war3mapimported\darkhands.mdx' and rift['effect']['attachment'] == 'overhead'
    assert rift['portal']['model'] == r'doodads\cinematic\shimmeringportal\shimmeringportal.mdx'
    assert rift['arrival']['model'] == r'abilities\spells\items\aiil\aiiltarget.mdx'
    assert kit['summonedUnits']['h098']['model'] == r'war3mapimported\x18attachements_fx.mdx'
    assert {e['object'] for e in rift['errors'].values()} == {'n040', 'n041', 'n03F', 'n03G', 'n03H'}
    assert hero['auxiliaryAbilities'] == [{'command': 5, 'abilityId': 'A2MB', 'rankSlot': 3, 'fixedRank': 1, 'cooldownSlot': 5, 'immediateOrder': True}]
    cancel = kit['abilities']['A2MB']
    assert cancel['target'] == 'none' and cancel['hotkey'] == 'D' and cancel['levels'][0]['cooldownMs'] == 1000 and cancel['description'] == 'Deactivates the casting of Dark Rift.'
    report['cases'].append('S21-IF5-IE5-IC5-ID5-I75-IA5-I95-I85-A2MB-delay-portal-and-faction')
    required = 'S51 IM5 IL5 IK5 IJ5 CT1 S41 I65 I35 I25 IO5 S91 OX5 OW5 OZ5 OH5 OV5 G21 S21 IF5 IE5 IG5 ID5 IC5 IB5 IA5 I75 I95 I85 C92 CU1 SCI SBI CA1 CI1 IC1 V51 P6I PZI PJI IO1 main'.split()
    assert set(required) <= set(combat.functions)
    labels = {sound['source']['label'] for sound in kit['explicitSounds'].values()}
    assert {'RainOfFireWave', 'RainOfFireLoop', 'TempleOfTheDamnedWhat'} <= labels
    assert all(combat.store.contains(path) for path in kit['resources'])
    assert kit['resourceClosure']['models'] and set(kit['explicitSounds']) >= {'pitLordWave', 'pitLordLoop', 'pitLordPit', 'pitLordError'}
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
