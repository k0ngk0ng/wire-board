import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/ability-commands'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated original X/C definitions and generic heroSpec auxiliary mapping preservation, not Shadow Fiend readiness', 'nativeRuntimeObserved': False}
try:
    from archive import AssetStore
    from combat_data import CombatData
    from hero_data import build_hero
    combat = CombatData(AssetStore(root))
    data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
    original = data['heroes']['sven']
    auxiliary = [{'command': 5, 'abilityId': 'A0FH', 'rankSlot': 0, 'cooldownSlot': 6}, {'command': 6, 'abilityId': 'A0F0', 'rankSlot': 0, 'cooldownSlot': 5}]
    spec = {key: original[key] for key in ['key', 'id', 'abilities', 'tavern', 'button']}
    spec['auxiliaryAbilities'] = auxiliary
    hero = build_hero(combat, spec)
    assert hero['auxiliaryAbilities'] == auxiliary
    assert hero['abilities'] == original['abilities'] and len(hero['abilities']) == 4
    abilities = {ident: combat.ability(ident) for ident in ['A0FH', 'A0F0']}
    for ident, value in abilities.items():
        value['target'] = 'none'
        assert value['hotkey'] == ('X' if ident == 'A0FH' else 'C') and value['button'] == ([1, 2] if ident == 'A0FH' else [2, 2])
        assert all(rank['mana'] == 75 and rank['cooldownMs'] == 10000 for rank in value['levels'])
    report.update(passed=True, hero=hero, abilities=abilities, sourceMapSha256=combat.store.archives[0].sha256)
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed']}))
