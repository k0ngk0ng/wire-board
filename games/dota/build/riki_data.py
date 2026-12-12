import csv
import re
import struct

from economy_data import clean, integer, rawcode
from extract import string_sections
from combat_data import sound_events


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Riki original script changed: ' + pattern)
    return match


def original_effect(combat, path, attachment='origin'):
    model = combat.resource(path.replace('\\\\', '\\'))
    raw = combat.read(model)
    cursor = 4
    sequences = {}
    while cursor < len(raw):
        kind, size = struct.unpack_from('<4sI', raw, cursor)
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Riki original model sequences are malformed')
            for offset in range(cursor + 8, cursor + 8 + size, 132):
                name = raw[offset:offset + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', raw, offset + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        cursor += size + 8
    if not sequences:
        raise ValueError('Riki original effect has no sequence')
    sequence = next((value for value in ['birth', 'death', 'stand'] if value in sequences), next(iter(sequences)))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def helper_ability(combat, ident):
    fields = combat.tables['AbilityData'][ident]
    functions = combat.ability_func[ident]
    strings = combat.ability_strings[ident]
    result = {'id': ident, 'nativeFields': fields, 'nativeFunctions': functions, 'nativeStrings': strings, 'name': clean(strings.get('Name', ident)), 'icon': combat.resource(functions.get('Art', '')), 'descriptions': [clean(value) for value in next(csv.reader([strings.get('Ubertip', '')]))]}
    if functions.get('Targetart'):
        result.update(original_effect(combat, functions['Targetart'], functions.get('Targetattach', 'origin')))
    return result


def buff_data(combat, ident):
    functions = combat.ability_func.get(ident, {})
    result = {'id': ident, 'nativeFields': functions, 'nativeStrings': combat.ability_strings.get(ident, {})}
    if functions.get('Buffart'):
        result['icon'] = combat.resource(functions['Buffart'])
    if functions.get('Targetart'):
        result.update(original_effect(combat, functions['Targetart'], functions.get('Targetattach', 'origin')))
    return result


def interface_error_sound(combat, body):
    call = require_match(body, r'CreateSoundFromLabel\("([^"]+)",false,false,false,(\d+),(\d+)\)')
    raw = re.sub(r'\r\n?', '\n', combat.read(r'UI\SoundInfo\UISounds.slk').decode('latin1'))
    start = require_match(raw, r'(?m)^C;X1;Y\d+;K"' + call[1] + '"$').end()
    block = raw[start:].partition('\nC;X1;Y')[0]
    values = {integer(key): value for key, value in re.findall(r'(?m)^C;X(\d+);K"([^"]*)"$', block)}
    path = combat.resource(values[3] + values[2])
    combat.read(path)
    return {'paths': [path], 'source': {'function': 'PZI', 'label': call[1], 'source': r'UI\SoundInfo\UISounds.slk', 'looping': False, 'is3d': False, 'stopWhenOutOfRange': False, 'fadeInMs': integer(call[2]), 'fadeOutMs': integer(call[3]), 'ownerOnly': True}}


def build_riki(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['S73', 'S93', 'SA3', 'SB3', 'SC3', 'SD3', 'SE3', 'SF3', 'SG3', 'SH3', 'SV3', 'SZ3', 'SW3', 'SX3', 'SJ3', 'JI1', 'YU1', 'J01', 'J11', 'P6I', 'IA1', 'IC1', 'AF2', 'AG2', 'TOI', 'PZI']
    bodies = {name: combat.function(name) for name in names}
    skills = ['A0RG', 'A00J', 'A0DZ', 'A0K9']
    if sorted([ident for ident in combat.tables['UnitAbilities']['HC92']['heroAbilList'].split(',') if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0])) != skills:
        raise ValueError('Riki original four learning slots changed')
    charges = {integer(index): rawcode(value) for index, value in re.findall(r'set EII\[(\d+)\]=(\d+)', bodies['J11'])}
    helpers = {integer(index): rawcode(value) for index, value in re.findall(r'set DUI\[(\d+)\]=(\d+)', bodies['YU1'])}
    if sorted(charges) != list(range(7)) or sorted(helpers) != [1, 2, 3, 4]:
        raise ValueError('Riki original charge or passive helper graph changed')
    charge_ids = [charges[index] for index in range(7)]
    if set(charge_ids) != {rawcode(value) for value in re.findall(r'id==(\d+)', bodies['SE3'])}:
        raise ValueError('Riki original accepted charge sources changed')
    abilities = {ident: combat.ability(ident) for ident in [*skills, *charge_ids]}
    for ident, ability in abilities.items():
        ability['nativeFunctions'] = combat.ability_func[ident]
        ability['targetTypes'] = [value for value in combat.tables['AbilityData'][ident].get('targs1', '').split(',') if value and value != '_']
        ability['nativeRuntimeObserved'] = False
    smoke = abilities['A0RG']
    proxy_id = rawcode(require_match(bodies['S73'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+),')[1])
    cloud = combat.unit(proxy_id)
    cloud_model = original_effect(combat, cloud['model'])
    cloud['nativeSequences'] = cloud_model['nativeSequences']
    duration_ms = integer(require_match(bodies['S73'], r'UnitApplyTimedLife\(I01,\d+,([\d.]+)\)')[1], 1000)
    opacity = integer(require_match(bodies['S73'], r'SetUnitVertexColor\(I01,255,255,255,(\d+)\)')[1])
    scale = require_match(bodies['S73'], r'local real S83=\((\d+)\+(\d+)\*SUI\)\*([\d.]+)')
    aura_numbers = re.findall(r'call IA1\(I01,(\d+)\)', bodies['S73'])
    if len(aura_numbers) != 2:
        raise ValueError('Riki original two-faction cloud branches changed')
    aura_ids = {'scourge': rawcode(aura_numbers[0]), 'sentinel': rawcode(aura_numbers[1])}
    auras = {}
    for faction, ident in aura_ids.items():
        aura = helper_ability(combat, ident)
        row = aura['nativeFields']
        aura['buff'] = buff_data(combat, row['BuffID1'])
        aura['levels'] = [{'rank': rank, 'radius': integer(row['Area' + str(rank)]), 'missBasisPoints': integer(row['DataB' + str(rank)], 10000), 'silenceFlags': integer(row['DataA' + str(rank)]), 'moveSlowBasisPoints': -integer(row['DataC' + str(rank)], 10000), 'nativeDurationMs': integer(row['Dur' + str(rank)], 1000)} for rank in range(1, 5)]
        auras[faction] = aura
    smoke_checks = ['Original AHbz absent custom damage/wave-duration defaults and SPELL_EFFECT scheduling', 'Original fresh Cloud reference player0 static path is verified; native faction/alliance runtime observation remains pending', 'Original Aclf area-enter/leave boundary, lifecycle, buff identity and overlapping cloud reference priority', 'Shared partial blind consumer requires native channel2 and0.001f comparison contract, not a private kit RNG', 'Native alpha150 nonhero rendering is pending generic renderer support', 'Native CloudOfFog one-shot Birth, looping Stand and100ms unit death versus334ms model Death']
    faction_filter = {'referencePlayer': 0, 'referenceTeam': 0, 'sourceUnitArgument': None, 'nativeMasks': {'friend': 24576, 'enemies': 65536}, 'staticFreshEffectVerified': True, 'nativeRuntimeObserved': False, 'evidenceIds': ['ev_d1f49e06748de16e2ccf7ab874e19ed8e6f8b051834b4752f1b620a4eba8279a', 'ev_dcb0cf4e120269c16ba93a7a5c3bdc1848a61a8598d8fc887fcb251483b4d76a', 'ev_0a5732c820dfa705bf3e5c29799246cdca5c25450b1d3fd1826498bd92b807b2', 'ev_0453c412af475559100ae56eb164b4ccc4eaff760db4991631f550a407fddccc', 'ev_ae7a242bf52b4c48864940b5b17b1870d358822abf7f82888dea1fd3151e0b4b']}
    smoke.update({'target': 'point', 'kind': 'active', 'animation': 'spell', 'nativeAnimationNames': combat.ability_func['A0RG'].get('Animnames', ''), 'durationMs': duration_ms, 'proxy': proxy_id, 'nativeOpacityByte': opacity, 'scaleBasisPoints': [(integer(scale[1]) + integer(scale[2]) * rank) * integer(scale[3], 10000) for rank in range(1, 5)], 'auraAbilities': auras, 'nativeFactionFilter': faction_filter, 'nativeBlindConsumer': {'class': 'CBuffSilence::CurseAttack', 'address': '0x6f1d5dd0', 'drawScale': 8388608, 'channel': 2, 'epsilonFloat32Bits': 0x3a83126f, 'canonicalThresholds': {'4000': 3347055, '5000': 4185916, '6000': 5024777, '7000': 5863637}, 'staticConsumerVerified': True, 'nativeRuntimeObserved': False, 'globalAttackOrderVerified': False, 'evidenceIds': ['ev_ed6bba023990ab6b9386e3ca8a95c03cf71f53f6d551f81ba64f275fc1471500', 'ev_2ebf58df748c08adfb487b2ceb50c9e91a6fa8971f513156615d3d0c09d41c6b', 'ev_4fb4ad69d40834e46398569f4493d9ed6584f49d7e55a7084b4d906c9b569615', 'ev_e9aba6fdc688aaba5d2d5a28a3702e05ae4d8cb54006fa5749369ca8a3a62c7a']}, 'scriptFunctions': ['S73', 'S93', 'JI1', 'TOI'], 'pendingNativeChecks': smoke_checks})
    permanent = abilities['A00J']
    passive_id = rawcode(require_match(bodies['SC3'], r'GetUnitAbilityLevel\(P7I,(\d+)\)==0')[1])
    native_helpers = {ident: helper_ability(combat, ident) for ident in [passive_id, *helpers.values()]}
    for level in permanent['levels']:
        rank = level['rank']
        level.update({'fadeMs': integer(permanent['nativeFields']['Dur' + str(rank)], 1000), 'healPerTickHundredths': ((rank + 3) // 4) * 100, 'tooltipHealPerSecondHundredths': (rank + 3) * 100})
    permanent_checks = ['Original JASS integer division followed by whole-expression real cast is statically verified; original-client healing observation remains pending', 'Original Apiv source-count first grant and direct rank increment are statically verified; callback timing and initial game clock origin remain pending native observation', 'Original global E0I interaction with other owners, illusions and removed/stolen abilities', 'Original dead SetUnitState life admission, buff dispel and return-from-death invisibility phase', 'Original own invisible model opacity, detector projection and skill/item casts versus native Apiv callbacks']
    fade_consumer = {'class': 'CAbilityPermInvis', 'grantAddress': '0x6f124070', 'removeAddress': '0x6f1240e0', 'unitGrantAddress': '0x6f28d7d0', 'unitRemoveAddress': '0x6f28d9c0', 'sourceCounterOffset': 276, 'firstSourceStartsFade': True, 'additionalSourcesRetainFade': True, 'rankChangeRetainsFade': True, 'staticVerified': True, 'nativeRuntimeObserved': False, 'evidenceIds': ['ev_bd7dc81ba18848e1aae1056dbb3ff19ea249d3ccc892e9cbb1470a015a9f2892', 'ev_72cae5c461f5f6b6d51b42f22f57b9e0dfa0bae44e5b785de9cd1abd3253c6b8', 'ev_5c0b814805d9683efc9708b3bc841bfdff3b6629199b400af1275b8ca7653d51', 'ev_a8c67991ff2241f3bbde019c9504331e64d5ee67b870b3330a361faf488d4379', 'ev_fdc00ea0aa6bfcece57ac3ce826878f6f53ffbb8f80a7bc76e6848fa9621063c']}
    jass_arithmetic = {'integerType': 4, 'realType': 5, 'divisionOpcode': 35, 'castOpcode': 23, 'castAfterWholeIntegerExpression': True, 'rounding': 'signed-integer-truncation-toward-zero-then-real-cast', 'staticVerified': True, 'nativeRuntimeObserved': False, 'evidenceIds': ['ev_e96411d7c4a5d1927bf16e2304ca25f9dc294859b90199d06d00f3605b98ddfb', 'ev_d35db8b032eacca4a659d1ad155fd731878914c170d9f6f4e82ffde898c91b20', 'ev_9d204542b3b0eb4c89620bd0d6fd1b9e57e12ead8c8eac996740ff13ed615149', 'ev_ef4845f2d258a815d4403b4022768d0194b2052f1b21ca6cf00e8924396b5b60', 'ev_c99e4e1b56ad4932b0b4a93cea5cc16b0efd1dac501e472247d5154f86a6b393', 'ev_1197b28472b4c84f5846a2e633a6845e9b313b3873a52806cd53dd013aa34b1f', 'ev_9756a25d44d922c64e0b4ea610ddea564a64e062bca8ae436f81473eeeaab9a8']}
    permanent.update({'target': 'passive', 'kind': 'passive', 'buff': buff_data(combat, permanent['nativeFields']['BuffID1']), 'helpers': [helpers[index] for index in [1, 2, 3, 4]], 'passiveIconAbility': passive_id, 'periodMs': integer(require_match(bodies['SC3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'globalAttackClock': 'E0I', 'strictRegenAfterFade': '>(10-2*SUI)+E0I' in bodies['SA3'], 'healPerTickExpression': require_match(bodies['SA3'], r'local real HJ3=(.*)')[1], 'nativeJassDivisionVerified': True, 'nativeJassArithmetic': jass_arithmetic, 'nativeFadeConsumer': fade_consumer, 'resetEvent': 'EVENT_PLAYER_UNIT_ATTACKED', 'castsAndItemsDoNotScriptReset': True, 'simulationProfile': {'division': 'original-signed-integer-division-then-whole-expression-real-cast', 'fade': 'first-source-grant-retained-through-rank-and-helper-changes;attack-removes-both-and-readds-current-helper-first', 'regen': 'literal-global-E0I-strict-time-gate-independent-of-detection'}, 'scriptFunctions': ['SA3', 'SB3', 'SC3', 'SD3', 'YU1'], 'pendingNativeChecks': permanent_checks})
    permanent['helperAbilities'] = native_helpers
    backstab = abilities['A0DZ']
    for level in backstab['levels']:
        level['agilityBasisPoints'] = integer(require_match(bodies['SX3'], r'GetHeroAgi\(P7I,true\)\*\(([\d.]+)\*SUI\+([\d.]+)\)')[1], 10000) * level['rank'] + integer(require_match(bodies['SX3'], r'GetHeroAgi\(P7I,true\)\*\(([\d.]+)\*SUI\+([\d.]+)\)')[2], 10000)
    backstab_checks = ['Original GetUnitFacing sampling/turning and millidegree quantization relative to ATTACKED', 'Original AEev absent DataA native default must not be inferred from a base row', 'Original hero agility/illusion/hex/native weapon-event admission and extra physical damage ordering', 'Original immediate DestroyEffect with4400ms Birth and model sound/particle lifetime']
    backstab.update({'target': 'passive', 'kind': 'passive', 'attackPhase': 'EVENT_PLAYER_UNIT_ATTACKED', 'angleLimitMilliDegrees': integer(require_match(bodies['SX3'], r'if d<=(\d+) or SY3')[1], 1000), 'forceNativeBooleanKey': integer(require_match(bodies['SX3'], r'LoadBoolean\(LY,\(GetHandleId\(P7I\)\),\((\d+)\)')[1]), 'excludedMarker': rawcode(require_match(bodies['SX3'], r'GetUnitAbilityLevel\(P8I,(\d+)\)==0')[1]), 'damageProfile': {'p6iMode': 2, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_NORMAL', 'attack': True, 'ranged': True}, 'effect': original_effect(combat, require_match(bodies['SX3'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"')[1], require_match(bodies['SX3'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"')[2]), 'strictAllyDenyHalf': True, 'scriptFunctions': ['SX3', 'SJ3', 'J01', 'P6I'], 'pendingNativeChecks': backstab_checks})
    blink = abilities['A0K9']
    damage = require_match(bodies['SF3'], r'local real PAI=(\d+)\+(\d+)\*GetUnitAbilityLevel')
    for level in blink['levels']:
        level['damageHundredths'] = (integer(damage[1]) + integer(damage[2]) * level['rank']) * 100
    blink_checks = ['Original ANcl missing Cost1/Cool1 defaults for charge-zero and charged helper rows', 'Original native one-rank charge ability replacement during accepted windup and SPELL_CAST/EFFECT/ENDCAST', 'Original SetUnitX/Y bounds, no pathing correction and no disjoint versus native cast follow-through', 'Original original charged Channel reqLevel6 target immunity exception, organic/unit classification and invalid/dead handles', 'Original No more charges local message display and native charge icon/tooltip slot layering']
    blink.update({'target': 'unit', 'kind': 'active', 'animation': '', 'chargeAbilities': charge_ids, 'initialCharges': integer(require_match(bodies['SV3'], r'\(828\),\((\d+)\)')[1]), 'maxCharges': [integer(require_match(bodies['SZ3'], r'local integer NQ3=(\d+)\+GetUnitAbilityLevel')[1]) + rank for rank in range(1, 4)], 'rechargeTickMs': integer(require_match(bodies['SV3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'rechargeTicks': integer(require_match(bodies['SV3'], r'\(34\),\((\d+)\)')[1]), 'freezeRechargeAtCap': 'if JGO<NQ3 then' in bodies['SZ3'], 'nativeChargeKey': integer(require_match(bodies['SV3'], r'SaveInteger\(LY,\(GetHandleId\(P7I\)\),\((\d+)\)')[1]), 'forceNativeBooleanKey': backstab['forceNativeBooleanKey'], 'behindDistance': integer(require_match(bodies['SF3'], r'GetUnitX\(P8I\)-(\d+)\*Cos')[1]), 'positionNatives': ['SetUnitX', 'SetUnitY'], 'disjoints': False, 'noChargesText': clean(combat.strings[rawcode(require_match(bodies['SF3'], r'GetObjectName\((\d+)\)')[1])]['Name']), 'castEffect': original_effect(combat, require_match(bodies['SH3'], r'AddSpecialEffect\("([^"]+)"')[1]), 'damageProfile': {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}, 'scriptFunctions': ['SE3', 'SF3', 'SG3', 'SH3', 'SV3', 'SZ3', 'SW3', 'J11'], 'pendingNativeChecks': blink_checks})
    error_text = require_match(bodies['PZI'], r'DisplayTimedTextToPlayer\(PVI,([-\d.]+),([-\d.]+),([-\d.]+),"([^"]+)"\+N7I\+"([^"]+)"\)')
    blink['noChargesError'] = {'object': rawcode(require_match(bodies['SF3'], r'GetObjectName\((\d+)\)')[1]), 'text': blink['noChargesText'], 'function': 'PZI', 'ownerOnly': True, 'sound': 'rikiNoCharges', 'nativeText': {'xBasisPoints': integer(error_text[1], 10000), 'yBasisPoints': integer(error_text[2], 10000), 'durationMs': integer(error_text[3], 1000), 'prefix': error_text[4], 'suffix': error_text[5], 'clearExisting': 'ClearTextMessages' in bodies['PZI']}}
    blink['scriptFunctions'].append('PZI')
    explicit_sounds = {'rikiNoCharges': interface_error_sound(combat, bodies['PZI'])}
    for ident in charge_ids:
        abilities[ident].update({'target': 'unit', 'kind': 'active', 'animation': '', 'originalChargeCount': charge_ids.index(ident), 'baseLearningAbility': blink['id']})
        abilities[ident]['description'] = clean(next(csv.reader([combat.ability_strings[ident]['Ubertip']]))[0])
    hero_model = combat.unit('HC92')['model']
    appearance = original_effect(combat, hero_model)
    models = {hero_model, cloud['model'], backstab['effect']['model'], blink['castEffect']['model']}
    return {'heroSpec': {'key': 'riki', 'id': 'HC92', 'abilities': skills, 'tavern': 'n01N', 'button': [integer(value) for value in combat.func['HC92']['Buttonpos'].split(',')]}, 'abilities': abilities, 'nativeHelperAbilities': native_helpers, 'summonedUnits': {proxy_id: cloud}, 'appearance': {'rawHeroAbilityOrder': combat.tables['UnitAbilities']['HC92']['heroAbilList'].split(','), 'vertexColor': [integer(combat.tables['UnitUI']['HC92'][channel]) for channel in ['red', 'green', 'blue']], 'sequences': appearance['nativeSequences']}, 'modelSoundEvents': {model: sorted(sound_events(combat.read(model))) for model in sorted(models)}, 'sourceObjects': {'unitOverrides': {'present': combat.store.archives[0].contains('war3map.w3u')}, 'abilityOverrides': dict(combat.members['war3map.w3a'])}, 'explicitSounds': explicit_sounds, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': smoke_checks + permanent_checks + backstab_checks + blink_checks}
