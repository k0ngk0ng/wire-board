import hashlib
import json
from pathlib import Path
import subprocess
import sys

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/economy'
out.mkdir(parents=True, exist_ok=True)
subprocess.run([sys.executable, '-B', str(root / 'games/dota/build/combat_data.py')], check=True)
data = json.loads((root / '.local/dota/assets/combat.json').read_bytes())
assert len(data['items']) == 29
assert len(data['itemCatalog']) == 313
assert len(data['itemRegistration']['rows']) == 364
assert data['itemRegistration']['initialization'] == 'main-inline'
assert len(data['recipes']) == 92
assert len(data['neutralCamps']['camps']) == 12
assert len(data['neutralCamps']['groups']) >= 20
assert data['neutralCamps']['firstSpawnMs'] == 30000
assert data['neutralCamps']['periodMs'] == 60000
assert data['neutralCamps']['avoidConsecutiveGroup']
for recipe in data['recipes']:
    assert recipe['result'] in data['itemCatalog']
    assert 1 <= len(recipe['components']) <= 6
    assert all(raw in data['itemCatalog'] for raw in recipe['components'])
    assert recipe['effectiveComponents'] == recipe['components'][:5]
assert len(data['recipes'][-1]['components']) == 6
assert len(data['recipes'][-1]['effectiveComponents']) == 5
for raw, item in data['itemCatalog'].items():
    assert raw == item['id'] and len(raw) == 4
    assert item['cost'] >= 0
    assert item['icon'] in data['resources'] or item.get('missingOriginalIcon')
    assert item['nativeAbilities'] is not None
    assert item['groundModel'] in data['resources']
    assert isinstance(item['groundScale'], str)
assert data['itemCatalog']['I02O']['groundId'] == 'I02Q'
assert data['itemCatalog']['I02O']['groundModel'] == r'war3mapimported\treasurechest_standonly.mdx'
assert data['itemCatalog']['I02O']['groundScale'] == '1'
for shop in data['shopCatalog']:
    assert all(raw in data['itemCatalog'] for raw in shop['stock'])
for camp in data['neutralCamps']['camps']:
    assert len(camp['spawn']) == 2 and len(camp['blockRect']) == 4
    assert all(group in data['neutralCamps']['groups'] for group in camp['groups'])
roshan = data['roshan']
assert roshan['unit']['id'] == 'n00L'
assert roshan['unit']['hp'] == 7500
assert roshan['respawnMinMs'] == 480000 and roshan['respawnMaxMs'] == 660000
assert roshan['teamGold'] == 200
assert roshan['aegis']['reviveMs'] == 5000
assert roshan['aegis']['expireAfterDeathMs'] == 300000
assert roshan['aegis']['itemId'] in data['itemCatalog']
assert roshan['cheese']['itemId'] in data['itemCatalog']
assert roshan['cheese']['firstLifetime'] == 3
assert roshan['growth']['periodMs'] == 300000
assert roshan['growth']['hpPerLevel'] == 600
assert roshan['growth']['damagePerLevel'] == 12
assert data['consumables']['I05F']['active']['hpHundredths'] == 40000
assert data['consumables']['I05D']['active']['manaHundredths'] == 15000
assert data['consumables']['I0B1']['active']['hpHundredths'] == 250000
assert data['consumables']['I0B1']['active']['manaHundredths'] == 100000
assert data['abilities']['A190']['researchButton'] == [0, 0]
assert data['abilities']['A1WH']['researchButton'] == [3, 0]
assert data['itemCatalog']['I0AV']['purchaseTransform'] == 'I0AP'
assert data['itemCatalog']['I0AP']['active']['sourceFunctions'] == ['W0O']
assert data['itemCatalog']['I0MI']['active']['manaHundredths'] == 13500
assert data['itemCatalog']['I0MI']['active']['radius'] == 625
assert data['itemCatalog']['I09M']['active']['nativeVisualFields']['LightningEffect'] == 'AFOD'
assert data['economyRules']['pawnBasisPoints'] == 5000
assert data['economyRules']['purchaseRange'] == 1300
assert data['economyRules']['recipientSearch']['own'] == [1300, 1600]
assert data['economyRules']['recipientSearch']['sharedCourier'] == [1100, 1400]
assert data['economyRules']['remotePurchase']['allowed']
assert data['economyRules']['remotePurchase']['destination'] == 'baseGroundItem'
destinations = data['economyRules']['remotePurchase']['initialDestinations']
assert [record['sourcePlayerId'] for record in destinations] == [1, 2, 3, 4, 5, 7, 8, 9, 10, 11]
assert [record['xy'] for record in destinations] == [[-7424, -6976], [-7424, -6848], [-7424, -6720], [-7424, -6592], [-7424, -6464], [7040, 6272], [7040, 6144], [7040, 6016], [7040, 5888], [7040, 5760]]
assert all(record['sourceFunctions'] == ['main', 'HD1'] for record in destinations)
assert data['economyRules']['pawnRateSource'] == r'Units\MiscGame.txt:PawnItemRate'
assert data['economyRules']['normalExperience']['previousMultiplier'] == 1
assert data['economyRules']['normalExperience']['levelMultiplier'] == 5
assert data['economyRules']['normalExperience']['add'] == 6
assert roshan['unit']['experience'] == 2519
assert r'Units\MiscGame.txt' in data['source']['members']
assert [data['itemCatalog'][raw]['active']['damageHundredths'] for raw in ['I09M', 'I09P', 'I09N', 'I09O', 'I09L']] == [40000, 50000, 60000, 70000, 80000]
for shop_id in ['II0', 'BL0']:
    shop = next(value for value in data['shopCatalog'] if value['id'] == shop_id)
    observer = next(value for value in shop['offers'] if value['itemId'] == 'I05G')
    assert observer['stock']['initial'] == 1
    assert observer['stock']['maximum'] == 2
    assert observer['stock']['regenerationMs'] == 360000
    assert observer['sourceFunctions'] == ['main', 'VU2']
for raw in ['o004', 'oeye']:
    assert raw in data['summonedUnits']
    assert data['summonedUnits'][raw]['model'] in data['resources']
assert len(data['consumables']['I05J']['active']['unitPools']['sentinel']) == 6
assert len(data['consumables']['I05J']['active']['unitPools']['scourge']) == 6
assert len(data['consumables']['I01D']['active']['unitPools']['sentinel']) == 3
for raw in ['I0NG', 'I0GC', 'I0MI']:
    active = data['itemCatalog'][raw]['active']
    assert active['effects'] and all(path in data['resources'] for path in active['effects'])
result = {'passed': True, 'items': len(data['itemCatalog']), 'recipes': len(data['recipes']), 'shops': len(data['shopCatalog']), 'camps': len(data['neutralCamps']['camps']), 'neutralGroups': len(data['neutralCamps']['groups']), 'neutralTypes': len(data['neutralCamps']['units']), 'resources': len(data['resources']), 'combatSha256': hashlib.sha256((root / '.local/dota/assets/combat.json').read_bytes()).hexdigest()}
(out / 'assets-result.json').write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps(result))
