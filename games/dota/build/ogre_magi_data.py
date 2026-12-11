import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import string_sections
from global_entry_data import build_global_entry


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Ogre Magi original source changed: ' + pattern)
    return match


def original_effect(combat, path, attachment='origin'):
    model = combat.resource(path.replace('\\\\', '\\'))
    data = combat.read(model)
    offset = 4
    sequences = {}
    while offset < len(data):
        kind, size = struct.unpack_from('<4sI', data, offset)
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Ogre Magi original model sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Ogre Magi original model has no sequence')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func.get(ident, {})
    count = integer(row.get('Targetattachcount', 1))
    attachments = [row.get('Targetattach' + (str(index) if index else ''), 'origin') or 'origin' for index in range(count)]
    models = [original_effect(combat, path) for path in row.get('Targetart', '').split(',') if path]
    result = {'id': ident, 'nativeFields': row, 'attachments': attachments, 'models': models, 'allocationProfile': 'declared-art-index-per-attachment-reuse-last-model-native-allocation-pending'}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    return result


def original_unit(combat, ident):
    unit = combat.unit(ident)
    unit['nativeFields'] = {name: combat.tables[name].get(ident, {}) for name in ['UnitBalance', 'UnitWeapons', 'UnitData', 'UnitUI', 'UnitAbilities']}
    unit['nativeSequences'] = original_effect(combat, unit['model'])['nativeSequences']
    entry = build_global_entry(combat)
    if ident in entry['unitTypes']:
        unit['globalEntryProfile'] = entry
    return unit


