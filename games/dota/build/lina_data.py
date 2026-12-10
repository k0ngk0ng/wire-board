import re
import struct

from economy_data import clean, integer, rawcode
from extract import slk, string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Lina original script changed: ' + pattern)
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
                raise ValueError('Lina original effect sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Lina original effect has no sequence')
    sequence = 'birth' if 'birth' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func[ident]
    result = {'id': ident, 'attachments': [clean(row.get('Targetattach', 'origin'))]}
    for index in range(1, integer(row.get('Targetattachcount', 1))):
        result['attachments'].append(clean(row['Targetattach' + str(index)]))
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], result['attachments'][0]))
    return result


def error_sound(combat, body):
    call = require_match(body, r'CreateSoundFromLabel\("([^"]+)",false,false,false,(\d+),(\d+)\)')
    raw = re.sub(r'\r\n?', '\n', combat.read(r'UI\SoundInfo\UISounds.slk').decode('latin1'))
    start = require_match(raw, r'(?m)^C;X1;Y\d+;K"' + call[1] + '"$').end()
    block = raw[start:].partition('\nC;X1;Y')[0]
    values = {integer(key): value for key, value in re.findall(r'(?m)^C;X(\d+);K"([^"]*)"$', block)}
    path = combat.resource(values[3] + values[2])
    combat.read(path)
    return {'paths': [path], 'source': {'function': 'PZI', 'label': call[1], 'source': r'UI\SoundInfo\UISounds.slk', 'looping': False, 'is3d': False, 'stopWhenOutOfRange': False, 'fadeInMs': integer(call[2]), 'fadeOutMs': integer(call[3]), 'ownerOnly': True}}


