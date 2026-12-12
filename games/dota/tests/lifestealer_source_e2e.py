import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/lifestealer'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from lifestealer_data import build_lifestealer

    combat = CombatData(AssetStore(root))
    data = build_lifestealer(combat)
    source = combat.store.archives[0]
    assert source.sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    report['mapSha256'] = source.sha256
    report['jassSha256'] = hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest()
    assert report['jassSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    hero = build_hero(combat, data['heroSpec'])
    assert hero['id'] == 'U00C' and hero['key'] == 'lifestealer' and hero['name'] == 'Lifestealer'
    assert hero['tavern'] == 'n0GK' and hero['button'] == [3, 0]
    assert hero['abilities'] == ['A2TT', 'A0SS', 'A194', 'A0SW']
    assert hero['auxiliaryAbilities'] == [{'command': 5, 'abilityId': 'A0SX', 'rankSlot': 3, 'fixedRank': 1, 'cooldownSlot': 5, 'immediateOrder': True}]
    assert hero['model'] == r'units\undead\ghoul\ghoul.mdx' and hero['portrait'].endswith('ghoul_portrait.mdx')
    assert hero['vertexColor'] == [100, 100, 100] and hero['modelScale'] == '1.5'
    assert hero['castPointMs'] == 200 and hero['baseAttackPointMs'] == 390
    assert hero['moveSpeed'] == 315 and hero['range'] == 128 and hero['primary'] == 'STR'
    assert [hero['attackMin'], hero['attackMax']] == [57, 67]
    assert hero['attributesLevel1'] == {'STR': 25, 'AGI': 18, 'INT': 15}
    report['cases'].append('U00C original Ghoul, tavern position, auxiliary command, appearance and base stats')
    rage, feast, wound, infest, consume = (data['abilities'][key] for key in [*hero['abilities'], 'A0SX'])
    assert rage['book'] == 'A0ST' and rage['immunity'] == 'A0SU' and rage['speedAbility'] == 'A0SR'
    assert [entry['attackBasisPoints'] for entry in rage['levels']] == [3000, 4500, 6000, 8000]
    assert [entry['durationMs'] for entry in rage['levels']] == [3000, 4000, 5000, 6000]
    assert all(entry['mana'] == 75 and entry['cooldownMs'] == 19000 for entry in rage['levels'])
    assert rage['vertexColor'] == [0, 0, 0] and rage['restoreVertexColor'] == [100, 100, 100]
    assert [art['attachment'] for art in rage['hands']] == ['right hand', 'left hand']
    assert all(art['model'].endswith('bloodlusttarget.mdx') for art in rage['hands'])
    assert len(rage['cleanse']) == 43 and rage['cleanse'][-2:] == ['BHtc', 'B02U']
    report['cases'].append('PG4 PF4 spellbook, Amim immunity, AIas attack speed, timer, colors and original hand effects')
    assert feast['kind'] == 'passive' and feast['gateKey'] == 4274
    assert feast['gateMs'] == 400 and feast['listenerMs'] == 1000
    assert [entry['lifeBasisPoints'] for entry in feast['levels']] == [400, 500, 600, 700]
    assert (feast['excludedType'], feast['excludedMarker'], feast['doom']) == ('n00L', 'A04R', 'BNdo')
    assert feast['effect']['model'].endswith('vampiricauratarget.mdx')
    assert feast['profile']['p6iMode'] == 2 and feast['profile']['attackType'] == 'ATTACK_TYPE_HERO'
    report['cases'].append('PK4 through PZ4 attack-registration, raw LIFE ratio, Roshan and marker gates')
    assert wound['firstUs'] == 10000 and wound['periodUs'] == 1000000 and wound['endIndex'] == 9
    assert wound['strictDamageHundredths'] == [200, 300000]
    assert [entry['castRange'] for entry in wound['levels']] == [200, 300, 400, 500]
    assert [entry['cooldownMs'] for entry in wound['levels']] == [24000, 20000, 16000, 12000]
    assert [entry['healBasisPoints'] for entry in wound['levels']] == [1500, 2000, 2500, 3000]
    assert wound['slowRanks'] == [1, 1, 2, 3, 4, 5]
    assert [entry['moveBasisPoints'] for entry in wound['slowLevels']] == [7000, 6000, 5000, 3000, 1000]
    assert [entry['durationMs'] for entry in wound['slowLevels']] == [1000, 1000, 1000, 1000, 3000]
    assert wound['buff']['id'] == 'B08R' and wound['buff']['model'].endswith('crippletarget.mdx')
    report['cases'].append('P34 P24 PO4 and RSI, A0TH five ranks, reaction times, Scepter-independent heal rates')
    assert consume['target'] == 'none' and consume['name'] == 'Consume' and consume['hotkey'] == 'T'
    assert consume['levels'][0]['cooldownMs'] == 0 and consume['levels'][0]['mana'] == 0
    assert infest['activeKey'] == 4310 and infest['followMs'] == 200 and infest['radius'] == 725
    assert all(entry['mana'] == 50 and entry['cooldownMs'] == 100000 and entry['castRange'] == 150 for entry in infest['levels'])
    assert [entry['damageHundredths'] for entry in infest['levels']] == [15000, 27500, 40000]
    assert infest['missile'] == {'id': 'h0DF', 'speed': 600, 'stepFixed': 4608, 'periodUs': 30000, 'disjoint': False}
    assert data['summonedUnits']['h0DF']['model'] == r'war3mapimported\naix_infest.mdx'
    assert data['summonedUnits']['e010']['modelScale'] == '0.01'
    assert infest['controlId'] == 'e010' and infest['controlLocation'] == [7260, -7732]
    assert infest['charmId'] == 'A313' and infest['charmMaxLevel'] == 6
    assert [entry['p6iMode'] for entry in infest['consumeProfiles']] == [1, 2, 3]
    assert infest['consumeDamageHundredths'] == 10000000
    assert all(art['attachment'] == 'overhead' for art in infest['markers'])
    assert infest['burst']['model'].endswith('humanlargedeathexplode.mdx')
    report['cases'].append('PE4 P94 P84 and CA1 P74 P54 IJ1 ID1 P64, proxy IDs, charm and original 725 area')
    for name, expected in data['sourceFunctions'].items():
        assert hashlib.sha256(combat.function(name).encode('latin1')).hexdigest() == expected
    for resource in data['resources']:
        assert combat.store.contains(resource), resource
        combat.read(resource)
    report['resourceCount'] = len(data['resources'])
    report['sourceFunctions'] = data['sourceFunctions']
    report['archiveEvidence'] = source.evidence
    data['hero'] = hero
    (out / 'data.json').write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
    (out / 'members.json').write_text(json.dumps(combat.members, indent=2) + '\n')
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report['cases']))
