import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/treant-protector'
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
    from treant_protector_data import build_treant_protector
    combat = CombatData(archive_store())
    kit = build_treant_protector(combat)
    hero = build_hero(combat, kit['heroSpec'])
    skills = hero['abilities']
    assert skills == ['A01Z', 'A26N', 'A2ML', 'A07Z']
    assert hero['id'] == 'Hamg' and hero['properName'] == 'Rooftrellen' and hero['tavern'] == 'n01B' and hero['button'] == [1, 2]
    assert hero['model'] == r'buildings\nightelf\ancientprotector\ancientprotector.mdx' and hero['range'] == 128 and not hero.get('nativeRootAbility')
    assert hero['attackProjectileSpeed'] == 0 and hero['castPointMs'] == 300
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    abilities = kit['abilities']
    assert [abilities[k]['hotkey'] for k in [*skills, 'A01V']] == list('TEVRF')
    assert [abilities[k]['target'] for k in [*skills, 'A01V']] == ['unit', 'unit', 'unit-or-point', 'none', 'point']
    assert [abilities[k]['button'] for k in skills] == [[i, 2] for i in range(4)]
    report['cases'].append('original-Hamg-Rooftrellen-mobile-melee-portrait-and-five-command-identities')
    guise, seed, armor, growth = (abilities[k] for k in skills)
    assert [v['durationMs'] for v in guise['levels']] == [15000, 30000, 45000, 60000]
    assert guise['treeRange'] == 375 and guise['fadeMs'] == 2000 and guise['periodMs'] == 100 and guise['graceMs'] == 1000
    assert guise['moveBasisPoints'] == 1000 and guise['buff'] == 'B021' and guise['speedBuff'] == 'B0E9'
    assert guise['shelterType'] == 'h0BT' and guise['selfMarker'] == 'A1GA' and guise['selfRefresh'] == 'A1GB'
    report['cases'].append('A01Z-ME3-MC3-self-and-friendly-375-square-or-h0BT-radius')
    assert seed['pulseMs'] == [0, 1000, 2000, 3000, 4000, 4500] and seed['radius'] == 525 and seed['moveSlowBasisPoints'] == 2800
    assert [v['pulse'] for v in seed['levels']] == [15, 30, 45, 60]
    assert seed['missile']['id'] == 'h0D8' and seed['missile']['model'] == r'war3mapimported\leechseed_missle.mdx'
    assert seed['stepMs'] == 30 and seed['speed'] == 400 and seed['slowBuff'] == 'B0EL'
    report['cases'].append('A26N-direct-N03-MU3-MQ3-six-pulses-MP3-IJ1-ID1-MT3')
    assert [v['healPerSecond'] for v in armor['levels']] == [4, 7, 10, 13]
    assert [v['block'] for v in armor['levels']] == [20, 40, 60, 80]
    assert [v['charges'] for v in armor['levels']] == [4, 5, 6, 7]
    assert armor['thresholdHundredths'] == 500 and armor['durationMs'] == 15000 and len(armor['structures']) == 34
    report['cases'].append('A2ML-active-spellbook-health-regeneration-QGI-damage-hook-and-BQ1-buildings')
    assert [v['durationMs'] for v in growth['levels']] == [3000, 3750, 4500]
    assert growth['radius'] == 700 and growth['proxy']['id'] == 'e022' and growth['buff'] == 'B0ER'
    assert growth['scepter']['radius'] == 825 and growth['scepter']['damagePerSecond'] == 175 and 'I0RK' in growth['scepter']['itemIds']
    assert abilities['A01V']['sightRadius'] == 800 and abilities['A01V']['observerType'] == 'o02E'
    assert hero['auxiliaryAbilities'] == [{'command': 5, 'abilityId': 'A01V', 'rankSlot': 3, 'fixedRank': 1, 'cooldownSlot': 5}]
    report['cases'].append('A07Z-M83-A06T-X8O-A01V-MH3-A316-Eyes-tree-sight')
    assert all(combat.store.contains(path) and len(combat.read(path)) for path in kit['resources'])
    assert not kit['nativeRuntimeObserved'] and kit['pendingNativeChecks']
    report.update(passed=True, resources=kit['resources'], functions=combat.functions, members=combat.members)
    (out / 'data.json').write_text(json.dumps({**kit, 'hero': hero}, indent=2) + '\n')
    (out / 'source-functions.j').write_text('\n\n'.join(combat.function(name) for name in combat.functions))
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': len(report['cases']), 'resources': len(report['resources'])}))
