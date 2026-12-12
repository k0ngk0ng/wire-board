import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/lone-druid'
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
    from lone_druid_data import build_lone_druid
    combat = CombatData(archive_store())
    kit = build_lone_druid(combat)
    hero = build_hero(combat, kit['heroSpec'])
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    skills = hero['abilities']
    assert skills == ['A0A5', 'A1EF', 'A0A8', 'A0AG']
    assert hero['id'] == 'N01O' and hero['tavern'] == 'n01N' and hero['button'] == [3, 0]
    assert hero['model'] == r'units\nightelf\druidoftheclaw\druidoftheclaw.mdx' and hero['range'] == 550
    assert hero['attackProjectileSpeed'] == 900 and hero['castPointMs'] == 500 and hero['properName'] == 'Syllabear'
    assert hero['auxiliaryAbilities'] == [{'command': 5, 'abilityId': 'A1EC', 'rankSlot': 3, 'fixedRank': 1, 'cooldownSlot': 5}]
    assert hero['attributeAbility']['id'] == 'A0NR' and all(hero['attributeAbility']['hiddenByRank'])
    abilities = kit['abilities']
    assert [abilities[k]['hotkey'] for k in [*skills, 'A1EC', 'A0A7']] == list('BRYFCR')
    assert [abilities[k]['target'] for k in skills] == ['none', 'none', 'passive', 'none']
    report['cases'].append('N01O-Syllabear-four-hero-slots-Battle-Cry-Return-and-hidden-attributes')
    summon, rabid, synergy, form = (abilities[k] for k in skills)
    bears = summon['bears']
    assert [bear['id'] for bear in bears] == ['n004', 'n018', 'n01C', 'n01G']
    assert [bear['hp'] for bear in bears] == [1400, 1800, 2300, 2700]
    assert [bear['moveSpeed'] for bear in bears] == [320, 320, 330, 340]
    assert [bear['attackTimeMs'] for bear in bears] == [1750, 1650, 1550, 1450]
    assert all(bear['model'] == r'units\creeps\grizzlybear\grizzlybear.mdx' and bear['bountyMin'] == bear['bountyMax'] == 300 for bear in bears)
    assert [v['cooldownMs'] for v in summon['levels']] == [180000, 160000, 140000, 120000]
    assert summon['returnAbility'] == 'A0A7' and abilities['A0A7']['button'] == [1, 2]
    assert abilities['A0A7']['levels'][0]['cooldownMs'] == 5000
    assert summon['damageThresholdHundredths'] == 200 and summon['damageLockMs'] == 3000 and summon['damagePollMs'] == 200
    assert summon['attackDistance'] == 1100 and summon['leashSquared'] == 1210000
    assert summon['returnKey'] == 4327 and summon['deathLossBasisPoints'] == 1000
    assert [rank['xpDivisor'] for rank in summon['levels']] == [100, 75, 50, 25]
    assert summon['demolish']['ability'] == 'A0AH' and summon['demolish']['multiplierBasisPoints'] == 14000
    assert bears[3]['spellResistances'] == [{'ability': 'A03A', 'damageTakenBasisPoints': 6700}]
    report['cases'].append('TW3-TE3-T33-T53-TK3-TQ3-RO3-real-bear-upgrades-Return-and-death')
    gear = summon['inventory']
    assert gear['slots'] == 6 and gear['ability'] == 'Aien' and gear['deathHalfSize'] == 200
    assert gear['excludedItems'] == ['I0AW'] and set(gear['dropItems']) == {'I0A1', 'I0LJ', 'I04D', 'I0MR'}
    assert gear['transform'] == {'from': 'I0OG', 'to': 'I0OI'}
    assert gear['holder'] == 'e01F' and gear['bearKey'] == 333 and gear['holderKey'] == 334
    report['cases'].append('EUO-Aien-TC3-R13-RI3-F41-six-slot-item-storage-and-drops')
    root_effect = summon['entangle']
    assert root_effect['rollMinimum'] == 0 and root_effect['rollMaximum'] == 100 and root_effect['threshold'] == 20
    assert root_effect['attackLockMs'] == 300 and root_effect['watchMs'] == 1000 and root_effect['procLockMs'] == 5000
    assert root_effect['ability'] == 'A1GZ' and root_effect['buff'] == 'B0C1' and root_effect['heroMs'] == 3000 and root_effect['unitMs'] == 9000
    assert root_effect['pulseMs'] == 500 and root_effect['radius'] == 2000 and root_effect['damage'] == 30
    assert root_effect['art']['model'] == r'abilities\spells\nightelf\entanglingroots\entanglingrootstarget.mdx'
    report['cases'].append('TR3-TT3-TS3-TN3-T93-T83-T63-T73-root-random-boundary-and-pulses')
    assert synergy['bearUpgrade'] == 'R000' and synergy['formUpgrade'] == 'R001'
    assert [rank['extraDamage'] for rank in synergy['levels']] == [10, 20, 30, 40]
    assert [rank['extraSpeed'] for rank in synergy['levels']] == [10, 20, 30, 40]
    assert [rank['extraLife'] for rank in synergy['levels']] == [100, 200, 300, 400]
    assert rabid['aliases'] == ['A1EF', 'A1EE', 'A1EH', 'A1EI', 'A1EG']
    for index, code in enumerate(rabid['aliases']):
        current = abilities[code]
        assert current['proxyAbility'] == ['A0AA', 'A0AB', 'A0AC', 'A0AD', 'A0AE'][index]
        assert [r['attackBasisPoints'] for r in current['levels']] == [1000, 2000, 3000, 4000]
        assert [r['moveBasisPoints'] for r in current['levels']] == [500, 1000, 1500, 2000]
        assert all(r['durationMs'] == 10000 * (index + 1) and r['mana'] == 50 and r['cooldownMs'] == 30000 for r in current['levels'])
    assert [art['attachment'] for art in rabid['arts']] == ['hand,left', 'hand,right']
    report['cases'].append('TO3-T23-TH3-R000-R001-five-Rabid-aliases-and-20-rank-combinations')
    assert [entry['id'] for entry in form['forms']] == ['N013', 'N014', 'N015']
    assert [r['bonusLife'] for r in form['levels']] == [250, 400, 600]
    assert [r['bonusArmor'] for r in form['levels']] == [4, 6, 8]
    assert all('alternate' in entry['animationProperties'] and entry['range'] == 128 and entry['moveSpeed'] == 280 and entry['attackTimeMs'] == 1600 for entry in form['forms'])
    assert form['morphMs'] == 1500 and form['reverseMs'] == 1167
    assert form['battleCry'] == ['A1EC', 'A0AI', 'A1ED']
    cries = [abilities[code]['levels'][0] for code in form['battleCry']]
    assert [r['damage'] for r in cries] == [50, 75, 100] and [r['armor'] for r in cries] == [5, 10, 15]
    assert all(r['durationMs'] == 6000 and r['cooldownMs'] == 60000 and r['mana'] == 50 and r['aoe'] == 1000 for r in cries)
    report['cases'].append('Abrf-N013-N014-N015-Alternate-native-morph-and-B019-Battle-Cry')
    assert all(combat.store.contains(path) and len(combat.read(path)) for path in kit['resources'])
    assert not kit['nativeRuntimeObserved'] and kit['pendingNativeChecks']
    report.update(passed=True, resources=kit['resources'], functions=combat.functions, members=combat.members)
    (out / 'data.json').write_text(json.dumps({**kit, 'hero': hero}, indent=2) + '\n')
    (out / 'source-functions.j').write_text('\n\n'.join(combat.function(name) for name in combat.functions))
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': len(report['cases']), 'resources': len(report['resources'])}))
