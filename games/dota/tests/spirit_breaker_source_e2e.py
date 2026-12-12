import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/spirit-breaker'
OUT.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Original map and object-table checks only', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    from spirit_breaker_data import build_spirit_breaker
    combat = CombatData(AssetStore(ROOT))
    package = build_spirit_breaker(combat)
    hero = build_hero(combat, package['heroSpec'])
    report['mapSha256'] = combat.store.archives[0].sha256
    report['jassSha256'] = hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest()
    assert report['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert report['jassSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert package['heroSpec'] == {'key': 'spiritBreaker', 'id': 'O00J', 'abilities': ['A1P8', 'A30F', 'A0G5', 'A0G4'], 'tavern': 'n0LJ', 'button': [2, 0]}
    assert hero['model'] == r'units\orc\spiritwalker\spiritwalker.mdx'
    assert hero['properNames'].count('Barathrum') == 7 and hero['properNames'].count('Roadrunner') == 1
    assert (hero['castPointMs'], hero['baseAttackPointMs'], hero['baseAttackTimeMs'], hero['moveSpeed']) == (470, 600, 1900, 290)
    assert set(package['appearance']['nativeSequences']) >= {'walk', 'spell morph', 'stand ready'}
    report['cases'].append('original-O00J-hero-catalog-tavern-model-attack-and-rank-order')
    charge, haste, bash, strike = (package['abilities'][ability] for ability in hero['abilities'])
    assert charge['nativeFields']['code'] == strike['nativeFields']['code'] == 'ANcl'
    assert charge['periodUs'] == 20000 and charge['maxDurationUs'] == 50000000
    assert [level['chargeSpeed'] for level in charge['levels']] == [600, 650, 700, 750]
    assert [level['stunMs'] for level in charge['levels']] == [1200, 1600, 2000, 2400]
    assert all(level['mana'] == 100 and level['castRange'] == 99999 and level['cooldownMs'] == 0 for level in charge['levels'])
    assert (charge['arrivalExclusive'], charge['contactRadius'], charge['retargetRadius'], charge['recoveryMs']) == (100, 325, 4000, 12000)
    assert charge['stun']['ability'] == 'A0GS' and charge['stun']['buff']['id'] == 'BPSE'
    assert charge['placeholder']['id'] == 'A312' and charge['placeholder']['icon'].endswith('btncancel.blp')
    assert charge['sight']['id'] == 'o00Q' and charge['sight']['sight'] == {'day': 400, 'night': 400} and charge['sight']['modelFree']
    assert charge['trail']['model'] == r'war3mapimported\shockwavemissilepurple.mdx'
    assert charge['marker']['attachment'] == 'overhead'
    report['cases'].append('EI5-E05-DR5-DU5-DT5-original-charge-contact-retarget-and-recovery')
    assert [haste['phases'][name]['book'] for name in ['normal', 'boosted', 'weakened']] == ['A30W', 'A30H', 'A30P']
    for name, values in [('normal', [600, 1000, 1400, 1800]), ('boosted', [900, 1500, 2100, 2700]), ('weakened', [300, 500, 700, 900])]:
        assert [row['basisPoints'] for row in haste['phases'][name]['levels']] == values
        assert all(row['radius'] == 900 and row['lingerMs'] == 100 for row in haste['phases'][name]['levels'])
    assert haste['boostMs'] == 6000 and haste['weakenMs'] == 10000
    assert all(row['cooldownMs'] == 16000 and row['mana'] == 0 for row in haste['levels'])
    assert haste['aura']['model'] == r'war3mapimported\corruptionaura.mdx'
    report['cases'].append('LQ1-DV5-DH5-DG5-DF5-three-spellbooks-and-original-AUau-fields')
    assert bash['nativeFields']['code'] == 'AOcr' and bash['kind'] == 'passive'
    assert [row['damageBasisPoints'] for row in bash['levels']] == [2200, 2800, 3400, 4000]
    assert [row['stunMs'] for row in bash['levels']] == [1000, 1200, 1400, 1600]
    assert [row['evaluations'] for row in bash['levels']] == [100, 120, 140, 160]
    assert (bash['chancePercent'], bash['gateUs'], bash['periodUs'], bash['decayAfter'], bash['decayBasisPoints']) == (17, 1500000, 10000, 35, 9800)
    assert bash['speedBuff']['id'] == 'B0EC' and bash['speedMs'] == 3000 and bash['speedBasisPoints'] == 1500
    assert bash['stun']['ability'] == 'A1WQ' and bash['stun']['buff']['id'] == 'B00Q'
    assert [(entry['stun']['nativeFields']['code'], int(entry['stun']['nativeFields']['reqLevel'])) for entry in (charge, bash)] == [('AHtb', 1), ('AHtb', 6)]
    assert len(bash['excludedRegions']) == 95 and bash['treeRadius'] == 150
    assert bash['excludedType'] == 'n00L' and bash['blockedBuff'] == 'BNdo'
    report['cases'].append('LU1-DN5-DK5-DJ5-DY5-scripted-hit-original-unit-motion-and-speed')
    assert (strike['periodUs'], strike['impactEvaluation'], strike['endEvaluation'], strike['abortDistance'], strike['offset']) == (1000, 100, 200, 1800, 80)
    assert [row['damageHundredths'] for row in strike['levels']] == [15000, 25000, 35000]
    assert [row['cooldownMs'] for row in strike['levels']] == [80000, 70000, 60000]
    assert all(row['castRange'] == 700 and row['castTimeMs'] == 730 for row in strike['levels'])
    assert strike['scepter']['ability'] == 'A1D8' and strike['scepter']['area'] == 275
    assert all(row['cooldownMs'] == 20000 and row['castRange'] == 850 and row['castTimeMs'] == 730 for row in strike['scepter']['levels'])
    assert {'I0AY', 'I016', 'I0JW'} <= set(strike['scepter']['itemIds'])
    assert strike['scepter']['nativeInventoryItemId'] == 'I0JW'
    report['cases'].append('M01-E95-E65-E45-E35-cast-effect-phase-primary-only-damage-and-live-upgrade')
    for path in package['resources']:
        assert combat.store.contains(path), path
        combat.read(path)
    for name, digest in package['sourceFunctions'].items():
        assert hashlib.sha256(combat.function(name).encode('latin1')).hexdigest() == digest
    assert not any(row['missingFiles'] for row in package['modelSoundEvents'].values())
    report['cases'].append('all-original-models-icons-SND-and-JASS-hashes')
    package['hero'] = hero
    report.update({'resources': len(package['resources']), 'functions': package['sourceFunctions'], 'pendingNativeChecks': package['pendingNativeChecks']})
    for name, output in [('data', package), ('source-members', combat.members)]:
        (OUT / (name + '.json')).write_text(json.dumps(output, ensure_ascii=False, indent=2) + '\n')
    report['passed'] = True
finally:
    (OUT / 'source.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'groups': len(report['cases']), 'resources': report['resources']}))
