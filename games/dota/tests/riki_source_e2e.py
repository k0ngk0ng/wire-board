import sys
sys.dont_write_bytecode = True
import hashlib
import json
from pathlib import Path

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/riki'
cache = out / 'cache/mpq'
cache.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(root / 'games/dota/build'))
from archive import Archive, AssetStore
from combat_data import CombatData
from hero_data import build_hero


class SourceArchive(Archive):
    def read_range(self, offset, length):
        self.cache = cache
        if offset < 0 or length < 0 or offset + length > self.path.stat().st_size:
            raise ValueError('MPQ read exceeds file boundaries')
        prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
        original = root / '.local/dota/cache/mpq'
        body_path = original / (prefix + '.bin')
        record_path = original / (prefix + '.json')
        if body_path.is_file() and record_path.is_file():
            body = body_path.read_bytes()
            record = json.loads(record_path.read_text())
            if len(body) == length and hashlib.sha256(body).hexdigest() == record['sha256']:
                self.evidence[prefix] = record['evidence_id']
                return body
        return super().read_range(offset, length)


class SourceStore(AssetStore):
    def __init__(self):
        self.root = root
        source = root / '.local/dota/source'
        paths = [root / '.local/dota/research/DotA v6.83d.w3x', *(source / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
        self.archives = [SourceArchive(path, root) for path in paths if path.is_file()]
        self.sources = {}


report = {'passed': False, 'scope': 'Authenticated HC92 original four skills, real smoke proxy and native payloads, facing-based attack-start Backstab and charge-variant Blink graph', 'cases': [], 'nativeRuntimeObserved': False}
try:
    from riki_data import build_riki
    combat = CombatData(SourceStore())
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert hashlib.sha256(combat.read(r'scripts\war3map.j')).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    data = build_riki(combat)
    hero = build_hero(combat, data['heroSpec'])
    (out / 'data.json').write_text(json.dumps(data, indent=2, sort_keys=True) + '\n')
    assert data['heroSpec'] == {'key': 'riki', 'id': 'HC92', 'abilities': ['A0RG', 'A00J', 'A0DZ', 'A0K9'], 'tavern': 'n01N', 'button': [1, 2]}
    assert hero['properName'] == 'Rikimaru' and hero['properNames'][-1] == 'Riki Martin'
    assert hero['primary'] == 'AGI' and hero['attributesLevel1'] == {'STR': 17, 'AGI': 34, 'INT': 14}
    assert hero['attributeGainHundredths'] == {'STR': 200, 'AGI': 290, 'INT': 130}
    assert [hero[key] for key in ['hpLevel1Derived', 'manaLevel1Derived', 'attackMin', 'attackMax', 'armorHundredths', 'moveSpeed', 'range', 'baseAttackTimeMs', 'baseAttackPointMs', 'castPointMs', 'castBackswingMs']] == [473, 182, 38, 42, 576, 290, 128, 1700, 300, 400, 510]
    assert hero['model'] == hero['portrait'] == r'units\creeps\satyrtrickster\satyrtrickster.mdx'
    assert hero['modelScale'] == '1' and hero['selectionScale'] == '1.1' and hero['vertexColor'] == [130, 100, 255]
    report['cases'].append('original-hc92-rikimaru-tavern-four-slots-attributes-satyr-body-portrait-and-native-color')
    smoke = data['abilities']['A0RG']
    assert smoke['nativeFields']['code'] == 'AHbz' and smoke['target'] == 'point' and smoke['durationMs'] == 6000
    assert [rank['mana'] for rank in smoke['levels']] == [75, 80, 85, 90] and all(rank['cooldownMs'] == 11000 and rank['castRange'] == 550 for rank in smoke['levels'])
    assert [rank['aoe'] for rank in smoke['levels']] == [250, 275, 300, 325]
    assert smoke['nativeOpacityByte'] == 150 and smoke['scaleBasisPoints'] == [10000, 11700, 13400, 15100]
    assert smoke['auraAbilities']['sentinel']['id'] == 'A0E7' and smoke['auraAbilities']['scourge']['id'] == 'A019'
    assert smoke['auraAbilities']['sentinel']['nativeFields']['targs1'] == 'enemies,nonancient,organic'
    assert smoke['auraAbilities']['scourge']['nativeFields']['targs1'] == 'friend,nonancient,organic'
    for aura in smoke['auraAbilities'].values():
        assert aura['nativeFields']['code'] == 'Aclf'
        assert [rank['missBasisPoints'] for rank in aura['levels']] == [4000, 5000, 6000, 7000]
        assert all(rank['silenceFlags'] == 12 and rank['moveSlowBasisPoints'] == 2500 for rank in aura['levels'])
        assert aura['buff']['id'] == 'Bhea'
    cloud = data['summonedUnits']['e003']
    assert cloud['model'] == r'abilities\spells\human\cloudoffog\cloudoffog.mdx' and cloud['nativeAbilityIds'] == ['Aloc', 'A04R']
    assert cloud['hp'] == 100 and cloud['mana'] == 1000 and cloud['sight'] == {'day': 0, 'night': 0} and cloud['movementType'] == 'fly'
    assert cloud['deathMs'] == 100 and cloud['nativeSequences']['birth']['durationMs'] == 334 and cloud['nativeSequences']['death']['durationMs'] == 334
    native_filter = smoke['nativeFactionFilter']
    assert native_filter['referencePlayer'] == 0 and native_filter['referenceTeam'] == 0 and native_filter['sourceUnitArgument'] is None
    assert native_filter['nativeMasks'] == {'friend': 24576, 'enemies': 65536}
    assert native_filter['staticFreshEffectVerified'] is True and native_filter['nativeRuntimeObserved'] is False
    assert smoke['nativeBlindConsumer']['nativeRuntimeObserved'] is False
    report['cases'].append('original-six-second-real-cloud-opacity-scale-and-distinct-faction-aclf-partial-blind-native-fields')
    permanent = data['abilities']['A00J']
    assert permanent['nativeFields']['code'] == 'Apiv' and permanent['target'] == 'passive' and permanent['buff']['id'] == 'Binv'
    assert [rank['fadeMs'] for rank in permanent['levels']] == [8000, 6000, 4000, 2000]
    assert permanent['periodMs'] == 250 and permanent['globalAttackClock'] == 'E0I' and permanent['strictRegenAfterFade'] is True
    assert permanent['healPerTickExpression'] == '(SUI+3)/4' and permanent['nativeJassDivisionVerified'] is True
    arithmetic = permanent['nativeJassArithmetic']
    assert arithmetic['integerType'] == 4 and arithmetic['realType'] == 5 and arithmetic['divisionOpcode'] == 35 and arithmetic['castOpcode'] == 23
    assert arithmetic['castAfterWholeIntegerExpression'] is True and arithmetic['staticVerified'] is True and arithmetic['nativeRuntimeObserved'] is False
    assert [rank['healPerTickHundredths'] for rank in permanent['levels']] == [100, 100, 100, 100]
    assert permanent['helpers'] == ['A2UR', 'A2US', 'A2UT', 'A2YU'] and permanent['passiveIconAbility'] == 'A0MB'
    assert all(data['nativeHelperAbilities'][ident]['nativeFields']['code'] == 'Apiv' for ident in permanent['helpers'])
    assert set(permanent['helperAbilities']) == set(data['nativeHelperAbilities'])
    assert permanent['resetEvent'] == 'EVENT_PLAYER_UNIT_ATTACKED' and permanent['castsAndItemsDoNotScriptReset'] is True
    fade_consumer = permanent['nativeFadeConsumer']
    assert fade_consumer['class'] == 'CAbilityPermInvis' and fade_consumer['sourceCounterOffset'] == 276
    assert fade_consumer['firstSourceStartsFade'] is True and fade_consumer['additionalSourcesRetainFade'] is True
    assert fade_consumer['rankChangeRetainsFade'] is True and fade_consumer['staticVerified'] is True and fade_consumer['nativeRuntimeObserved'] is False
    report['cases'].append('original-apiv-helper-graph-four-fades-global-attack-reset-and-independent-quarter-second-regen-expression')
    backstab = data['abilities']['A0DZ']
    assert backstab['nativeFields']['code'] == 'AEev' and backstab['target'] == 'passive'
    assert backstab['attackPhase'] == 'EVENT_PLAYER_UNIT_ATTACKED' and backstab['angleLimitMilliDegrees'] == 105000
    assert [rank['agilityBasisPoints'] for rank in backstab['levels']] == [5000, 7500, 10000, 12500]
    assert backstab['forceNativeBooleanKey'] == 332 and backstab['excludedMarker'] == 'A04R'
    assert backstab['damageProfile'] == {'p6iMode': 2, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': True}
    assert backstab['effect']['attachment'] == 'chest' and backstab['effect']['model'] == r'abilities\spells\other\stampede\stampedemissiledeath.mdx'
    assert backstab['effect']['nativeSequences']['birth']['durationMs'] == 4400
    assert all('DataA' + str(rank) not in backstab['nativeFields'] for rank in range(1, 5))
    report['cases'].append('original-facing-difference105-attack-start-current-agility-physical-backstab-without-invented-evasion')
    blink = data['abilities']['A0K9']
    assert blink['nativeFields']['levels'] == '3' and blink['minHeroLevel'] == 6 and blink['levelSkip'] == 5
    assert [rank['damageHundredths'] for rank in blink['levels']] == [4000, 7000, 10000]
    assert blink['behindDistance'] == 75 and blink['nativeChargeKey'] == 828 and blink['forceNativeBooleanKey'] == 332
    assert blink['initialCharges'] == 4 and blink['maxCharges'] == [4, 5, 6] and blink['rechargeTickMs'] == 1000 and blink['rechargeTicks'] == 35 and blink['freezeRechargeAtCap'] is True
    ids = ['A2YZ', 'A2YW', 'A2YV', 'A2YY', 'A2YX', 'A2Z0', 'A2ZL']
    assert blink['chargeAbilities'] == ids and set(data['abilities']) == {'A0RG', 'A00J', 'A0DZ', 'A0K9', *ids}
    for ident in ids:
        variant = data['abilities'][ident]
        assert variant['nativeFields']['code'] == 'ANcl' and len(variant['levels']) == 1 and variant['levels'][0]['castRange'] == 800
        assert 'Cool1' not in variant['nativeFields']
        assert variant['levels'][0]['mana'] == (0 if ident == ids[0] else 40)
        assert variant['description'].endswith('Current Charges: ' + str(ids.index(ident)))
    assert 'Cost1' not in data['abilities']['A2YZ']['nativeFields'] and blink['noChargesText'] == 'No more charges'
    error = blink['noChargesError']
    assert error['text'] == 'No more charges' and error['object'] == 'n0NY' and error['ownerOnly'] is True and error['function'] == 'PZI'
    assert error['nativeText'] == {'xBasisPoints': 5000, 'yBasisPoints': -10000, 'durationMs': 2000, 'prefix': '|cffffcc00', 'suffix': '|r', 'clearExisting': True}
    sound = data['explicitSounds'][error['sound']]
    assert sound['paths'] and sound['source']['label'] == 'InterfaceError' and sound['source']['function'] == 'PZI'
    assert sound['source']['ownerOnly'] is True and sound['source']['is3d'] is False and sound['source']['looping'] is False
    assert sound['source']['fadeInMs'] == sound['source']['fadeOutMs'] == 10
    assert blink['castEffect']['model'] == r'war3mapimported\blinkstrike.mdx' and blink['castEffect']['sequence'] == 'death' and blink['castEffect']['modelDurationMs'] == 1000
    assert blink['positionNatives'] == ['SetUnitX', 'SetUnitY'] and blink['disjoints'] is False
    report['cases'].append('original-seven-charge-native-spell-variants-40mana35second-frozen-recharge-and-live-effect-level-warp')
    assert data['sourceObjects']['unitOverrides']['present'] is False
    assert data['sourceObjects']['abilityOverrides']['sha256'] == '7795e7e64ea51a1bac05fceeff61a1584dedc089ab309194f7795b99ddf75a1e'
    assert data['nativeRuntimeObserved'] is False and data['pendingNativeChecks']
    assert data['modelSoundEvents'][hero['model']] == ['DSAT']
    assert data['modelSoundEvents'][backstab['effect']['model']] == ['ASTH', 'FDFL', 'FDFR']
    report['cases'].append('authenticated-original-model-events-object-rows-and-explicit-native-filter-random-fade-and-division-unknowns')
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
