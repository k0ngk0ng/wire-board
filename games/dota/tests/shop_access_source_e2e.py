import hashlib
import json
from pathlib import Path
import re
import sys
from unittest.mock import patch

root = Path(__file__).resolve().parents[3]
base = root / '.local/dota'
out = base / 'validation/shops-61'
out.mkdir(exist_ok=True, parents=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import AssetStore
from combat_data import CombatData
from economy_data import EconomyData

store = AssetStore(root)
combat = CombatData(store)
assert store.archives[0].path == (base / 'provided/DotA v6.83d.w3x').resolve()
assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
source = EconomyData(combat)
source.registration()
shops = source.shops()
manifest = json.loads((base / 'assets/manifest.json').read_bytes())['assets']
raw = (base / 'assets/combat.json').read_bytes()
data = json.loads(raw)
sides = ['QQ UQ I00 II0 I10 IO0 I20 I30 I40 I50'.split(), 'BY0 BJ0 BK0 BL0 BM0 BN0 BS0 BT0 BR0 BP0'.split(), 'WY VY u KZ XY u-1'.split()]
assert len(shops) == 26
report = {'passed': False, 'combat': hashlib.sha256(raw).hexdigest(), 'map': store.archives[0].sha256,
          'addedIcons': 0, 'buy': 0, 'recipe': 0, 'scroll': 0, 'positions': {}, 'fallbacks': [], 'rejected': []}
for index, group in enumerate(sides):
    assert sorted(group) == sorted(shop['id'] for shop in shops if shop['team'] == [0, 1, -1][index])
for shop in shops:
    fields = combat.func[shop['type']]
    ids = fields['Sellunits'].split(',')
    if shop['id'] in ['II0', 'BL0']:
        ids.append('h02C')
    offers = shop['offers'] + shop['proxyOnlyOffers']
    assert len(ids) == len(offers) <= 12
    assert {o['proxyId'] for o in offers} == set(ids)
    assert [o['itemId'] for o in shop['offers']] == shop['stock']
    occupied = {}
    for ident in ids:
        offer, = [entry for entry in offers if entry['proxyId'] == ident]
        profile = combat.func[ident]
        icon = profile['Art'].lower()
        if icon.endswith('.tga'):
            assert not store.contains(icon)
            icon = icon[:-4] + '.blp'
        assert icon == offer['icon'] and icon in manifest and icon in data['resources']
        assert not icon.endswith('btnsnazzyscroll.blp')
        assert hashlib.sha256(store.read(icon)).hexdigest() == manifest[icon]['sha256']
        x, y = [int(n) for n in profile['Buttonpos'].split(',')]
        original = x + 4 * y
        actual = next(i for i in list(range(original, 12)) + list(range(original)) if i not in occupied)
        if actual != original:
            report['fallbacks'].append([shop['id'], ident, original, actual])
        assert offer['button'] == [actual % 4, actual // 4]
        occupied[actual] = ident
        if offer['itemId']:
            report['buy'] += 1
            if data['itemCatalog'][offer['itemId']]['icon'].endswith('btnsnazzyscroll.blp'):
                report['scroll'] += 1
        else:
            report['recipe'] += 1
            assert not offer['cost']
            assert 'Requires:' in combat.strings[ident]['Ubertip']
    report['positions'][shop['id']] = occupied
assert report['buy'] == 252 and report['recipe'] == 54 and report['scroll'] == 88
assert report['positions']['I00'][0] == 'h01F'
assert report['positions']['IO0'][0] == 'h03C'
assert report['positions']['I30'][6] == 'h02U'


def reject(label, replacement):
    with replacement:
        try:
            source.shops()
        except ValueError:
            report['rejected'].append(label)
            return
    raise AssertionError(label)


fetch = combat.function
for func, previous, replacement in [
    ('EKO', 'GetRectCenterX(O4)', 'GetRectCenterX(S3)'),
    ('ELO', 'EEO==I00', 'EEO==BK0'),
    ('EXO', 'EEO==QQ', 'EEO==WY'),
    ('EJO', 'EEO==BL0', 'EEO==BY0'),
]:
    script = fetch(func)
    assert previous in script
    reject(func, patch.object(combat, 'function', lambda name: script.replace(previous, replacement) if name == func else fetch(name)))
reject('out-of-bounds', patch.dict(combat.func['h03D'], {'Buttonpos': '4,0'}))
reject('missing-proxy-art', patch.dict(combat.func['h03D'], {'Art': ''}))
reject('unregistered-cost', patch.dict(combat.tables['UnitBalance']['h0BR'], {'goldcost': '100'}))
assert shops == data['shopCatalog']
for code in ['h0DV', 'h037', 'h0BR', 'h0CO']:
    assert re.search('Total Cost', data['commandTips']['shops'][code]['ubertip'])
report['passed'] = True
(out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({k: report[k] for k in ['passed', 'buy', 'recipe', 'scroll', 'addedIcons', 'rejected']}))
