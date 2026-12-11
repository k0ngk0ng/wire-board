import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import slk, string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Lion original script changed: ' + pattern)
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
                raise ValueError('Lion original effect sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Lion original effect has no sequence')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func.get(ident, {})
    result = {'id': ident, 'nativeFields': row}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], row.get('Targetattach', 'origin')))
    if row.get('Effectart'):
        result['effect'] = original_effect(combat, row['Effectart'])
    return result


def lightning_data(combat, ident):
    row = slk(combat.read(r'Splats\LightningData.slk'))[ident]
    return {'type': ident, 'texture': combat.resource(row['Dir'].rstrip('\\') + '\\' + row['file']), 'segmentLength': integer(row['AvgSegLen']), 'width': integer(row['Width']), 'noiseBasisPoints': integer(row['NoiseScale'], 10000), 'uvScaleBasisPoints': integer(row['TexCoordScale'], 10000), 'color': [integer(row[channel]) for channel in ['R', 'G', 'B', 'A']], 'durationMs': integer(row['Duration'], 1000), 'nativeFields': row}


def label_sound(combat, label, looping):
    row = slk(combat.read(r'UI\SoundInfo\AbilitySounds.slk'))[label]
    paths = [combat.resource(row['DirectoryBase'].rstrip('\\') + '\\' + filename) for filename in row['FileNames'].split(',')]
    for path in paths:
        combat.read(path)
    return {'paths': paths, 'source': {'label': label, 'source': r'UI\SoundInfo\AbilitySounds.slk', 'looping': looping, 'is3d': 'WANT3D' in row['Flags'].split(','), 'volume': integer(row['Volume']), 'nativeFields': row}}


def error_sound(combat, body):
    call = require_match(body, r'CreateSoundFromLabel\("([^"]+)",false,false,false,(\d+),(\d+)\)')
    raw = re.sub(r'\r\n?', '\n', combat.read(r'UI\SoundInfo\UISounds.slk').decode('latin1'))
    start = require_match(raw, r'(?m)^C;X1;Y\d+;K"' + call[1] + '"$').end()
    block = raw[start:].partition('\nC;X1;Y')[0]
    values = {integer(key): value for key, value in re.findall(r'(?m)^C;X(\d+);K"([^"]*)"$', block)}
    path = combat.resource(values[3] + values[2])
    combat.read(path)
    return {'paths': [path], 'source': {'function': 'PZI', 'label': call[1], 'source': r'UI\SoundInfo\UISounds.slk', 'looping': False, 'is3d': False, 'stopWhenOutOfRange': False, 'fadeInMs': integer(call[2]), 'fadeOutMs': integer(call[3]), 'ownerOnly': True}}


