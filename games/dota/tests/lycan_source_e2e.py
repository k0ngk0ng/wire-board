import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/lycan'
OUT.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from extract import model_dependencies
    from hero_data import build_hero
    from lycan_data import build_lycan
    combat = CombatData(AssetStore(ROOT))
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    original = set(combat.ability_func)
    data = build_lycan(combat)
    assert set(combat.ability_func) == original
    assert data['heroSpec'] == {'id': 'U008', 'key': 'lycan', 'tavern': 'n0GK', 'button': [1, 1], 'abilities': ['A03D', 'A0ZF', 'A03E', 'A093']}
    assert data['registrationOrder'] == ['T51', 'T61', 'T71']
    hero = build_hero(combat, data['heroSpec'])
    assert hero['model'] == r'units\demon\kiljaeden\kiljaeden.mdx'
    assert [hero[k] for k in ['range', 'castPointMs', 'baseAttackPointMs', 'attackMin', 'attackMax', 'moveSpeed']] == [128, 300, 550, 58, 62, 305]
    assert hero['sight'] == {'day': 1800, 'night': 800}
    skills = [data['abilities'][key] for key in hero['abilities']]
    assert [v['hotkey'] for v in skills] == ['V', 'W', 'I', 'F']
    assert 'Hotkey' not in combat.ability_strings['A03E'] and combat.ability_strings['A03E']['Researchhotkey'] == '"I"'
    assert [v['nativeFields']['code'] for v in skills] == ['AOsf', 'ANcl', 'AOae', 'AEme']
    assert [v['target'] for v in skills] == ['none', 'none', 'passive', 'none']
    report['cases'].append('U008 tavern, real command card, WF1 and native base stats')
    wolves, howl, feral, form = skills
    assert [row['wolf'] for row in wolves['levels']] == ['o005', 'o006', 'o007', 'o00F']
    assert all(row['count'] == 2 and row['mana'] == 145 and row['durationMs'] == 55000 and row['cooldownMs'] == 30000 and row['aoe'] == 200 for row in wolves['levels'])
    assert wolves['buff']['id'] == 'BOsf' and wolves['effect']['model'].endswith('feralspirittarget.mdx')
    assert wolves['buff']['effect']['model'].endswith('feralspiritdone.mdx')
    assert wolves['critical']['id'] == 'A03B' and wolves['critical']['chanceBasisPoints'] == 3000
    assert wolves['critical']['multiplierBasisPoints'] == 17000
    assert wolves['invisibility'] == {'id': 'A0ZD', 'fadeMs': 1700, 'breakOnAttack': True}
    for index, level in enumerate(wolves['levels']):
        unit = data['summonedUnits'][level['wolf']]
        assert unit['model'] == r'units\orc\spiritwolf\spiritwolf.mdx' and unit['collision'] == 8
        assert unit['portrait'] == r'units\orc\spiritwolf\spiritwolf_portrait.mdx'
        assert unit['hp'] == 200 + index * 40 and unit['moveSpeed'] == 400 + index * 20
        assert unit['attackTimeMs'] == 1250 - index * 50 and unit['attackPointMs'] == 330
        assert unit['attackMin'] == [17, 27, 34, 43][index] and unit['attackMax'] == [18, 30, 40, 49][index]
        assert unit['hpRegenHundredths'] == (1500 if index == 3 else 25)
        assert unit['spellResistances'] == [{'ability': 'A2TO', 'damageTakenBasisPoints': 2000}]
        assert ('A03B' in unit['nativeAbilityIds']) == (index >= 1)
        assert ('A0ZD' in unit['nativeAbilityIds']) == (index >= 2)
        assert {'birth', 'stand', 'death'} <= set(unit['nativeSequences'])
    report['cases'].append('AOsf two original wolves, AOcr, Apiv, AIsr, attack, speed and regeneration')
    assert [row['mana'] for row in howl['levels']] == [15, 20, 25, 30]
    assert [row['cooldownMs'] for row in howl['levels']] == [50000, 45000, 40000, 35000]
    assert [row['heroAura'] for row in howl['levels']] == ['A104', 'A101', 'A102', 'A103']
    assert [row['unitAura'] for row in howl['levels']] == ['A107', 'A106', 'A105', 'A108']
    assert [row['heroDamage'] for row in howl['levels']] == [14, 26, 38, 50]
    assert [row['unitDamage'] for row in howl['levels']] == [5, 10, 15, 20]
    assert [howl[k] for k in ['durationMs', 'teamSize', 'proxy', 'timedBuff', 'radius']] == [10000, 5, 'e01V', 'BTLF', 99999]
    assert howl['effect']['model'].endswith('howlcaster.mdx')
    assert howl['buff']['id'] == 'B00O' and howl['buff']['model'].endswith('howltarget.mdx')
    report['cases'].append('T44 player slots, paired hero and nonhero flat AOac and real howl effects')
    assert [feral[k] for k in ['periodMs', 'handleKey', 'proxy']] == [200, 219, 'e01V']
    assert feral['buff']['id'] == 'B096'
    assert [v['damageAura'] for v in feral['levels']] == ['A0ZJ', 'A0ZI', 'A0ZH', 'A0ZG']
    assert [v['damageBuff'] for v in feral['levels']] == ['B09B', 'B09A', 'B097', 'B09D']
    for v in feral['levels']:
        assert v['attackBasisPoints'] == v['damageBasisPoints'] == 1000 + 500 * v['rank']
        assert v['aoe'] == v['damageRadius'] == 900
    assert set(data['summonedUnits']['e01V']['nativeAbilityIds']) == {'A04R', 'Aloc'}
    report['cases'].append('T24 and TO4 separate passive damage proxy and native AOae attack speed')
    assert [v['cooldownMs'] for v in form['levels']] == [120000, 90000, 60000]
    assert all(v['mana'] == 100 and v['durationMs'] == 18000 and v['morphMs'] == 1500 for v in form['levels'])
    assert form['buff']['id'] == 'B000'
    assert [form[k] for k in ['proxy', 'speedAura', 'speedBuff', 'moveBasisPoints', 'speed', 'periodMs', 'startMs', 'returnMs', 'opacityByte']] == ['e01V', 'A0ZC', 'B00V', 100000, 650, 5, 100, 1500, 175]
    assert form['blockedKeys'] == list(range(4400, 4416))
    assert [v['model'].split('\\')[-1] for v in form['effects']] == ['markofchaosdone.mdx', 'feralspirittarget.mdx']
    wolf = form['form']
    assert [wolf[k] for k in ['id', 'collision', 'attackPointMs', 'moveSpeed']] == ['E015', 8, 260, 522]
    assert wolf['sight']['night'] == 1800 and 'A03B' in wolf['nativeAbilityIds']
    assert wolf['model'] == r'units\creeps\direwolf\direwolf.mdx' and wolf['vertexColor'] == [255, 100, 255]
    assert wolf['portrait'] == r'units\creeps\direwolf\direwolf_portrait.mdx'
    report['cases'].append('AEme E015, TI4 speed aura, SU4/H61 correction, A71 color, SQ4 and SP4')
    resources = set(data['resources'])
    for path in resources:
        assert combat.read(path)
        if path.endswith('.mdx'):
            assert all(combat.resource(child) in resources for child in model_dependencies(combat.read(path)))
    for key in ['lycanSelect', 'lycanMove', 'lycanAttack', 'lycanWolfSelect', 'lycanWolfMove', 'lycanWolfAttack', 'lycanFormSelect']:
        paths = data['explicitSounds'][key]['paths']
        assert paths and set(paths) <= resources
    for key in ['model', 'portrait', 'icon']:
        assert hero[key] in resources
    for value in (wolves['effect'], wolves['buff']['effect'], howl['effect'], howl['buff'], wolf, *form['effects']):
        assert value['model'] in resources
    report['cases'].append('Three native voice families and nested model dependencies')
    data['hero'] = hero
    (OUT / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    (OUT / 'source-members.json').write_text(json.dumps(combat.members, indent=2, sort_keys=True) + '\n')
    report.update({'passed': True, 'resources': len(resources), 'functions': combat.functions, 'map': combat.store.archives[0].path.name, 'mapSha256': combat.store.archives[0].sha256, 'pendingNativeChecks': data['pendingNativeChecks'], 'archiveEvidence': {a.path.name: a.evidence for a in combat.store.archives}})
finally:
    (OUT / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({key: report[key] for key in ['passed', 'resources', 'cases']}))
