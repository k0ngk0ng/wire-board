import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/beastmaster'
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
    from beastmaster_data import build_beastmaster
    combat = CombatData(archive_store())
    kit = build_beastmaster(combat)
    hero = build_hero(combat, kit['heroSpec'])
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    skills = hero['abilities']
    assert skills == ['A0O1', 'A0BD', 'A0OO', 'A0O2']
    assert hero['id'] == 'H00D' and hero['tavern'] == 'n01B' and hero['button'] == [1, 0]
    assert hero['model'] == r'units\creeps\beastmaster\beastmaster.mdx' and hero['range'] == 128
    assert hero['attackProjectileSpeed'] == 0 and hero['castPointMs'] == 300 and hero['properName'] == 'Rexxar'
    assert hero['auxiliaryAbilities'] == [{'command': 5, 'abilityId': 'A2U5', 'rankSlot': 2, 'cooldownSlot': 5}]
    abilities = kit['abilities']
    assert [abilities[k]['hotkey'] for k in [*skills, 'A2U5']] == list('WBDRE')
    assert [abilities[k]['target'] for k in [*skills, 'A2U5']] == ['unit-or-point', 'passive', 'none', 'unit', 'none']
    assert [abilities[k]['button'] for k in [*skills, 'A2U5']] == [[0, 2], [1, 2], [2, 1], [3, 2], [2, 2]]
    report['cases'].append('H00D-Rexxar-n01B-five-command-slots-independent-E')
    axes, aura, hawk, roar = (abilities[k] for k in skills)
    assert axes['axe']['id'] == 'e01T' and axes['axe']['model'] == r'abilities\weapons\rexxarmissile\rexxarmissile.mdx'
    assert axes['height'] == 150 and axes['axe']['sight'] == {'day': 500, 'night': 500}
    assert axes['periodMs'] == 25 and axes['stepMillionths'] == 20000 and axes['minimumFactorMillionths'] == 400000
    assert axes['controlDistance'] == 300 and axes['anglesRadians'] == [45, -45] and axes['rangeDivisor'] == 1300
    assert axes['radius'] == 150 and axes['treeHalfSize'] == 150 and len(axes['treeTypes']) == 6
    assert axes['excludedMarker'] == 'A04R' and axes['boundaryMargin'] == 50
    assert axes['damageProfile'] == {'attack': True, 'ranged': True, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL'}
    assert [v['axeDamage'] for v in axes['levels']] == [70, 100, 130, 160]
    assert all(v['mana'] == 120 and v['cooldownMs'] == 13000 and v['castRange'] == 1300 and v['castTimeMs'] == 200 for v in axes['levels'])
    report['cases'].append('WY1-U92-UF2-UB2-UA2-UPI-URI-RJI-dual-curves-and-damage')
    assert aura['kind'] == 'passive' and aura['buff'] == 'B00E'
    assert [v['attackBasisPoints'] for v in aura['levels']] == [1500, 2500, 3500, 4500]
    assert all(v['aoe'] == 900 for v in aura['levels'])
    assert aura['art']['model'] == r'abilities\spells\other\generalauratarget\generalauratarget.mdx'
    report['cases'].append('A0BD-AOae-900-aura-with-B00E-and-CommandAura')
    boar = abilities['A2U5']
    assert hawk['fadeAbility'] == 'A1WG' and hawk['fadeMs'] == 4000 and hawk['stationaryMs'] == 50 and hawk['fadeRanks'] == [3, 4]
    assert hawk['legacyAbility'] == 'A13Z' and 'A13Z' not in abilities
    assert [u['id'] for u in hawk['summons']] == ['n01Q', 'n0NX', 'n0NV', 'n0NW']
    assert [u['hp'] for u in hawk['summons']] == [40, 60, 80, 100]
    assert [u['moveSpeed'] for u in hawk['summons']] == [250, 300, 350, 400]
    assert [u['sight']['day'] for u in hawk['summons']] == [700, 1000, 1300, 1600]
    assert [u['sight']['night'] for u in hawk['summons']] == [700, 800, 900, 1000]
    assert all(u['movementType'] == 'fly' and u['defaultFlyHeightFixed'] == 240 * 256 and u['attackMax'] == 0 for u in hawk['summons'])
    assert [u['id'] for u in boar['summons']] == ['n0NT', 'n01M', 'n0NS', 'n0NU']
    assert [u['hp'] for u in boar['summons']] == [200, 300, 400, 500]
    assert [u['attackMax'] for u in boar['summons']] == [15, 30, 45, 60]
    assert all(u['attackProjectileSpeed'] == 1500 and u['range'] == 550 for u in boar['summons'])
    assert [row['attackSlowBasisPoints'] for row in boar['levels']] == [1000, 2000, 3000, 4000]
    assert [row['moveSlowBasisPoints'] for row in boar['levels']] == [1000, 2000, 3000, 4000]
    assert boar['buff'] == 'B06Z' and all(v['slowMs'] == 3000 for v in boar['levels'])
    assert hawk['lifeMs'] == boar['lifeMs'] == 60000 and hawk['lifeBuff'] == boar['lifeBuff'] == 'BTLF'
    assert all(v['mana'] == 15 and v['cooldownMs'] == 40000 for ability in [hawk, boar] for v in ability['levels'])
    report['cases'].append('WJ1-UQ2-I43-I73-UU2-eight-summons-and-two-status-families')
    assert roar['scepter']['holderItem'] == 'I0O0' and roar['scepter']['ability'] == 'A289' and roar['scepter']['upgrade'] == 'A28A'
    assert roar['proxy']['id'] == 'o00Y' and roar['sideAbility'] == 'A0NY' and roar['sideBuff'] == 'B06Q'
    assert roar['offsets'] == [50, 250, 450] and roar['scepter']['offsets'] == [50, 250, 450, 650]
    assert roar['radius'] == 325 and roar['stepMs'] == 30 and roar['steps'] == 20 and roar['pushDistance'] == 15
    assert roar['damageProfile'] == {'attack': True, 'ranged': True, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE'}
    assert [rank['durationMs'] for rank in roar['levels']] == [3000, 3500, 4000]
    assert [rank['damage'] for rank in roar['levels']] == [200, 250, 300]
    assert [rank['sideDamage'] for rank in roar['levels']] == [200, 250, 300]
    assert [rank['slowMs'] for rank in roar['levels']] == [2000, 3000, 4000]
    assert all(rank['slowRadius'] == 300 and rank['attackSlowBasisPoints'] == rank['moveSlowBasisPoints'] == 5000 for rank in roar['levels'])
    assert all(rank['castRange'] == 950 and rank['cooldownMs'] == 45000 for rank in abilities['A289']['levels'])
    report['cases'].append('WX1-US2-UN2-UM2-UL2-UY2-BPSE-A0NY-and-A289-extended-wave')
    assert all(combat.store.contains(path) and len(combat.read(path)) for path in kit['resources'])
    assert not kit['nativeRuntimeObserved'] and kit['pendingNativeChecks']
    report.update(passed=True, resources=kit['resources'], functions=combat.functions, members=combat.members)
    (out / 'data.json').write_text(json.dumps({**kit, 'hero': hero}, indent=2) + '\n')
    (out / 'source-functions.j').write_text('\n\n'.join(combat.function(name) for name in combat.functions))
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': len(report['cases']), 'resources': len(report['resources'])}))
