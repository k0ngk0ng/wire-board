import re
import struct

from economy_data import clean, integer, rawcode
from extract import slk, string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Vengeful Spirit original script changed: ' + pattern)
    return match


def original_effect(combat, path, attachment):
    model = combat.resource(path.replace('\\\\', '\\'))
    data = combat.read(model)
    offset = 4
    sequences = {}
    while offset < len(data):
        kind, size = struct.unpack_from('<4sI', data, offset)
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Vengeful Spirit original effect sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Vengeful Spirit original effect has no sequence')
    sequence = next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func[ident]
    result = {'id': ident}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], clean(row.get('Targetattach', 'origin'))))
    return result


def interface_error(combat, body):
    label = require_match(body, r'CreateSoundFromLabel\("([^"]+)",false,false,false,(\d+),(\d+)\)')
    raw = re.sub(r'\r\n?', '\n', combat.read(r'UI\SoundInfo\UISounds.slk').decode('latin1'))
    start = require_match(raw, r'(?m)^C;X1;Y\d+;K"' + label[1] + '"$').end()
    block = raw[start:].partition('\nC;X1;Y')[0]
    values = {integer(key): value for key, value in re.findall(r'(?m)^C;X(\d+);K"([^"]*)"$', block)}
    path = combat.resource(values[3] + values[2])
    combat.read(path)
    return {'paths': [path], 'source': {'function': 'PZI', 'label': label[1], 'source': r'UI\SoundInfo\UISounds.slk', 'looping': False, 'is3d': False, 'stopWhenOutOfRange': False, 'fadeInMs': integer(label[2]), 'fadeOutMs': integer(label[3]), 'ownerOnly': True}}


