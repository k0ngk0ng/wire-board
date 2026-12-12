import hashlib
import json
import os
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
base = root / '.local/dota'
out = base / 'validation/terrorblade'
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
    from terrorblade_data import build_terrorblade
    from hero_data import build_hero
    combat = source()
    kit = build_terrorblade(combat)
    report.update({'map': str(combat.store.archives[0].path.relative_to(root)), 'mapSha256': combat.store.archives[0].sha256})
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    spec = kit['heroSpec']
    assert spec == {'key': 'terrorblade', 'id': 'Eevi', 'button': [3, 1], 'tavern': 'n005', 'abilities': ['A2KZ', 'A0H4', 'A1RI', 'A07Q']}
    hero = build_hero(combat, spec)
    assert hero['name'] == 'Soul Keeper' and hero['properName'] == 'Terrorblade'
    assert hero['attributesLevel1'] == {'STR': 15, 'AGI': 22, 'INT': 19} and hero['attributeGainHundredths'] == {'STR': 140, 'AGI': 320, 'INT': 175}
    assert hero['moveSpeed'] == 315 and hero['range'] == 128 and hero['castPointMs'] == 300 and hero['portrait'] != hero['model']
    assert hero['model'] == r'units\nightelf\evilillidan\illidanevil.mdx'
    assert hero['baseAttackTimeMs'] == 1500 and hero['weaponType'] == 'normal' and hero['attackProjectileSpeed'] == 0
    selected = [kit['abilities'][ident] for ident in hero['abilities']]
    assert [ability['hotkey'] for ability in selected] == ['C', 'E', 'T', 'R']
    assert [ability['target'] for ability in selected] == ['unit', 'none', 'none', 'unit']
    assert [ability['button'] for ability in selected] == [[0, 2], [1, 2], [2, 2], [3, 2]]
    reflect, conjure, morph, sunder = selected
    assert [level['cooldownMs'] for level in reflect['levels']] == [22000, 18000, 14000, 10000]
    assert [level['durationMs'] for level in reflect['levels']] == [2500, 3500, 4500, 5500]
    assert [level['outgoingBasisPoints'] for level in reflect['levels']] == [4000, 5000, 6000, 7000]
    assert all(level['mana'] == 50 and level['castRange'] == 275 for level in reflect['levels'])
    assert reflect['slowBook'] == 'A26W' and reflect['slowAbility'] == 'A26T' and reflect['markerAbility'] == 'A26U'
    assert reflect['moveSlowBasisPoints'] == reflect['attackSlowBasisPoints'] == 6000
    assert reflect['marker']['model'] == r'war3mapimported\unholypresence.mdx'
    assert reflect['buff']['id'] == 'B0EJ' and reflect['attachments'] == ['overhead', 'chest', 'head']
    assert reflect['image']['id'] == 'A24K' and reflect['image']['buff'] == 'B0EN'
    assert reflect['speed'] == 522 and reflect['offset'] == [100, 100] and reflect['periodMs'] == 200
    assert reflect['opacityByte'] == 102 and reflect['locust'] == 'Aloc' and len(reflect['excludedTypes']) == 13
    assert kit['explicitSounds']['terrorbladeReflection']['source']['label'] == 'ZigguratUpgradeWhat'
    report['cases'].append('Eevi-EJ5-EY5-A26W-A24K-EX5-EW5-AX1-BJ1-opacity-attachments')
    assert [level['outgoingBasisPoints'] for level in conjure['levels']] == [3000, 4000, 5000, 6000]
    assert all(level['incomingBasisPoints'] == 30000 and level['durationMs'] == 32000 and level['mana'] == 80 and level['castTimeMs'] == 200 and level['cooldownMs'] == 16000 for level in conjure['levels'])
    assert conjure['image']['id'] == 'A2JN' and conjure['image']['buff'] == 'BIil'
    assert conjure['image']['proxy'] == reflect['image']['proxy'] == 'e00E'
    assert conjure['image']['orderId'] == reflect['image']['orderId'] == 852274
    assert conjure['image']['effect']['model'] == r'abilities\spells\items\aiil\aiiltarget.mdx'
    assert conjure['image']['death']['model'] == r'abilities\spells\orc\mirrorimage\mirrorimagedeathcaster.mdx'
    assert conjure['excludedSummonMarker'] == 'B0EI'
    report['cases'].append('M21-EQ5-EU5-A2JN-BIil-distinct-from-EL5')
    assert morph['nativeFields']['code'] == 'ANcr' and morph['buff']['id'] == 'BEme'
    assert [level['durationMs'] for level in morph['levels']] == [40000, 44000, 48000, 52000]
    assert all(level['mana'] == 50 and level['cooldownMs'] == 140000 for level in morph['levels'])
    assert [form['id'] for form in morph['forms']] == ['Eevm', 'E02V', 'E02W', 'E02U']
    assert morph['enterMs'] == 1500 and morph['exitMs'] == 1466
    for i, form in enumerate(morph['forms']):
        assert form['model'] == hero['model'] and form['animationProperties'] == ['alternate'] and form['modelScale'] == '1.1'
        assert form['attackDice']['base'] == hero['attackDice']['base'] + 20 * (i + 1)
        assert form['weaponType'] == 'missile' and form['attackProjectileSpeed'] == 900 and form['range'] == 550
        assert form['baseAttackTimeMs'] == 1600 and form['baseAttackPointMs'] == 260
        assert form['projectile'] == r'abilities\weapons\demonhuntermissile\demonhuntermissile.mdx'
    assert {'morph', 'morph alternate', 'stand alternate', 'walk alternate', 'attack alternate', 'death alternate'} <= set(kit['appearance']['sequences'])
    report['cases'].append('A1RI-native-ANcr-four-alternate-model-sequences-weapons-and-balance')
    assert [level['mana'] for level in sunder['levels']] == [200, 100, 0]
    assert [level['cooldownMs'] for level in sunder['levels']] == [120000, 80000, 40000]
    assert [level['cutoffBasisPoints'] for level in sunder['levels']] == [2500, 2000, 1500]
    assert all(level['castRange'] == 250 and level['replacementBasisPoints'] == 2000 for level in sunder['levels'])
    assert sunder['casterMinimumBasisPoints'] == 2000 and sunder['targetGuardHundredths'] == 100
    assert sunder['proxy'] == 'e00Y' and sunder['proxyAbility'] == 'A07R' and sunder['proxyOrder'] == 'thunderbolt'
    assert sunder['proxyCount'] == 2 and sunder['proxyMs'] == 200 and sunder['stunMs'] == 10
    assert sunder['missile']['model'] == r'abilities\spells\undead\deathcoil\deathcoilmissile.mdx' and sunder['missile']['speed'] == 700
    assert sunder['impact']['model'] == r'abilities\spells\undead\deathcoil\deathcoilspecialart.mdx'
    report['cases'].append('MI1-EV5-EZ5-EH5-ED5-saved-health-ratios-thresholds-and-A07R')
    required = 'M11 EJ5 EY5 EX5 EW5 AX1 AW1 AZ1 BJ1 RKI M21 EQ5 EU5 M41 EN5 EL5 EK5 FKO EQO EPO ETO MI1 EV5 EZ5 EH5 ED5 IO1 main'.split()
    assert set(required) <= set(combat.functions)
    assert all(combat.store.contains(path) for path in kit['resources'])
    assert kit['resourceClosure']['models'] and set(kit['explicitSounds']) >= {'terrorbladeReflection'}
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
