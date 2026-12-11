import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Witch Doctor original source changed: ' + pattern)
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
                raise ValueError('Witch Doctor original model sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Witch Doctor original model has no sequence')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func.get(ident, {})
    result = {'id': ident, 'nativeFields': row}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], row.get('Targetattach', 'origin')))
    return result


def first_text(value):
    quoted = re.findall(r'"([^"]*)"', value)
    return clean(quoted[0] if quoted else value)


def evaluation_counter_profile():
    return {'initial': 0, 'incrementBeforeCondition': True, 'incrementOnExplicitEvaluation': False, 'observed': False, 'staticVerified': True, 'initializationPending': False, 'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'counterOffset': 88, 'evidenceIds': ['ev_d3a8dcb33e6aedc3e129efc1eb6ed094dd4eb9577c73c6349bb5992e423f1ad9', 'ev_08522d8a30b7e3b2d3811e65b4bddeba894bcbececea569b2c335c6c017fff60', 'ev_e785d193e19c6e93052d187df08abfe6fbaaa2aa4cb273dc3f9428589540816d', 'ev_57e952a8f1792753ee6dcb2041ecb0cf5225e24e570443b959de51c49c93ed06']}


def build_witch_doctor(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['W25', 'WO5', 'VU5', 'WI5', 'W05', 'C91', 'BU1', 'NNI', 'PDI', 'PBI', 'W35', 'W45', 'W55', 'W65', 'W75', 'W95', 'WA5', 'WB5', 'WW5', 'SCI', 'SBI', 'WC5', 'WE5', 'WF5', 'WG5', 'D01', 'UYI', 'WV5', 'WZ5', 'WH5', 'PJI', 'CA1', 'CI1', 'IA1', 'P6I', 'NKI', 'NYI', 'NXI', 'QDI', 'EF1', 'ED1', 'EH1', 'F9O', 'main']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['E01A']['heroAbilList'].split(',')
    skills = sorted([ident for ident in raw_skills if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability.update({'targetTypes': [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_'], 'nativeFunctions': combat.ability_func[ident], 'nativeStrings': combat.ability_strings[ident], 'animation': combat.ability_func[ident].get('Animnames', 'spell'), 'nativeRuntimeObserved': False})
    magic_profile = {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}
    excluded_marker = rawcode(require_match(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    ancient_types = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    cask = abilities['A0NM']
    damage = require_match(bodies['VU5'], r'PDI\(P7I,IN3,1,(\d+)\+(\d+)\*SUI,([\d.]+)\)')
    for level in cask['levels']:
        level.update({'maximumApplications': level['rank'] * 2 + 1, 'nonHeroDamageHundredths': integer(damage[1], 100) + integer(damage[2], 100) * level['rank']})
    bolt_ids = [rawcode(value) for value in re.findall(r'IA1\(I01,(\d+)\)', bodies['VU5'])]
    bolts = {}
    for key, ident in zip(['initialBolt', 'laterBolt'], bolt_ids):
        row = combat.tables['AbilityData'][ident]
        functions = combat.ability_func[ident]
        bolts[key] = {'ability': ident, 'nativeFields': row, 'nativeFunctions': functions, 'speed': integer(functions['Missilespeed']), 'heroStunMs': integer(row['HeroDur1'], 1000), 'unitStunMs': integer(row['Dur1'], 1000), 'nativeDamageFieldPresent': 'DataA1' in row, 'nativeDamageHundredths': integer(row.get('DataA1', 0), 100), 'targetTypes': row['targs1'].split(','), 'projectile': original_effect(combat, functions['Missileart']), 'buff': buff_data(combat, row['BuffID1'])}
    divisors = [integer(value) for value in re.findall(r'\)/([\d.]+)', bodies['VU5'])]
    cask_checks = ['Native AOcl primary organic/air/immunity700admission, one zero-damage native target versus W25NNIguard and victim-owned nativeAHtbfriend/organic/ward/ancient stun matrix', 'Native first1000/later600homing BottleMissile arc/default/disjoint/hit/audio timing versus fixed400msPDI/PBIindependent damage and squared-distance callback clocks', 'Native C91BU1invisibility-marker-only visibility,600center/collision boundary, GroupPickRandomUnit enumeration/RNG and repeated earlier targets without a visited group', 'Native NKI/NYI/NXIremoved/dead handles, source ownership/target motion/caster death and captured initial rank across all3/5/7/9applications', 'Native source f32squared-distance-to-timer quantization, zero-distance callback,400msdelayed damage ordering and original BPSEattachment/death lifecycle']
    cask.update({'target': 'unit', 'kind': 'active', 'heroDamageHundredths': integer(require_match(bodies['VU5'], r'else\ncall PDI\(P7I,IN3,1,(\d+),')[1], 100), 'nonHeroDamageBaseHundredths': integer(damage[1], 100), 'nonHeroDamagePerRankHundredths': integer(damage[2], 100), 'damageDelayUs': integer(damage[3], 1000000), 'bounceRadius': integer(require_match(bodies['W05'], r'GetUnitY\(WNO\),(\d+),Condition')[1]), 'initialApplication': integer(require_match(bodies['WO5'], r'SaveInteger\(LY,\(S5I\),\(34\),\((\d+)\)\)')[1]), 'capturesRank': 'local integer SUI=(LoadInteger' in bodies['WI5'], 'initialCallbackDistanceSquaredDivisor': divisors[0], 'laterCallbackDistanceSquaredDivisor': divisors[1], 'laterCallbackExtraUs': integer(require_match(bodies['WI5'], r'TriggerRegisterTimerEvent\(t,M5I\+([\d.]+),false\)')[1], 1000000), 'proxyOwnedByVictim': 'CreateUnit(GetOwningPlayer(IN3)' in bodies['VU5'], 'proxy': combat.unit(rawcode(require_match(bodies['VU5'], r'CreateUnit\(GetOwningPlayer\(IN3\),(\d+),')[1])), 'nativeDamageProfile': magic_profile, 'primarySpellBlockOnly': 'NNI(GetSpellTargetUnit())==false' in bodies['W25'] and 'NNI' not in bodies['WI5'] + bodies['VU5'], 'spellBlockBuffs': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])], 'invisibilityIndicators': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['BU1'])], 'requiresVisibilityOnlyForIndicators': 'BU1(GetFilterUnit())==false or IsUnitVisible' in bodies['C91'], 'excludedMarker': excluded_marker, **bolts, 'simulationProfile': {'callbacks': 'captured-rank-squared-fixed256-distance-quantized-nearest-integer-microseconds-with-independent400msdamage', 'nativeBolt': 'declared-fixed256-homing-on50ms-frames-disjoint-generation-stun-only-original-1000or600speed', 'selection': 'uniform-stable-id-candidate-array-no-prior-target-history-native-enumeration-pending', 'nativeObserved': False}, 'scriptFunctions': ['W25', 'WO5', 'VU5', 'WI5', 'W05', 'C91', 'BU1', 'NNI', 'PDI', 'PBI', 'NKI', 'NYI', 'NXI', 'P6I'], 'pendingNativeChecks': cask_checks})
    restoration = abilities['A0NE']
    healing = require_match(bodies['W45'], r'local real HJ3=\((\d+)\+SUI\*(\d+)\)/(\d+)')
    drain = require_match(bodies['W75'], r'local real W85=(\d+)\+(\d+)\*SUI')
    for level in restoration['levels']:
        level.update({'healingNumeratorHundredths': integer(healing[1], 100) + integer(healing[2], 100) * level['rank'], 'manaNumeratorHundredths': integer(drain[1], 100) + integer(drain[2], 100) * level['rank']})
    functions = combat.ability_func['A0NE']
    strings = combat.ability_strings['A0NE']
    gate = require_match(bodies['WW5'], r'SCI\(GetSummoningUnit\(\),(\d+),([\d.]+)\)')
    restoration_checks = ['Native AEiminstant activation/deactivation/cast/endcast and cost/default mana-buffer/upkeep fields, native death/autooff/order behavior versus W95no-script-death-or-buff guard', 'Native330msevent and current-rank rational-third healing/mana f32mutations, healing525versus nativeAEim500buff target classes, relation/ancient/fountain/overlap behavior', 'Native W75full nominal-second threshold after pulse drain,852178unimmolation order interruption versus independent SCI4265eight-second gate and multiple earlier timer expiries', 'Native W35zero timer remove/readd/current-rank ability reset versus pending player off intent under declared normal350mscast pipeline', 'Native B06JVoodooAura origin birth/stand/death, caster/recipient500range ground/organic target art, purge/death/refresh and native sound behavior']
    restoration.update({'target': 'none', 'kind': 'active', 'pulseDivisor': integer(healing[3]), 'periodUs': integer(require_match(bodies['WA5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'scriptRadius': integer(require_match(bodies['W65'], r'GetUnitY\(SFI\),(\d+),Condition')[1]), 'nativeManaBuffer': integer(restoration['nativeFields']['DataC1']), 'immediateEvaluate': 'call TriggerEvaluate' in bodies['WA5'], 'readsCurrentRank': 'GetUnitAbilityLevel(SFI,' in bodies['W65'] + bodies['W75'], 'healingBaseNumeratorHundredths': integer(healing[1], 100), 'healingPerRankNumeratorHundredths': integer(healing[2], 100), 'manaBaseNumeratorHundredths': integer(drain[1], 100), 'manaPerRankNumeratorHundredths': integer(drain[2], 100), 'offOrderId': integer(require_match(bodies['W95'], r'GetIssuedOrderId\(\)==(\d+)')[1]), 'resetDelayUs': integer(require_match(bodies['W95'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000000), 'resetReadsCurrentRank': 'GetUnitAbilityLevel(SFI,' in bodies['W35'], 'noScriptDeathGuard': 'EVENT_UNIT_DEATH' not in bodies['WA5'] + bodies['W95'], 'suppressionGate': {'key': integer(gate[1]), 'durationMs': integer(gate[2], 1000), 'activeValue': 1, 'inactiveValue': 2, 'independentTimer': True}, 'buff': buff_data(combat, restoration['nativeFields']['BuffID1'].split(',')[0]), 'nativeVisualTargetTypes': restoration['targetTypes'], 'excludedMarker': excluded_marker, 'allowedAncientTypes': ancient_types, 'toggle': {'deactivateIcon': combat.resource(functions['Unart']), 'deactivateName': first_text(strings['Untip']), 'deactivateDescription': first_text(strings['Unubertip']), 'offMana': 0, 'nativeFields': {'Unart': functions['Unart'], 'Untip': strings['Untip'], 'Unubertip': strings['Unubertip']}}, 'simulationProfile': {'timing': 'logical330000us-deadlines-on50ms-frames-no-immediate-pulse', 'quantization': 'integer-hundredths-per-target-heal-and-caster-mana-rational-third-remainders-cap-discards-remainder', 'off': 'captured-player-deactivate-intent-retains-zero-cost-through-normal-cast-windup-and-autooff', 'reset': 'zero-timer-next50ms-frame-current-rank-native-remove-readd-state-profile', 'death': 'native-AEim-deactivation-on-caster-death-profile-not-an-invented-JASS-guard', 'nativeInstantOrderObserved': False, 'nativeAEimLifecycleObserved': False, 'nativeObserved': False}, 'scriptFunctions': ['W35', 'W45', 'W55', 'W65', 'W75', 'W95', 'WA5', 'WB5', 'WW5', 'SCI', 'SBI', 'CI1'], 'pendingNativeChecks': restoration_checks})
    maledict = abilities['A0NO']
    bonus = require_match(bodies['WC5'], r'set H84=\(([\d.]+)\+SUI\*([\d.]+)\)\*QDI')
    base = integer(require_match(bodies['WC5'], r'P6I\(P7I,P8I,1,(\d+)\*SUI\+H84\)')[1], 100)
    for level in maledict['levels']:
        level.update({'baseDamageHundredths': base * level['rank'], 'bonusBasisPoints': integer(bonus[1], 10000) + integer(bonus[2], 10000) * level['rank']})
    radius = require_match(bodies['WF5'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+),Condition')
    text_call = require_match(bodies['WC5'], r'UYI\("\+"\+I2S\(R2I\(H84\)\),([\d.]+),P8I,([\d.]+),(\d+),(\d+),(\d+),(\d+)\)')
    floating_text = {'fontSizeMillionths': integer(text_call[2], 1000000), 'height': integer(require_match(bodies['UYI'], r'SetTextTagPosUnit\(tt,UXI,(\d+)\)')[1]), 'colorRgba': [integer(text_call[index]) for index in range(3, 7)], 'velocityMillionths': [0, integer(require_match(bodies['UYI'], r'SetTextTagVelocity\(tt,0,([\d.]+)\)')[1], 1000000)], 'lifetimeMs': integer(text_call[1], 1000), 'fadeMs': integer(require_match(bodies['UYI'], r'SetTextTagFadepoint\(tt,([\d.]+)\)')[1], 1000), 'visibility': 'source-visible-to-local-or-observer'}
    maledict_checks = ['Native AHbzpoint-effect timing and D01living enemy hero205center/collision capture versus native180area and absent script visibility/air/immunity filters', 'Native initial current-LIFE392snapshot/current caster rank, one-second events1..12and pre-base bonus4/8/12f32quantization/healing/caster death/overlapping registration order', 'Native event12effect/trigger cleanup before still issuing final P6I1base-plus-bonus and target-death callback reentry, purge immunity and removed handles', 'Native NetherInferno immediate-destroy plus sustained origin stand999/death5000model sequence lifecycle and4/8recreation independent of magic damage immunity', 'Native UYIraw-bonus integer text23000millionths/RGBA68-0-187-216/2000msvisible-to-local-or-observer rendering and sound']
    maledict.update({'target': 'point', 'kind': 'active', 'periodUs': integer(require_match(bodies['WE5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'scriptRadius': integer(radius[1]) + integer(radius[2]), 'burstEvaluations': [4, 8, 12], 'initialLifeKey': integer(require_match(bodies['WE5'], r'SaveReal\(LY,\(S5I\),\((\d+)\)')[1]), 'readsCurrentRank': 'GetUnitAbilityLevel(P7I,' in bodies['WC5'], 'baseDamagePerRankHundredths': base, 'bonusBaseBasisPoints': integer(bonus[1], 10000), 'bonusPerRankBasisPoints': integer(bonus[2], 10000), 'burstBeforeCurrentBaseDamage': bodies['WC5'].index('set H84=') < bodies['WC5'].index('call P6I'), 'finalDamageAfterCleanup': bodies['WC5'].index('if NPI==12 then') < bodies['WC5'].index('call P6I'), 'targetDeathCleanup': 'EVENT_UNIT_DEATH' in bodies['WE5'], 'immediateEvaluate': 'call TriggerEvaluate' in bodies['WE5'], 'effect': original_effect(combat, require_match(bodies['WE5'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"\)')[1], 'origin'), 'nativeDamageProfile': magic_profile, 'evaluationCounterProfile': evaluation_counter_profile(), 'excludedMarker': excluded_marker, 'allowedAncientTypes': ancient_types, 'floatingText': floating_text, 'simulationProfile': {'timing': 'captured-target-initial-current-life-one-second-events1through12-no-immediate-evaluation', 'quantization': 'integer-hundredths-and-basis-points-floor-bonus-before-current-base-damage', 'effects': 'initial-immediate-death-plus-sustained-stand-recreate4and8-release12', 'nativeObserved': False}, 'scriptFunctions': ['WC5', 'WE5', 'WF5', 'WG5', 'D01', 'UYI', 'P6I', 'QDI', 'CI1'], 'pendingNativeChecks': maledict_checks})
    ward = abilities['A0NT']
    upgraded_id = rawcode(re.findall(r'GetSpellAbilityId\(\)==(\d+)', bodies['WV5'])[1])
    upgraded = combat.ability(upgraded_id)
    for spell, ident in [(ward, 'A0NT'), (upgraded, upgraded_id)]:
        row = combat.tables['AbilityData'][ident]
        for level in spell['levels']:
            level['unitId'] = row['UnitID' + str(level['rank'])]
    unit_ids = sorted({level['unitId'] for spell in [ward, upgraded] for level in spell['levels']})
    units = {}
    native_weapons = {}
    for ident in unit_ids:
        unit = combat.unit(ident)
        unit['nativeSequences'] = original_effect(combat, unit['model'])['nativeSequences']
        unit['nativeRuntimeObserved'] = False
        units[ident] = unit
        native_weapons[ident] = combat.tables['UnitWeapons'][ident]
    hero_number = str(int.from_bytes(b'E01A', 'big'))
    upgrade_id = rawcode(require_match(bodies['EF1'], r'EE1==' + hero_number + r' then\nreturn (\d+)')[1])
    replacement = combat.tables['AbilityData'][combat.tables['AbilityData'][upgrade_id]['DataA1']]
    if replacement['DataC1'] != 'A0NT,' + upgraded_id:
        raise ValueError('Witch Doctor original Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
    ward_checks = ['Native ANtotornado-class8second channel-bound creation/invulnerability/pathing/selection/manual-control/removal behavior versus original four HP200ACmiward definitions', 'Native missing weapon cool1zero versus220msattack point/700msbackswing and original1867birth/1500stand/1666death body lifecycle with raw UnitData10000msdeath', 'Native ordinary chaos hero-only projectile/armor/immunity/miss and mbounce650maximum2or5targets, omitted damageLoss1native default versus explicit retained10000profile', 'Native any-caster ENDCAST watchdog cleanup and saved-caster10secondPJIstop fallback versus8second native ward lifetime/independent4265gate', 'Native A0UH/A0UGScepter current-rank replacement and original90/120/150ward shift, caster Victory/UndeadMineCircle and SerpentWardMissile225launch/audio/render lifecycle']
    ward.update({'target': 'point', 'kind': 'active', 'fallbackStopMs': integer(require_match(bodies['WZ5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000), 'anyCasterEndcastStops': 'TriggerRegisterUnitEvent(t,P7I,EVENT_UNIT_SPELL_ENDCAST)' in bodies['WZ5'], 'fallbackSavesCasterBeforeFlush': bodies['WH5'].index('local unit P7I=') < bodies['WH5'].index('call FlushChildHashtable'), 'casterEffect': original_effect(combat, combat.ability_func['A0NT']['Casterart']), 'unitNativeWeapons': native_weapons, 'scepter': {'ability': upgraded_id, 'upgradeAbility': upgrade_id, 'levels': upgraded['levels'], 'itemIds': sorted(set(items)), 'nativeFields': upgraded['nativeFields'], 'replacementFields': replacement, 'heroItemAlias': require_match(bodies['ED1'], r'EE1==' + hero_number + r' then\nreturn (\w+)')[1]}, 'simulationProfile': {'unit': 'native-ANto-declared-invulnerable-pathing-disabled-immobile-controllable-original-summon', 'nativeFlagsObserved': False, 'weapons': 'common-original-hero-only-ordinary-attack-and-projectile-bounce-chain-no-kit-secondary-damage', 'lifecycle': 'eight-second-channel-native-unit-death-profile-and-independent-ten-second-saved-caster-watchdog', 'nativeObserved': False}, 'scriptFunctions': ['WV5', 'WZ5', 'WH5', 'WW5', 'SCI', 'SBI', 'PJI', 'EF1', 'ED1', 'EH1', 'F9O', 'main'], 'pendingNativeChecks': ward_checks})
    ability_bytes = combat.read('war3map.w3a')
    source_objects = {'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'abilityOverrides': {'member': 'war3map.w3a', 'bytes': len(ability_bytes), 'sha256': hashlib.sha256(ability_bytes).hexdigest()}, 'unitTables': ['Units\\UnitBalance.slk', 'Units\\UnitWeapons.slk', 'Units\\UnitData.slk', 'Units\\UnitUI.slk', 'Units\\UnitAbilities.slk']}
    taverns = {unit['type'] for unit in combat.scene['units'] if 'E01A' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Witch Doctor original tavern changed')
    profile = combat.func['E01A']
    graphics = combat.tables['UnitUI']['E01A']
    return {'heroSpec': {'key': 'witchDoctor', 'id': 'E01A', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in profile['Buttonpos'].split(',')]}, 'abilities': abilities, 'summonedUnits': units, 'appearance': {'properNames': [clean(value) for value in combat.strings['E01A']['Propernames'].split(',')], 'vertexColor': [integer(graphics[channel]) for channel in ['red', 'green', 'blue']], 'rawHeroAbilityOrder': raw_skills, 'nativeProfile': profile, 'nativeGraphics': graphics}, 'sourceObjects': source_objects, 'explicitSounds': {}, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': cask_checks + restoration_checks + maledict_checks + ward_checks}