def build_lina(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['X53', 'X83', 'XA3', 'XB3', 'XC3', 'XD3', 'XE3', 'XF3', 'TK1', 'TL1', 'WF1', 'P6I', 'NNI', 'RKI', 'PJI', 'PZI', 'EF1', 'ED1', 'EH1', 'F9O', 'main', 'IA1']
    bodies = {name: combat.function(name) for name in names}
    skills = ['A01F', 'A027', 'A18X', 'A01P']
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability['targetTypes'] = [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_']
    labels = dict(re.findall(r'(?m)^([A-Z0-9_]+)=([^\r\n]*)', combat.read(r'UI\WorldEditStrings.txt').decode('utf-8-sig')))
    dragon = abilities['A01F']
    row = combat.tables['AbilityData']['A01F']
    for level in dragon['levels']:
        level['damage'] = integer(row['DataA' + str(level['rank'])])
    fields = {}
    for ident in ['Osh1', 'Osh2', 'Osh3', 'Osh4']:
        metadata = combat.tables['AbilityMetaData'][ident]
        fields[ident] = {'metadata': metadata, 'label': labels[metadata['displayName']]}
    dragon.update({'target': 'point', 'kind': 'active', 'speed': integer(combat.ability_func['A01F']['Missilespeed']), 'distance': integer(row['DataC1']), 'initialRadius': integer(row['Area1']), 'finalRadius': integer(row['DataD1']), 'maximumDamage': integer(row['DataB1']), 'projectile': original_effect(combat, combat.ability_func['A01F']['Missileart']), 'animation': combat.ability_func['A01F']['Animnames'], 'fieldDefinitions': fields, 'simulationProfile': {'nativeObserved': False, 'stepMs': 50, 'shape': 'linearly-interpolated-radius-swept-front', 'originOffset': 0, 'maximumCenterDistance': integer(row['DataC1']), 'selection': 'ascending-unit-id-on-first-swept-intersection'}, 'scriptFunctions': ['XA3']})
    array = abilities['A027']
    row = combat.tables['AbilityData']['A027']
    for level in array['levels']:
        suffix = str(level['rank'])
        level.update({'damage': integer(row['DataA' + suffix]), 'stunMs': integer(row['HeroDur' + suffix], 1000)})
    ident = row['UnitID1']
    balance = combat.tables['UnitBalance'][ident]
    array.update({'target': 'point', 'kind': 'active', 'impactDelayMs': integer(row['DataC1'], 1000), 'summonDurationMs': integer(row['DataB1'], 1000), 'effect': original_effect(combat, combat.ability_func['A027']['Effectart']), 'stunBuff': buff_data(combat, row['BuffID1']), 'proxy': {'id': ident, 'hp': integer(balance['HP']), 'sight': {'day': integer(balance.get('sight', 0)), 'night': integer(balance.get('nsight', 0))}, 'nativeAbilityIds': combat.tables['UnitAbilities'][ident]['abilList'].split(','), 'unitTypes': [], 'fly': combat.tables['UnitData'][ident]['movetp'] == 'fly', 'nativeData': combat.tables['UnitData'][ident], 'nativeBalance': balance, 'nativeModel': combat.tables['UnitUI'][ident]['file']}, 'nativeTimingObserved': False, 'simulationProfile': {'impactFrom': 'accepted-spell-effect', 'effectFrom': 'impact-frame', 'effectLifetime': 'declared-birth-sequence', 'summonDeathFrom': 'impact-plus-native-duration', 'nativeObserved': False}, 'scriptFunctions': ['XA3']})
    soul = abilities['A18X']
    ranks = []
    blocks = re.findall(r'(?:if|elseif) SUI==(\d) then\n([\s\S]*?)(?=elseif SUI==\d then|endif\nreturn 0)', bodies['X53'])
    for rank, block in blocks:
        transitions = [{'buff': rawcode(buff), 'ability': rawcode(ability)} for buff, ability in re.findall(r'set X73=(\d+)\nset X63=(\d+)\nif GetUnitAbilityLevel\(SFI,X73\)>0 then', block)]
        default = rawcode(require_match(block, r'(?m)^return (\d+)$')[1])
        stage_ids = [default, transitions[0]['ability'], transitions[1]['ability']]
        stages = []
        for stack, stage_id in enumerate(stage_ids, 1):
            row = combat.tables['AbilityData'][stage_id]
            stages.append({'stack': stack, 'ability': stage_id, 'buff': buff_data(combat, row['BuffID1']), 'attackBasisPoints': integer(row['DataA1'], 10000), 'moveBasisPoints': integer(row['DataB1'], 10000), 'durationMs': integer(row['HeroDur1'], 1000), 'nativeFields': row})
        ranks.append({'rank': integer(rank), 'defaultAbility': default, 'transitions': transitions, 'stages': stages})
    if len(ranks) != 4 or any(len(rank['transitions']) != 3 for rank in ranks):
        raise ValueError('Lina original Fiery Soul transition graph changed')
    row = combat.tables['AbilityData']['A18X']
    soul.update({'target': 'passive', 'kind': 'passive', 'ranks': ranks, 'triggerAbilityIds': [rawcode(value) for value in re.findall(r'GetSpellAbilityId\(\)==(\d+)', bodies['XA3'])], 'registeredOnRealFirstLearnOnly': True, 'nativeEvasionBasisPoints': [integer(row.get('DataA' + str(rank), 0), 10000) for rank in range(1, 5)], 'nativeProxyType': rawcode(require_match(bodies['X83'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+),')[1]), 'simulationProfile': {'nativeBloodlustStackingObserved': False, 'nativeBuffApplicationObserved': False, 'grouping': 'different-native-buff-ids-additive', 'application': 'same-effect-frame', 'unmatchedRankMarkers': 'retained-to-own-expiration'}, 'scriptFunctions': ['X53', 'X83', 'XA3', 'XB3', 'XC3', 'TK1', 'WF1']})
    laguna = abilities['A01P']
    row = combat.tables['AbilityData']['A01P']
    for level in laguna['levels']:
        level['damage'] = integer(row['DataA' + str(level['rank'])])
    upgraded_id = rawcode(require_match(bodies['XE3'], r'GetSpellAbilityId\(\)==(\d+)')[1])
    upgraded = combat.ability(upgraded_id)
    damages = re.findall(r'set PAI=(\d+)', bodies['XD3'])
    for level in upgraded['levels']:
        level['damage'] = integer(damages[level['rank'] - 1])
    hero_number = int.from_bytes(b'H004', 'big')
    upgrade_id = rawcode(require_match(bodies['EF1'], r'EE1==' + str(hero_number) + r' then\nreturn (\d+)')[1])
    replacement = combat.tables['AbilityData'][combat.tables['AbilityData'][upgrade_id]['DataA1']]
    if replacement['DataC1'] != 'A01P,' + upgraded_id:
        raise ValueError('Lina original Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
    visual = combat.ability_func['A01P']
    lightning_id = visual['LightningEffect']
    lightning_row = slk(combat.read(r'Splats\LightningData.slk'))[lightning_id]
    lightning = {'type': lightning_id, 'texture': combat.resource(lightning_row['Dir'].rstrip('\\') + '\\' + lightning_row['file']), 'segmentLength': integer(lightning_row['AvgSegLen']), 'width': integer(lightning_row['Width']), 'noiseBasisPoints': integer(lightning_row['NoiseScale'], 10000), 'uvScaleBasisPoints': integer(lightning_row['TexCoordScale'], 10000), 'color': [integer(lightning_row[channel]) for channel in ['R', 'G', 'B', 'A']], 'durationMs': integer(lightning_row['Duration'], 1000), 'nativeFields': lightning_row}
    error_id = rawcode(require_match(bodies['XF3'], r'GetObjectName\((\d+)\)')[1])
    native_text = require_match(bodies['PZI'], r'DisplayTimedTextToPlayer\(PVI,([-\d.]+),([-\d.]+),([-\d.]+),"([^"]+)"\+N7I\+"([^"]+)"\)')
    text_parameters = {'xBasisPoints': integer(native_text[1], 10000), 'yBasisPoints': integer(native_text[2], 10000), 'durationMs': integer(native_text[3], 1000), 'prefix': native_text[4], 'suffix': native_text[5], 'clearExisting': 'ClearTextMessages' in bodies['PZI']}
    ethereal = [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(P8I,(\d+)\)', bodies['P6I'].partition('elseif P9I==7 then')[2].partition('elseif P9I==8')[0])]
    laguna.update({'target': 'unit', 'kind': 'active', 'scepter': {'ability': upgraded_id, 'upgradeAbility': upgrade_id, 'levels': upgraded['levels'], 'itemIds': sorted(set(items)), 'replacementFields': replacement, 'nativeDamage': integer(combat.tables['AbilityData'][upgraded_id].get('DataA1', 0)), 'scriptDamageImmediate': True, 'etherealAbilities': ethereal, 'nativeDamageProfile': {'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_UNIVERSAL', 'attack': True, 'ranged': True}, 'etherealDamageProfile': {'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_MAGIC', 'attack': True, 'ranged': True}}, 'animation': visual['Animnames'], 'projectile': combat.resource(visual['Missileart']), 'projectileSpeed': integer(visual['Missilespeed']), 'effect': original_effect(combat, visual['Targetart']), 'lightning': lightning, 'spellBlockBuffs': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])], 'castStartError': {'object': error_id, 'text': clean(combat.strings[error_id]['Name']), 'normalAbilityOnly': True, 'sound': 'linaMagicImmune', 'ownerOnly': True, 'nativeText': text_parameters}, 'simulationProfile': {'normalDamageTiming': 'distance-over-native-missile-speed', 'scepterDamageTiming': 'immediate-script-effect', 'nativeObserved': False}, 'scriptFunctions': ['XD3', 'XE3', 'XF3', 'TL1', 'P6I', 'PJI', 'PZI', 'EF1', 'ED1', 'EH1', 'F9O', 'main']})
    explicit_sounds = {'linaMagicImmune': error_sound(combat, bodies['PZI'])}
    taverns = {unit['type'] for unit in combat.scene['units'] if 'H004' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Lina original tavern changed')
    profile = combat.func['H004']
    return {'heroSpec': {'key': 'lina', 'id': 'H004', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': list(map(int, profile['Buttonpos'].split(',')))}, 'abilities': abilities, 'appearance': {'animationProperties': profile.get('animProps', '').split(), 'properNames': [clean(value) for value in combat.strings['H004']['Propernames'].split(',')], 'nativeProfile': profile}, 'explicitSounds': explicit_sounds, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': ['Native AOsh projectile origin, swept geometry, initial/final-area interpretation, collision, endpoint, damage cap/order and terrain behavior', 'Native ANin exact impact/effect timing, ground/organic/collision filters, invisible summon timed-life and death attribution', 'Native FlameStrike1 versus invisible infernal effect lifecycle independent of the two-second summon duration', 'Native Ablo cast/target admission and buff activation relative to accepted Lina spell effects', 'Native Ablo same-code different-buff stacking, learning-rank transitions, purge, immunity and illusion inheritance', 'Native normal AOcl first-hit/visual timing versus Scepter immediate P6I7 ordering', 'Native universal/magical ethereal damage amplification, immunity and source attribution', 'Native SPELL_CAST magic-immune cancel and owner-only InterfaceError lifecycle', 'Native CLPB/projectile/impact/dual-hand buff attachment and death-release rendering']}
