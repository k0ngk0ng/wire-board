import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
out = base / 'validation/respawn'
out.mkdir(exist_ok=True, parents=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore, normalize
from combat_data import CombatData, sound_events
from extract import model_path, string_sections, model_dependencies
from level_up import animation

combat = CombatData(AssetStore(root))
data = json.loads((base / 'assets/combat.json').read_bytes())
manifest = json.loads((base / 'assets/manifest.json').read_bytes())['assets']
for name in ['I5O', 'BG2', 'SQ2']:
    assert 'call ReviveHeroLoc(AD1,I2O,true)' in combat.function(name)
    assert combat.functions[name] == data['source']['functions'][name]
values = string_sections(combat.read(r'Units\CommonAbilityFunc.txt'))
assert values['Arev']['Targetart'] == values['Aque']['Targetart']
paths = [normalize(model_path(name)) for name in values['Arev']['Targetart'].split(',')]
profile = data['rules']['heroRespawn']['effect']
assert sorted(profile['models']) == ['human', 'undead']
counts = {'human': 0, 'undead': 0}
for hero in data['heroes'].values():
    race = combat.tables['UnitData'][hero['id']]['race']
    assert profile['races'][hero['id']] == race
    counts[race] += 1
assert counts == {'human': 71, 'undead': 41}
for race, index in [('human', 0), ('undead', 2)]:
    name = paths[index]
    body = combat.read(name)
    assert profile['models'][race] == name
    assert hashlib.sha256(body).hexdigest() == manifest[name]['sha256']
    assert animation(body, 'Stand', False)[1]['durationMs'] == profile['durationMs'] == 3333
    assert all(normalize(dep) in manifest for dep in model_dependencies(body))
    assert 'AHRV' in sound_events(body) and name in data['modelSounds']['AHRV']['models']
assert data['sounds']['model:AHRV'] == [r'abilities\spells\human\revivehuman\revivehuman.wav']
result = {'passed': True, 'models': profile['models'], 'durationMs': profile['durationMs'], 'heroes': counts, 'functions': combat.functions}
(out / 'source.json').write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps(result))
