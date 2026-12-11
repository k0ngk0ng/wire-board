import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/earthshaker'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated classic6.83d Earthshaker raw objects, literal full JASS and original destructible/model/sound dependencies', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import Archive, AssetStore, normalize
    from combat_data import CombatData
    from earthshaker_data import build_earthshaker
    from extract import model_dependencies

    class LocalArchive(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            shared = root / '.local/dota/cache/mpq'
            cached, metadata = shared / (prefix + '.bin'), shared / (prefix + '.json')
            if cached.is_file() and metadata.is_file():
                data, record = cached.read_bytes(), json.loads(metadata.read_bytes())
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
    data = build_earthshaker(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec'] == {'key': 'earthshaker', 'id': 'Otch', 'abilities': ['A0SK', 'A0DL', 'A0DJ', 'A0DH'], 'tavern': 'n01B', 'button': [3, 0]}
    assert data['appearance']['properNames'] == ['Raigor Stonehoof']
    assert data['registrationOrder'] == ['XC1', 'XD1', 'XE1', 'XF1', 'XG1']
    abilities = data['abilities']
    assert [abilities[key]['target'] for key in data['heroSpec']['abilities']] == ['point', 'none', 'passive', 'none']
    fissure = abilities['A0SK']
    assert [level['damageHundredths'] for level in fissure['levels']] == [12500, 17500, 22500, 27500]
    assert [level['mana'] for level in fissure['levels']] == [125, 140, 155, 170]
    assert [level['stunMs'] for level in fissure['levels']] == [1000, 1250, 1500, 1750]
    assert all(level['castRange'] == 1400 and level['cooldownMs'] == 15000 for level in fissure['levels'])
    assert fissure['segments'] == 24 and fissure['spacing'] == 60 and fissure['damageRadius'] == 250 and fissure['durationMs'] == 8000
    assert fissure['clampMargin'] == 50 and fissure['wall']['id'] == 'B000' and fissure['wall']['baseId'] == 'YTpb'
    assert fissure['wall']['pathing']['rows'] == [[10, 10], [10, 10]] and fissure['wall']['scaleBasisPoints'] == 5000
    assert fissure['wall']['model'] == r'doodads\barrens\rocks\barrensfissure\barrensfissure0.mdx'
    assert fissure['wall']['hpHundredths'] == 999900 and fissure['wall']['occlusionHeight'] == 0 and fissure['wall']['nativeFields']['numVar'] == '1'
    assert fissure['effect']['model'] == r'abilities\spells\other\volcano\volcanodeath.mdx'
    assert fissure['stunAbility']['id'] == 'A0SJ' and fissure['stunAbility']['buff']['id'] == 'BSTN' and fissure['stunProxyOwner'] == 'victim-owner'
    assert fissure['stunProxy']['id'] == 'e00E' and fissure['stunProxy']['globalEntryProfile']['actions'][-1]['durationMs'] == 20000
    report['cases'].append('original24-times60-source250-union-with-clamp-w3b-b000-real64unit-footprint-and-victim-owned-stun')
    totem = abilities['A0DL']
    assert [level['damageBasisPoints'] for level in totem['levels']] == [10000, 20000, 30000, 40000]
    assert [level['mana'] for level in totem['levels']] == [20, 30, 40, 50]
    assert all(level['durationMs'] == 14000 and level['cooldownMs'] == 5000 for level in totem['levels'])
    assert totem['damageWatchUs'] == 1500000 and totem['watchSurvivesDamage'] and totem['globalBuffObserver']
    assert totem['buff']['id'] == 'Broa' and totem['buff']['attachment'] == 'weapon' and totem['buff']['model'] == r'abilities\spells\orc\spiritlink\spiritlinktarget.mdx'
    assert totem['nativeRoar']['required'] and totem['nativeRoar']['sharedBuffClass'] == 'CBuffRoar' and not totem['nativeRoar']['independentAttackPercentProducer']
    assert totem['runeRepair']['event'] == 'EVENT_PLAYER_UNIT_PICKUP_ITEM' and totem['runeRepair']['proxy']['id'] == 'e00E' and totem['runeRepair']['order'] == 'roar' and not totem['runeRepair']['nativePowerupConsumptionVerified']
    assert totem['runeRepair']['itemId'] == 'I00K' and totem['runeRepair']['removedBuff'] == 'B01P' and totem['runeRepair']['ability'] == 'AIrr'
    report['cases'].append('native-roar-base-percent14seconds-global-broa-attacked-watch-and-original-double-damage-item-source')
    aftershock = abilities['A0DJ']
    assert [level['damageHundredths'] for level in aftershock['levels']] == [5000, 7500, 10000, 12500]
    assert [level['stunMs'] for level in aftershock['levels']] == [600, 900, 1200, 1500]
    assert aftershock['radius'] == 300 and aftershock['nativeAbility'] == 'A0DI' and aftershock['nativeFieldsEffect']['code'] == 'AOws'
    assert aftershock['triggerAbilityIds'] == ['A0SK', 'A0DL', 'A0DH', 'A1OB'] and aftershock['dispatchOrder'] == 'after-own-active-effect'
    assert aftershock['buff']['id'] == 'BPSE' and aftershock['effect']['model'] == r'abilities\spells\orc\warstomp\warstompcaster.mdx'
    report['cases'].append('four-rank-native-aows-300-organic-ground-damage-stun-and-exact-after-active-spell-dispatch')
    echo = abilities['A0DH']
    assert [level['mana'] for level in echo['levels']] == [145, 205, 265]
    assert [level['cooldownMs'] for level in echo['levels']] == [150000, 130000, 110000]
    assert [level['echoDamageHundredths'] for level in echo['levels']] == [4000, 5500, 7000]
    assert echo['initialAssignments'] == [{'conditionRank': 1, 'damageHundredths': 16000}, {'conditionRank': 2, 'damageHundredths': 21000}, {'conditionRank': 2, 'damageHundredths': 27000}]
    assert echo['globalInitialVariable'] == 'BLI' and echo['initialVariableDefaultHundredths'] == 0 and echo['rankThreeRetainsSharedPreviousValue']
    assert echo['reflectorRadius'] == 600 and echo['echoRadius'] == 575 and echo['speed'] == 550
    assert echo['nativeEchoAbility'] == 'A0DM' and echo['unusedHalfAbility'] == 'A1H0' and not echo['unusedHalfIssued']
    assert echo['scepter']['ability'] == 'A1OB' and echo['scepter']['extraReflectors'] == 'hero-or-illusion' and 'I0AY' in echo['scepter']['itemIds']
    assert echo['echoProxyScaleBasisPoints'] == 2500 and echo['visualProxy']['id'] == 'o00Z' and echo['visualProxy']['model'] is None
    assert echo['visualProxy']['sight'] == {'day': 600, 'night': 600} and echo['visualProxy']['durationMs'] == 500
    assert echo['projectile']['model'] == r'abilities\spells\orc\shockwave\shockwavemissile.mdx'
    assert 'A0DM' in abilities
    report['cases'].append('literal-duplicate-rank-two-global-bli-zero160210-native550-575-echo-and-scepter-hero-or-illusion-second-pass')
    limits = abilities['A0DM']['nativeLimitProfile']
    assert not limits['nativeRuntimeObserved'] and limits['simulationProfile']
    assert {key: value['data'] for key, value in limits['metadata'].items()} == {'Efk1': '1', 'Efk2': '2', 'Efk3': '3', 'Efk4': '4'}
    assert limits['levels'] == [{'rank': rank, 'maximumTotalDamageHundredths': None, 'maximumTargetCount': None, 'maximumSpeedAdjustmentHundredths': 10000, 'omittedFields': ['DataB' + str(rank), 'DataC' + str(rank)]} for rank in [1, 2, 3]]
    assert abilities['A0DM']['nativeFields']['DataB4'] == '950'
    report['cases'].append('original-aefk-metadata-effective-ranks-omit-native-damage-and-target-caps-without-unused-rank4-fallback')
    required = {'EN3', 'ES3', 'ET3', 'XE1', 'ER3', 'EP3', 'EQ3', 'XD1', 'EU3', 'F03', 'FI3', 'XG1', 'F13', 'FO3', 'F23', 'XF1', 'F33', 'F43', 'F53', 'F63', 'F73', 'XC1', 'P6I', 'C51', 'CI1', 'IC1', 'PTI', 'PUI', 'UEI', 'OA1', 'O81', 'Q1I', 'WF1', 'EF1', 'ED1', 'EH1', 'F9O', 'main', 'AF2', 'AG2'}
    assert required <= combat.functions.keys()
    native_scepter = abilities[abilities['A0DH']['scepter']['ability']]
    assert native_scepter['target'] == 'none' and native_scepter['nativeFields']['code'] == abilities['A0DH']['nativeFields']['code'] and native_scepter['nativeFunctions'] and len(native_scepter['levels']) == 3
    assert all(not value['nativeRuntimeObserved'] and value['simulationProfile'] for value in abilities.values())
    for path in data['resources']:
        assert path in combat.resources and combat.store.contains(path)
        combat.read(path)
    pending, resources, edges = set(data['resources']), {}, []
    while pending:
        path = min(pending)
        pending.remove(path)
        content = combat.read(path)
        resources[path] = combat.members[path]
        for dependency in sorted(set(normalize(value) for value in model_dependencies(content))):
            assert combat.store.contains(dependency), path + ' requires missing original member ' + dependency
            edges.append({'source': path, 'target': dependency})
            if dependency not in resources:
                pending.add(dependency)
    assert len(data['resources']) == 33 and len(resources) == 62 and len(edges) == 31
    graph = out / 'resource-graph/result.json'
    graph.parent.mkdir(parents=True, exist_ok=True)
    graph.write_text(json.dumps({'passed': True, 'scope': 'Authenticated original Earthshaker recursive model/texture closure and declared SND roots; source only, not browser/native runtime', 'nativeRuntimeObserved': False, 'roots': data['resources'], 'resources': resources, 'edges': edges}, indent=2) + '\n')
    report['cases'].append('repeatable-original33-roots62-members31-model-texture-attachment-edges-with-authenticated-source-digests')
    assert data['modelSoundEvents'] and data['pendingNativeChecks'] and not data['nativeRuntimeObserved']
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    report.update(passed=True, source={'members': combat.members, 'functions': combat.functions}, resources=data['resources'], pendingNativeChecks=data['pendingNativeChecks'])
    if '--candidate' in sys.argv:
        candidate = out / 'candidate'
        candidate.mkdir(parents=True, exist_ok=True)
        complete = CombatData(LocalStore()).build()
        assert 'earthshaker' in complete['heroes'], 'Root must register Earthshaker before building this complete candidate'
        (candidate / 'combat.json').write_text(json.dumps(complete, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report.get('resources', []))}))
