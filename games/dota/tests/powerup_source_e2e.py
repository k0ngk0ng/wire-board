import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/powerups'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated original I00K PowerUp/AIrr Roar and full original rune dependency inventory; not native runtime acceptance', 'cases': [], 'nativeRuntimeObserved': False, 'releaseReady': False}
try:
    from powerup_data import build_powerups
    from archive import Archive, AssetStore
    from combat_data import CombatData

    class LocalArchive(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            shared = root / '.local/dota/cache/mpq'
            cache = shared / (prefix + '.bin')
            record_path = shared / (prefix + '.json')
            if cache.is_file() and record_path.is_file():
                body = cache.read_bytes()
                record = json.loads(record_path.read_bytes())
                if len(body) == length and hashlib.sha256(body).hexdigest() == record['sha256']:
                    self.evidence[prefix] = record['evidence_id']
                    return body
            return super().read_range(offset, length)

    class LocalStore(AssetStore):
        def __init__(self):
            self.root = root
            paths = [root / '.local/dota/research/DotA v6.83d.w3x', *(root / '.local/dota/source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
            self.archives = [LocalArchive(path, out / 'archive-workspace') for path in paths if path.is_file()]
            self.sources = {}

    combat = CombatData(LocalStore())
    data = build_powerups(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    item = data['items']['I00K']
    assert item['nativeFields']['class'] == 'PowerUp'
    assert all(item['nativeFields'][field] == '1' for field in ['powerup', 'usable', 'perishable', 'uses'])
    assert item['abilityIds'] == ['AIrr'] and item['cooldownGroup'] == 'AIrr'
    assert item['groundModel'] == r'war3mapimported\runewithoutdeath.mdx' and item['groundColorExplicit'] == {'G': 100, 'B': 200} and item['groundColorMissing'] == ['R']
    assert item['ordinaryInventory'] is False and item['reward'] is None
    report['cases'].append('original-i00k-powerup-autouse-perishable-single-charge-airr-original-ground-art-no-six-slot-or-reward')
    roar = data['abilities']['AIrr']
    assert roar['nativeFields']['code'] == 'Aroa' and roar['targetTypes'] == ['hero', 'player', 'self']
    assert roar['levels'][0]['damageBasisPoints'] == 10000 and roar['levels'][0]['aoe'] == 500
    assert roar['levels'][0]['durationMs'] == 45000 and roar['levels'][0]['heroDurationMs'] == 45000
    assert roar['buff']['id'] == 'B01P' and roar['buff']['effect']['model'] == r'abilities\spells\other\drain\manadraincaster.mdx'
    assert roar['buff']['effect']['attachment'] == 'overhead'
    assert roar['damageProfile']['lifecycle'] == 'application-refresh-snapshot'
    assert roar['damageProfile']['maximumExactTwiceProduct'] == 8388607
    report['cases'].append('original-airr-aroa100percent45seconds-500area-hero-player-self-b01p-original-overhead-model')
    repair = data['earthshakerRepair']
    assert repair['heroId'] == 'Otch' and repair['itemId'] == 'I00K' and repair['removedBuff'] == 'B01P'
    assert repair['delayUs'] == 0 and repair['proxy']['id'] == 'e00E' and repair['ability'] == 'AIrr' and repair['rank'] == 1 and repair['order'] == 'roar'
    assert repair['functions'] == ['XF1', 'F13', 'F23', 'FO3'] and repair['event'] == 'EVENT_PLAYER_UNIT_PICKUP_ITEM'
    report['cases'].append('exact-otch-only-xf1-f13-pickup-f23-immediate-remove-zero-timer-fo3-current-owner-position-native-roar-intent')
    producer = data['runeProducer']
    assert len(producer['itemIds']) == 6 and 'I00K' in producer['itemIds']
    assert producer['periodMs'] == 120000 and producer['enabled'] is False
    assert producer['rects'] == [[-2464, 1536, -2240, 1760], [2912, -2944, 3104, -2720]]
    assert producer['positions'] == [[-2352, 1648], [3008, -2832]]
    assert producer['selection']['powerRuneCount'] == 5 and producer['selection']['excludePrevious'] is True
    assert producer['dependencies'] and data['pendingNativeChecks'] and data['nativeRuntimeObserved'] is False
    report['cases'].append('full-six-rune-original-rects-two-minute-no-repeat-selection-inventory-producer-explicitly-disabled-until-closed')
    assert all(combat.store.contains(path) for path in data['resources'])
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    report.update(passed=True, sourceObjects=data['sourceObjects'], resources=len(data['resources']))
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': len(report['cases'])}))
