import hashlib
import json
import os
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
base = root / '.local/dota'
out = base / 'validation/mirror-items'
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
    from economy_data import EconomyData
    from extract import string_sections
    from mirror_items import build_mirror_items
    combat = source()
    report.update({'map': str(combat.store.archives[0].path.relative_to(root)), 'mapSha256': combat.store.archives[0].sha256})
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    for category in ['Common', 'Item']:
        for key, row in string_sections(combat.read('Units\\' + category + 'AbilityFunc.txt')).items():
            combat.ability_func.setdefault(key, row)
    economy = EconomyData(combat)
    economy.registration()
    catalog = economy.catalog
    ids = {key for key, item in catalog.items() if any(row.get('code') in ['AOmi', 'AIil'] for row in item['nativeAbilities'].values())}
    assert ids == {'I09F', 'I0MU', 'I0KS'}
    original = json.dumps(catalog, sort_keys=True)
    profiles = build_mirror_items(combat, catalog)
    assert set(profiles) == ids and json.dumps(catalog, sort_keys=True) == original
    assert catalog['I09F']['aliases'] == ['VM0'] and catalog['I0MU']['aliases'] == ['VN0']
    assert catalog['I09F']['cooldownGroup'] == catalog['I0MU']['cooldownGroup'] == 'A0B8'
    assert catalog['I0KS']['initialCharges'] == 2 and catalog['I0KS']['perishable']
    for item_id, profile in profiles.items():
        assert profile['type'] == 'mirror' and profile['abilityId'] == catalog[item_id]['abilities'][0]
        assert profile['managesVisuals'] and profile['nativeRuntimeObserved'] is False and profile['pendingNativeChecks']
        assert all(type(profile[key]) is int and profile[key] >= 0 for key in ['cooldownMs', 'manaCostHundredths', 'castRange'])
        assert profile['effects'] and all(combat.store.contains(path) for path in profile['effects'])
        assert len(profile['effects']) == len(set(profile['effects']))
        assert profile['death']['model'] == r'abilities\spells\orc\mirrorimage\mirrorimagedeathcaster.mdx'
        assert all(path in combat.resources for path in profile['effects'])
    report['cases'].append('exact-native-AOmi-AIil-catalog-members-VM0-VN0-ZH0-original-effects')
    for ident, ability, cooldown, outgoing, incoming in [('I09F', 'A0B8', 35000, 3300, 35000), ('I0MU', 'A1WE', 50000, 2800, 40000)]:
        active = profiles[ident]
        assert active['kind'] == 'manta' and active['target'] == 'self' and active['abilityId'] == ability
        assert active['cooldownMs'] == cooldown and active['manaCostHundredths'] == 16500 and active['castRange'] == 128
        assert active['outgoingBasisPoints'] == outgoing and active['incomingBasisPoints'] == incoming
        assert active['images'] == 2 and active['durationMs'] == 20000 and active['splitMs'] == 100 and active['buff'] == 'BOmi'
        assert active['caster']['model'] == r'abilities\spells\orc\mirrorimage\mirrorimagecaster.mdx'
        assert active['missile']['model'] == r'abilities\spells\orc\mirrorimage\mirrorimagemissile.mdx' and active['missile']['speed'] == 1000
        assert active['targetArt']['model'] == r'abilities\spells\other\levelup\levelupcaster.mdx'
        assert active['gateKey'] == 4422 and active['gateMs'] == 200
        assert active['shieldKey'] == 129 and active['shieldMs'] == 410 and active['shieldBuff'] == 'B0BI'
        assert active['shieldItem'] == 'I0HM' and active['shieldAbility'] == 'A1A2'
        assert active['aura']['ability'] == 'AIae' and active['aura']['moveBasisPoints'] == 1000 and active['aura']['attackBasisPoints'] == 1500
        assert set(active['rangedTypes']) == {'Eevi', 'Eevm', 'E02V', 'E02W', 'E02U'}
    report['cases'].append('Manta-165-mana-35-50-shared-cooldown-two-images-100ms-split-200ms-gate-410ms-shield')
    wand = profiles['I0KS']
    assert wand['kind'] == 'wand' and wand['target'] == 'unit' and wand['abilityId'] == 'A1ML'
    assert wand['cooldownMs'] == 80000 and wand['manaCostHundredths'] == 5000 and wand['castRange'] == 500
    assert wand['durationMs'] == 25000 and wand['outgoingBasisPoints'] == 4000 and wand['incomingBasisPoints'] == 20000
    assert wand['buff'] == 'BIil' and wand['images'] == 1 and set(wand['targetTypes']) == {'air', 'ground', 'enemies', 'nonancient'}
    assert wand['targetArt']['model'] == r'abilities\spells\items\aiil\aiiltarget.mdx'
    report['cases'].append('I0KS-A1ML-original-target-mask-two-charges-80s-native-cooldown')
    rune = profiles['I09F']['illusionRune']
    assert rune['id'] == 'I007' and rune['proxy'] == 'e00E' and rune['orderId'] == 852274
    for key, ability, incoming in [('melee', 'A2XN', 20000), ('ranged', 'A0GR', 30000)]:
        active = rune[key]
        assert active['abilityId'] == ability and active['images'] == 2 and active['buff'] == 'BIil'
        assert active['durationMs'] == 75000 and active['outgoingBasisPoints'] == 3500 and active['incomingBasisPoints'] == incoming
        assert active['targetArt']['model'] == wand['targetArt']['model'] and active['death']['model'] == wand['death']['model']
    report['cases'].append('I007-GOO-G1O-two-852274-orders-A2XN-A0GR-melee-ranged-distinction')
    required = set('B11 SCI SBI KQO KPO NMO NLO VBO F71 NNI ERO EPO ETO GOO G1O'.split())
    assert required <= set(combat.functions)
    resources = sorted({path for profile in profiles.values() for path in profile['effects']})
    (out / 'data.json').write_text(json.dumps(profiles, indent=2) + '\n')
    (out / 'source-functions.j').write_text('\n\n'.join(combat.function(name) for name in sorted(required)) + '\n')
    report.update(passed=True, functions=combat.functions, members=combat.members, resources=resources,
                  resourceHashes={key: hashlib.sha256(combat.read(key)).hexdigest() for key in resources},
                  archiveEvidence={a.path.name:a.evidence for a in combat.store.archives})


if __name__ == '__main__':
    result = {'passed': False, 'cases': [], 'nativeRuntimeObserved': False}
    try:
        verify(result)
    finally:
        (out / 'source.json').write_text(json.dumps(result, indent=2) + '\n')
    print(json.dumps({'passed': result['passed'], 'cases': result['cases'], 'resources': len(result.get('resources', []))}))
