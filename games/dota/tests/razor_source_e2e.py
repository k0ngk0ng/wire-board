import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/razor'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic 6.83d Razor four skills, original JASS objects and visual dependencies', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from archive import Archive, AssetStore
    from combat_data import CombatData
    from razor_data import build_razor

    class LocalArchive(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            shared = root / '.local/dota/cache/mpq'
            cached = shared / (prefix + '.bin')
            record_path = shared / (prefix + '.json')
            if cached.is_file() and record_path.is_file():
                data = cached.read_bytes()
                record = json.loads(record_path.read_bytes())
                if len(data) == length and hashlib.sha256(data).hexdigest() == record['sha256']:
                    self.evidence[prefix] = record['evidence_id']
                    return data
            return super().read_range(offset, length)

    class LocalStore(AssetStore):
        def __init__(self):
            self.root = root
            paths = [root / '.local/dota/research/DotA v6.83d.w3x', *(root / '.local/dota/source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
            self.archives = [LocalArchive(path, out / 'archive-workspace') for path in paths if path.is_file()]
            self.sources = {}

    combat = CombatData(LocalStore())
    data = build_razor(combat)
    spec = data['heroSpec']
    assert spec['id'] == 'E002' and spec['key'] == 'razor'
    assert spec['abilities'] == ['A1E7', 'A1DP', 'A1E6', 'A1AO'] and spec['button'] == [0, 0]
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['appearance']['properNames'] == ['Razor'] * 7 + ['Gillette']
    assert data['registrationOrder'] == ['NM1', 'NN1', 'NS1', 'NT1']
    skills = data['abilities']
    assert [skills[ident]['target'] for ident in spec['abilities']] == ['none', 'unit', 'passive', 'none']
    field = skills['A1E7']
    assert field['periodUs'] == 60000 and field['evaluations'] == 40 and field['phaseResetEvaluation'] == 20
    assert field['circleDivisions'] == 36 and field['circleCenters'] == 37 and field['radiusStep'] == 36 and field['searchRadius'] == 100
    assert field['damageFormula'] == {'base': 10, 'perRank': 20, 'radiusBase': 80, 'radiusPerRank': 50, 'radiusDivisor': 700, 'divisor': 2}
    assert all(level['mana'] == 125 and level['cooldownMs'] == 14000 for level in field['levels'])
    assert field['proxy']['id'] == 'h092' and field['proxy']['defaultFlyHeightFixed'] == 65 * 256
    assert field['proxy']['model'] == r"war3mapimported\razor's_plasma_field_fx.mdx"
    assert field['tailEffect']['model'] == r'effects\lightning_ball_tail_fx.mdx' and field['tailEffect']['attachment'] == 'origin'
    assert field['hitEffect']['model'] == r'abilities\weapons\chimaeralightningmissile\chimaeralightningmissile.mdx' and field['hitEffect']['attachment'] == 'chest'
    assert field['liveRank'] and not field['stopsOnCasterDeath']
    report['cases'].append('60ms40-callbacks37-discrete-circle-geometry-phase20-reset-live-rank-original-models')
    link = skills['A1DP']
    assert link['periodUs'] == 50000 and link['maximumEvaluation'] == 160 and link['transferEveryEvaluations'] == 20
    assert link['damagePerRankPerSecond'] == 7 and link['breakDistance'] == 700 and link['lingerUs'] == 18000000
    assert link['pointBranchSourcePresent'] and not link['nativePointAdmissionObserved']
    assert link['nativeFields']['DataB1'] == '1' and link['nativeFields']['DataC1'] == '9'
    assert [bit['damage'] for bit in link['positiveBits']] == [1, 2, 4, 8, 16, 32, 64, 128]
    assert [bit['damage'] for bit in link['negativeBits']] == [-1, -2, -4, -8, -16, -32, -64, -128]
    assert all(level['mana'] == 50 and level['cooldownMs'] == 25000 and level['castRange'] == 600 for level in link['levels'])
    assert link['lightning']['type'] == 'CLSB' and link['lightning']['colorBasisPoints'] == [3000, 5000, 10000, 10000]
    assert link['proxy']['id'] == 'h088' and link['proxy']['modelScale'] == '0.8' and link['proxy']['sight']['day'] == 800
    report['cases'].append('physical-unit-channel-seven-per-rank-integer-second-bits700-boundary18second-cleanup')
    current = skills['A1E6']
    assert [level['moveBasisPoints'] for level in current['levels']] == [400, 800, 1200, 1600]
    assert [level['damageHundredths'] for level in current['levels']] == [4000, 7000, 10000, 13000]
    assert current['damageAbility'] == 'A1AK' and current['purge']['ability'] == 'A18D'
    assert [level['durationUs'] for level in current['purge']['levels']] == [500000, 1000000, 1500000, 2000000]
    assert all(level['movementUpdateFrequency'] == 1 and level['attackUpdateFrequency'] == 1 and level['heroPauseUs'] == 300000 and level['unitPauseUs'] == 300000 for level in current['purge']['levels'])
    assert all(level['initialMoveSlowBasisPoints'] == 10000 and level['initialAttackSlowBasisPoints'] == 10000 for level in current['purge']['levels'])
    assert current['purge']['nativeStaticRecovery']['staticVerified'] and not current['purge']['nativeStaticRecovery']['nativeRuntimeObserved']
    assert current['purge']['buff']['id'] == 'B0BN' and current['buff']['id'] == 'B03X' and len(current['excludedAbilityIds']) == 8
    assert current['registeredOnRealFirstLearnOnly'] and current['proxy']['id'] == 'e00E'
    assert current['proxyTimedLifeUs'] == 20000000 and current['proxyHidden'] and current['proxyInvulnerable'] and not current['proxyPathing']
    report['cases'].append('native-self-aura-four-ranks-and-b05-exact-enemy-hero-target-ap5-purge-source')
    storm = skills['A1AO']
    assert storm['periodUs'] == 50000 and storm['durationUs'] == 30000000 and storm['radius'] == 525 and storm['damageDelayUs'] == 300000
    assert storm['selectionLifeUpperBoundHundredths'] == 99999900
    assert [level['damageHundredths'] for level in storm['levels']] == [3750, 5000, 6250]
    assert [level['strikeIntervalUs'] for level in storm['levels']] == [700000, 600000, 500000]
    assert [level['strikeIntervalUs'] for level in storm['scepter']['levels']] == [550000, 450000, 350000]
    assert [level['cooldownMs'] for level in storm['levels']] == [80000, 70000, 60000]
    assert storm['scepter']['ability'] == 'A1UV' and 'I0AY' in storm['scepter']['itemIds']
    assert storm['scepter']['liveDuringStorm'] and storm['scepter']['targetsStructures'] and storm['scepter']['excludedUnitTypes'] == ['emow', 'uzig', 'n00L']
    assert [bit['armor'] for bit in storm['armorBits']] == [-1, -2, -4, -8, -16] and storm['armorMask'] == 31
    assert storm['proxy']['id'] == 'h081' and storm['proxy']['defaultFlyHeightFixed'] == 400 * 256
    assert storm['proxy']['model'] == r'war3mapimported\outlandstorm.mdx' and storm['lightning']['type'] == 'FORK'
    assert storm['nativeDamageProfile'] == {'p6iMode': 2, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': True}
    report['cases'].append('lowest-absolute-hp525-50ms-first-modulo-storm-live-scepter300ms-physical31-bit-wrap')
    expected = {'AK5', 'AN5', 'AS5', 'AT5', 'AR5', 'NM1', 'AP5', 'AU5', 'B05', 'BI5', 'B15', 'NN1', 'BO5', 'B25', 'B35', 'B45', 'B55', 'B65', 'B75', 'B85', 'B95', 'NS1', 'BA5', 'BB5', 'BC5', 'BD5', 'BE5', 'BF5', 'BG5', 'BH5', 'BZ5', 'BV5', 'BW5', 'BX5', 'NT1', 'CH1', 'DO1', 'NNI', 'P6I', 'PDI', 'PBI', 'RKI', 'IC1', 'IA1', 'EF1', 'ED1', 'EH1', 'F9O', 'AF2', 'AG2', 'main'}
    assert expected | {'WF1', 'QNI'} <= combat.functions.keys()
    assert all(path in combat.resources and combat.store.contains(path) for path in data['resources'])
    assert data['modelSoundEvents'] and not data['nativeRuntimeObserved'] and data['pendingNativeChecks']
    assert all(value['simulationProfile']['nativeRuntimeObserved'] is False for value in skills.values())
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    report.update(passed=True, resources=data['resources'], modelSoundEvents=data['modelSoundEvents'], source={'members': combat.members, 'functions': combat.functions}, pendingNativeChecks=data['pendingNativeChecks'])
    if '--candidate' in sys.argv:
        candidate = out / 'candidate'
        candidate.mkdir(parents=True, exist_ok=True)
        complete = CombatData(LocalStore()).build()
        assert 'razor' in complete['heroes'], 'Root must register Razor before preparing the complete candidate'
        (candidate / 'combat.json').write_text(json.dumps(complete, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report.get('resources', []))}))
