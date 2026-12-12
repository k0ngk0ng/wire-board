import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/meepo'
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
    from meepo_data import build_meepo
    combat = CombatData(archive_store())
    kit = build_meepo(combat)
    hero = build_hero(combat, kit['heroSpec'])
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    skills = hero['abilities']
    assert skills == ['A0NB', 'A0N8', 'A0N7', 'A0MW']
    assert hero['id'] == 'H00I' and hero['tavern'] == 'n005' and hero['button'] == [3, 2]
    assert hero['model'] == r'units\creeps\koboldgeomancer\koboldgeomancer.mdx' and hero['range'] == 128
    assert hero['attackProjectileSpeed'] == 0 and hero['castPointMs'] == 300
    assert hero['properNames'] == ['Meepo'] * 7 + ['MeePwn'] * 3
    abilities = kit['abilities']
    assert [abilities[k]['hotkey'] for k in skills] == list('EFGD')
    assert [abilities[k]['target'] for k in skills] == ['point', 'unit-or-point', 'passive', 'passive']
    assert [abilities[k]['button'] for k in skills] == [[i, 2] for i in range(4)]
    report['cases'].append('H00I-n005-Geomancer-four-slots-portrait-and-name-pool')
    net, poof, strike, divide = (abilities[k] for k in skills)
    assert net['missile']['id'] == 'h00C' and net['missile']['model'] == r'war3mapimported\earthbindmissile.mdx'
    assert net['proxy']['id'] == 'e00E' and net['proxyAbility'] == 'A0NC'
    assert net['periodMs'] == 35 and net['step'] == 30 and net['arrivalSquared'] == 1200
    assert net['radius'] == 245 and net['margin'] == 50 and net['scale'] == 2
    assert net['excludedType'] == 'n00L' and net['excludedMarker'] == 'A04R' and net['minimumLifeHundredths'] == 50
    assert net['buff'] == 'B078' and net['rootMs'] == 2200 and net['art']['model'] == r'war3mapimported\earthbindtarget.mdx'
    assert [v['castRange'] for v in net['levels']] == [500, 750, 1000, 1250]
    assert [v['cooldownMs'] for v in net['levels']] == [20000, 16000, 12000, 8000]
    assert all(v['mana'] == 100 and v['aoe'] == 220 for v in net['levels'])
    report['cases'].append('NX1-LA4-L94-L84-L64-L74-35ms-flying-net-245-script-and-220-native')
    assert poof['radius'] == 400 and poof['animationIndex'] == 2 and poof['animationRepeatMs'] == 1000
    assert poof['damageProfile'] == {'attack': True, 'ranged': False, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE'}
    assert [v['damage'] for v in poof['levels']] == [80, 100, 120, 140]
    assert [v['cooldownMs'] for v in poof['levels']] == [12000, 10000, 8000, 6000]
    assert all(v['mana'] == 80 and v['castTimeMs'] == 1200 and v['castRange'] == 99999 for v in poof['levels'])
    assert poof['groundArt']['model'] == r'objects\spawnmodels\other\toonboom\toonboom.mdx'
    assert poof['art']['model'] == r'abilities\spells\human\feedback\arcanetowerattack.mdx'
    report['cases'].append('NW1-L44-L34-KT4-KQ4-L14-L04-LI4-400-departure-and-arrival')
    assert strike['buff'] == 'B079' and strike['nativeFields']['code'] == 'Aven'
    assert [v['damagePerSecond'] for v in strike['levels']] == [7, 14, 21, 28]
    assert [v['moveSlowBasisPoints'] for v in strike['levels']] == [500, 1000, 1500, 2000]
    assert all(v['durationMs'] == 2000 and v['stackFlags'] == 15 for v in strike['levels'])
    report['cases'].append('A0N7-Aven-B079-per-source-modifier')
    assert divide['clone']['id'] == 'H00J' and divide['clone']['model'] == hero['model']
    assert divide['minHeroLevel'] == 3 and divide['levelSkip'] == 7
    assert divide['resistance'] == {'book': 'A2QA', 'ability': 'A2Q9', 'damageTakenBasisPoints': 8600}
    assert divide['inventoryAbility'] == 'A0ND' and divide['inventorySlots'] == 1
    assert divide['bootPriority'] == ['I0OI', 'I0OG', 'I0MI', 'I0GJ', 'I02T', 'I05Y', 'I05Z', 'I06B', 'I02O']
    assert divide['scepter']['holderItem'] == 'I0NX' and divide['scepter']['ability'] == 'A27C'
    assert divide['cloneKeys'] == [700, 701, 702, 703] and divide['ownerKey'] == 699
    assert divide['xpMs'] == 100 and divide['skillsMs'] == 200 and divide['attributesMs'] == 300
    assert divide['respawnBasisPoints'] == 8000 and divide['sharedStatsBasisPoints'] == 10000
    assert divide['respawnCenters'] == [[-6864, -6784], [6400, 6096]]
    report['cases'].append('NS4-NT4-N84-NR4-LL4-LD4-MG4-MZ4-X9O-H00J-shared-life-and-items')
    assert all(combat.store.contains(path) and len(combat.read(path)) for path in kit['resources'])
    assert not kit['nativeRuntimeObserved'] and kit['pendingNativeChecks']
    report.update(passed=True, resources=kit['resources'], functions=combat.functions, members=combat.members)
    (out / 'data.json').write_text(json.dumps({**kit, 'hero': hero}, indent=2) + '\n')
    (out / 'source-functions.j').write_text('\n\n'.join(combat.function(name) for name in combat.functions))
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': len(report['cases']), 'resources': len(report['resources'])}))
