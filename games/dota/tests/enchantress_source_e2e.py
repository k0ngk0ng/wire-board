import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/enchantress'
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
    from enchantress_data import build_enchantress
    combat = CombatData(archive_store())
    kit = build_enchantress(combat)
    hero = build_hero(combat, kit['heroSpec'])
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    skills = hero['abilities']
    assert skills == ['A0DW', 'A0DX', 'A01B', 'A0DY']
    assert hero['id'] == 'Emoo' and hero['tavern'] == 'n008' and hero['button'] == [1, 0]
    assert hero['model'] == r'units\nightelf\dryad\dryad.mdx' and hero['range'] == 550
    assert hero['attackProjectileSpeed'] == 900 and hero['castPointMs'] == 300
    assert hero['properNames'] == ['Aiushtha'] * 7 + ['Bambi']
    abilities = kit['abilities']
    assert [abilities[k]['hotkey'] for k in skills] == list('NCRT')
    assert [abilities[k]['target'] for k in skills] == ['passive', 'unit', 'none', 'unit']
    assert [abilities[k]['button'] for k in skills] == [[i, 2] for i in range(4)]
    report['cases'].append('Emoo-hero-selection-4-slots-and-original-Dryad-projectile')
    passive, enchant, attendants, impetus = (abilities[k] for k in skills)
    assert passive['proxy']['id'] == 'e00E' and passive['castAbility'] == 'A0B0' and passive['buff'] == 'B043'
    assert passive['proxy']['globalEntryProfile']['actions'][-1]['durationMs'] == 20000
    assert [v['attackSlowBasisPoints'] for v in passive['levels']] == [3000, 6000, 9000, 12000]
    assert all(v['durationMs'] == 4000 for v in passive['levels'])
    assert passive['art']['model'] == r'abilities\spells\nightelf\barkskin\barkskintarget.mdx'
    assert passive['art']['attachment'] == 'chest'
    report['cases'].append('XW1-F83-F93-attack-and-spell-target-proxy-ANab')
    assert [v['moveSlowBasisPoints'] for v in enchant['levels']] == [2000, 3000, 4000, 5000]
    assert [v['cooldownMs'] for v in enchant['levels']] == [30000, 25000, 20000, 15000]
    assert all(v['mana'] == 65 and v['castRange'] == 700 and v['durationMs'] == 5500 and v['unitDurationMs'] == 10 for v in enchant['levels'])
    assert enchant['excludedTypes'] == ['n01E', 'n019'] and enchant['buff'] == 'Bslo' and enchant['removeSlowMs'] == 10
    assert enchant['nativeAbilities'] == ['Aeth', 'A12G'] and enchant['lifeMs'] == 80000 and enchant['lifeBuff'] == 'BTLF'
    assert enchant['autocast'] == {'on': 'slowon', 'off': 'slowoff'}
    report['cases'].append('XH1-FL3-FY3-FK3-FJ3-QSI-owner-time-life-and-mana')
    assert attendants['radius'] == 300 and attendants['pulses'] == 11 and attendants['heal'] == 10 and attendants['periodMs'] == 1000
    assert attendants['excludedMarker'] == 'A04R' and len(attendants['allowedAncientTypes']) == 8
    assert [v['count'] for v in attendants['levels']] == [3, 5, 7, 9]
    assert all(v['intervalMs'] == 100 and v['durationMs'] == 12000 for v in attendants['levels'])
    assert attendants['wisp']['id'] == 'u00I' and attendants['wisp']['model'] == r'units\nightelf\wisp\wisp.mdx'
    assert attendants['wisp']['modelScale'] == '0.3' and attendants['wisp']['defaultFlyHeightFixed'] == 150 * 256
    assert attendants['wisp']['nativeAbilityIds'] == ['Aloc'] and attendants['wisp']['sight'] == {'day': 0, 'night': 0}
    report['cases'].append('XZ1-FE3-FD3-FB3-FA3-CI1-11-heals-per-wisp-around-caster')
    assert impetus['autocast'] == {'on': 'poisonarrows', 'off': 'unpoisonarrows'}
    assert impetus['projectile'] == {'model': r'abilities\weapons\wyvernspear\wyvernspearmissile.mdx', 'speed': 1500, 'arcBasisPoints': 5300, 'homing': True}
    assert impetus['buff'] == 'B03U' and impetus['distanceCap'] == 2500
    assert impetus['damageProfile'] == {'attack': True, 'ranged': True, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_MAGIC'}
    assert [v['damageBasisPoints'] for v in impetus['levels']] == [1500, 2000, 2500]
    assert [v['mana'] for v in impetus['levels']] == [55, 60, 65]
    assert [v['castRange'] for v in abilities['A1WB']['levels']] == [740] * 3
    assert impetus['floatingText']['lifetimeMs'] == 1000 and impetus['floatingText']['colorRgba'] == [3, 216, 216, 216]
    assert impetus['floatingText']['fontSizeMillionths'] == 23000 and impetus['floatingText']['velocityMillionths'] == [0, 35500]
    upgrade = impetus['scepter']
    assert upgrade['ability'] == 'A1WB' and upgrade['upgrade'] == 'R00J' and upgrade['bonusRange'] == 190
    assert upgrade['itemIds'][0] == 'I0MP' and 'I0RK' in upgrade['itemIds']
    report['cases'].append('XV1-FX3-FW3-FV3-FZ3-FH3-P6I-UYI-X8O-attack-orb-and-tech')
    assert all(combat.store.contains(path) and len(combat.read(path)) for path in kit['resources'])
    assert not kit['nativeRuntimeObserved'] and kit['pendingNativeChecks']
    report.update(passed=True, resources=kit['resources'], functions=combat.functions, members=combat.members)
    (out / 'data.json').write_text(json.dumps({**kit, 'hero': hero}, indent=2) + '\n')
    (out / 'source-functions.j').write_text('\n\n'.join(combat.function(name) for name in combat.functions))
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': len(report['cases']), 'resources': len(report['resources'])}))