def build_vengeful_spirit(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['OQ4', 'OJ4', 'OK4', 'OL4', 'OM4', 'OY4', 'A04', 'A14', 'AI4', 'OU4', 'ZMO', 'ON4', 'OP4', 'OR4', 'OS4', 'OT4', 'B31', 'B41', 'JL1', 'JM1', 'JN1', 'JS1', 'WF1', 'PTI', 'PUI', 'UEI', 'P6I', 'PJI', 'PZI', 'UGI', 'UFI', 'UPI', 'URI', 'RJI', 'N1I', 'NNI', 'RKI', 'CI1', 'EF1', 'ED1', 'EH1', 'F9O', 'main', 'IA1', 'IC1', 'NTI', 'NSI', 'S0I', 'SCI', 'SBI', 'UMI']
    bodies = {name: combat.function(name) for name in names}
    skill_ids = ['A02A', 'A17O', 'ACac', 'A0IN']
    abilities = {ident: combat.ability(ident) for ident in skill_ids}
    for ident, ability in abilities.items():
        ability['targetTypes'] = [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_']
    shields = [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])]
    marker = rawcode(require_match(bodies['OJ4'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    ancient = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    missile = abilities['A02A']
    row = combat.tables['AbilityData']['A02A']
    visual = combat.ability_func['A02A']
    for level in missile['levels']:
        suffix = str(level['rank'])
        level.update({'damage': integer(row['DataA' + suffix]), 'stunMs': integer(row['HeroDur' + suffix], 1000)})
    caster_art = require_match(bodies['OQ4'], r'AddSpecialEffectTarget\("([^"]+)",GetTriggerUnit\(\),"([^"]+)"\)')
    missile.update({'target': 'unit', 'kind': 'active', 'projectileSpeed': integer(visual['Missilespeed']), 'projectile': combat.resource(visual['Missileart']), 'homing': visual['MissileHoming'] == '1', 'stunBuff': buff_data(combat, row['BuffID1']), 'casterEffect': original_effect(combat, caster_art[1], caster_art[2]), 'casterEffectEvent': 'EVENT_PLAYER_UNIT_SPELL_CAST', 'animation': visual['Animnames'], 'spellBlockBuffs': shields, 'nativeTimingObserved': False, 'scriptFunctions': ['OQ4', 'JL1']})
    wave = abilities['A17O']
    armor_id = rawcode(require_match(bodies['OL4'], r'call IA1\(I01,(\d+)\)')[1])
    armor_row = combat.tables['AbilityData'][armor_id]
    damage = require_match(bodies['OK4'], r'set F9I=SUI\*(\d+)\+(\d+)')
    for level in wave['levels']:
        level.update({'damage': integer(damage[1]) * level['rank'] + integer(damage[2]), 'armorHundredths': -integer(armor_row['DataB' + str(level['rank'])], 100)})
    effect_path = require_match(bodies['OY4'], r'AddSpecialEffect\("([^"]+)",x,y\)')[1]
    proxy_id = rawcode(require_match(bodies['OK4'], r'KillUnit\(CreateUnit\(GetOwningPlayer\(P7I\),(\d+),x,y,0\)\)')[1])
    proxy_balance = combat.tables['UnitBalance'][proxy_id]
    proxy_data = combat.tables['UnitData'][proxy_id]
    misc = string_sections(combat.read(r'Units\MiscData.txt'))['Misc']
    misc.update(combat.misc)
    camera = require_match(bodies['main'], r'SetCameraBounds\(([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_LEFT\),([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_BOTTOM\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_RIGHT\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_TOP\)')
    ethereal = [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(P8I,(\d+)\)', bodies['P6I'].partition('elseif P9I==7 then')[2].partition('elseif P9I==8')[0])]
    wave.update({'target': 'point', 'kind': 'active', 'periodMs': integer(require_match(bodies['OL4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'centers': integer(require_match(bodies['OK4'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]), 'stepDistance': integer(require_match(bodies['OK4'], r'set x=PTI\(x\+(\d+)\*Cos')[1]), 'damageRadius': integer(require_match(bodies['OK4'], r'GroupEnumUnitsInRange\(g,x,y,(\d+),Condition')[1]), 'armor': {'ability': armor_id, 'radius': integer(armor_row['Area1']), 'durationMs': integer(armor_row['HeroDur1'], 1000), 'buff': buff_data(combat, armor_row['BuffID1']), 'nativeFields': armor_row, 'nativeOrder': combat.ability_func[armor_id]['Order'], 'nativeAdmissionObserved': False}, 'effect': original_effect(combat, effect_path, 'origin'), 'etherealAbilities': ethereal, 'nativeDamageProfile': {'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_UNIVERSAL', 'attack': True, 'ranged': True}, 'etherealDamageProfile': {'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_MAGIC', 'attack': True, 'ranged': True}, 'excludedMarker': marker, 'allowedAncientTypes': ancient, 'visionProxy': {'id': proxy_id, 'hp': integer(proxy_balance['HP']), 'sight': {'day': integer(proxy_balance['sight']), 'night': integer(proxy_balance['nsight'])}, 'fly': proxy_data['movetp'] == 'fly', 'nativeAbilityIds': combat.tables['UnitAbilities'][proxy_id]['abilList'].split(','), 'unitTypes': [], 'nativeBalance': proxy_balance, 'nativeData': proxy_data}, 'vision': {'everyNthTick': integer(require_match(bodies['OK4'], r'ModuloInteger\(GetTriggerEvalCount\(t\),(\d+)\)==0')[1]), 'fogFlashMs': integer(misc['FogFlashTime'], 1000), 'nativeCorpseTimingObserved': False, 'source': r'Units\MiscData.txt'}, 'clip': {'margin': integer(require_match(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1]), 'simulationInitialPlayableArea': [integer(camera[index]) for index in range(1, 5)], 'sourceCameraBounds': [integer(camera[index]) for index in range(1, 5)], 'nativeInitialPlayableAreaObserved': False}, 'evaluationProfile': {'firstTimerCount': 1, 'counterIncrementBeforeCondition': True, 'nativeRuntimeObserved': False}, 'scriptFunctions': ['OJ4', 'OK4', 'OL4', 'OM4', 'OY4', 'JM1', 'P6I', 'PTI', 'PUI', 'UEI']})
    aura = abilities['ACac']
    aura_row = combat.tables['AbilityData']['ACac']
    containers = [rawcode(value) for value in re.findall(r'call IA1\(P8I,(\d+)\)', bodies['A04'])]
    negative = []
    for rank, container in enumerate(containers, 1):
        ident = combat.tables['AbilityData'][container]['DataA1']
        definition = combat.tables['AbilityData'][ident]
        negative.append({'rank': rank, 'containerAbility': container, 'ability': ident, 'damageBasisPoints': integer(definition['DataA1'], 10000), 'radius': integer(definition['Area1']), 'buff': definition['BuffID1'], 'nativeFields': definition})
    for level in aura['levels']:
        level['damageBasisPoints'] = integer(aura_row['DataA' + str(level['rank'])], 10000)
    aura.update({'target': 'passive', 'kind': 'passive', 'buff': buff_data(combat, aura_row['BuffID1']), 'ownerEffect': original_effect(combat, combat.ability_func['ACac']['Targetart'], combat.ability_func['ACac']['Targetattach']), 'affectsMelee': aura_row['DataB1'] == '1', 'affectsRanged': aura_row['DataC1'] == '1', 'illusionsBestowAuras': misc['IllusionsBestowAuras'] == '1', 'deathAura': {'containerAbilities': containers, 'levels': negative, 'pollMs': integer(require_match(bodies['A04'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'monitorPersistsAfterRemoval': 'S0I' not in bodies['OU4'], 'registersOnIllusions': False, 'heroKillerIncludesIllusions': True, 'ownerMarker': rawcode(require_match(bodies['ZMO'], r'GetUnitAbilityLevel\(u,(\d+)\)')[1])}, 'simulationProfile': {'refreshMs': 100, 'lingerMs': 0, 'targets': 'live-nonstructure-ground-or-air-friendly-units', 'sameBuffSelection': 'strongest-magnitude', 'nativeObserved': False}, 'scriptFunctions': ['A04', 'A14', 'AI4', 'OU4', 'ZMO', 'JS1']})
    swap = abilities['A0IN']
    upgraded_id = rawcode(require_match(bodies['OT4'], r'or GetSpellAbilityId\(\)==(\d+)')[1])
    upgraded = combat.ability(upgraded_id)
    hero_number = int.from_bytes(b'Hvwd', 'big')
    upgrade_id = rawcode(require_match(bodies['EF1'], r'EE1==' + str(hero_number) + r' then\nreturn (\d+)')[1])
    replacement = combat.tables['AbilityData'][combat.tables['AbilityData'][upgrade_id]['DataA1']]
    if replacement['DataC1'] != 'A0IN,' + upgraded_id:
        raise ValueError('Vengeful Spirit original Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
    lightning_call = require_match(bodies['OS4'], r'UGI\("([^"]+)",x1,y1,x2,y2,([\d.]+),([\d.]+),([\d.]+),([\d.]+),([\d.]+)\)')
    lightning_row = slk(combat.read(r'Splats\LightningData.slk'))[lightning_call[1]]
    lightning = {'type': lightning_call[1], 'texture': combat.resource(lightning_row['Dir'].rstrip('\\') + '\\' + lightning_row['file']), 'segmentLength': integer(lightning_row['AvgSegLen']), 'width': integer(lightning_row['Width']), 'noiseBasisPoints': integer(lightning_row['NoiseScale'], 10000), 'uvScaleBasisPoints': integer(lightning_row['TexCoordScale'], 10000), 'color': [integer(lightning_row[key]) for key in ['R', 'G', 'B', 'A']], 'durationMs': integer(lightning_row['Duration'], 1000), 'scriptColorBasisPoints': [integer(lightning_call[index], 10000) for index in range(2, 6)], 'scriptDurationMs': integer(lightning_call[6], 1000), 'nativeFields': lightning_row}
    regions = []
    for name in ['QB', 'IC', 'OC', 'AC']:
        rect = require_match(bodies['main'], r'set ' + name + r'=Rect\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\)')
        regions.append([integer(rect[index]) for index in range(1, 5)])
    effect_match = require_match(bodies['ON4'], r'AddSpecialEffectTarget\("([^"]+)",P7I,"([^"]+)"\)')
    error_id = rawcode(require_match(bodies['OR4'], r'GetObjectName\((\d+)\)')[1])
    target_flag = require_match(bodies['ON4'], r'SCI\(P8I,(\d+),([\d.]+)\)')
    swap.update({'target': 'unit', 'kind': 'active', 'scepter': {'ability': upgraded_id, 'upgradeAbility': upgrade_id, 'levels': upgraded['levels'], 'itemIds': sorted(set(items)), 'replacementFields': replacement, 'createsDeathIllusion': False}, 'spellBlockBuffs': shields, 'friendlyBypassesSpellBlock': True, 'zeroTimerMs': integer(require_match(bodies['OS4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000), 'simulationZeroTimerFrames': 1, 'treeSquareRadius': integer(require_match(bodies['OS4'], r'UPI\(x1,y1,(\d+)\)')[1]), 'treeTypes': [rawcode(value) for value in re.findall(r'GetDestructableTypeId\(d\)==(\d+)', bodies['RJI'])], 'targetFlag': {'key': integer(target_flag[1]), 'durationMs': integer(target_flag[2], 1000)}, 'pathingBypass': {'durationMs': integer(require_match(bodies['B41'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000), 'regions': regions}, 'lightning': lightning, 'effect': original_effect(combat, effect_match[1], effect_match[2]), 'castStartError': {'object': error_id, 'text': clean(combat.strings[error_id]['Name']), 'sound': 'vengeSwapError', 'ownerOnly': True}, 'nativeTransportObserved': False, 'simulationTransportProfile': {'capturedCoordinates': True, 'clearOrder': True, 'pathing': 'nearest-walkable', 'zeroTimerFrames': 1, 'nativeObserved': False}, 'scriptFunctions': ['ON4', 'OP4', 'OR4', 'OS4', 'OT4', 'B31', 'B41', 'PJI', 'PZI', 'UGI', 'UFI', 'UPI', 'URI', 'RJI', 'N1I', 'JN1', 'EF1', 'ED1', 'EH1', 'F9O', 'main']})
    text_call = require_match(bodies['PZI'], r'DisplayTimedTextToPlayer\(PVI,([-\d.]+),([-\d.]+),([\d.]+),"\|c([0-9a-fA-F]{8})"')
    color = text_call[4]
    swap['castStartError'].update({'lifetimeMs': integer(text_call[3], 1000), 'color': [int(color[index:index + 2], 16) for index in range(0, 8, 2)], 'nativePositionHundredths': [integer(text_call[index], 100) for index in [1, 2]], 'clearTextMessages': 'call ClearTextMessages()' in bodies['PZI']})
    explicit_sounds = {'vengeSwapError': interface_error(combat, bodies['PZI'])}
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Hvwd' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Vengeful Spirit original tavern changed')
    profile = combat.func['Hvwd']
    return {'heroSpec': {'key': 'vengefulSpirit', 'id': 'Hvwd', 'abilities': skill_ids, 'tavern': next(iter(taverns)), 'button': list(map(int, profile['Buttonpos'].split(',')))}, 'abilities': abilities, 'appearance': {'animationProperties': profile.get('animProps', '').split(), 'properNames': [clean(name) for name in combat.strings['Hvwd']['Propernames'].split(',')], 'nativeProfile': profile}, 'explicitSounds': explicit_sounds, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': ['Native AHtb impact/disjoint/immunity/visibility and cast-event ordering', 'Native ANht dummy order/cast-point/admission, armor debuff refresh and magical ethereal amplification', 'Native universal-versus-magical damage behavior through immunity, ethereal states and damage attribution', 'Native dead-proxy vision activation, corpse lifetime and FogFlashTime interpretation', 'Native bj_mapInitialPlayableArea initialization versus scripted camera bounds and 50-unit clipping', 'Native AOac base-damage rounding, target filters, illusion bestow, refresh/linger and signed BOac selection', 'Native persistent OU4 monitor ordering across repeated death/resurrection and killer ownership', 'Native SPELL_CAST blocked-terrain cancellation versus mana/cooldown/effect admission', 'Native zero-second timer dispatch, SetUnitPosition collision/order behavior and pathing bypass re-enable', 'Native destructable death/pathing/vision transitions and original lightning/effect/audio lifecycle']}
