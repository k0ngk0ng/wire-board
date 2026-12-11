import json
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/fixed-rank'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated original A2KQ grant and hide source plus generic Sven framework mapping; not Ogre Magi readiness', 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData, clean
    from hero_data import build_hero
    combat = CombatData(AssetStore(root))
    ability = combat.ability('A2KQ')
    grant = combat.function('FVO')
    hide = combat.function('FWO')
    ability_number = str(int.from_bytes(b'A2KQ', 'big'))
    assert ability['nativeFields']['code'] == 'ANcl'
    assert len(ability['levels']) == 1 and ability['levels'][0]['rank'] == 1
    assert ability['levels'][0]['mana'] == 0 and ability['levels'][0]['cooldownMs'] == 6000 and ability['levels'][0]['castRange'] == 475
    assert ability['button'] == [2, 1] and ability['hotkey'] == 'D'
    assert ability_number in grant and 'GetUnitAbilityLevel' not in grant
    assert ability_number in hide and 'SetPlayerAbilityAvailable' in hide and 'UnitRemoveAbility' not in hide
    tip = combat.ability_strings['A2KQ']['Tip']
    ability['name'] = clean(re.findall(r'"([^"]*)"', tip)[0])
    ability['target'] = 'unit'
    assert ability['name'] == 'Unrefined Fireblast'
    original = json.loads((root / '.local/dota/assets/combat.json').read_bytes())['heroes']['sven']
    auxiliary = [{'command': 5, 'abilityId': 'A2KQ', 'rankSlot': 0, 'cooldownSlot': 5, 'fixedRank': 1}, {'command': 6, 'abilityId': original['abilities'][0], 'rankSlot': 0, 'cooldownSlot': 6, 'fixedRank': 1}, {'command': 7, 'abilityId': original['abilities'][0], 'rankSlot': 0, 'cooldownSlot': 7}]
    spec = {key: original[key] for key in ['key', 'id', 'abilities', 'tavern', 'button']}
    spec['auxiliaryAbilities'] = auxiliary
    hero = build_hero(combat, spec)
    assert hero['auxiliaryAbilities'] == auxiliary and len(hero['abilities']) == 4
    report.update(passed=True, ability=ability, auxiliaryAbilities=auxiliary, sourceMapSha256=combat.store.archives[0].sha256, functions={'FVO': grant, 'FWO': hide}, scepterItem='I0R7')
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed']}))
