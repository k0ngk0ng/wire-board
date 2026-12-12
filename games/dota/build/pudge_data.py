import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import slk, string_sections
from global_entry_data import attach_global_entry_profiles, build_global_entry


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Pudge original source changed: ' + pattern)
    return match


def original_effect(combat, path, attachment='origin'):
    model = combat.resource(path.replace('\\\\', '\\'))
    content = combat.read(model)
    offset, sequences = 4, {}
    while offset < len(content):
        kind, size = struct.unpack_from('<4sI', content, offset)
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Pudge original model sequence record changed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = content[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', content, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += size + 8
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences), 'stand')
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences.get(sequence, {}).get('durationMs', 0), 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def original_buff(combat, ident):
    fields = combat.ability_func.get(ident, {})
    result = {'id': ident, 'nativeFields': fields}
    if fields.get('Buffart'):
        result['icon'] = combat.resource(fields['Buffart'])
    if fields.get('Targetart'):
        result.update(original_effect(combat, fields['Targetart'], fields.get('Targetattach', 'origin')))
    if fields.get('Specialart'):
        result['special'] = original_effect(combat, fields['Specialart'], fields.get('Specialattach', 'origin'))
    return result


def library_function(body, name):
    return require_match(body, r'(?m)^function ' + re.escape(name) + r' [\s\S]*?^endfunction$')[0]


def dialog_sound_row(content, label):
    cells, column, row = {}, 0, 0
    for line in content.decode('latin1').splitlines():
        if not line.startswith(('C;', 'F;')):
            continue
        coordinates = re.findall(r';([XY])(\d+)(?=;|$)', line)
        for axis, value in coordinates:
            if axis == 'X':
                column = integer(value)
            else:
                row = integer(value)
        if line.startswith('C;'):
            value = re.search(r';K("(?:[^"]|"")*"|[^;]*)(?:;|$)', line)
            if value:
                cells[(column, row)] = value[1][1:-1].replace('""', '"') if value[1].startswith('"') else value[1]
    headers = {column: value for (column, row), value in cells.items() if row == 1}
    rows = [row for (column, row), value in cells.items() if column == 1 and value == label]
    if len(rows) != 1:
        raise ValueError('Pudge original dialogue label changed: ' + label)
    return {headers[column]: value for (column, row), value in cells.items() if row == rows[0] and column in headers}, rows[0]


def dialog_sound(combat, label):
    member = r'UI\SoundInfo\DialogSounds.slk'
    fields, row = dialog_sound_row(combat.read(member), label)
    paths = [combat.resource(fields['DirectoryBase'].rstrip('\\') + '\\' + value) for value in fields['FileNames'].split(',')]
    return {'paths': paths, 'source': {'source': member, 'label': label, 'row': row, 'volume': integer(fields['Volume']), 'looping': 'LOOPING' in fields.get('Flags', '').split('|'), 'is3d': 'WANT3D' in fields.get('Flags', '').split('|'), 'nativeFields': fields}, 'nativeRuntimeObserved': False}


def script_sound(combat, main, name):
    call = require_match(main, r'set ' + name + r'=CreateSound\("([^"]+)",(\w+),(\w+),(\w+),(\d+),(\d+),"([^"]+)"\)')
    path = combat.resource(call[1].replace('\\\\', '\\'))
    return {'paths': [path], 'source': {'jassFunction': 'main', 'global': name, 'looping': call[2] == 'true', 'is3d': call[3] == 'true', 'stopWhenOutOfRange': call[4] == 'true', 'fadeInMs': integer(call[5]), 'fadeOutMs': integer(call[6]), 'eax': call[7], 'volumePercent': 100, 'nativeRuntimeObserved': False}}