def build_lion(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['SS4', 'ST4', 'DS1', 'DW1', 'DV1', 'DG1', 'DE1', 'DD1', 'DB1', 'CA1', 'CI1', 'RKI', 'RNI', 'NNI', 'NKI', 'NYI', 'NXI', 'A21', 'QNI', 'TI1', 'SR4', 'T11', 'PJI', 'PZI', 'P6I', 'EF1', 'ED1', 'EH1', 'F9O', 'IA1', 'Q1I', 'main']
    bodies = {name: combat.function(name) for name in names}
    skills = ['A0X5', 'A0MN', 'A02N', 'A095']
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability['targetTypes'] = [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_']
        ability['nativeFunctions'] = combat.ability_func[ident]
        ability['nativeRuntimeObserved'] = False
    shields = [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])]
    damage_profile = {'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}
    impale = abilities['A0X5']
    damages = [integer(value) for value in re.findall(r'(?m)^set PAI=(\d+)$', bodies['SS4'])]
    stuns = [integer(value, 1000) for value in re.findall(r'(?m)^set DC1=([\d.]+)$', bodies['SS4'])]
    call = require_match(bodies['SS4'], r'DS1\(SFI,DT1,PAI,DC1,([\d.]+),x1,y1,x2,y2,(\d+),null,true,(\d+)\)')
    period_us = integer(require_match(bodies['DS1'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000)
    length = integer(require_match(bodies['SS4'], r'set x2=x1\+(\d+)\*Cos\(a\)')[1])
    round_unit = integer(require_match(combat.jass, r'(?m)^constant real NN=([\d.]+)$')[1])
    rounded_count = (length * 2 + round_unit) // (round_unit * 2)
    stun_id = rawcode(require_match(bodies['DD1'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    stun_row = combat.tables['AbilityData'][stun_id]
    thresholds = [(integer(threshold, 1000), integer(rank)) for threshold, rank in re.findall(r'if DC1>=([\d.]+) then\nreturn (\d+)', bodies['DB1'])]
    stun_levels = []
    for level, damage, duration in zip(impale['levels'], damages, stuns):
        native_rank = next(rank for threshold, rank in thresholds if duration >= threshold)
        native_ms = integer(stun_row['HeroDur' + str(native_rank)], 1000)
        if native_ms != duration:
            raise ValueError('Lion original Impale stun rank changed')
        level.update({'damage': damage, 'stunMs': duration})
        stun_levels.append({'rank': level['rank'], 'nativeRank': native_rank, 'durationMs': native_ms, 'nativeDamage': integer(stun_row.get('DataA' + str(native_rank), 0))})
    lift = require_match(bodies['DG1'], r'TriggerRegisterTimerEvent\(t,([\d.]+)/([\d.]+)\*DZ1,true\)')
    lift_period_us = integer(lift[1], 1000000) * integer(call[1], 1000000) // integer(lift[2], 1000000)
    impale_checks = ['Native ANcl unit-or-point admission, real-primary NNI pre-exclusion versus illusion and collateral behavior', 'Native JASS62.5ms wave event ordering, f32 direction/endpoint,150unit center/collision geometry and sampled rather than swept hits', 'Native DG1 PauseUnit versus stored orders/windup/channel/animation, overlapping pause calls, death and removed handles', 'Native DE120ms fly-height curve/default restoration, RNI exceptions, Amrf enablement and damage-after-unpause ordering', 'Native DD1 A0X6 friendly-owned zero-damage AHtb admission, immunity/organic targets, BPSE lifetime and landing bolt scheduling', 'Native ImpaleHitTarget/ImpaleMissTarget particle/audio lifetimes, ground placement and suspended-model height']
    impale.update({'target': 'unit-or-point', 'kind': 'active', 'length': length, 'radius': integer(call[2]), 'speed': integer(call[3]), 'periodUs': period_us, 'stepFixed': integer(call[3]) * period_us * 256 // 1000000, 'visualRoundUnit': round_unit, 'visualSpacing': length // rounded_count, 'firstSampleAtOrigin': False, 'preExcludeOnlyRealPrimary': 'DT1!=null and IsUnitIllusion(DT1)==false' in bodies['DS1'], 'spellBlockBuffs': shields, 'excludedMarker': rawcode(require_match(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]), 'excludedNativeIntegerKey': integer(require_match(bodies['DV1'], r'\(\((\d+)\)\)\)\)==1')[1]), 'allowedAncientTypes': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])], 'lift': {'durationMs': integer(call[1], 1000), 'periodUs': lift_period_us, 'landingEvaluation': integer(require_match(bodies['DE1'], r'if NPI<(\d+) then')[1]), 'heightBase': integer(require_match(bodies['DE1'], r'SetUnitFlyHeight\(SFI,(\d+)-y,0\)')[1]), 'apexEvaluation': integer(require_match(bodies['DE1'], r'local real y=\(NPI-(\d+)\)')[1]), 'noFlyUnitTypes': [rawcode(value) for value in re.findall(r'GetUnitTypeId\(u\)==(\d+)', bodies['RNI'])], 'flightEnabler': rawcode(require_match(bodies['DG1'], r'UnitAddAbility\(SFI,(\d+)\)')[1])}, 'stun': {'ability': stun_id, 'levels': stun_levels, 'buff': buff_data(combat, stun_row['BuffID1']), 'nativeFields': stun_row, 'proxy': combat.unit(rawcode(require_match(bodies['DD1'], r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+),')[1])), 'proxyOwnedByVictim': True, 'order': require_match(bodies['DD1'], r'IssueTargetOrder\(I01,"([^"]+)"')[1]}, 'trailEffect': original_effect(combat, require_match(bodies['DW1'], r'AddSpecialEffect\("([^"]+)"')[1]), 'hitEffect': original_effect(combat, require_match(bodies['DG1'], r'AddSpecialEffect\("([^"]+)"')[1]), 'nativeDamageProfile': damage_profile, 'simulationProfile': {'timers': 'integer-microsecond-deadlines-evaluated-on50ms-frames-logical-start-retained', 'geometry': 'sampled-front-fixed256-quantized-direction-and-exact700endpoint', 'pause': 'preserve-orders-windup-channel-while-unit-actions-stop-global-timers-continue', 'nativeObserved': False}, 'scriptFunctions': ['SS4', 'ST4', 'DS1', 'DW1', 'DV1', 'DG1', 'DE1', 'DD1', 'DB1', 'CA1', 'CI1', 'RKI', 'RNI', 'NNI', 'NKI', 'NYI', 'NXI', 'A21', 'QNI', 'TI1', 'P6I'], 'pendingNativeChecks': impale_checks})
    hex_spell = abilities['A0MN']
    row = combat.tables['AbilityData']['A0MN']
    forms = {}
    for kind, field in [('ground', 'DataB1'), ('air', 'DataC1'), ('amphibious', 'DataD1'), ('water', 'DataE1')]:
        forms[kind] = []
        for ident in row[field].split(','):
            form = combat.unit(ident)
            form['vertexColor'] = [integer(combat.tables['UnitUI'][ident].get(channel, 255)) for channel in ['red', 'green', 'blue']]
            forms[kind].append(form)
    for level in hex_spell['levels']:
        level['unitDurationMs'] = integer(row['Dur' + str(level['rank'])], 1000)
    hex_checks = ['Native AOhx critter-list selection by ground/air/amphibious/water target, RNG distribution and form movement speed/modifier stacking', 'Native Hex attack/spell/item/passive suppression, channel/windup interruption, illusion handling and maximum creep level99 admission', 'Native Voodoo spellblock/immunity, purge/death/refresh restoration and preservation of original life/mana/armor/identity', 'Native B00H/PolyMorphDoneGround transformation/reversion effect timing, original critter scale/color/shadow/height and animation']
    hex_spell.update({'target': 'unit', 'kind': 'active', 'maximumCreepLevel': integer(row['DataA1']), 'forms': forms, 'formMetadata': {ident: combat.tables['AbilityMetaData'][ident] for ident in ['Ply1', 'Ply2', 'Ply3', 'Ply4', 'Ply5']}, 'buff': buff_data(combat, row['BuffID1']), 'effect': original_effect(combat, combat.ability_func['A0MN']['Specialart']), 'spellBlockBuffs': shields, 'simulationProfile': {'transform': 'source-movement-category-critter-form-with-original-target-identity-retained', 'nativeObserved': False}, 'scriptFunctions': [], 'pendingNativeChecks': hex_checks})
    drain = abilities['A02N']
    row = combat.tables['AbilityData']['A02N']
    period = integer(row['DataC1'], 1000)
    for level in drain['levels']:
        suffix = str(level['rank'])
        amount = integer(row['DataB' + suffix], 100)
        level.update({'manaPerTickHundredths': amount, 'manaPerSecondHundredths': amount * 1000 // integer(row['DataC' + suffix], 1000), 'nativeTransferHundredths': integer(row['DataE' + suffix], 100)})
    buffs = {ident: buff_data(combat, ident) for ident in row['BuffID1'].split(',')}
    lightnings = {ident: lightning_data(combat, ident) for ident in combat.ability_func['A02N']['LightningEffect'].split(',')}
    drain_checks = ['Native AHdr first/final tick versus5second ENDCAST, DataB/DataE amount units and100ms event phase', 'Native mana transfer partial target/full caster behavior, DataH1=1 bonus-mana cap and DataI1=3 bonus decay/overflow semantics', 'Native1200break radius collision geometry, visibility/terrain/range/immunity/death/illusion/empty-mana admission and channel termination', 'Native SiphonManaLoop position/attenuation/stop lifecycle, mana-only chest models/buff selection and DRAM lightning endpoints']
    drain.update({'target': 'unit', 'kind': 'active', 'periodMs': period, 'breakRange': integer(row['Area1']), 'nativeBonusManaFactorBasisPoints': integer(row['DataH1'], 10000), 'nativeBonusManaDecayHundredths': integer(row['DataI1'], 100), 'nativeBuffs': buffs, 'casterBuff': buffs['Bdcm'], 'targetBuff': buffs['Bdtm'], 'manaBuff': buffs['Bdbm'], 'lightnings': lightnings, 'lightning': lightnings['DRAM'], 'spellBlockBuffs': shields, 'soundKey': 'lionManaDrain', 'simulationProfile': {'timing': 'first100ms-tick-channel-end-before-kit-timer49-ticks-for-five-second-channel', 'mana': 'integer-hundredths-partial-target-transfer-to-normal-max-mana', 'nativeObserved': False}, 'scriptFunctions': [], 'pendingNativeChecks': drain_checks})
    finger = abilities['A095']
    row = combat.tables['AbilityData']['A095']
    for level in finger['levels']:
        suffix = str(level['rank'])
        level.update({'damage': integer(row['DataA' + suffix]), 'maximumTargets': integer(row['DataB' + suffix]), 'damageReductionBasisPoints': integer(row.get('DataC' + suffix, 0), 10000)})
    upgraded_id = rawcode(re.findall(r'GetSpellAbilityId\(\)==(\d+)', bodies['SR4'])[1])
    upgraded = combat.ability(upgraded_id)
    row = combat.tables['AbilityData'][upgraded_id]
    for level in upgraded['levels']:
        suffix = str(level['rank'])
        level.update({'damage': integer(row['DataA' + suffix]), 'maximumTargets': integer(row['DataB' + suffix]), 'damageReductionBasisPoints': integer(row.get('DataC' + suffix, 0), 10000)})
    hero_number = str(int.from_bytes(b'UC18', 'big'))
    upgrade_id = rawcode(require_match(bodies['EF1'], r'EE1==' + hero_number + r' then\nreturn (\d+)')[1])
    replacement = combat.tables['AbilityData'][combat.tables['AbilityData'][upgrade_id]['DataA1']]
    if replacement['DataC1'] != 'A095,' + upgraded_id:
        raise ValueError('Lion original Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
    error_id = rawcode(require_match(bodies['SR4'], r'GetObjectName\((\d+)\)')[1])
    text = require_match(bodies['PZI'], r'DisplayTimedTextToPlayer\(PVI,([-\d.]+),([-\d.]+),([-\d.]+),"([^"]+)"\+N7I\+"([^"]+)"\)')
    finger_checks = ['Native AOcl first hit/effect timing, one-target normal versus sixteen-total Scepter chain,200area candidate scope/order and default-zero reduction', 'Native AOcl primary spellblock versus collateral admission, repeat exclusion, organic/air/ground/immunity/ancient targets and native selection geometry', 'Native SR4 SPELL_CAST stop before resources for both Finger abilities, owner-only InterfaceError text/audio and spell-endcast ordering', 'Native A0TR/A0TQ ANeg Scepter acquisition/loss/rank replacement versus native mana/cooldown and original AFOD/DemonBoltImpact lifetimes']
    finger.update({'target': 'unit', 'kind': 'active', 'animation': combat.ability_func['A095']['Animnames'], 'scepter': {'ability': upgraded_id, 'upgradeAbility': upgrade_id, 'levels': upgraded['levels'], 'itemIds': sorted(set(items)), 'nativeFields': upgraded['nativeFields'], 'replacementFields': replacement, 'heroItemAlias': require_match(bodies['ED1'], r'EE1==' + hero_number + r' then\nreturn (\w+)')[1]}, 'effect': original_effect(combat, combat.ability_func['A095']['Targetart']), 'lightning': lightning_data(combat, combat.ability_func['A095']['LightningEffect']), 'spellBlockBuffs': shields, 'castStartError': {'object': error_id, 'text': clean(combat.strings[error_id]['Name']), 'normalAbilityOnly': False, 'ownerOnly': True, 'sound': 'lionMagicImmune', 'nativeText': {'xBasisPoints': integer(text[1], 10000), 'yBasisPoints': integer(text[2], 10000), 'durationMs': integer(text[3], 1000), 'prefix': text[4], 'suffix': text[5], 'clearExisting': 'ClearTextMessages' in bodies['PZI']}}, 'simulationProfile': {'chain': 'immediate-native-limit-no-repeat-nearest-current-center-fixed256-profile', 'nativeObserved': False}, 'scriptFunctions': ['SR4', 'T11', 'PJI', 'PZI', 'RKI', 'EF1', 'ED1', 'EH1', 'F9O', 'main'], 'pendingNativeChecks': finger_checks})
    ability_bytes = combat.read('war3map.w3a')
    source_objects = {'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'abilityOverrides': {'member': 'war3map.w3a', 'bytes': len(ability_bytes), 'sha256': hashlib.sha256(ability_bytes).hexdigest()}, 'unitTables': ['Units\\UnitBalance.slk', 'Units\\UnitWeapons.slk', 'Units\\UnitData.slk', 'Units\\UnitUI.slk', 'Units\\UnitAbilities.slk']}
    taverns = {unit['type'] for unit in combat.scene['units'] if 'UC18' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Lion original tavern changed')
    profile = combat.func['UC18']
    graphics = combat.tables['UnitUI']['UC18']
    explicit_sounds = {'lionManaDrain': label_sound(combat, combat.ability_func['A02N']['Effectsoundlooped'], True), 'lionMagicImmune': error_sound(combat, bodies['PZI'])}
    return {'heroSpec': {'key': 'lion', 'id': 'UC18', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': list(map(int, profile['Buttonpos'].split(',')))}, 'abilities': abilities, 'appearance': {'animationProperties': profile.get('animProps', '').split(), 'properNames': [clean(value) for value in combat.strings['UC18']['Propernames'].split(',')], 'vertexColor': [integer(graphics[channel]) for channel in ['red', 'green', 'blue']], 'nativeProfile': profile, 'nativeGraphics': graphics}, 'sourceObjects': source_objects, 'explicitSounds': explicit_sounds, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': impale_checks + hex_checks + drain_checks + finger_checks}
