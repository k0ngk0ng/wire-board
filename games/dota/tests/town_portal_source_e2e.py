from pathlib import Path
import json
import sys
import hashlib
from unittest.mock import patch

root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
out = base / 'validation/shops-61/tp'
out.mkdir(exist_ok=True, parents=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore, normalize
from combat_data import CombatData
from economy_data import EconomyData
from extract import model_dependencies
from town_portal import build_town_portal

store = AssetStore(root)
combat = CombatData(store)
assert store.archives[0].path == (base / 'provided/DotA v6.83d.w3x').resolve()
assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
e = EconomyData(combat)
e.registration()
item = e.catalog['I05I']
assert item['stackable'] and item['initialCharges'] == 1 and item['perishable']
assert item['cooldownGroup'] == e.catalog['I06B']['cooldownGroup'] == 'A0CX'
profile = build_town_portal(combat, item)
assert profile['type'] == 'teleport' and profile['family'] == 'townPortal'
assert [profile[k] for k in ['channelMs', 'concurrentFirstMs', 'concurrentStepMs', 'historyMs', 'historyRadius']] == [3000, 5000, 500, 25000, 1200]
assert [profile[k] for k in ['searchRadius', 'maximumOffset', 'minimumOffset', 'centerOffset', 'regionOffset', 'visionRadius', 'treeRadius', 'markerKey']] == [99999, 575, 50, 120, 200, 200, 240, 4256]
assert profile['exclusions'] == ['u00S', 'ncop', 'emow', 'uzig'] and profile['excludedAbility'] == 'Asud'
assert profile['fountains'] == ['PQ', 'BX0']
assert profile['noDelay'] == [[n * 256 for n in row] for row in [[-8192, -8128, -5120, -5536], [4608, 4352, 8192, 8192]]]
assert profile['pingMs'] == 3000 and profile['hintRadius'] == 2400 and profile['soundKey'] == 'itemTravelHint'
assert profile['origin'].endswith('teleportfromfaded.mdx') and profile['departure'].endswith('massteleportcaster.mdx')
assert profile['portalMs'] == 1500 and profile['deathMs'] == 2167 and profile['arrivalMs'] == 1934
assert set(profile['colors']) == set('1 2 3 4 5 7 8 9 10 11'.split())
for key, color in zip('1 2 3 4 5 7 8 9 10 11'.split(), 'blue teal purple yellow orange pink gray lightblue darkgreen brown'.split()):
    assert profile['colors'][key]['portal'].endswith('teleportto_delayedversion_' + color + '.mdx')
    assert profile['colors'][key]['arrival'].endswith('teleporttarget_' + color + '.mdx')
assert len(profile['effects']) == 23
assets = set()
for path in profile['effects']:
    assets.add(path)
    assets.update(normalize(k) for k in model_dependencies(combat.read(path)))
manifest = json.loads((base / 'assets/manifest.json').read_bytes())['assets']
for path in assets:
    if '--registered' in sys.argv:
        assert path in manifest and hashlib.sha256(store.read(path)).hexdigest() == manifest[path]['sha256']
added = [path for path in sorted(assets) if path.startswith('war3mapimported') or path.endswith('whiterunecircle.blp')]
assert len(added) == 22 and sum(len(combat.read(path)) for path in added) == 263214
rejected = []


def reject(label, replacement):
    with replacement:
        try:
            build_town_portal(combat, item)
        except ValueError:
            rejected.append(label)
            return
    raise AssertionError(label)


scripts = {name: combat.function(name) for name in [*profile['sourceFunctions'], 'main']}
parse = scripts.__getitem__
for key, original, changed in [
    ('Y3O', '1093751349', '1093808945'), ('Y3O', '==false', '==true'),
    ('NAO', 'call Y3O()', 'call XRO()'),
    ('Y1O', 'set YOO=3', 'set YOO=4'), ('Y1O', '4.5+0.5*NPI', '4.0+0.5*NPI'),
    ('Y1O', 'YOO-3,false', 'YOO-2,false'), ('Y1O', 't,YOO,false', 't,YOO,true'),
    ('Y1O', 'EVENT_UNIT_SPELL_ENDCAST', 'EVENT_UNIT_DEATH'), ('Y1O', 'XKO(SFI,x,y)', 'XTO(SFI,x,y)'),
    ('Y1O', '<50 then', '<=50 then'), ('Y1O', '>MS0 then', '>=MS0 then'),
    ('Y1O', '120*Cos', '125*Cos'), ('Y1O', '200*Sin', '150*Sin'),
    ('Y1O', 'SCTP', 'SCTQ'), ('Y1O', 'YOO,x,y,200', 'YOO,x,y,201'),
    ('Y1O', 'XPO,2', 'XPO,1'), ('Y1O', 'XVO(id)', 'XWO(id)'),
    ('XRO', 'if NPI==2 then\ncall DestroyEffect', 'if NPI==1 then\ncall DestroyEffect'),
    ('XRO', 'SetUnitX(SFI,x)', 'SetUnitX(SFI,y)'), ('XRO', 'KillUnit(XPO)', 'KillUnit(XQO)'),
    ('XRO', 'UPI(x,y,240)', 'UPI(x,y,239)'), ('XRO', 'XQO,1', 'XQO,2'),
    ('XJO', 'UNIT_TYPE_ANCIENT)==false', 'UNIT_TYPE_ANCIENT)==true'),
    ('XJO', '1966092371', '1966092370'), ('XJO', 'if d<AK', 'if d<=AK'),
    ('XZO', 'GW1<ML0', 'GW1<=ML0'), ('XZO', '<MS0*2+50', '<=MS0*2+50'),
    ('XHO', 'MT0,x,y)==false', 'MT0,x,y)==true'), ('XXO', 'BO[1]', 'CO[1]'),
    ('XVO', 'CO[5]', 'CO[4]'), ('XWO', '1747992920', '1747993161'),
]:
    old = parse(key)
    assert original in old, (key, original)
    changed_body = old.replace(original, changed, 1)
    reject(key + '/' + original, patch.object(combat, 'function', lambda name: changed_body if name == key else parse(name)))
for field, value in [('Cost1', '50'), ('Cool1', '50'), ('code', 'AHmt')]:
    reject(field, patch.dict(combat.tables['AbilityData']['A1R5'], {field: value}))
if '--registered' in sys.argv:
    combat_data = json.loads((base / 'assets/combat.json').read_bytes())
    portal = combat_data['itemCatalog']['I05I']['active']
    assert all(portal[key] == value for key, value in profile.items())
    assert portal['manaCostHundredths'] == 7500 and portal['cooldownMs'] == 65000
    assert all(path in combat_data['resources'] for path in added)
    assert all(combat_data['source']['functions'][name] == combat.functions[name] for name in profile['sourceFunctions'])
report = {'passed': True, 'registered': '--registered' in sys.argv, 'map': store.archives[0].sha256, 'assets': added,
          'addedBytes': 263214, 'rejected': rejected, 'profile': profile, 'nativeRuntimeObserved': False}
(out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': True, 'registered': report['registered'], 'assets': len(added), 'rejected': len(rejected)}))
