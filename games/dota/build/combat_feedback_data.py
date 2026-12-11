from decimal import Decimal
import hashlib
import re
import struct

from economy_data import rawcode
from extract import string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Combat feedback original source changed: ' + pattern)
    return match


def original_sequences(data):
    if len(data) < 4 or data[:4] != b'MDLX':
        raise ValueError('Original combat feedback model header is invalid')
    offset = 4
    sequences = []
    while offset < len(data):
        if offset + 8 > len(data):
            raise ValueError('Original combat feedback chunk header is truncated')
        kind, size = struct.unpack_from('<4sI', data, offset)
        end = offset + 8 + size
        if end > len(data):
            raise ValueError('Original combat feedback chunk is truncated')
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Original combat feedback sequence record is malformed')
            for index, cursor in enumerate(range(offset + 8, end, 132)):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, finish = struct.unpack_from('<II', data, cursor + 80)
                if finish < begin:
                    raise ValueError('Original combat feedback sequence interval is reversed')
                sequences.append({'index': index, 'name': name, 'beginMs': begin, 'endMs': finish, 'durationMs': finish - begin, 'nonLooping': bool(struct.unpack_from('<I', data, cursor + 92)[0] & 1)})
        offset = end
    if not sequences:
        raise ValueError('Original combat feedback model has no sequence')
    return sequences


def scaled(value, scale):
    return int(Decimal(value.split('//', 1)[0].strip()) * scale)


def native_real(value):
    return struct.unpack('<f', struct.pack('<f', value))[0]


def percent_to_byte(value):
    result = int(native_real(native_real(native_real(value) * native_real(255)) * native_real(Decimal('0.01'))))
    return min(255, max(0, result))


def original_rows(combat, path, optional=False):
    try:
        data = combat.read(path)
    except KeyError:
        if optional:
            return {}
        raise
    return string_sections(data.removeprefix(b'\xef\xbb\xbf'))


def original_field(rows, base, field, overlay):
    candidates = [(path, value[field]) for path in [base, overlay] for value in rows[path].values() if field in value]
    if not candidates:
        raise ValueError('Original combat feedback field is missing: ' + field)
    path, value = candidates[-1]
    return value, {'source': path, 'field': field}


