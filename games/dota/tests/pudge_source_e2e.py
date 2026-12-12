import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/pudge'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Authenticated6.83d U00F raw objects, complete Hook/Heap/Rot/Scepter scripts, original BJ reservoir and native Amls/resource evidence', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import Archive, AssetStore, normalize
    from combat_data import CombatData
    from extract import model_dependencies
    from hero_data import build_hero
    from pudge_data import build_pudge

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
            paths = [root / '.local/dota/provided/DotA v6.83d.w3x', *(root / '.local/dota/source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
            self.archives = [LocalArchive(path, out / 'archive-workspace') for path in paths if path.is_file()]
            self.sources = {}

    combat = CombatData(LocalStore())
    unrelated_model = combat.resource(r'Units\Human\HeroPaladin\HeroPaladin.mdx')
    data = build_pudge(combat)
    assert unrelated_model not in data['modelSoundEvents']
    assert not any('heropaladin' in name for name in data['resources'])
    report['cases'].append('pudge-resource-scan-excludes-prior-unrelated-model-and-animation-sounds')
    report['map'] = {'name': combat.store.archives[0].path.name, 'sha256': combat.store.archives[0].sha256}
    data['hero'] = build_hero(combat, data['heroSpec'])
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert data['heroSpec']['id'] == 'U00F' and data['heroSpec']['key'] == 'pudge' and data['heroSpec']['abilities'] == ['A06I', 'A06K', 'A06D', 'A0FL']
    assert data['heroSpec']['button'] == [0, 2] and data['heroSpec']['tavern'] == 'n0GK' and data['appearance']['properNames'] == ['Pudge']
    assert data['registrationOrder'] == ['LW1', 'LX1', 'LY1', 'LJ1']
    assert data['heroSpec']['auxiliaryAbilities'] == [{'command': command, 'abilityId': 'A06K', 'rankSlot': 1, 'cooldownSlot': 1, 'immediateOrder': True} for command in [5, 6]]
    report['cases'].append('original-u00f-butcher-pudge-point77-native-button-order-and-source-rot-immediate-command-intents')
    abilities = data['abilities']
    hook = abilities['A06I']
    assert [value['mana'] for value in hook['levels']] == [110, 120, 130, 140]
    assert [value['cooldownMs'] for value in hook['levels']] == [14000, 13000, 12000, 11000]
    assert [value['castRange'] for value in hook['levels']] == [1000, 1100, 1200, 1300]
    assert [value['damageHundredths'] for value in hook['levels']] == [9000, 18000, 27000, 36000]
    assert [value['maximumSegments'] for value in hook['levels']] == [18, 20, 22, 24]
    assert hook['stepDistance'] == 50 and hook['radius'] == 125 and hook['outwardUs'] == 37500 and hook['returnUs'] == 30000 and hook['followThroughMs'] == 400
    assert hook['liveCasterOrigin'] and hook['extraEmptyOutwardEvaluation'] and hook['returnStoredCenters'] and hook['nativeTargetMode'] == 3
    assert hook['target'] == 'unit-or-point' and hook['nativeFields']['code'] == 'ANcl'
    assert 'Fires a meat hook at a unit or location.' in hook['nativeStrings']['Ubertip']
    for rank in range(1, 5):
        assert hook['nativeFields']['DataB' + str(rank)] == '3'
        assert hook['nativeFields']['DataA' + str(rank)] == '0.4'
        assert hook['nativeFields']['targs' + str(rank)].split(',') == ['enemies', 'friend', 'ground', 'invulnerable', 'nonancient', 'terrain', 'vulnerable']
    report['cases'].append('user-map-native-ancl-four-ranks-mixed-aim-and400ms-follow-through')
    assert hook['chain']['id'] == 'u00H' and hook['chain']['model'] == r'abilities\weapons\wardenmissile\wardenmissile.mdx' and hook['chain']['modelScale'] == '2' and hook['chain']['defaultFlyHeightFixed'] == 30 * 256
    assert hook['excludedMarker'] == 'A04R' and hook['excludedHookMarker'] == 'A1RB' and len(hook['ancientExceptions']) == 8
    assert hook['randomSelection']['algorithm'] == 'bj-reservoir' and hook['randomSelection']['callsPerCandidate'] == 1
    assert hook['randomSelection']['libraryFunctionSha256'] == hashlib.sha256(hook['randomSelection']['sourceFunction'].encode('latin1')).hexdigest()
    report['cases'].append('original-discrete-live-origin50centers18to24-reservoir125circles37500-outward-and30000-stored-return')
    assert hook['stun']['ability'] == 'A0PZ' and hook['stun']['durationMs'] == 10 and hook['stun']['buff']['id'] == 'B07N'
    assert hook['stun']['owner'] == 'victim' and hook['stun']['proxy']['id'] == 'e00E'
    assert hook['visionProxy']['id'] == 'e02A' and hook['visionProxy']['sight']['day'] == 500 and hook['impactProxyDurationMs'] == 1000
    assert hook['hitMarker'] == {'key': 4400, 'value': 1, 'resetValue': 2, 'durationUs': 1500000}
    assert len(hook['pathingRegions']) == 4 and hook['pathingResetUs'] == 5000000
    assert hook['statistics']['storedHitsBeforeIncrement'] and hook['statistics']['alliedHitsIgnoreTotal'] and hook['statistics']['missDoesNotWriteCacheTotal']
    report['cases'].append('source-ally-damage-gate-victim-owned10ms-native-bolt500vision-one-second-carriers-and-literal-stat-pathing-marker-rules')
    rot = abilities['A06K']
    assert [value['damagePerTickHundredths'] for value in rot['levels']] == [700, 1200, 1700, 2200]
    assert rot['radius'] == 250 and rot['periodUs'] == 200000 and rot['nativeFields']['code'] == 'AEim'
    assert rot['slow']['ability'] == 'A0AZ' and rot['slow']['nativeFields']['code'] == 'Aasl' and rot['slow']['moveBasisPoints'] == -2000 and rot['slow']['radius'] == 250
    assert rot['orders'] == {'on': 'immolation', 'off': 'unimmolation'} and rot['off']['icon'] == r'replaceabletextures\commandbuttons\btncancel.blp'
    assert rot['selfDeath']['proxy']['id'] == 'h0BB' and rot['selfDeath']['timeScaleBasisPoints'] == 7500 and rot['selfDeath']['durationUs'] == 1000000 and rot['selfDeath']['hidePeriodUs'] == 100000 and rot['selfDeath']['terminalEvaluationExclusive'] == 80
    report['cases'].append('four-original-aeim-self-damage-ranks250-and-separate-aasl-slow-order-toggle-self-denial-source-model-and-hide-timer')
    heap = abilities['A06D']
    assert heap['counterKey'] == 672 and heap['grantedKey'] == 673 and heap['radius'] == 475 and heap['periodUs'] == 500000
    assert heap['factorNumeratorBase'] == 1 and heap['factorNumeratorPerRank'] == 1 and heap['factorDenominator'] == 2
    assert [value['damageTakenBasisPoints'] for value in heap['levels']] == [9400, 9200, 9000, 8800]
    assert 'U00F' in heap['heroUnitIds'] and len(heap['heroUnitIds']) >= 112
    assert heap['nativeFields']['code'] == 'AIdd' and heap['collectBeforeLearn'] and heap['collectWhileDead'] and heap['rawKillerBypassesNearFilter'] and heap['grantOnlyPositiveDifference']
    assert len(heap['excludedDeadTypes']) == 2 and heap['text']['rgba'] == [0, 255, 0, 230] and heap['text']['height'] == 64 and heap['text']['lifespanUs'] == 3000000
    assert heap['nativeSetter']['permanent'] and heap['nativeSetter']['native'] == 'SetHeroStr'
    report['cases'].append('source475-prelearn-dead-raw-killer-counter672-halfsecond-floor-granted673-increase-only-permanent-strength-and-native-aidd')
    dismember = abilities['A0FL']
    assert [value['damagePerPulseHundredths'] for value in dismember['levels']] == [7500, 12500, 17500]
    assert [value['mana'] for value in dismember['levels']] == [100, 130, 170]
    assert all(value['durationMs'] == 3000 and value['unitDurationMs'] == 6000 and value['castRange'] == 160 and value['cooldownMs'] == 30000 for value in dismember['levels'])
    assert dismember['nativeFirstDamageUs'] == 10000 and dismember['nativePeriodUs'] == 1000000 and dismember['nativeFields']['code'] == 'Amls'
    upgrade = dismember['scepter']
    assert upgrade['ability'] == 'A1CX' and upgrade['initialEvaluate'] and upgrade['scriptPeriodUs'] == 1000000 and upgrade['watchdogEvaluationExclusive'] == 4
    assert upgrade['heroPulseExclusive'] == 4 and upgrade['unitPulseExclusive'] == 8 and upgrade['flatBaseHundredths'] == 2500 and upgrade['flatPerRankHundredths'] == 5000 and upgrade['strengthBasisPoints'] == 10000 and upgrade['healBeforeDamage']
    assert all('DataA' + str(rank) not in abilities['A1CX']['nativeFields'] for rank in [1, 2, 3])
    assert dismember['sound'] in data['explicitSounds'] and data['explicitSounds'][dismember['sound']]['paths'] == [r'sound\dialogue\humanexpcamp\human06x\butcher.wav']
    assert data['explicitSounds'][dismember['sound']]['source']['label'] == 'A06FreshMeat'
    report['cases'].append('original-amls01first-full-second-pulses-and-source-a1cx-live-str-raw-heal-before-damage-evaluation-watchdog-freshmeat-dialogue')
    pending, resources, edges = set(data['resources']), {}, []
    while pending:
        path = min(pending)
        pending.remove(path)
        content = combat.read(path)
        resources[path] = combat.members[path]
        for dependency in sorted(set(normalize(value) for value in model_dependencies(content))):
            assert combat.store.contains(dependency), path + ' requires ' + dependency
            edges.append({'source': path, 'target': dependency})
            if dependency not in resources:
                pending.add(dependency)
    assert resources and data['pendingNativeChecks'] and not data['nativeRuntimeObserved']
    (out / 'resource-graph.json').write_text(json.dumps({'passed': True, 'nativeRuntimeObserved': False, 'roots': data['resources'], 'resources': resources, 'edges': edges}, indent=2) + '\n')
    (out / 'data.json').write_text(json.dumps(data, indent=2) + '\n')
    report['cases'].append('authenticated-original-chain-blood-rot-self-explosion-channel-model-texture-sound-recursive-closure')
    report.update(passed=True, source={'members': combat.members, 'functions': combat.functions}, resources=data['resources'], pendingNativeChecks=data['pendingNativeChecks'])
    if '--candidate' in sys.argv:
        complete = CombatData(LocalStore()).build()
        assert 'pudge' in complete['heroes'], 'Root must register Pudge before building the complete candidate'
        candidate = out / 'candidate'
        candidate.mkdir(parents=True, exist_ok=True)
        (candidate / 'combat.json').write_text(json.dumps(complete, indent=2) + '\n')
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'cases': report['cases'], 'resources': len(report.get('resources', []))}))
