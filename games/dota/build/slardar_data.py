import hashlib
import json
from pathlib import Path
import re

from economy_data import integer, rawcode
from extract import string_sections
from global_entry_data import build_global_entry
from venomancer_data import buff_data, model_audio, original_effect


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Slardar original source changed: ' + pattern)
    return match


def build_slardar(combat):
    root = Path(__file__).resolve().parents[3]
    proof_path = root / '.local/dota/validation/native-bash/result.json'
    life_path = root / '.local/dota/validation/native-life-precision/result.json'
    proof_raw, life_raw = proof_path.read_bytes(), life_path.read_bytes()
    if hashlib.sha256(proof_raw).hexdigest() != '839d144b70266b15c5b595f4c95f2e8fb8def0de36ef17f4857e3d86e7f418ed' or hashlib.sha256(life_raw).hexdigest() != '90cfc25cf4085999fa46bee5e37a5bbd7b154fe53230ee48bb7365e7a2c0d98a':
        raise ValueError('Slardar requires the sealed original Bash and LIFE proofs')
    proof, life = json.loads(proof_raw), json.loads(life_raw)
    if proof['contract']['rawMicroDamageBits'] != 0x3c23d70a or life['rounding']['nearestEven'] is not False:
        raise ValueError('Slardar native real contract changed')
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['C75', 'C85', 'C95', 'CA5', 'CB5', 'CC5', 'CD5', 'CE5', 'CF5', 'CG5', 'LT1', 'LR1', 'C51', 'CI1', 'IC1', 'IA1', 'NSI', 'NTI', 'P6I', 'SCI', 'SBI', 'UMI', 'ULI', 'NKI', 'NYI', 'NXI', 'S0I', 'ZZO', 'ZE1', 'main']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['UC91']['heroAbilList'].split(',')
    skills = sorted([ident for ident in raw_skills if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability.update({'nativeFunctions': combat.ability_func[ident], 'targetTypes': combat.tables['AbilityData'][ident]['targs1'].split(','), 'nativeRuntimeObserved': False})
    physical = {'p6iMode': 2, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': True}
    hero = combat.unit('UC91')
    portrait = hero['model'][:-4] + '_portrait.mdx'
    if combat.store.contains(portrait):
        combat.resource(portrait)
    sprint = abilities['A05C']
    row = sprint['nativeFields']
    for rank in sprint['levels']:
        suffix = str(rank['rank'])
        rank.update({'moveBasisPoints': integer(row['DataA' + suffix], 10000), 'damageTakenBasisPoints': 10000 + integer(row['DataC' + suffix], 10000), 'attackSpeedFieldPresent': 'DataB' + suffix in row, 'attackBasisPoints': integer(row.get('DataB' + suffix, 0), 10000)})
    sprint_buff = buff_data(combat, row['BuffID1'])
    fields = combat.ability_func[sprint_buff['id']]
    attachments = [fields['Targetattach']] + [fields['Targetattach' + str(index)] for index in range(1, integer(fields.get('Targetattachcount', 1)))] if fields.get('Targetattach') else []
    sprint.update({'kind': 'active', 'target': 'none', 'animation': 'spell', 'buff': sprint_buff, 'attachments': attachments, 'activateIcon': sprint['icon'], 'deactivateIcon': combat.resource(sprint['nativeFunctions']['Unart']), 'nativeDefaults': {'attackSpeedFieldsPresent': ['DataB' + str(rank) in row for rank in range(1, 5)], 'attackSpeedResolved': False, 'baseAbskAttackBasisPoints': integer(combat.tables['AbilityData']['Absk']['DataB1'], 10000), 'simulationProfile': 'zero-omitted-native-DataB-pending-class-reader-evidence'}, 'simulationProfile': {'damageTaken': 'all-current-damage-routes-factor-after-existing-defense-profile-native-order-pending', 'buff': 'one-native-marker-two-original-hand-attachments', 'nativeRuntimeObserved': False}, 'pendingNativeChecks': ['Absk omitted DataB native typed default and final damage multiplier stage/type matrix', 'Original Sprint activation interruption, buff purge/death and hand effect lifetime']})
    crush = abilities['A29K']
    orders = re.findall(r'call IssueImmediateOrder\(I01,"([^"]+)"\)', bodies['C85'])
    cast_ids = [rawcode(value) for value in re.findall(r'call IA1\(I01,(\d+)\)', bodies['C85'])]
    if len(orders) != 2 or len(cast_ids) != 2:
        raise ValueError('Slardar original native cast order count changed')
    slow_id, stun_id = cast_ids
    slow, stun = (combat.tables['AbilityData'][ident] for ident in cast_ids)
    proxy = combat.unit(rawcode(require_match(bodies['C85'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1]))
    entry = build_global_entry(combat)
    proxy['globalEntryProfile'] = entry
    radius = require_match(bodies['C85'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+),Condition\(function C51\)\)')
    for rank in crush['levels']:
        suffix = str(rank['rank'])
        rank.update({'damageHundredths': integer(require_match(bodies['C75'], r'P6I\(VGI,GetEnumUnit\(\),2,(\d+)\*VHI\)')[1], 100) * rank['rank'], 'stunMs': integer(stun['HeroDur' + suffix], 1000), 'unitStunMs': integer(stun['Dur' + suffix], 1000), 'slowDurationMs': integer(slow['HeroDur' + suffix], 1000), 'moveSlowBasisPoints': integer(slow['DataC' + suffix], 10000), 'attackSlowBasisPoints': integer(slow['DataD' + suffix], 10000)})
    crush.update({'kind': 'active', 'target': 'none', 'animation': combat.ability_func['A29K']['Animnames'], 'proxy': proxy, 'nativeCastOrders': [{'ability': ident, 'order': order} for ident, order in zip(cast_ids, orders)], 'nativeObjects': {ident: {'fields': combat.tables['AbilityData'][ident], 'functions': combat.ability_func[ident]} for ident in cast_ids}, 'scriptRadius': integer(radius[1]) + integer(radius[2]), 'nativeRadius': integer(stun['Area1']), 'slowBuff': buff_data(combat, slow['BuffID1']), 'stunBuff': buff_data(combat, stun['BuffID1']), 'casterEffect': original_effect(combat, crush['nativeFunctions']['Casterart']), 'excludedMarker': rawcode(require_match(bodies['C51'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0')[1]), 'ancientExceptions': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])], 'damageProfile': physical, 'nativeDefaults': {'slowDamageFieldsPresent': ['DataA' + str(rank) in slow for rank in range(1, 5)], 'stunDamageFieldsPresent': ['DataA' + str(rank) in stun for rank in range(1, 5)], 'damageResolved': False, 'simulationProfile': 'zero-native-omitted-damage-fields-retain-independent-C75-physical'}, 'scriptFunctions': ['C75', 'C85', 'C95', 'LT1', 'C51', 'CI1', 'IC1', 'IA1', 'P6I'], 'simulationProfile': {'nativeOrders': 'same-effect-frame-thunderclap-before-stomp-pending-native-castpoint-admission', 'geometry': 'fixed256-center-inclusive350-native-and375-script', 'nativeAdmission': 'enemy-nonstructure-ground-organic-not-ward-nonimmune-profile', 'nativeRuntimeObserved': False}, 'pendingNativeChecks': ['A0M9 AHtc and A01W AOws omitted native damage fields typed defaults', 'Same-owner global-entry e00E native immediate-order sequencing, target admission and castpoint', 'GroupEnum C51 center/collision, hidden/native invulnerability and physical damage matrix']})
    bash = abilities['A0JJ']
    for rank in bash['levels']:
        suffix = str(rank['rank'])
        if bash['nativeFields']['DataC' + suffix] != '0.01':
            raise ValueError('Slardar original native microdamage changed')
        rank.update({'chanceBasisPoints': integer(bash['nativeFields']['DataA' + suffix], 100), 'nativeDamageMillionths': integer(bash['nativeFields']['DataC' + suffix], 1000000), 'nativeDamageBits': proof['contract']['rawMicroDamageBits'], 'heroStunMs': integer(bash['nativeFields']['HeroDur' + suffix], 1000), 'unitStunMs': integer(bash['nativeFields']['Dur' + suffix], 1000)})
    bonus = require_match(bodies['CA5'], r'local real PAI=(\d+)\+(\d+)\*SUI')
    gate = require_match(bodies['CD5'], r'call SCI\(P7I,(\d+),([\d.]+)\)')
    bash.update({'kind': 'passive', 'target': 'passive', 'buff': buff_data(combat, bash['nativeFields']['BuffID1']), 'watchDurationUs': integer(require_match(bodies['CC5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000000), 'deduplicationKey': integer(gate[1]), 'deduplicationActiveValue': integer(require_match(bodies['SCI'], r'call SaveInteger[^\n]+,\((\d+)\)\)')[1]), 'deduplicationExpiredValue': integer(require_match(bodies['SBI'], r'call SaveInteger[^\n]+,\((\d+)\)\)')[1]), 'deduplicationDurationUs': integer(gate[2], 1000000), 'eventDamageMaximumMillionths': integer(require_match(bodies['CB5'], r'GetEventDamage\(\)<=([\d.]+)')[1], 1000000), 'eventDamageUpperBits': proof['contract']['upperBoundBits'], 'bonusBaseHundredths': integer(bonus[1], 100), 'bonusPerRankHundredths': integer(bonus[2], 100), 'excludedMarker': rawcode(require_match(bodies['CA5'], r'GetUnitAbilityLevel\(P8I,(\d+)\)==0')[1]), 'bonusDamageProfile': physical, 'nativeProducer': {'abilityClass': 'AHbh', 'resolved': False, 'required': True, 'staticConsumerVerified': True, 'runtimeIntegrated': True, 'nativeRuntimeObserved': False, 'proofPath': str(proof_path.relative_to(root)), 'proofSha256': hashlib.sha256(proof_raw).hexdigest(), 'lifeProofPath': str(life_path.relative_to(root)), 'lifeProofSha256': hashlib.sha256(life_raw).hexdigest(), 'coefficientNumerators': proof['facts']['random']['coefficientNumerators'], 'coefficientDenominator': 10000, 'coefficientBits': [0x3c70d845, 0x3d03126f, 0x3d600d1c, 0x3da7bb30], 'channel': 3, 'softRealDomain': {'counterMinimum': 1, 'counterMaximum': 69, 'hostNearestEven': False}, 'packet': {'attackTypeIndex': 0, 'damageTypeIndex': 17, 'damageMask': 0x20000, 'nativeDamageFlags': 0}, 'sourceUnitFlags': {'nativeUnitOffset': 0x5c, 'suppressPacketMask': 0x40000000, 'semanticNameProven': False}, 'requiredFields': ['nativeRandomWord-channel3', 'native-ability-instance-initialization', 'admitted-melee-roll-and-impact-stage', 'sourceUnitFlags-provenance', 'stun-alias-before-packet', 'defended-nativeEventDamageBits-before-LIFE', 'native-software-real-LIFE-and-death']}, 'scriptFunctions': ['CA5', 'CB5', 'CC5', 'CD5', 'CE5', 'CF5', 'CG5', 'LR1', 'SCI', 'SBI', 'P6I', 'ZZO'], 'simulationProfile': {'producer': 'admitted-primary-melee-shared-native-bash-runtime', 'observerPrecision': 'explicit-uint32-nativeEventDamageBits-and-eventAtUs-no-amount-or-millionths-fallback', 'watchTimerOrder': 'expiry-first-at-exact-one-second-pending-native-same-frame-event-order', 'firstLearn': 'registered-only-real-first-learn', 'nativeRuntimeObserved': False}, 'pendingNativeChecks': ['AHbh native random channel3 adapter, admitted roll/impact hookup, omitted DataB/D defaults and complete hit/immunity matrix', 'Shared defended uint32 nativeEventDamageBits, B0GG visibility, software-real LIFE and actual packet settlement', 'CB5 recursive observers, one-second same-frame event/timeout order, attacker death/removal and illusion inheritance']})
    amplify = abilities['A034']
    for rank in amplify['levels']:
        suffix = str(rank['rank'])
        rank.update({'armorReductionHundredths': integer(amplify['nativeFields']['DataA' + suffix], 100), 'heroDurationMs': integer(amplify['nativeFields']['HeroDur' + suffix], 1000), 'unitDurationMs': integer(amplify['nativeFields']['Dur' + suffix], 1000)})
    amplify.update({'kind': 'active', 'target': 'unit', 'animation': 'spell', 'buff': buff_data(combat, amplify['nativeFields']['BuffID1']), 'autocast': {'defaultEnabled': 'A034' in combat.tables['UnitAbilities']['UC91'].get('auto', '').split(','), 'onOrder': amplify['nativeFunctions']['orderon'], 'offOrder': amplify['nativeFunctions']['orderoff'], 'order': amplify['nativeFunctions']['order']}, 'simulationProfile': {'reapplication': 'latest-source-rank-duration-single-shared-native-buff-pending-native-contention', 'vision': 'target-owned-direct-sight-and-true-sight-markers-for-caster-team-not-area-reveal', 'immunity': 'ultimate-allowed-profile-pending-native-Afae-classification', 'autocast': 'legal-target-offer-shared-stepAutocastOrder', 'nativeRuntimeObserved': False}, 'pendingNativeChecks': ['Afae native ultimate/immunity/ethereal/ward/mechanical admission, castpoint and block consumption', 'Afae direct vision/true sight flags, purge/death and multiple-source rank-duration contention', 'Original faeriefire autocast target selection/order queue and no player-command overwrite']})
    taverns = {ident for ident, profile in combat.func.items() if 'UC91' in profile.get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Slardar original tavern changed')
    contracts = {'bashProducer': bash['nativeProducer'], 'nativeEventDamageBits': {'required': True, 'representation': 'uint32 original defended binary32 event value', 'callback': 'onBeforeLifeDamage context.nativeEventDamageBits and integer context.eventAtUs', 'phase': 'synchronous-condition-before-outer-LIFE-settlement', 'fallbackAllowed': False, 'eventValueIsRawPacketOrLifeDelta': False, 'runtimeIntegrated': True, 'nativeRuntimeObserved': False}, 'amplifyAutocast': {'required': True, 'callback': 'slardarKit.autocastOrder returns original command3 target for shared legal spell queue', 'runtimeIntegrated': True}}
    sounds = model_audio(combat, {path for path in combat.resources - before if path.endswith('.mdx')})
    return {'heroSpec': {'key': 'slardar', 'id': 'UC91', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['UC91']['Buttonpos'].split(',')]}, 'abilities': abilities, 'summonedUnits': {proxy['id']: proxy}, 'globalEntry': entry, 'appearance': {'properNames': combat.strings['UC91']['Propernames'].split(','), 'nativeProfile': combat.func['UC91'], 'nativeGraphics': combat.tables['UnitUI']['UC91'], 'nativeSequences': original_effect(combat, hero['model'])['nativeSequences']}, 'modelSoundEvents': sounds, 'nativeContracts': contracts, 'explicitSounds': {}, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': [check for ability in abilities.values() for check in ability['pendingNativeChecks']]}