def build_allied_targeting(bodies):
    body = bodies['OU2']
    require_match(bodies['A02'], r'IsUnitAlly\(GetTriggerUnit\(\),GetOwningPlayer\(GetAttacker\(\)\)\)then\ncall OU2\(\)')
    require_match(bodies['main'], r'call UMI\(t,EVENT_PLAYER_UNIT_ATTACKED\)\ncall TriggerAddCondition\(t,Condition\(function A02\)\)')
    require_match(bodies['UMI'], r'TriggerRegisterPlayerUnitEvent\(t,Player\(MLI\),UNI,Condition\(function ULI\)\)')
    require_match(bodies['ULI'], r'return true\nendfunction')
    first_player = int(require_match(bodies['UMI'], r'local integer MLI=(\d+)')[1])
    last_player = int(require_match(bodies['UMI'], r'exitwhen MLI==(\d+)')[1])
    require_match(body, r'if not\(')
    require_match(body, r'IssueImmediateOrder\(GetAttacker\(\),"stop"\)')
    health_numerator = int(require_match(bodies['OQ2'], r'return\((\d+)\*GetUnitState\(GetTriggerUnit\(\),UNIT_STATE_LIFE\)/GetUnitState\(GetTriggerUnit\(\),UNIT_STATE_MAX_LIFE\)\)<U0I')[1])
    thresholds = [int(value) for value in re.findall(r'OQ2\((\d+)\)', body)]
    if len(thresholds) != 3:
        raise ValueError('Original allied attack threshold branches changed')
    nonhero = require_match(body, r'OQ2\(\d+\)and IsUnitType\(GetTriggerUnit\(\),UNIT_TYPE_HERO\)==false and\((.*?)\)\)or\(')[1]
    unrestricted = body.rsplit('))or(', 1)[-1]
    native_integer = require_match(unrestricted, r'\(\((\d+)\)\)\)\)==(\d+)')
    return {'structure': {'belowPercent': thresholds[0], 'excludedTypes': [rawcode(value) for value in re.findall(r'GetUnitTypeId\(GetTriggerUnit\(\)\)!=(\d+)', body)]}, 'debuff': {'belowPercent': thresholds[1], 'buffs': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(GetTriggerUnit\(\),(\d+)\)>0', body)]}, 'nonHero': {'belowPercent': thresholds[2], 'allowedStructureTypes': [rawcode(value) for value in re.findall(r'GetUnitTypeId\(GetTriggerUnit\(\)\)==(\d+)', nonhero)]}, 'unrestrictedTargetTypes': [rawcode(value) for value in re.findall(r'GetUnitTypeId\(GetTriggerUnit\(\)\)==(\d+)', unrestricted)], 'attackerNativeInteger': {'key': int(native_integer[1]), 'value': int(native_integer[2])}, 'healthNumerator': health_numerator, 'strictHealthComparison': True, 'attackEvent': 'EVENT_PLAYER_UNIT_ATTACKED', 'registeredNativePlayerIds': list(range(first_player, last_player)), 'scriptFunctions': ['A02', 'OU2', 'OQ2', 'AntiTK_Exception', 'UMI', 'ULI'], 'staticVerified': True, 'nativeOrderAdmissionStaticVerified': False, 'nativeRuntimeObserved': False, 'simulationProfile': {'healthUnit': 'integer-hundredths', 'comparison': 'integer-cross-products-before-attack-windup-and-release', 'nativeFloatBoundaryObserved': False}, 'pendingNativeChecks': ['Underlying engine direct-order target class admission and original attack-event stop timing', 'Original floating life precision at strict threshold boundaries and cursor versus attack-event legality']}


def build_combat_feedback(combat):
    from combat_data import sound_events

    before = set(combat.resources)
    ui_paths = [r'UI\war3skins.txt', r'UI\MiscData.txt', r'UI\MiscUI.txt', 'war3mapSkin.txt', 'war3mapMisc.txt']
    rows = {path: original_rows(combat, path, path in ['war3mapSkin.txt', 'war3mapMisc.txt']) for path in ui_paths}
    fields = {}

    def field(path, name, overlay='war3mapMisc.txt'):
        value, fields[name] = original_field(rows, path, name, overlay)
        return value

    model = combat.resource(field(r'UI\war3skins.txt', 'BountyArt', 'war3mapSkin.txt'))
    model_body = combat.read(model)
    sequences = original_sequences(model_body)
    stand = next((sequence for sequence in sequences if sequence['name'] == 'stand'), None)
    if stand is None or not stand['nonLooping']:
        raise ValueError('Original bounty model requires its non-looping stand sequence')
    color = [scaled(value, 1) for value in field(r'UI\MiscData.txt', 'BountyTextColor').split(',')]
    velocity = field(r'UI\MiscData.txt', 'BountyTextVelocity').split(',')
    if len(color) != 4 or len(velocity) != 3:
        raise ValueError('Original bounty text color or velocity is malformed')
    bounty_text = {'fontSizeMillionths': scaled(field(r'UI\MiscUI.txt', 'BountyTextHeight'), 1000000), 'colorRgba': color[1:] + color[:1], 'height': scaled(velocity[2], 1), 'velocityMillionths': [scaled(value, 1000000) for value in velocity[:2]], 'lifetimeMs': scaled(field(r'UI\MiscData.txt', 'BountyTextLifetime'), 1000), 'fadeMs': scaled(field(r'UI\MiscData.txt', 'BountyTextFadeStart'), 1000), 'visibility': 'recipient'}
    names = ['BVO', 'BLO', 'BXO', 'BWO', 'D01', 'O51', 'O41', 'ZI1', 'HM2', 'F42', 'F12', 'DB2', 'Z91', 'CI1', 'A02', 'OU2', 'OQ2', 'AntiTK_Exception', 'UMI', 'ULI', 'AS6', 'AN6', 'AT6', 'main']
    bodies = {name: combat.function(name) for name in names}
    native_bj_path = r'scripts\blizzard.j'
    native_bj = re.sub(r'\r\n?', '\n', combat.read(native_bj_path).decode('latin1'))
    native_functions = {}
    for name in ['SetTextTagColorBJ', 'PercentTo255', 'PercentToInt']:
        body = require_match(native_bj, r'(?m)^function ' + name + r' [\s\S]*?^endfunction')[0]
        native_functions[name] = {'source': native_bj_path, 'sha256': hashlib.sha256(body.encode('latin1')).hexdigest()}
    require_match(native_bj, r'PercentTo255\(100\.0-transparency\)')
    require_match(native_bj, r'R2I\(percentage \* I2R\(max\) \* 0\.01\)')
    deny_body = bodies['BVO']
    text = require_match(deny_body, r'SetTextTagText\(t,"([^"]+)",([\d.]+)\)')
    deny_velocity = require_match(deny_body, r'SetTextTagVelocity\(t,([-\d.]+),([-\d.]+)\)')
    transparency = scaled(require_match(deny_body, r'SetTextTagColorBJ\(t,D90\[GetPlayerId\(p\)\],DA0\[GetPlayerId\(p\)\],DB0\[GetPlayerId\(p\)\],([\d.]+)\)')[1], 1)
    deny_text = {'fontSizeMillionths': scaled(text[2], 1000000), 'height': scaled(require_match(deny_body, r'SetTextTagPosUnit\(t,u,([-\d.]+)\)')[1], 1), 'velocityMillionths': [scaled(deny_velocity[index], 1000000) for index in [1, 2]], 'lifetimeMs': scaled(require_match(deny_body, r'SetTextTagLifespan\(t,([\d.]+)\)')[1], 1000), 'fadeMs': scaled(require_match(deny_body, r'SetTextTagFadepoint\(t,([\d.]+)\)')[1], 1000), 'visibility': 'deny-enabled-or-observer'}
    raw_colors = {}
    for channel, array in enumerate(['D90', 'DA0', 'DB0']):
        for side, slot, value in re.findall(r'set ' + array + r'\[GetPlayerId\((BO|CO)\[(\d+)\]\)\]=(\d+)', bodies['ZI1']):
            player = require_match(bodies['main'], r'set ' + side + r'\[' + slot + r'\]=Player\((\d+)\)')[1]
            raw_colors.setdefault(player, [0, 0, 0])[channel] = int(value)
    colors = {player: [percent_to_byte(value) for value in values] + [percent_to_byte(100 - transparency)] for player, values in raw_colors.items()}
    registration = bodies['main'].split('call TriggerAddCondition(t,Condition(function BLO))')[0].rsplit('set t=CreateTrigger()', 1)[-1]
    owners = re.findall(r'TriggerRegisterPlayerUnitEvent\(t,(BO\[0\]|CO\[0\]),EVENT_PLAYER_UNIT_DEATH,', registration)
    if owners != ['BO[0]', 'CO[0]']:
        raise ValueError('Original deny callback army-owner registration changed')
    require_match(bodies['BLO'], r'IsUnitAlly\(GetKillingUnit\(\),GetOwningPlayer\(GetTriggerUnit\(\)\)\)==true then\ncall BXO\(\)')
    require_match(bodies['HM2'], r'set RN0\[i\]=true')
    require_match(bodies['BWO'], r'UNIT_TYPE_MELEE_ATTACKER\)==true then\ncall AddHeroXP\(GetEnumUnit\(\),OK/UJ,true\)\nelse\ncall AddHeroXP\(GetEnumUnit\(\),IK/UJ,true\)')
    radius = require_match(bodies['BXO'], r'GroupEnumUnitsInRange\(g,GetUnitX\(GetTriggerUnit\(\)\),GetUnitY\(GetTriggerUnit\(\)\),(\d+)\+(\d+),Condition\(function D01\)\)')
    experience = {'enumerationRadius': int(radius[1]) + int(radius[2]), 'meleePool': int(require_match(bodies['BXO'], r'local integer BKO=(\d+)')[1]), 'rangedPool': int(require_match(bodies['BXO'], r'local integer BJO=(\d+)')[1]), 'division': 'integer-truncate', 'excludedMarker': rawcode(require_match(bodies['D01'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0')[1]), 'allowedAncientTypes': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])], 'requiresAliveHero': True, 'excludesStructures': True, 'checksVisibility': 'IsUnitVisible' in bodies['D01'], 'explicitIllusionExclusion': 'IsUnitIllusion' in bodies['D01'], 'nativeRuntimeObserved': False}
    pending = ['Native direct-order target class admission and attack-event stop timing beyond original A02/OU2/OQ2 map rules', 'Native bounty receiver versus victim alliance, exact model origin, display audience and fog rules', 'Native text tag rendering, army deny illusion group participation and experience integer division execution']
    return {'bounty': {'textFormat': '+%d', 'floatingText': bounty_text, 'effect': {'model': model, 'sequence': stand['name'], 'modelDurationMs': stand['durationMs'], 'nativeSequences': sequences, 'attachment': 'origin', 'soundEvents': sorted(sound_events(model_body)), 'nativeRuntimeObserved': False}, 'fields': fields, 'nativeFormatStatic': {'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'formatAddress': '0x6f877314', 'formatCallAddress': '0x6f28bbbd', 'bountyArtCallAddress': '0x6f28bb6b', 'staticVerified': True, 'nativeRuntimeObserved': False}, 'simulationProfile': {'origin': 'captured-victim-world-position', 'audience': 'settled-recipient-actor-only', 'nativeRuntimeObserved': False}}, 'deny': {'text': text[1], 'floatingText': deny_text, 'transparencyPercent': transparency, 'rawColorPercentByPlayerColor': raw_colors, 'colorRgbaByPlayerColor': colors, 'defaultEnabled': True, 'victimOwnerKind': 'faction-computer', 'nativeArmyPlayerIds': [int(require_match(bodies['main'], r'set ' + side + r'\[0\]=Player\((\d+)\)')[1]) for side in ['BO', 'CO']], 'observerArmyPlayerIds': [int(require_match(bodies['Z91'], r'set ' + side + r'\[0\]=Player\((\d+)\)')[1]) for side in ['BO', 'CO']], 'showCommands': re.findall(r'"(-(?:showdeny|hidedeny))"', bodies['DB2']) + re.findall(r'"(-(?:cson|csoff))"', bodies['DB2']), 'observerOverride': 'RN0[GetPlayerId(GetLocalPlayer())]==true or(C2 and(GetLocalPlayer()==D60 or GetLocalPlayer()==D70))' in deny_body, 'experience': experience, 'nativeRuntimeObserved': False}, 'alliedTargeting': build_allied_targeting(bodies), 'resources': sorted(combat.resources - before), 'sourceFunctions': {**{name: combat.functions[name] for name in names}, **native_functions}, 'sourceMembers': {path: combat.members[path] for path in ui_paths + [model, native_bj_path] if path in combat.members}, 'pendingNativeChecks': pending, 'nativeRuntimeObserved': False}
