import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/windrunner'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic English DotA6.83d Windrunner complete objects JASS and original resources', 'cases': [], 'nativeRuntimeObserved': False}


def validation_asset_store(workspace, output):
    from archive import Archive, AssetStore
    reader_root = output / 'reader'
    private_cache = reader_root / '.local/dota/cache/mpq'
    private_cache.mkdir(parents=True, exist_ok=True)
    shared_cache = workspace / '.local/dota/cache/mpq'

    class ValidationArchive(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            cached = private_cache / (prefix + '.bin')
            metadata = private_cache / (prefix + '.json')
            if not cached.is_file() or not metadata.is_file():
                try:
                    data = (shared_cache / cached.name).read_bytes()
                    record = json.loads((shared_cache / metadata.name).read_bytes())
                    if len(data) == length and hashlib.sha256(data).hexdigest() == record['sha256']:
                        cached.write_bytes(data)
                        metadata.write_text(json.dumps(record) + '\n')
                except (OSError, json.JSONDecodeError, KeyError):
                    pass
            return super().read_range(offset, length)

    source = workspace / '.local/dota/source'
    paths = [workspace / '.local/dota/research/DotA v6.83d.w3x', *(source / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
    store = AssetStore.__new__(AssetStore)
    store.root = workspace
    store.archives = [ValidationArchive(path, reader_root) for path in paths if path.is_file()]
    store.sources = {}
    if not store.archives or store.archives[0].sha256 != '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495':
        raise ValueError('Classic Windrunner source map is absent or differs')
    return store


try:
    from combat_data import CombatData
    from windrunner_data import build_windrunner
    combat = CombatData(validation_asset_store(root, out))
    data = build_windrunner(combat)
    assert data['heroSpec']['key'] == 'windrunner' and data['heroSpec']['id'] == 'N0EG'
    assert data['heroSpec']['abilities'] == ['A12J', 'A12K', 'A14I', 'A12P']
    assert data['heroSpec']['button'] == [2, 2]
    assert data['appearance']['properNames'] == ['Alleria']
    assert data['appearance']['definition']['model'] == r'units\creeps\sylvanuswindrunner\sylvanuswindrunner.mdx'
    assert data['appearance']['definition']['attackTimeMs'] == 1500 and data['appearance']['definition']['attackPointMs'] == 400
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    skills = data['abilities']
    assert [skills[ident]['target'] for ident in data['heroSpec']['abilities']] == ['unit', 'point', 'none', 'unit']
    shackle = skills['A12J']
    assert [rank['mana'] for rank in shackle['levels']] == [90, 100, 110, 120]
    assert all(rank['cooldownMs'] == 12000 and rank['castRange'] == 800 and rank['castTimeMs'] == 300 for rank in shackle['levels'])
    assert shackle['stunLevelsMs'] == [750, 1500, 2250, 3000, 3750] and shackle['stunAbility'] == 'A12I'
    assert shackle['unitRadius'] == 600 and shackle['treeHalfExtent'] == 550 and shackle['treeLifeExclusiveHundredths'] == 100
    assert shackle['unitAngleExclusiveMicroDegrees'] == 26000000 and shackle['treeAngleExclusiveMicroDegrees'] == 21000000
    assert shackle['projectile']['definition']['id'] == 'h077' and shackle['projectile']['definition']['sight'] == {'day': 200, 'night': 200}
    assert shackle['projectile']['definition']['model'] == r'abilities\weapons\coldarrow\coldarrowmissile.mdx'
    assert shackle['projectile']['periodUs'] == 33000 and shackle['projectile']['stepWorld'] == 50 and shackle['projectile']['impactDistanceExclusive'] == 45
    assert shackle['lightning']['type'] == 'MFPB' and shackle['lightning']['scriptColorBasisPoints'] == [5000, 5000, 10000, 10000]
    assert shackle['linkLevelsMs'] == [1000, 1750, 2500, 3250] and shackle['excludedPrimaryType'] == 'n00L'
    assert shackle['stunBuff']['id'] == 'BPSE' and shackle['stunNativeFields']['targs1'].endswith('organic')
    report['cases'].append('original-c04-33000us-coldarrow-ce1-unit26-tree21-geometry-priority-ahbt-organic-stun-and-distinct-mfpb-clock')
    power = skills['A12K']
    assert [rank['damageHundredths'] for rank in power['levels']] == [12000, 20000, 28000, 36000]
    assert [rank['mana'] for rank in power['levels']] == [90, 100, 110, 120]
    assert all(rank['cooldownMs'] == 9000 and rank['castRange'] == 2600 for rank in power['levels'])
    assert power['chargeMs'] == 1000 and power['periodUs'] == 20000 and power['maximumEvaluations'] == 43
    assert power['stepWorld'] == 60 and power['initialRadius'] == 75 and power['laterRadius'] == 150 and power['initialRadiusEvaluations'] == 2
    assert power['treeHalfExtent'] == 75 and power['unitRetentionBasisPoints'] == 9000 and power['treeRetentionBasisPoints'] == 9900
    assert power['excludedBuff'] == 'Bcyc' and power['excludedMarker'] == 'A04R'
    assert power['projectile']['definition']['id'] == 'h078' and power['projectile']['definition']['model'] == r'abilities\weapons\ballistamissile\ballistamissile.mdx'
    assert power['projectile']['definition']['sight'] == {'day': 400, 'night': 400} and power['projectile']['definition']['defaultFlyHeightFixed'] == 65 * 256
    assert power['damageProfile'] == {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}
    report['cases'].append('channel-effect-endcast-charge-current-rank-43-original20ms-ballista-steps-counted0point9-0point99-tree-unit-decay-and-proxy-source')
    wind = skills['A14I']
    assert [rank['book'] for rank in wind['ranks']] == ['A135', 'A12O', 'A134', 'A139']
    assert [rank['durationMs'] for rank in wind['ranks']] == [3000, 4000, 5000, 6000]
    assert [rank['visualDurationMs'] for rank in wind['ranks']] == [3100, 4100, 5100, 6100]
    assert [rank['slowBasisPoints'] for rank in wind['ranks']] == [800, 1600, 2400, 3000]
    assert all(rank['moveBasisPoints'] == 5000 and rank['evasionBasisPoints'] == 10000 and rank['slowRadius'] == 300 for rank in wind['ranks'])
    assert wind['periodUs'] == 100000 and wind['effect']['model'] == r'effects\tornado.mdx'
    assert all(rank['cooldownMs'] == 15000 and rank['mana'] == 100 for rank in wind['levels'])
    report['cases'].append('four-original-spellbooks-a12m50percent-aces100percent-b0a4-aura-three-to-six-exact-and-strict-extra100ms-visuals')
    focus = skills['A12P']
    assert [rank['damageRefundBasisPoints'] for rank in focus['levels']] == [5000, 4000, 3000]
    assert [rank['mana'] for rank in focus['levels']] == [75, 100, 125]
    assert all(rank['cooldownMs'] == 60000 and rank['castRange'] == 600 for rank in focus['levels'])
    assert focus['durationMs'] == 20000 and focus['book'] == 'A12R' and focus['attackSpeedAbility'] == 'A12Q' and focus['attackSpeedBonusBasisPoints'] == 100000
    assert focus['reductionMarkers'] == ['A1FK', 'A1FL', 'A1FJ']
    assert focus['scepter']['ability'] == 'A1D6' and focus['scepter']['upgradeAbility'] == 'A1D2'
    assert focus['scepter']['replacementAbility'] == 'A1DC' and focus['scepter']['replacementFields']['DataC1'] == 'A12P,A1D6'
    assert [rank['damageRefundBasisPoints'] for rank in focus['scepter']['levels']] == [3000, 1500, 0]
    assert all(rank['cooldownMs'] == 15000 for rank in focus['scepter']['levels']) and {'I00O', 'I0AY'} <= set(focus['scepter']['itemIds'])
    assert focus['simulationProfile']['damagePhase'] == 'pre-life-native-event-refund-capped-at-max-hp-then-full-damage'
    report['cases'].append('ca4-twenty-second-target-attackstart-reactivation-all-source-damage-prelife-refund-native-1000percent-ias-and-a1d6-scepter')
    expected = {'BY4', 'BK4', 'BL4', 'TX1', 'BM4', 'BN4', 'BS4', 'BT4', 'BR4', 'BP4', 'C04', 'CI4', 'TW1', 'C14', 'CO4', 'C44', 'C64', 'C74', 'C84', 'C94', 'TY1', 'CA4', 'CB4', 'CC4', 'TJ1', 'AH1', 'AG1', 'CE1', 'CA1', 'CI1', 'IC1', 'RJI', 'UPI', 'URI', 'PTI', 'PUI', 'P6I', 'NNI', 'EF1', 'ED1', 'EH1', 'F9O', 'main'}
    assert expected <= combat.functions.keys()
    assert all(path in combat.resources and combat.store.contains(path) for path in data['resources'])
    assert not data['nativeRuntimeObserved'] and len(data['pendingNativeChecks']) >= 8
    assert all(not skills[ident]['nativeRuntimeObserved'] for ident in data['heroSpec']['abilities'])
    report['cases'].append('complete-source-functions-authenticated-resources-original-buffs-and-explicit-native-profiles')
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    report.update(passed=True, resources=data['resources'], source={'members': combat.members, 'functions': combat.functions}, pendingNativeChecks=data['pendingNativeChecks'])
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report['resources'])}))
if '--candidate' in sys.argv:
    from combat_data import build_data
    candidate = out / 'candidate'
    candidate.mkdir(parents=True, exist_ok=True)
    complete = build_data(combat.store)
    (candidate / 'combat.json').write_text(json.dumps(complete, indent=2) + '\n')
    preparation = {'heroes': len(complete['heroes']), 'abilities': len(complete['abilities']), 'resources': len(complete['resources']), 'nativeRuntimeObserved': False, 'releaseReady': False}
    (candidate / 'preparation.json').write_text(json.dumps(preparation, indent=2) + '\n')
    print(json.dumps(preparation))