def evaluation_counter_profile():
    return {'initial': 0, 'incrementBeforeCondition': True, 'incrementOnExplicitEvaluation': False, 'observed': False, 'staticVerified': True, 'initializationPending': False, 'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'counterOffset': 88, 'evidenceIds': ['ev_d3a8dcb33e6aedc3e129efc1eb6ed094dd4eb9577c73c6349bb5992e423f1ad9', 'ev_08522d8a30b7e3b2d3811e65b4bddeba894bcbececea569b2c335c6c017fff60', 'ev_e785d193e19c6e93052d187df08abfe6fbaaa2aa4cb273dc3f9428589540816d', 'ev_57e952a8f1792753ee6dcb2041ecb0cf5225e24e570443b959de51c49c93ed06']}


def first_text(value):
    values = re.findall(r'"([^"]*)"', value)
    return clean(values[0] if values else value)


def native_ability(combat, ident):
    result = combat.ability(ident)
    result.update({'nativeFunctions': combat.ability_func[ident], 'nativeStrings': combat.ability_strings[ident], 'targetTypes': [value for value in result['nativeFields'].get('targs1', '').split(',') if value and value != '_'], 'animation': combat.ability_func[ident].get('Animnames', 'spell')})
    return result


def build_ogre_magi(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['KW3', 'KY3', 'KJ3', 'KN3', 'KS3', 'KR3', 'KM3', 'KT3', 'KQ3', 'KU3', 'L03', 'KP3', 'UYI', 'FVO', 'FWO', 'CF1', 'CI1', 'RKI', 'NNI', 'IA1', 'IC1', 'EF1', 'ED1', 'EH1', 'F9O', 'FYO', 'main']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['Hmkg']['heroAbilList'].split(',')
    skills = sorted([ident for ident in raw_skills if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    abilities = {ident: native_ability(combat, ident) for ident in skills}
    multicast = abilities['A088']
    variant_lists = {}
    for base, field in zip(skills[:3], ['DataC', 'DataD', 'DataE']):
        ids = [base]
        for rank in range(1, 4):
            previous, current = multicast['nativeFields'][field + str(rank)].split(',')
            if previous != ids[-1]:
                raise ValueError('Ogre Magi original ANeg variant chain changed')
            ids.append(current)
        variant_lists[base] = [native_ability(combat, ident) for ident in ids]
    proxy = original_unit(combat, rawcode(require_match(bodies['KS3'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1]))
    fire = abilities['A04W']
    for variant in variant_lists['A04W']:
        for level in variant['levels']:
            rank = str(level['rank'])
            level.update({'damageHundredths': integer(variant['nativeFields']['DataA' + rank], 100), 'stunMs': integer(variant['nativeFields']['HeroDur' + rank], 1000), 'unitStunMs': integer(variant['nativeFields']['Dur' + rank], 1000)})
    repeat_us = integer(require_match(bodies['KT3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000)
    fire_checks = ['Native AHtb475organic air/ground/debris/neutral admission, primary NNIblock, magic/true invulnerability and normal versus dummy direct-order visibility/dead/removed admission', 'Native empty missile art5000speed first-hit timing versus declared integer-distance-over-speed minimum50mssampling, disjoint/target motion and per-hit stun refresh', 'Native A088ANegfour-variant preserved learned rank and cooldown migration, plus20mana/minus2secondper-level and no invented missing ANegbase bonuses', 'Native KS3r-minus-one400msrepeats captured actual variant/rank, target-position e00EglobalAF2/AG2hidden unpathable invulnerable BTLF20second entry and native GetKillingUnitowner damage attribution after caster death', 'Native FireLordDeathExplodebirth4834and BPSEoverhead birth434stand2367death3333 attachment/audio lifetime']
    fire.update({'target': 'unit', 'kind': 'active', 'variants': variant_lists['A04W'], 'nativeSpeed': integer(fire['nativeFunctions']['Missilespeed']), 'effect': original_effect(combat, fire['nativeFunctions']['TargetArt']), 'stunBuff': buff_data(combat, fire['nativeFields']['BuffID1']), 'repeatPeriodUs': repeat_us, 'repeatCountOffset': -1, 'repeatRequiresCasterAlive': 'IC1(P7I)' in bodies['KS3'], 'repeatRequiresScriptVisibility': 'IsUnitVisible' in bodies['KS3'], 'simulationProfile': {'variants': 'current-A088level-selects-native-ANeg-variant-preserved-four-learned-slots', 'hits': 'declared-distance-over5000speed-integer-us-first-hit-extra-target-position-minimum50ms-native-admission-pending', 'repeats': 'captured-variant-and-level400000us-native-e00Erequests-r-minus-one-global-AF2-AG2-hidden20second-proxy-then-timer-cleanup', 'nativeObserved': False}, 'scriptFunctions': ['KW3', 'KS3', 'KT3', 'KR3'], 'pendingNativeChecks': fire_checks})
    ignite = abilities['A011']
    for variant in variant_lists['A011']:
        for level in variant['levels']:
            rank = str(level['rank'])
            row = variant['nativeFields']
            level.update({'primaryDamageHundredths': integer(row['DataD' + rank], 100), 'secondaryDamageHundredths': integer(row['DataE' + rank], 100), 'moveSlowBasisPoints': -integer(row['DataA' + rank], 10000), 'damagePeriodUs': integer(row['DataF' + rank], 1000000)})
    ancient_types = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    marker = require_match(bodies['CF1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==(\d+)')
    ignite_checks = ['Native ANabcaptured primary/secondary26through50damage, one-secondinterval and5through8secondbuff first/final tick timing, omitted attack/armor modifiers and native same-B03Jstack/refresh strength/phase', 'Native BatTrollMissile1000speed0.4arc homing/disjoint/current target motion versus native impact-area organic air/ground/ward/structure/immunity admission', 'Native A088ANegIgnite0/150/300/450area700/850/1000/1150rangevariants and current-rank-upgrade versus captured projectile/buff rank', 'Native KJ31425KY3unburned-not-previous priority then CF1fallback nearest/enumeration/GroupPickRandomUnit RNG, missing organic in script selection versus native failed cast', 'Native KJ3terminal event selects and saves a target before count cleanup, r-minus-oneextras, empty groups/dummy creation and caster death source handles', 'Native LargeBuildingFire1six hand/foot/chest/mount anchors stand967death7767buff release and original model/attachment allocation']
    ignite.update({'target': 'unit', 'kind': 'active', 'variants': variant_lists['A011'], 'nativeSpeed': integer(ignite['nativeFunctions']['Missilespeed']), 'nativeArcBasisPoints': integer(ignite['nativeFunctions']['Missilearc'], 10000), 'projectile': original_effect(combat, ignite['nativeFunctions']['Missileart']), 'buff': buff_data(combat, ignite['nativeFields']['BuffID1']), 'repeatPeriodUs': integer(require_match(bodies['KM3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'repeatSearchRadius': integer(require_match(bodies['KJ3'], r'GetUnitY\(P7I\),(\d+),Condition')[1]), 'preferredExcludedBuff': rawcode(require_match(bodies['KY3'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0 and GetFilterUnit\(\)!=D9I')[1]), 'preferredExcludesPreviousTarget': 'GetFilterUnit()!=D9I' in bodies['KY3'], 'terminalSelectsBeforeCleanup': bodies['KJ3'].index('set P8I=GroupPickRandomUnit') < bodies['KJ3'].index('GetTriggerEvalCount'), 'excludedMarker': rawcode(marker[1]), 'requiredMarkerLevel': integer(marker[2]), 'allowedAncientTypes': ancient_types, 'simulationProfile': {'flight': 'declared50ms-fixed256-homing-disjoint-generation-and-native1000speed4000basispoint-arc', 'dot': 'declared-single-B03Jstrongest-captured-rank-latest-source-refresh-deadline-preserve-next-one-second-pulse-phase-purge-ends', 'timing': 'declared-first-tick-one-second-after-impact-final-equal-duration-tick-before-removal-native-buff-timing-pending', 'selection': 'stable-id-uniform-integer-candidate-array1425script-preference-then-fallback-terminal-also-draws', 'nativeObserved': False}, 'scriptFunctions': ['KW3', 'KY3', 'KJ3', 'KM3', 'KR3', 'CF1', 'CI1'], 'pendingNativeChecks': ignite_checks})
    bloodlust = abilities['A083']
    for variant in variant_lists['A083']:
        for level in variant['levels']:
            rank = str(level['rank'])
            row = variant['nativeFields']
            level.update({'attackSpeedBasisPoints': integer(row['DataA' + rank], 10000), 'moveSpeedBasisPoints': integer(row['DataB' + rank], 10000), 'modelScaleBasisPoints': 10000 + integer(row['DataC' + rank], 10000)})
    extra_proxy = original_unit(combat, rawcode(require_match(bodies['KU3'], r'CreateUnit\(GetOwningPlayer\(PKI\),(\d+),')[1]))
    extra_proxy['timedLifeMs'] = integer(require_match(bodies['KU3'], r'UnitApplyTimedLife\(I01,\d+,([\d.]+)\)')[1], 1000)
    bloodlust_checks = ['Native Ablofriendly/self/neutral organic-and-mechanical union, absent ward/structure/invulnerable flags and magic-immune ally admission', 'Native Bbloattack20through50move10through16percent30secondstrongest/same-source-refresh/cross-sourceoverlap/purge/death and source independence', 'Native AbloDataC10through25percentscale modifies rendered body/attachments not collision/range/pathing/sight; exact native scale/selection behavior needs original pixels', 'Native BbloBloodlustTarget/BloodlustSpecial indexed two-hand allocation, both667msbirth/stand/death and ABLOsound only in Special versus declared indexed allocation', 'Native KU3r-extra-not-r-minus-oneimmediate requests, KQ3faction-computer eight-unit whitelist/hero/self-owner policy and forced self inclusion versus initial Bbloevent ordering', 'Native source-owned e00C1secondexplicit pathingfalse/invulnerable/Alocnative order success, empty groups, no-replacement GroupPickRandomUnit RNG and real owner actor', 'Native bloodluston/offright-click autocast defaults/art state, native auto-AIeligibility/radius/scan/order restoration versus declared idle-hold-attack500msnormal-cast policy', 'Native ANegBloodlustfourcooldowns20/15/10/5and preserve-on-upgrade/autocast state migration, human/AI/manual-order priority']
    functions = bloodlust['nativeFunctions']
    strings = bloodlust['nativeStrings']
    bloodlust.update({'target': 'unit', 'kind': 'active', 'variants': variant_lists['A083'], 'buff': buff_data(combat, bloodlust['nativeFields']['BuffID1']), 'extraRequestsUseTotalProcCount': bodies['KU3'].index('local integer SUI=r') < bodies['KU3'].index('set r=r-1') and 'exitwhen TGI>SUI' in bodies['KU3'], 'factionComputerUnitWhitelist': [rawcode(value) for value in re.findall(r'GetUnitTypeId\(YQ3\)==(\d+)', bodies['KQ3'])], 'extraProxy': extra_proxy, 'extraProxyExplicitInvulnerable': 'SetUnitInvulnerable(I01,true)' in bodies['KU3'], 'extraProxyExplicitLocust': 'call IA1(I01,1097625443)' in bodies['KU3'], 'autocast': {'defaultEnabled': bloodlust['id'] in combat.tables['UnitAbilities']['Hmkg'].get('auto', '').split(','), 'onOrder': functions['OrderOn'], 'offOrder': functions['OrderOff'], 'activateIcon': combat.resource(functions['Art']), 'deactivateIcon': combat.resource(functions['Unart']), 'activateHint': first_text(strings['Untip']), 'deactivateHint': first_text(strings['Unubertip']), 'scanPeriodUs': 500000, 'nativeAiObserved': False}, 'simulationProfile': {'buff': 'declared-one-grant-per-owner-target-strongest-active-Bblo-shared-speed-and-render-only-scale-token', 'extra': 'literal-r-native-e00Crequests-not-r-minus-one-stable-no-replacement-eligible-pool', 'eventOrder': 'declared-primary-Bblobuff-before-KU3candidate-enumeration-native-order-pending', 'art': 'declared-indexed-model-per-hand-first-model-reused-when-only-one-native-allocation-pending', 'autocast': 'declared500msidle-hold-attack-only-normal-match-command-cast-no-moving-channel-windup-interruption-resume-only-own-completed-order', 'nativeObserved': False}, 'scriptFunctions': ['KW3', 'KQ3', 'KU3', 'L03'], 'pendingNativeChecks': bloodlust_checks})
    rank_blocks = [bodies['KW3'].partition('if SUI==1 then')[2].partition('elseif SUI==2 then')[0], bodies['KW3'].partition('elseif SUI==2 then')[2].partition('elseif SUI==3 then')[0], bodies['KW3'].partition('elseif SUI==3 then')[2].partition('return KX3')[0]]
    thresholds = [[{'lessThan': integer(value, 10000), 'casts': integer(count)} for value, count in re.findall(r'(?:if|elseif) r<([\d.]+) then\nset KX3=(\d+)', block.rsplit('\nelse\n', 1)[1])] for block in rank_blocks]
    texts = list(re.finditer(r'(?:if|elseif) r==(\d+) then\ncall UYI\(GetObjectName\((\d+)\),(\d+),GetTriggerUnit\(\),([\d.]+),(\d+),(\d+),(\d+),(\d+)\)', bodies['KT3']))
    first = texts[0]
    floating = {'fontSizeMillionths': integer(first[4], 1000000), 'height': integer(require_match(bodies['UYI'], r'SetTextTagPosUnit\(tt,UXI,(\d+)\)')[1]), 'colorRgba': [integer(first[index]) for index in range(5, 9)], 'velocityMillionths': [0, integer(require_match(bodies['UYI'], r'SetTextTagVelocity\(tt,0,([\d.]+)\)')[1], 1000000)], 'lifetimeMs': integer(first[3], 1000), 'fadeMs': integer(require_match(bodies['UYI'], r'SetTextTagFadepoint\(tt,([\d.]+)\)')[1], 1000), 'visibility': 'source-visible-to-local-or-observer'}
    multicast_checks = ['Native GetRandomReal0through100f32RNG endpoints/distribution versus declared inclusive-integer-millionth roll and strict original40/20/50/12.5/25/60thresholds, not PRD', 'Native KW3forced CK3false ignores old Scepter branch and per-owning-player D8/D4/D5/D6/D7statistics across ownership/morph/illusion semantics', 'Native KR3NNIbefore roll and target4322suppresses extra after roll/stat mutation, L03Bloodlust lacks this target gate and native dummy spell recursion admission', 'Native r-minus-oneFire/Ignite400mscallbacks, Ignite terminal selection-before-cleanup and KU3r-extraBuff requests versus native scheduling/zero/dead handles', 'Native UYI2x/3x/4xlabelsfont0.03height64velocity0.0355lifetime5fade2visibility and original red text pixel lifecycle']
    multicast.update({'target': 'passive', 'kind': 'passive', 'thresholdsMillionths': thresholds, 'rollRangeMillionths': [0, 1000000], 'forcedScepterChanceBranchFalse': 'set CK3=false' in bodies['KW3'], 'usesPrd': False, 'repeatSuppressIntegerKey': integer(require_match(bodies['KR3'], r'\(\((\d+)\)\)')[1]), 'floatingText': floating, 'labels': {match[1]: clean(combat.strings[rawcode(match[2])]['Name']) for match in texts}, 'evaluationCounterProfile': evaluation_counter_profile(), 'simulationProfile': {'roll': 'uniform-inclusive-integer-millionths-strict-thresholds-no-prd-old-scepter-branch-forced-false', 'statistics': 'per-original-caster-seat-local-state-equivalent-normal-roster-one-hero-per-native-player', 'nativeObserved': False}, 'scriptFunctions': ['KW3', 'KR3', 'L03', 'KP3', 'KT3', 'KM3', 'KU3', 'UYI'], 'pendingNativeChecks': multicast_checks})
    grant_id = rawcode(require_match(bodies['FVO'], r'IA1\(P7I,(\d+)\)')[1])
    unrefined = native_ability(combat, grant_id)
    damage_id = rawcode(require_match(bodies['KN3'], r'IA1\(I01,(\d+)\)')[1])
    damage = native_ability(combat, damage_id)
    hero_number = str(int.from_bytes(b'Hmkg', 'big'))
    upgrade_id = rawcode(require_match(bodies['EF1'], r'EE1==' + hero_number + r' then\nreturn (\d+)')[1])
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
    unrefined_checks = ['Native A2KTblank Aspbplus FVOA2KQunconditional ability grant, hidden-without-remove FWOand retained fixed-rank1cooldown independent of learned spells', 'Native ANcltargeted475one-level6secondno-Cost1command450mscast/default followthrough and unit admission before NNIgate', 'Native KN3target-position e00E/A2KRAHtb275damage1500mswith no missile, cast-order/default timing and initial-only source manaSetCurrent*0.4f32versus declared floor hundredths', 'Native KR3uniform proc before KN3mana mutation, A2KQtoA2KRsubstitution on r-minus-onerepeats, blocked-target no charge/no roll and Scepter loss during windup', 'Native command Tip/UbertipUnrefined Fireblast versus stale Fissureresearch fields, Dhotkey and native[2,1]visibility across inventory changes']
    unrefined.update({'target': 'unit', 'kind': 'active', 'name': first_text(unrefined['nativeStrings']['Tip']), 'description': first_text(unrefined['nativeStrings']['Ubertip']), 'damageAbility': {'id': damage_id, 'nativeFields': damage['nativeFields'], 'nativeFunctions': damage['nativeFunctions'], 'damageHundredths': integer(damage['nativeFields']['DataA1'], 100), 'stunMs': integer(damage['nativeFields']['HeroDur1'], 1000), 'nativeSpeed': integer(damage['nativeFunctions']['Missilespeed']), 'targetTypes': damage['targetTypes']}, 'manaRemainingBasisPoints': integer(require_match(bodies['KN3'], r'UNIT_STATE_MANA\)\*([\d.]+)\)')[1], 10000), 'manaOnlyWhenNotSpellBlocked': 'if NNI(GetSpellTargetUnit())==false and GetSpellAbilityId()==' in bodies['KR3'], 'grantRequiresLearnedSkill': 'GetUnitAbilityLevel' in bodies['FVO'], 'hiddenOnScepterLossWithoutRemoval': 'SetPlayerAbilityAvailable' in bodies['FWO'] and 'UnitRemoveAbility' not in bodies['FWO'], 'scepter': {'upgradeAbility': upgrade_id, 'nativeFields': combat.tables['AbilityData'][upgrade_id], 'heroItemAlias': require_match(bodies['ED1'], r'EE1==' + hero_number + r' then\nreturn (\w+)')[1], 'itemIds': sorted(set(items))}, 'simulationProfile': {'availability': 'fixed-rank1aux5inventory-gated-visible-and-castable-with-no-learned-basic-or-ultimate-skill', 'mana': 'initial-unblocked-KN3only-floor-current-integer-hundredths-times4000over10000-native-f32pending', 'hit': 'native-A2KRdeclared-target-position-minimum50ms-resolution-and-normal-protection-not-fake-total-damage', 'nativeObserved': False}, 'scriptFunctions': ['KN3', 'KS3', 'KT3', 'KR3', 'FVO', 'FWO', 'EF1', 'ED1', 'EH1', 'F9O', 'FYO'], 'pendingNativeChecks': unrefined_checks})
    abilities[grant_id] = unrefined
    for ability in abilities.values():
        ability['nativeRuntimeObserved'] = False
    from combat_data import sound_events
    hero_unit = combat.unit('Hmkg')
    model_paths = {hero_unit['model'], proxy['model'], extra_proxy['model'], fire['effect']['model'], ignite['projectile']['model']}
    for buff in [fire['stunBuff'], ignite['buff'], bloodlust['buff']]:
        model_paths.update(art['model'] for art in buff['models'])
    model_sounds = {path: sorted(sound_events(combat.read(path))) for path in sorted(model_paths)}
    ability_bytes = combat.read('war3map.w3a')
    source_objects = {'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'abilityOverrides': {'member': 'war3map.w3a', 'bytes': len(ability_bytes), 'sha256': hashlib.sha256(ability_bytes).hexdigest()}, 'unitTables': ['Units\\UnitBalance.slk', 'Units\\UnitWeapons.slk', 'Units\\UnitData.slk', 'Units\\UnitUI.slk', 'Units\\UnitAbilities.slk']}
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Hmkg' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Ogre Magi original tavern changed')
    auxiliary = [{'command': 5, 'abilityId': grant_id, 'rankSlot': 0, 'cooldownSlot': 5, 'fixedRank': 1}]
    return {'heroSpec': {'key': 'ogreMagi', 'id': 'Hmkg', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['Hmkg']['Buttonpos'].split(',')], 'auxiliaryAbilities': auxiliary}, 'abilities': abilities, 'proxy': proxy, 'summonedUnits': {unit['id']: unit for unit in [proxy, extra_proxy]}, 'appearance': {'rawHeroAbilityOrder': raw_skills, 'nativeProfile': combat.func['Hmkg'], 'nativeGraphics': combat.tables['UnitUI']['Hmkg'], 'properNames': [clean(value) for value in combat.strings['Hmkg']['Propernames'].split(',')], 'sequences': original_effect(combat, hero_unit['model'])['nativeSequences']}, 'sourceObjects': source_objects, 'modelSoundEvents': model_sounds, 'explicitSounds': {}, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': fire_checks + ignite_checks + bloodlust_checks + multicast_checks + unrefined_checks}
