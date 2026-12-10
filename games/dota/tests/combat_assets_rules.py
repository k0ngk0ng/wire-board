import json
from pathlib import Path
import subprocess
import sys

root = Path(__file__).resolve().parents[3]
subprocess.run([sys.executable, '-B', str(root / 'games/dota/build/combat_data.py')], check=True)
data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
rules = data['rules']
protection = rules['buildingProtection']
assert set(protection['initiallyInvulnerable']) == {row['id'] for row in data['structures']}
assert set(protection['firstWaveUnlocks']) == {'I70', 'I80', 'I90', 'BU0', 'C00', 'CI0'}
assert protection['onTowerDeath']['I70'] == ['IA0']
assert protection['onTowerDeath']['C10'] == ['C30']
assert set(protection['onTowerDeath']['IE0']) == {'IV0', 'IY0', 'IG0', 'IH0'}
assert set(protection['onTowerDeath']['C50']) == {'CA0', 'CD0', 'C60', 'C70'}
assert protection['ancientRequiresDead'] == {'I60': ['IG0', 'IH0'], 'BQ0': ['C60', 'C70']}
growth = rules['creepGrowth']
assert growth['statPeriodMs'] == 450000
assert growth['meleeCount']['initial'] == 3
assert growth['meleeCount']['incrementsAtMs'] == [999000, 1999000, 2999000]
assert growth['meleeCount']['firstAffectedWaveMs'] == [1020000, 2010000, 3000000]
assert growth['rangedCount']['initial'] == 1
assert growth['rangedCount']['incrementsAtMs'] == [2699000]
assert growth['rangedCount']['alsoAppliesToSiege']
for side in ['sentinel', 'scourge']:
    units = growth['superUnits'][side]
    assert units['melee']['hp'] == 700 and [units['melee']['attackMin'], units['melee']['attackMax']] == [36, 44]
    assert units['ranged']['hp'] == 475 and [units['ranged']['attackMin'], units['ranged']['attackMax']] == [41, 46]
    assert units['siege']['hp'] == 550 and [units['siege']['attackMin'], units['siege']['attackMax']] == [51, 62]
assert growth['upgrades']['R008']['damagePerLevel'] == 1
assert growth['upgrades']['R008']['hpPerLevel'] == 10
assert growth['upgrades']['R00C']['damagePerLevel'] == 3
assert growth['upgrades']['R00C']['hpPerLevel'] == 18
assert growth['mega']['upgradeLevelsAdded'] == 30
respawn = rules['heroRespawn']
assert respawn['secondsAtLevel'][0] == 8
assert respawn['secondsAtLevel'][5] == 27
assert respawn['secondsAtLevel'][24] == 100
assert respawn['pollMs'] == 500
assert respawn['deadlineComparison'] == 'strictlyAfter'
assert rules['passiveGold']['periodMs'] == 600
assert rules['passiveGold']['normal'] == 1 and rules['passiveGold']['easy'] == 2
assert rules['passiveGold']['continuesWhileDead']
assert len(data['structures']) == 36
assert {row['type'] for row in data['fountains']} == {'nfoh', 'ndfl'}
for fountain in data['fountains']:
    assert fountain['range'] == 1050
    assert [fountain['attackMin'], fountain['attackMax']] == [190, 199]
    assert fountain['attackTimeMs'] == 150 and fountain['attackType'] == 'chaos'
    assert fountain['healing']['radius'] == 825
    assert fountain['healing']['hpBasisPointsPerSecond'] == 200
    assert fountain['healing']['manaBasisPointsPerSecond'] == 200
    assert fountain['healing']['manaHundredthsPerSecond'] == 700
assert all(name in data['source']['functions'] for group in [protection, growth, respawn, rules['passiveGold']] for name in group['sourceFunctions'])
out = root / '.local/dota/validation/combat'
out.mkdir(parents=True, exist_ok=True)
result = {'passed': True, 'structures': len(data['structures']), 'fountains': len(data['fountains']), 'ruleGroups': ['buildingProtection', 'creepGrowth', 'heroRespawn', 'passiveGold']}
(out / 'rules-result.json').write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps(result))
