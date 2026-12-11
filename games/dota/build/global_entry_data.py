from copy import deepcopy
import hashlib
import re

from economy_data import integer, rawcode


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Original global unit entry source changed: ' + pattern)
    return match


def build_global_entry(combat):
    cached = getattr(combat, '_global_entry_data', None)
    if cached is not None:
        return deepcopy(cached)
    bodies = {name: combat.function(name) for name in ['AF2', 'AG2', 'main']}
    condition = require_match(bodies['AF2'], r'(?m)^return GetUnitTypeId\(GetEnteringUnit\(\)\)==(\d+) or GetUnitTypeId\(GetEnteringUnit\(\)\)==(\d+)$')
    unit_types = [rawcode(condition[index]) for index in [1, 2]]
    if unit_types != ['e00E', 'e022']:
        raise ValueError('Original AF2 exact entry rawcodes changed')
    calls = [line for line in bodies['AG2'].splitlines() if line.startswith('call ')]
    if len(calls) != 4 or calls[:3] != ['call ShowUnitHide(GetEnteringUnit())', 'call SetUnitPathing(GetEnteringUnit(),false)', 'call SetUnitInvulnerable(GetEnteringUnit(),true)']:
        raise ValueError('Original AG2 entry action ordering changed')
    life = require_match(calls[3], r'^call UnitApplyTimedLifeBJ\(([\d.]+),(\d+),GetEnteringUnit\(\)\)$')
    duration_ms, buff = integer(life[1], 1000), rawcode(life[2])
    if duration_ms != 20000 or buff != 'BTLF':
        raise ValueError('Original AG2 native timed life changed')
    registration = require_match(bodies['main'], r'(?m)^set (\w+)=CreateTrigger\(\)\ncall TriggerRegisterEnterRectSimple\(\1,bj_mapInitialPlayableArea\)\ncall TriggerAddCondition\(\1,Condition\(function AF2\)\)\ncall TriggerAddAction\(\1,function AG2\)$')
    library_path = r'scripts\Blizzard.j'
    library = combat.read(library_path).decode('latin1').replace('\r\n', '\n')
    library_functions = {name: require_match(library, r'(?m)^function ' + name + r' [\s\S]*?^endfunction$')[0] for name in ['InitMapRects', 'TriggerRegisterEnterRectSimple', 'UnitApplyTimedLifeBJ', 'ShowUnitHide']}
    initializer = library_functions['InitMapRects'].replace(' ', '')
    expected = 'setbj_mapInitialPlayableArea=Rect(GetCameraBoundMinX()-GetCameraMargin(CAMERA_MARGIN_LEFT),GetCameraBoundMinY()-GetCameraMargin(CAMERA_MARGIN_BOTTOM),GetCameraBoundMaxX()+GetCameraMargin(CAMERA_MARGIN_RIGHT),GetCameraBoundMaxY()+GetCameraMargin(CAMERA_MARGIN_TOP))'
    if expected not in initializer or 'call ShowUnit(whichUnit, false)' not in library_functions['ShowUnitHide'] or 'call UnitApplyTimedLife(whichUnit, buffId, duration)' not in library_functions['UnitApplyTimedLifeBJ']:
        raise ValueError('Original playable rect or BJ entry wrapper changed')
    if not bodies['main'].index('SetCameraBounds') < bodies['main'].index('call InitMapRects()') < registration.start():
        raise ValueError('Original playable rect initialization must precede GH registration')
    camera = require_match(bodies['main'], r'call SetCameraBounds\(([^\n]+)\)')[1].split(',')
    margins = ['LEFT', 'BOTTOM', 'RIGHT', 'TOP', 'LEFT', 'TOP', 'RIGHT', 'BOTTOM']
    constants = []
    for index, expression in enumerate(camera):
        term = require_match(expression.replace(' ', ''), r'^([\d.-]+)([+-])GetCameraMargin\(CAMERA_MARGIN_' + margins[index] + r'\)$')
        if term[2] != ('+' if index in [0, 1, 4, 7] else '-'):
            raise ValueError('Original camera margin cancellation changed')
        constants.append(integer(term[1]))
    bounds = constants[:4]
    if constants != [bounds[0], bounds[1], bounds[2], bounds[3], bounds[0], bounds[3], bounds[2], bounds[1]]:
        raise ValueError('Original camera bound corners changed')
    result = {'schema': 1, 'unitTypes': unit_types, 'rect': {'source': 'bj_mapInitialPlayableArea', 'boundsFixed256': [value * 256 for value in bounds], 'membershipProfile': 'center-inclusive-fixed256-native-region-boundary-pending'}, 'actions': [{'kind': 'hidden', 'value': True}, {'kind': 'pathing', 'value': False}, {'kind': 'invulnerable', 'value': True}, {'kind': 'timedLife', 'durationMs': duration_ms, 'buff': buff}], 'trigger': registration[1], 'registration': {'sourceFunction': 'main', 'condition': 'AF2', 'action': 'AG2', 'afterInitMapRects': True, 'initialUnitsAreNotRetroactivelyEntered': True}, 'source': {'functions': {name: {'sha256': hashlib.sha256(body.encode('latin1')).hexdigest(), 'source': r'scripts\war3map.j'} for name, body in bodies.items()}, 'libraryFunctions': {name: {'sha256': hashlib.sha256(body.encode('latin1')).hexdigest(), 'source': library_path} for name, body in library_functions.items()}, 'cameraArguments': camera, 'boundsWorld': bounds}, 'simulationProfile': {'creation': 'post-registration-common-unit-creation-applies-actions-before-caller-post-create-native-calls', 'movement': 'center-inclusive-fixed256-membership-crossings-dispatched-on-rule-frame-or-explicit-transport', 'timedLife': 'source-call-order-last-native-call-deadline-with-no-minimum-or-maximum-merge', 'killer': 'null-timed-life-no-invented-owner-kill-credit', 'privateTriggerCarriersUnified': False}, 'nativeRuntimeObserved': False}
    combat._global_entry_data = deepcopy(result)
    return result


def attach_global_entry_profiles(data, profile):
    def visit(value):
        if isinstance(value, dict):
            for child in tuple(value.values()):
                visit(child)
            if value.get('id') in profile['unitTypes'] and 'nativeAbilityIds' in value and 'hp' in value:
                value['globalEntryProfile'] = deepcopy(profile)
        elif isinstance(value, list):
            for child in value:
                visit(child)
    visit(data)
    data['globalEntry'] = deepcopy(profile)
    return data
