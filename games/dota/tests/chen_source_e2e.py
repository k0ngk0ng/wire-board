import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/chen'
out.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / 'games/dota/build'))
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}


def archive_store():
    from archive import Archive, AssetStore
    private_cache = out / '.local/dota/cache/mpq'
    private_cache.mkdir(parents=True, exist_ok=True)
    cache = root / '.local/dota/cache/mpq'

    class Reader(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            data, proof = cache / (prefix + '.bin'), cache / (prefix + '.json')
            if data.is_file() and proof.is_file():
                body, identity = data.read_bytes(), json.loads(proof.read_bytes())
                if len(body) == length and hashlib.sha256(body).hexdigest() == identity['sha256']:
                    self.evidence[prefix] = identity['evidence_id']
                    return body
            return super().read_range(offset, length)

    supplied = root / '.local/dota/provided/DotA v6.83d.w3x'
    if not supplied.is_file():
        supplied = root / '.local/dota/research/DotA v6.83d.w3x'
    source = root / '.local/dota/source'
    store = AssetStore.__new__(AssetStore)
    store.archives = [Reader(path, out) for path in [supplied, *(source / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])] if path.is_file()]
    store.sources = {}
    store.root = root
    assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    return store


try:
    from combat_data import CombatData
    from hero_data import build_hero
    from chen_data import build_chen
    combat = CombatData(archive_store())
    kit = build_chen(combat)
    hero = build_hero(combat, kit['heroSpec'])
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    skills = hero['abilities']
    assert skills == ['A0KM', 'A0LV', 'A28T', 'A0LT']
    assert hero['id'] == 'H00A' and hero['tavern'] == 'n008' and hero['button'] == [3, 0]
    assert hero['model'] == r'units\orc\herofarseer\herofarseer.mdx' and hero['range'] == 600
    assert hero['attackProjectileSpeed'] == 1100 and hero['castPointMs'] == 300
    assert hero['properNames'] == ['Jackie Chen'] + ['Chen'] * 6 + ['Chechen']
    assert hero['auxiliaryAbilities'] == [{'command': 5, 'abilityId': 'A2MC', 'rankSlot': 1, 'cooldownSlot': 5}]
    abilities = kit['abilities']
    assert [abilities[k]['hotkey'] for k in [*skills, 'A2MC']] == list('ETRDF')
    assert [abilities[k]['target'] for k in [*skills, 'A2MC']] == ['unit', 'unit', 'unit', 'none', 'unit']
    assert [abilities[k]['button'] for k in skills] == [[i, 2] for i in range(4)]
    report['cases'].append('H00A-Holy-Knight-five-real-commands-and-Farseer-portrait')
    penitence, faith, persuade, hand = (abilities[k] for k in skills)
    assert penitence['buff'] == 'B05H' and penitence['thresholdHundredths'] == 1000
    assert penitence['attachments'] == ['hand,right', 'hand,left']
    assert penitence['projectile']['speed'] == 2000 and penitence['projectile']['arcBasisPoints'] == 1500
    assert [rank['durationMs'] for rank in penitence['levels']] == [5000, 6000, 7000, 8000]
    assert [rank['damageBasisPoints'] for rank in penitence['levels']] == [1400, 1800, 2200, 2600]
    assert [rank['moveSlowBasisPoints'] for rank in penitence['levels']] == [1400, 1800, 2200, 2600]
    assert penitence['damageProfile'] == {'attack': True, 'ranged': True, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_MAGIC'}
    report['cases'].append('X41-B33-B23-B13-post-mitigation-damage-observer-ANdh-B05H')
    assert [rank['minimum'] for rank in faith['levels']] == [50, 100, 150, 200]
    assert [rank['maximum'] for rank in faith['levels']] == [100, 200, 300, 400]
    assert faith['floatingText']['colorRgba'] == [255, 255, 0, 216] and faith['floatingText']['lifetimeMs'] == 1000
    assert faith['damageProfile'] == {'attack': True, 'ranged': False, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_MAGIC'}
    recall = abilities['A2MC']
    assert recall['button'] == [1, 1] and recall['destinations'] == [[-6864, -6784], [6400, 6096]]
    assert [rank['delayMs'] for rank in recall['levels']] == [6000, 5000, 4000, 3000]
    assert all(rank['mana'] == 175 and rank['cooldownMs'] == 24000 for rank in faith['levels'])
    assert all(rank['mana'] == 200 and rank['cooldownMs'] == 24000 for rank in recall['levels'])
    assert recall['art']['model'] == r'effects\test_of_faith_fx.mdx' and recall['art']['attachment'] == 'overhead'
    assert recall['cancelSpells'] == ['AIpg', 'A02V', 'ACpu', 'A18D', 'A1OU', 'AIcy', 'A1SA', 'A2T2']
    assert recall['preventMarker'] == 'A04R' and recall['preventKey'] == 80 and recall['transportKey'] == 4409 and recall['markerMs'] == 1000
    report['cases'].append('X71-AN3-AL3-AH3-AY3-AV3-E31-TII-teleport-and-damage')
    assert persuade['proxy']['id'] == 'e00E' and persuade['castAbility'] == 'A069'
    assert persuade['proxy']['globalEntryProfile']['actions'][-1]['durationMs'] == 20000
    assert persuade['nativeAbilities'] == ['Aeth', 'A12G'] and 'ncop' in persuade['excludedTypes']
    assert [rank['lifeAbility'] for rank in persuade['levels']] == ['A0KO', 'A0KQ', 'A0KR', 'A0KP']
    assert [rank['bonusLife'] for rank in persuade['levels']] == [75, 150, 225, 300]
    assert [rank['capacity'] for rank in persuade['levels']] == [1, 2, 3, 4]
    assert all(rank['maxLevel'] == 6 for rank in persuade['levels'])
    assert persuade['scepter']['ability'] == 'A2YN' and 'nonancient' not in abilities['A2YN']['nativeFields']['targs1']
    report['cases'].append('X61-BI3-B03-AU3-AS3-AP3-AT3-AZ3-A069-charm-and-random-cap')
    assert hand['heroThresholdHundredths'] == 100 and hand['excludedType'] == 'n00C'
    assert [rank['heal'] for rank in hand['levels']] == [200, 300, 400]
    assert [rank['cooldownMs'] for rank in hand['levels']] == [160000, 140000, 120000]
    assert [rank['cooldownMs'] for rank in abilities['A1CS']['levels']] == [30000] * 3
    assert hand['scepter']['ability'] == 'A1CS' and hand['scepter']['holderItem'] == 'I0IK'
    assert hand['scepter']['book'] == 'A1CU' and hand['scepter']['upgrade'] == 'A1CT'
    assert hand['art']['model'] == r'abilities\spells\human\resurrect\resurrecttarget.mdx'
    report['cases'].append('X51-B43-B53-B63-Hand-of-God-and-A1CT-two-upgrades')
    assert all(combat.store.contains(path) and len(combat.read(path)) for path in kit['resources'])
    assert not kit['nativeRuntimeObserved'] and kit['pendingNativeChecks']
    report.update(passed=True, resources=kit['resources'], functions=combat.functions, members=combat.members)
    (out / 'data.json').write_text(json.dumps({**kit, 'hero': hero}, indent=2) + '\n')
    (out / 'source-functions.j').write_text('\n\n'.join(combat.function(name) for name in combat.functions))
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': len(report['cases']), 'resources': len(report['resources'])}))
