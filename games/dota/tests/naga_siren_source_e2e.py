import hashlib
import json
import os
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
base = root / '.local/dota'
out = base / 'validation/naga-siren'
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
    from naga_siren_data import build_naga_siren
    from hero_data import build_hero
    combat = source()
    kit = build_naga_siren(combat)
    report.update({'map': str(combat.store.archives[0].path.relative_to(root)), 'mapSha256': combat.store.archives[0].sha256})
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    spec = kit['heroSpec']
    assert spec['id'] == 'HC49' and spec['key'] == 'nagaSiren' and spec['button'] == [2, 1] and spec['tavern'] == 'n01N'
    assert spec['abilities'] == ['A063', 'A24D', 'A2KU', 'A07U']
    hero = build_hero(combat, spec)
    assert hero['name'] == 'Naga Siren' and hero['properName'] == 'Slithice'
    assert hero['attributesLevel1'] == {'STR': 21, 'AGI': 21, 'INT': 18} and hero['attributeGainHundredths'] == {'STR': 230, 'AGI': 275, 'INT': 195}
    assert hero['moveSpeed'] == 320 and hero['range'] == 128 and hero['castPointMs'] == 650
    assert hero['model'] == r'units\naga\nagasiren\nagasiren.mdx'
    assert hero['auxiliaryAbilities'] == [{'command': 5, 'abilityId': 'A24E', 'rankSlot': 3, 'fixedRank': 1, 'cooldownSlot': 5}]
    selected = [kit['abilities'][ident] for ident in hero['abilities']]
    assert [ability['hotkey'] for ability in selected] == ['R', 'E', 'D', 'G']
    assert [ability['target'] for ability in selected] == ['none', 'unit', 'none', 'none']
    mirror, net, tide, song = selected
    assert mirror['nativeFields']['code'] == 'AOmi' and mirror['buff'] == 'BOmi'
    assert [level['mana'] for level in mirror['levels']] == [70, 80, 90, 100]
    assert [level['outgoingBasisPoints'] for level in mirror['levels']] == [2000, 2500, 3000, 3500]
    assert [level['incomingBasisPoints'] for level in mirror['levels']] == [60000, 50000, 40000, 30000]
    assert all(level['images'] == 3 and level['splitMs'] == 300 and level['cooldownMs'] == 40000 and level['durationMs'] == 30000 and level['aoe'] == 400 for level in mirror['levels'])
    assert mirror['disjointKey'] == 4422 and mirror['disjointMs'] == 200 and mirror['missile']['speed'] == 1000
    assert mirror['caster']['model'] == r'abilities\spells\orc\mirrorimage\mirrorimagecaster.mdx'
    assert mirror['death']['model'] == r'abilities\spells\orc\mirrorimage\mirrorimagedeathcaster.mdx'
    report['cases'].append('HC49-A063-three-AOmi-BOmi-images-B11-4422')
    assert net['proxy'] == 'e00E' and net['proxyAbility'] == 'A0BA' and net['orderId'] == 'ensnare'
    assert net['illusionType'] == 'HC49' and net['illusionRadius'] == 700
    assert [level['mana'] for level in net['levels']] == [90, 100, 110, 120]
    assert [level['rootMs'] for level in net['levels']] == [2000, 3000, 4000, 5000]
    assert all(level['cooldownMs'] == 14000 and level['castRange'] == 650 for level in net['levels'])
    assert net['air']['id'] == 'Bena' and net['ground']['id'] == 'Beng'
    assert net['missile']['model'] == r'abilities\spells\orc\ensnare\ensnaremissile.mdx'
    assert net['missile']['speed'] == 1500 and net['missile']['homing']
    report['cases'].append('YC1-KV3-KH3-KG3-KZ3-KF3-KE3-A0BA-native-homing-net')
    assert tide['radius'] == 345 and tide['durationMs'] == 8000 and len(tide['armorExclusions']) == 13
    assert [level['mana'] for level in tide['levels']] == [80, 90, 100, 110]
    assert [level['damageHundredths'] for level in tide['levels']] == [13000, 16000, 19000, 22000]
    assert [level['armorHundredths'] for level in tide['levels']] == [-200, -300, -400, -500]
    assert [level['book'] for level in tide['levels']] == ['A244', 'A245', 'A246', 'A247']
    assert [level['armorAbility'] for level in tide['levels']] == ['A240', 'A241', 'A242', 'A243']
    assert tide['markerAbility'] == 'A23Z' and all(level['cooldownMs'] == 10000 for level in tide['levels'])
    assert tide['effect']['model'] == r'war3mapimported\riptide09.mdx' and tide['effect']['sequence'] == 'death'
    assert tide['marker']['model'] == r'war3mapimported\waterbreathdamage.mdx'
    assert tide['hit']['model'] == r'abilities\spells\other\crushingwave\crushingwavedamage.mdx'
    report['cases'].append('KC3-KB3-KA3-K93-K83-DOI-AH1-armor-books-and-overlap')
    assert song['proxy'] == 'e00E' and song['sleepAbility'] == 'A07T' and song['cancel'] == 'A24E'
    assert song['radius'] == 1275 and song['periodMs'] == 50 and song['cancelEvaluation'] == 10 and song['endEvaluation'] == 141
    assert song['disableKey'] == 704 and song['availableValue'] == int.from_bytes(b'A07U', 'big')
    assert song['sleepMs'] == 10000 and song['invulnerableMs'] == 10000 and song['buffs'] == ['B02J', 'BUsp', 'Bust']
    assert [level['cooldownMs'] for level in song['levels']] == [180000, 120000, 60000]
    assert all(level['mana'] == 100 for level in song['levels'])
    assert song['effect']['model'] == r'war3mapimported\songofthesiren_2.mdx' and song['effect']['attachment'] == 'origin'
    assert song['sleep']['model'] == r'abilities\spells\undead\sleep\sleeptarget.mdx' and song['sleep']['attachment'] == 'overhead'
    assert kit['abilities']['A24E']['target'] == 'none' and kit['abilities']['A24E']['hotkey'] == 'G'
    assert kit['abilities']['A24E']['levels'][0]['cooldownMs'] == 5000 and kit['abilities']['A24E']['description'] == 'End Song of the Siren'
    sound = kit['explicitSounds']['nagaSirenSleep']
    assert sound['source']['label'] == 'CreepSleepSnoreLoop' and sound['source']['looping']
    assert sound['paths'] == [r'sound\ambient\creepsleeploop1.wav']
    report['cases'].append('YA1-K63-K53-K43-K23-K33-moving-sleep-entry-exit-sound-and-A24E')
    required = 'WF1 B11 SCI SBI YC1 KV3 KE3 KZ3 KF3 KH3 KG3 NNI YB1 KD3 KC3 KB3 KA3 K93 K83 CA1 RKI AH1 AG1 BJ1 YA1 K73 K63 K53 K43 K23 K33 C31 IC1 CI1 P6I main'.split()
    assert set(required) <= set(combat.functions)
    assert all(combat.store.contains(path) for path in kit['resources'])
    assert kit['resourceClosure']['models'] and set(kit['explicitSounds']) >= {'nagaSirenSleep'}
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