def build_pudge(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, fields in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, fields)
    names = ['A65', 'A55', 'AO5', 'A15', 'A75', 'A85', 'D31', 'B41', 'B31', 'OJ5', 'OY5', 'ON5', 'OS5', 'OM5', 'OL5', 'OK5', 'A05', 'OU5', 'OT5', 'AI5', 'AA5', 'A95', 'AB5', 'LW1', 'LX1', 'LY1', 'LJ1', 'WF1', 'SCI', 'SBI', 'FL1', 'UYI', 'V51', 'CI1', 'IC1', 'NNI', 'RKI', 'IA1', 'AF2', 'AG2', 'P6I', 'PJI', 'EF1', 'ED1', 'EH1', 'F9O', 'main']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['U00F']['heroAbilList'].split(',')
    skills = sorted([ident for ident in raw_skills if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability.update({'targetTypes': ability['nativeFields']['targs1'].split(','), 'nativeFunctions': combat.ability_func[ident], 'nativeStrings': combat.ability_strings[ident], 'animation': combat.ability_func[ident].get('Animnames', 'spell'), 'nativeRuntimeObserved': False})
    library_member = r'scripts\Blizzard.j'
    library = combat.read(library_member).decode('latin1').replace('\r\n', '\n')
    library_names = ['GroupPickRandomUnit', 'GroupPickRandomUnitEnum', 'ModifyHeroStat', 'SetHeroStat', 'GetHeroStatBJ']
    library_sources = {name: library_function(library, name) for name in library_names}
    library_records = {name: {'member': library_member, 'sha256': hashlib.sha256(body.encode('latin1')).hexdigest(), 'sourceFunction': body} for name, body in library_sources.items()}
    hook = abilities['A06I']
    hook_formula = require_match(bodies['A55'], r'if A25<(\d+)\+(\d+)\*SUI then')
    for level in hook['levels']:
        level.update({'damageHundredths': integer(require_match(bodies['A55'], r'P6I\(SFI,u,3,(\d+)\*SUI\)')[1], 100) * level['rank'], 'maximumSegments': integer(hook_formula[1]) + integer(hook_formula[2]) * level['rank']})
    chain = combat.unit(rawcode(require_match(bodies['A55'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+),x,y,RM2\)')[1]))
    bolt_proxy = combat.unit(rawcode(require_match(bodies['A15'], r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+),')[1]))
    vision_proxy = combat.unit(rawcode(require_match(bodies['A15'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1]))
    bolt_id = rawcode(require_match(bodies['A15'], r'IA1\(I01,(\d+)\)')[1])
    bolt_fields = combat.tables['AbilityData'][bolt_id]
    ancient_exceptions = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    region_names = re.findall(r'(?m)^call RegionAddRect\(MN,(\w+)\)', bodies['main'])
    if len(region_names) != 4:
        raise ValueError('Pudge original Hook pathing region changed')
    pathing_regions = [[integer(value, 256) for value in require_match(bodies['main'], r'set ' + name + r'=Rect\(([^)]+)\)')[1].split(',')] for name in region_names]
    hook_checks = ['Native ANcl unit-or-point3 command admission,400msfollow-through versus independent script lifetime and captured target location', 'Native37.5msand30ms timing, caster-live-origin f32cos/sin quantization,125center-circle enumeration/collision and original BJ reservoir native entropy/order', 'Shared raw SetUnitX/Y contract preserving order, windup, channel, facing and disjoint with native bounds/rect-entry/body/vision invalidation', 'Shared original unit-handle retention for dead Hook victims across normal creep cleanup and corpse projection until final return', 'Native A0PZ omitted rank1DataA default,10msbolt organic admission, interruption/impact ordering and original victim/caster-owned1secondcarriers', 'Native RemoveUnit chain visual model/flyheight/scale and blood immediate-destroy release versus recorded centers', 'Native four-MN-rect region membership and independent unconditional5secondSetUnitPathing(true), raw-owner HA counters and overlapping4400reset timers']
    if any(integer(hook['nativeFields']['DataB' + str(rank)]) != 3 or integer(hook['nativeFields']['DataA' + str(rank)], 1000) != 400 for rank in range(1, 5)):
        raise ValueError('Unexpected Meat Hook target mode or follow-through')
    hook.update({'target': 'unit-or-point', 'kind': 'active', 'nativeTargetMode': integer(hook['nativeFields']['DataB1']), 'followThroughMs': integer(hook['nativeFields']['DataA1'], 1000), 'stepDistance': integer(require_match(bodies['A55'], r'A25\*(\d+)\*Cos')[1]), 'radius': integer(require_match(bodies['A55'], r'GroupEnumUnitsInRange\(g,x,y,(\d+),')[1]), 'outwardUs': integer(require_match(bodies['A65'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'returnUs': integer(require_match(bodies['A55'], r'TriggerRegisterTimerEvent\(CR3,([\d.]+),true\)')[1], 1000000), 'liveCasterOrigin': True, 'extraEmptyOutwardEvaluation': True, 'returnStoredCenters': True, 'chain': chain, 'chainEffect': original_effect(combat, chain['model']), 'excludedMarker': rawcode(require_match(bodies['D31'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0')[1]), 'excludedHookMarker': rawcode(re.findall(r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0', bodies['D31'])[-1]), 'ancientExceptions': ancient_exceptions, 'randomSelection': {'algorithm': 'bj-reservoir', 'callsPerCandidate': 1, 'enumeration': 'declared-stable-unit-id-native-group-order-pending', 'libraryMember': library_member, 'libraryFunctionSha256': library_records['GroupPickRandomUnit']['sha256'], 'sourceFunction': library_sources['GroupPickRandomUnit'], 'enumFunction': library_records['GroupPickRandomUnitEnum']}, 'stun': {'ability': bolt_id, 'nativeFields': bolt_fields, 'nativeFunctions': combat.ability_func[bolt_id], 'rank': 1, 'durationMs': integer(bolt_fields['HeroDur1'], 1000), 'buff': original_buff(combat, bolt_fields['BuffID1']), 'proxy': bolt_proxy, 'owner': 'victim', 'omittedDamage': 'DataA1' not in bolt_fields}, 'visionProxy': vision_proxy, 'impactProxyDurationMs': integer(require_match(bodies['A15'], r'UnitApplyTimedLife\(I01,\d+,([\d.]+)\)')[1], 1000), 'blood': original_effect(combat, require_match(bodies['A55'], r'AddSpecialEffectTarget\("([^"]+)",u,"origin"\)')[1]), 'pathingRegions': pathing_regions, 'pathingRegionNames': region_names, 'pathingResetUs': integer(require_match(bodies['B41'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000000), 'hitMarker': {'key': integer(require_match(bodies['A55'], r'SCI\(SFI,(\d+),')[1]), 'value': 1, 'resetValue': 2, 'durationUs': integer(require_match(bodies['A55'], r'SCI\(SFI,\d+,([\d.]+)\)')[1], 1000000)}, 'statistics': {'storedHitsBeforeIncrement': True, 'alliedHitsIgnoreTotal': True, 'missDoesNotWriteCacheTotal': True}, 'nativeDamageProfile': {'p6iMode': 3, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_MAGIC', 'attack': True, 'ranged': False}, 'simulationProfile': {'clock': 'logical37500us-first-no-immediate-create-real-u00H-each-center-hit-switch30000us-extra-empty-evaluation-and-LIFO-RemoveUnit', 'selection': 'source-D31-marker-structure-dead-ancient-exceptions-A1RB-only-stable-id-BJ-reservoir-each-candidate-draw', 'movement': 'requires-shared-forcePosition-retainScriptUnit-releaseScriptUnit-no-transport-fallback', 'damage': 'source-enemy90timescaptured-rank-P6I3-common-normalized-pure-profile-separate-native-bolt', 'nativeRuntimeObserved': False}, 'scriptFunctions': ['A65', 'A55', 'AO5', 'A15', 'D31', 'B41', 'B31', 'SCI', 'SBI', 'FL1', 'CI1', 'IC1', 'P6I'], 'pendingNativeChecks': hook_checks})
    rot = abilities['A06K']
    for level in rot['levels']:
        level['damagePerTickHundredths'] = integer(rot['nativeFields']['DataA' + str(level['rank'])], 100)
    slow_id = rawcode(require_match(bodies['OJ5'], r'IA1\(GetTriggerUnit\(\),(\d+)\)')[1])
    slow_fields = combat.tables['AbilityData'][slow_id]
    death_proxy = combat.unit(rawcode(require_match(bodies['OS5'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1]))
    rot_checks = ['Native AEim200msfirst pulse/target ordering/current-rank update, ground-organic-self damage, immunity/resistance/self-death and exact native event lifecycle', 'Native Aasl20percent separate air/mechanical/invulnerable slow admission, aura refresh/linger/default and ability removal/death ordering', 'Native immediate immolation/unimmolation order admission during channel/sleep/stun and native Unart button without invented ordinary spell start/effect/end', 'Native self-denial h0BB7500timescale1secondtimedlife and100msON5first-hide/81stcleanup, native corpse hidden/life/revival-show behavior', 'Native self Rot damage versus HJO785any-original-player damage lock and platform reward/self-denial accounting']
    rot.update({'target': 'none', 'kind': 'active', 'radius': integer(rot['nativeFields']['Area1']), 'periodUs': integer(rot['nativeFields']['Dur1'], 1000000), 'orders': {'on': combat.ability_func['A06K']['Order'], 'off': combat.ability_func['A06K']['Unorder']}, 'off': {'icon': combat.resource(combat.ability_func['A06K']['Unart']), 'name': clean(combat.ability_strings['A06K']['Untip']), 'description': clean(combat.ability_strings['A06K']['Unubertip']), 'hotkey': clean(combat.ability_strings['A06K']['Unhotkey']), 'button': [integer(value) for value in combat.ability_func['A06K']['Unbuttonpos'].split(',')]}, 'slow': {'ability': slow_id, 'nativeFields': slow_fields, 'moveBasisPoints': integer(slow_fields['DataA1'], 10000), 'radius': integer(slow_fields['Area1']), 'buff': original_buff(combat, slow_fields['BuffID1'])}, 'nativeBuffs': [original_buff(combat, ident) for ident in rot['nativeFields']['BuffID1'].split(',')], 'selfDeath': {'proxy': death_proxy, 'timeScaleBasisPoints': integer(require_match(bodies['OS5'], r'SetUnitTimeScale\(I01,([\d.]+)\)')[1], 10000), 'durationUs': integer(require_match(bodies['OS5'], r'UnitApplyTimedLife\(I01,\d+,([\d.]+)\)')[1], 1000000), 'hidePeriodUs': integer(require_match(bodies['OS5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'terminalEvaluationExclusive': integer(require_match(bodies['ON5'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]), 'blood': original_effect(combat, require_match(bodies['OS5'], r'AddSpecialEffectTarget\("([^"]+)",I01,"origin"\)')[1]), 'sounds': ['pudgeSelfDeathPE', 'pudgeSelfDeathUE'], 'soundHeight': 50, 'soundVolumePercent': 100}, 'simulationProfile': {'order': 'source-immediate-order-A0AZ-add-remove-commands5and6-no-ordinary-spell-event-invention', 'damage': 'declared-first200000us-current-rank-ground-organic-enemies-plus-self-stable-id-common-magic-matrix-lethal', 'aura': 'declared-each50ms-original250radius20percent-air-ground-enemy-slow-no-persistence-after-off-native-linger-pending', 'selfDeath': 'source-self-killing-unit-only-original-proxy-audio-first100ms-hide-dead-state-preserved-explicit-revival-show-profile', 'nativeRuntimeObserved': False}, 'scriptFunctions': ['LW1', 'OJ5', 'OY5', 'LX1', 'OS5', 'ON5'], 'pendingNativeChecks': rot_checks})
    heap = abilities['A06D']
    for level in heap['levels']:
        level['damageTakenBasisPoints'] = integer(heap['nativeFields']['DataE' + str(level['rank'])], 10000)
    label_id = rawcode(require_match(bodies['OT5'], r'GetObjectName\((\d+)\)')[1])
    heap_checks = ['Native AIddDef1through8damage-type filter and spell-defense stacking/rounding with hero/item/resistance matrix', 'Native OM5real-hero-V51-exclusions-illusion-near475and raw U00Fkiller union after original proxy/death event ordering', 'Native500msSetHeroStr(permanent=true) integer-grant life/maxHP/dead-life/bonus lifecycle; shared attribute storage is not native STR setter evidence', 'Native UYIvisible-local-or-observer three-secondgreen Str text geometry/font/fade and source current-rank floor/never-remove polls']
    text_call = require_match(bodies['OT5'], r'\),([\d.]+),P7I,([\d.]+),(\d+),(\d+),(\d+),(\d+)\)')
    heap.update({'target': 'passive', 'kind': 'passive', 'counterKey': integer(require_match(bodies['OK5'], r'\(S5I\),\((\d+)\)')[1]), 'grantedKey': integer(require_match(bodies['OT5'], r'local integer OP5=.*?\(S5I\),\((\d+)\)')[1]), 'radius': integer(require_match(bodies['OM5'], r'GetUnitY\(GetTriggerUnit\(\)\),(\d+),')[1]), 'periodUs': integer(require_match(bodies['OU5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'factorNumeratorBase': 1, 'factorNumeratorPerRank': 1, 'factorDenominator': 2, 'collectBeforeLearn': True, 'collectWhileDead': True, 'rawKillerBypassesNearFilter': True, 'grantOnlyPositiveDifference': True, 'heroUnitIds': sorted(ident for ident, fields in combat.tables['UnitBalance'].items() if fields.get('Primary') in ['STR', 'AGI', 'INT']), 'excludedDeadTypes': [rawcode(value) for value in re.findall(r'id==(\d+)', bodies['V51'])], 'nativeSetter': {'native': 'SetHeroStr', 'permanent': True, 'libraryFunctions': {name: library_records[name] for name in ['ModifyHeroStat', 'SetHeroStat', 'GetHeroStatBJ']}, 'nativeRuntimeObserved': False}, 'nativeMetadata': {key: combat.tables['AbilityMetaData'][key] for key in ['Def1', 'Def2', 'Def3', 'Def4', 'Def5', 'Def6', 'Def7', 'Def8']}, 'text': {'labelId': label_id, 'label': clean(combat.strings[label_id]['Name']), 'lifespanUs': integer(text_call[1], 1000000), 'fontMillionths': integer(text_call[2], 1000000), 'height': integer(require_match(bodies['UYI'], r'SetTextTagPosUnit\(tt,UXI,(\d+)\)')[1]), 'rgba': [integer(text_call[index]) for index in range(3, 7)], 'velocityMillionths': [integer(value, 1000000) for value in require_match(bodies['UYI'], r'SetTextTagVelocity\(tt,([\d.]+),([\d.]+)\)').groups()], 'fadeUs': integer(require_match(bodies['UYI'], r'SetTextTagFadepoint\(tt,([\d.]+)\)')[1], 1000000), 'permanent': False, 'visibility': 'unit-visible-to-local-player-or-observer'}, 'simulationProfile': {'collection': 'source-real-hero-death-475center-fixed256-raw-U00F-nonillusion-enemy-noalive-no-learn-plus-raw-killer-set-union', 'grant': 'source-first-rank1-learn-nonillusion500000us-independent-poll-floor-count-times-1plusrank-over2-positive-only-permanent-storage-updateVitals-preserve-deadHP0', 'resistance': 'declared-AIdd-DataE-spell-magic-after-common-hero-item-matrix-native-filter-and-stack-pending', 'nativeRuntimeObserved': False}, 'scriptFunctions': ['A05', 'OU5', 'OT5', 'OM5', 'OL5', 'OK5', 'V51', 'UYI'], 'pendingNativeChecks': heap_checks})
    dismember = abilities['A0FL']
    hero_number = str(int.from_bytes(b'U00F', 'big'))
    upgrade_id = rawcode(require_match(bodies['EF1'], r'EE1==' + hero_number + r' then\nreturn (\d+)')[1])
    upgrade_fields = combat.tables['AbilityData'][upgrade_id]
    replacement = combat.tables['AbilityData'][upgrade_fields['DataA1']]
    replacement_values = {replacement[field + '1'] for field in ['DataC', 'DataD', 'DataE', 'DataF']}
    if len(replacement_values) != 1:
        raise ValueError('Pudge original Scepter replacement changed')
    replaced_id, upgraded_id = next(iter(replacement_values)).split(',')
    if replaced_id != dismember['id']:
        raise ValueError('Pudge original Scepter Dismember changed')
    upgraded = combat.ability(upgraded_id)
    upgraded.update({'target': 'unit', 'targetTypes': upgraded['nativeFields']['targs1'].split(','), 'nativeFunctions': combat.ability_func[upgraded_id], 'animation': combat.ability_func[upgraded_id].get('Animnames', 'spell'), 'nativeRuntimeObserved': False})
    abilities[upgraded_id] = upgraded
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1'])) | {require_match(bodies['ED1'], r'EE1==' + hero_number + r' then\nreturn (\w+)')[1]}
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
    for spell in [dismember, upgraded]:
        for level in spell['levels']:
            level['unitDurationMs'] = integer(spell['nativeFields']['Dur' + str(level['rank'])], 1000)
            if spell is dismember:
                level['damagePerPulseHundredths'] = integer(spell['nativeFields']['DataA' + str(level['rank'])], 100)
    native_target_rules = string_sections(combat.read(r'Units\MiscGame.txt'))['Misc']
    native_target_rules.update(combat.misc)
    formula = require_match(bodies['A95'], r'local real PAI=\((\d+)\+(\d+)\*SUI\)\+\(([\d.]+)\)\*GetHeroStr')
    dismember_checks = ['Native Amls10msfirst/1secondDataAfull-pulses fixed deadlines versus3secondhero/6secondnonhero ENDCAST priority and control on ultimate-admitted immune targets', 'Native A1CX omitted DataAcarrier default versus declared zero-native-damage profile and source A95 immediate evaluation inheritance', 'Native A95each1secondor-unrelated-ENDCASTincrements-evalcount, raw-heal-before-P6I1currentGetHeroStr(true),3hero/4nonhero and fifth-evaluationstop', 'Native Amlstarget/casterB03Irole, purge/breakdistance/visibility/forcedmovement/death and original blood/channel animation/audio lifecycle', 'Native A06FreshMeatDialogSoundslabel volume120flagsCHANNELFULLPREEMPT|LISTFULLPREEMPT and original world-position/duration playback']
    dismember.update({'target': 'unit', 'kind': 'active', 'nativeFirstDamageUs': 10000, 'nativePeriodUs': 1000000, 'nativeDamageProfile': {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_MAGIC'}, 'scriptDamageProfile': {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}, 'staticNativeDamageEvidence': {'gameDllSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'abilityVtable': '0x6f8de714', 'effect': '0x6f13ca60', 'targetVtable': '0x6f8d32f4', 'tick': '0x6f0d54b0', 'damageTypeGetter': '0x6f131590', 'firstDelayGetter': '0x6f0adbd0', 'periodGetter': '0x6f0adbe0', 'firstDelayBinary32': 1008981770, 'periodBinary32': 1065353216, 'staticVerified': True, 'nativeRuntimeObserved': False}, 'nativeTargetRules': {key: native_target_rules[key] for key in ['MagicImmunesResistUltimates', 'MagicImmunesResistDamage', 'MagicImmunesResistLeech']}, 'magicImmuneTargetsAllowed': dismember['minHeroLevel'] > 1 and integer(native_target_rules['MagicImmunesResistUltimates']) == 0, 'buff': original_buff(combat, dismember['nativeFields']['BuffID1'].split(',')[0]), 'targetEffect': original_effect(combat, combat.ability_func['A0FL']['TargetArt']), 'specialEffect': original_effect(combat, combat.ability_func['A0FL']['SpecialArt']), 'sound': 'pudgeFreshMeat', 'spellBlockBuffs': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])], 'scepter': {'ability': upgraded_id, 'upgradeAbility': upgrade_id, 'upgradeFields': upgrade_fields, 'replacementFields': replacement, 'nativeFields': upgraded['nativeFields'], 'levels': upgraded['levels'], 'itemIds': sorted(set(items)), 'initialEvaluate': 'call TriggerEvaluate(t)' in bodies['AA5'], 'scriptPeriodUs': integer(require_match(bodies['AA5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'watchdogEvaluationExclusive': integer(require_match(bodies['A95'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]), 'heroPulseExclusive': integer(require_match(bodies['A95'], r'NPI<(\d+) and IsUnitType\(P8I,UNIT_TYPE_HERO\)==true')[1]), 'unitPulseExclusive': integer(require_match(bodies['A95'], r'NPI<(\d+) and IsUnitType\(P8I,UNIT_TYPE_HERO\)==false')[1]), 'flatBaseHundredths': integer(formula[1], 100), 'flatPerRankHundredths': integer(formula[2], 100), 'strengthBasisPoints': integer(formula[3], 10000), 'healBeforeDamage': bodies['A95'].index('SetUnitState') < bodies['A95'].index('call P6I')}, 'simulationProfile': {'normalDamage': 'static-native10ms-first-1000000us-full-DataA-magic-ordinary-matrix-on50msframes', 'scepterDamage': 'declared-omitted-DataA-zero-native-carrier-source-immediate-then1second-A95-evaluationcounter-liveSTR-raw-heal-before-magic', 'control': 'native-buff-bound-independent-pause-common-channel-ENDCAST-before-equal-timers-native-breakdistance-pending', 'sound': 'authenticated-original-dialogue-label-A06FreshMeat-native-event-spatial-playback-pending', 'nativeRuntimeObserved': False}, 'scriptFunctions': ['AA5', 'A95', 'AB5', 'LJ1', 'NNI', 'EF1', 'ED1', 'EH1', 'PJI', 'P6I'], 'pendingNativeChecks': dismember_checks})
    upgraded['simulationProfile'] = dismember['simulationProfile']
    entry_profile = build_global_entry(combat)
    summoned = {unit['id']: unit for unit in [chain, bolt_proxy, vision_proxy, death_proxy]}
    attach_global_entry_profiles(summoned, entry_profile)
    hero = combat.unit('U00F')
    portrait = combat.resource(hero['model'][:-4] + '_portrait.mdx')
    from combat_data import sound_events
    lookups = slk(combat.read(r'UI\SoundInfo\AnimLookups.slk'))
    sounds = slk(combat.read(r'UI\SoundInfo\AnimSounds.slk'))
    model_events = {path: sorted(sound_events(combat.read(path))) for path in sorted(combat.resources - before) if path.endswith('.mdx')}
    model_dependencies = {}
    for codes in model_events.values():
        for code in codes:
            lookup = lookups.get(code, {})
            fields = sounds.get(lookup.get('SoundLabel'), {})
            declared = [fields['DirectoryBase'].rstrip('\\') + '\\' + name for name in fields.get('FileNames', '').split(',') if name and name != '_']
            model_dependencies[code] = {'lookup': lookup, 'nativeFields': fields, 'paths': [combat.resource(path) for path in declared if combat.store.contains(path)], 'missingFiles': [path for path in declared if not combat.store.contains(path)], 'nativeRuntimeObserved': False}
    explicit_sounds = {dismember['sound']: dialog_sound(combat, combat.ability_func['A0FL']['Effectsound']), 'pudgeSelfDeathPE': script_sound(combat, bodies['main'], 'PE'), 'pudgeSelfDeathUE': script_sound(combat, bodies['main'], 'UE')}
    taverns = {unit['type'] for unit in combat.scene['units'] if 'U00F' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Pudge original tavern changed')
    point = integer(combat.tables['UnitData']['U00F']['points'])
    registration = require_match(bodies['WF1'], r'elseif\(WG1==' + str(point) + r'\)then\n([\s\S]*?)elseif')[1]
    ability_bytes = combat.read('war3map.w3a')
    return {'heroSpec': {'key': 'pudge', 'id': 'U00F', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['U00F']['Buttonpos'].split(',')], 'auxiliaryAbilities': [{'command': command, 'abilityId': 'A06K', 'rankSlot': 1, 'cooldownSlot': 1, 'immediateOrder': True} for command in [5, 6]]}, 'abilities': abilities, 'summonedUnits': summoned, 'registrationOrder': re.findall(r'ExecuteFunc\("(\w+)"\)', registration), 'appearance': {'rawHeroAbilityOrder': raw_skills, 'properNames': [clean(value) for value in combat.strings['U00F']['Propernames'].split(',')], 'nativeProfile': combat.func['U00F'], 'nativeGraphics': combat.tables['UnitUI']['U00F'], 'sequences': original_effect(combat, hero['model'])['nativeSequences'], 'portrait': portrait}, 'libraryFunctions': library_records, 'sourceObjects': {'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'abilityOverrides': {'member': 'war3map.w3a', 'sha256': hashlib.sha256(ability_bytes).hexdigest(), 'bytes': len(ability_bytes)}}, 'modelSoundEvents': model_events, 'modelSoundDependencies': model_dependencies, 'explicitSounds': explicit_sounds, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': hook_checks + rot_checks + heap_checks + dismember_checks}
