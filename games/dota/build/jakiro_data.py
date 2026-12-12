from decimal import Decimal, ROUND_HALF_UP
import hashlib
import re
import struct

from combat_data import sound_events
from economy_data import clean, integer, rawcode
from extract import model_dependencies, slk, string_sections


def require_match(body, pattern):
    found = re.search(pattern, body)
    if found is None:
        raise ValueError('Jakiro original source changed: ' + pattern)
    return found


def rounded_integer(value, scale=1):
    return int((Decimal(str(value)) * scale).to_integral_value(rounding=ROUND_HALF_UP))


def original_effect(combat, path, attachment='origin'):
    model = combat.resource(path.replace('\\\\', '\\'))
    body = combat.read(model)
    cursor = 4
    sequences = {}
    while cursor < len(body):
        kind, size = struct.unpack_from('<4sI', body, cursor)
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Jakiro original sequence record is malformed')
            for offset in range(cursor + 8, cursor + 8 + size, 132):
                name = body[offset:offset + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', body, offset + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        cursor += 8 + size
    if not sequences:
        raise ValueError('Jakiro original effect has no sequence')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'nativeSequences': sequences, 'modelDurationMs': sequences[sequence]['durationMs'], 'soundEvents': sorted(sound_events(body)), 'nativeLifetimeObserved': False}


def original_buff(combat, ident):
    fields = {key.lower(): value for key, value in combat.ability_func[ident].items()}
    result = {'id': ident, 'nativeFields': combat.ability_func[ident]}
    if fields.get('buffart'):
        result['icon'] = combat.resource(fields['buffart'])
    if fields.get('targetart'):
        result.update(original_effect(combat, fields['targetart'], fields.get('targetattach') or 'origin'))
    return result


def projectile_data(combat, ident):
    fields = {key.lower(): value for key, value in combat.ability_func[ident].items()}
    return {**original_effect(combat, fields['missileart']), 'speed': integer(fields['missilespeed']), 'homing': fields.get('missilehoming') == '1', 'arcBasisPoints': integer(fields.get('missilearc', 0), 10000), 'nativeFunctions': combat.ability_func[ident]}


def resource_closure(combat, roots):
    pending = sorted(set(roots))
    models = {}
    while pending:
        model = pending.pop()
        if model in models:
            continue
        body = combat.read(model)
        dependencies = [combat.resource(path) for path in model_dependencies(body)]
        models[model] = {'sha256': hashlib.sha256(body).hexdigest(), 'dependencies': dependencies, 'soundEvents': sorted(sound_events(body))}
        pending.extend(path for path in dependencies if path and path.endswith('.mdx') and path not in models)
    lookup_path = r'UI\SoundInfo\AnimLookups.slk'
    sounds_path = r'UI\SoundInfo\AnimSounds.slk'
    lookups = slk(combat.read(lookup_path))
    definitions = slk(combat.read(sounds_path))
    sounds = {}
    for model, entry in sorted(models.items()):
        for event in entry['soundEvents']:
            lookup = lookups.get(event)
            definition = definitions.get(lookup.get('SoundLabel')) if lookup else None
            paths = []
            missing = []
            if definition:
                declared = [definition['DirectoryBase'].rstrip('\\') + '\\' + name for name in definition['FileNames'].split(',') if name and name != '_']
                paths = [combat.resource(path) for path in declared if combat.store.contains(path)]
                missing = [path for path in declared if not combat.store.contains(path)]
                for path in paths:
                    combat.read(path)
            sounds.setdefault(event, {'models': [], 'lookup': lookup, 'nativeFields': definition, 'paths': paths, 'missingFiles': missing, 'source': [lookup_path, sounds_path], 'nativeRuntimeObserved': False})['models'].append(model)
    return {'models': models, 'missingFiles': []}, sounds


def label_sound(combat, label):
    for source in [r'UI\SoundInfo\AbilitySounds.slk', r'UI\SoundInfo\UnitAckSounds.slk', r'UI\SoundInfo\AnimSounds.slk']:
        table = slk(combat.read(source))
        fields = next((row for key, row in table.items() if key.lower() == label.lower()), None)
        if fields is None:
            continue
        paths = [combat.resource(fields['DirectoryBase'].rstrip('\\') + '\\' + name) for name in fields['FileNames'].split(',') if name and name != '_']
        for path in paths:
            combat.read(path)
        return {'paths': paths, 'source': {'label': label, 'source': source, 'nativeFields': fields, 'looping': 'LOOPING' in fields['Flags'].split(','), 'is3d': 'WANT3D' in fields['Flags'].split(',')}}
    raise ValueError('Jakiro original sound label missing: ' + label)


def build_jakiro(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['VF3', 'VE3', 'VD3', 'VC3', 'VG3', 'WL1', 'V43', 'ZT3', 'ZU3', 'ZN3', 'ZM3', 'ZL3', 'ZJ3', 'ZS3', 'ZX3', 'ZY3', 'ZW3', 'ZV3', 'ZZ3', 'ZH3', 'ZG3', 'ZF3', 'ZE3', 'ZB3', 'Z93', 'ZD3', 'WS1', 'DD1', 'DB1', 'CA1', 'CZ1', 'C41', 'CI1', 'IC1', 'P6I', 'EF1', 'ED1', 'EH1', 'P25', 'IA1', 'Q1I', 'main']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['E00P']['heroAbilList'].split(',')
    if raw_skills != ['A0O7', 'A0O6', 'A2VO', 'A0O5', 'Aamk']:
        raise ValueError('Jakiro original learning order changed')
    skills = raw_skills[:4]
    abilities = {ident: combat.ability(ident) for ident in [*skills, 'A2UM', 'A1B1']}
    for ident, ability in abilities.items():
        ability.update({'target': 'unit' if ident in ['A2VO', 'A2UM'] else 'point', 'nativeFunctions': combat.ability_func[ident], 'animation': combat.ability_func[ident].get('Animnames', 'spell'), 'targetTypes': [value for value in ability['nativeFields'].get('targs1', '').split(',') if value and value != '_'], 'nativeRuntimeObserved': False})
    hero = combat.unit('E00P')
    appearance = original_effect(combat, hero['model'])
    portrait = combat.resource(hero['model'][:-4] + '_portrait.mdx')
    proxy = combat.unit('e00E')
    excluded = rawcode(require_match(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    ancients = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    damage_profile = {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}
    dual = abilities['A0O7']
    if 'GetSpellTargetUnit()==null' not in bodies['VF3'] or 'GetUnitLoc(GetSpellTargetUnit())' not in bodies['VF3']:
        raise ValueError('Jakiro Dual Breath unit and point aim changed')
    dual['target'] = 'unit-or-point'
    require_match(bodies['VF3'], r'IssuePointOrder\(I01,"breathoffire",GetLocationX\(l\),GetLocationY\(l\)\)')
    require_match(bodies['VD3'], r'IssuePointOrder\(I01,"breathoffrost",QJI,QKI\)')
    slow_id = rawcode(require_match(bodies['VC3'], r'IA1\(I01,(\d+)\)')[1])
    slow_fields = combat.tables['AbilityData'][slow_id]
    frost_fields = combat.tables['AbilityData']['A0OB']
    fire_fields = combat.tables['AbilityData']['A0OC']
    for rank in dual['levels']:
        suffix = str(rank['rank'])
        rank.update({'moveSlowBasisPoints': integer(slow_fields['DataA' + suffix], 10000), 'attackSlowBasisPoints': integer(slow_fields['DataB' + suffix], 10000), 'slowDurationMs': integer(slow_fields['HeroDur' + suffix], 1000), 'damagePerSecondHundredths': integer(fire_fields['DataE' + suffix], 100), 'burnDurationMs': integer(fire_fields['HeroDur' + suffix], 1000)})
    triangle_values = [integer(require_match(bodies['V43'], r'local real ' + field + r'=(\d+)')[1]) for field in ['V83', 'V93', 'VA3']]
    length, start_radius, end_radius = triangle_values
    delta = end_radius - start_radius
    rear_apex = start_radius * length // delta
    far_distance = length + end_radius
    half_width = Decimal(delta) * (far_distance + rear_apex) / Decimal(length * length - delta * delta).sqrt()
    frost = {'ability': 'A0OB', 'nativeFields': frost_fields, 'distance': integer(frost_fields['DataC1']), 'initialRadius': integer(frost_fields['Area1']), 'finalRadius': integer(frost_fields['DataD1']), **projectile_data(combat, 'A0OB')}
    fire = {'ability': 'A0OC', 'nativeFields': fire_fields, 'distance': integer(fire_fields['DataC1']), 'initialRadius': integer(fire_fields['Area1']), 'finalRadius': integer(fire_fields['DataD1']), 'delayUs': integer(require_match(bodies['VE3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'sourceOffset': integer(require_match(bodies['VF3'], r'\),SUI,l,x\+(\d+)\*Cos')[1]), 'burnBuff': original_buff(combat, fire_fields['BuffID1']), **projectile_data(combat, 'A0OC')}
    frost['issuedOrder'] = require_match(bodies['VF3'], r'IssuePointOrder\(I01,"([^"]+)"')[1]
    fire['issuedOrder'] = require_match(bodies['VD3'], r'IssuePointOrder\(I01,"([^"]+)"')[1]
    dual_checks = ['Native AUcs/A0OB/A0OC omitted DataA defaults and no invented modern initial damage', 'Native Aslo admission/immunity/organic/ward rules versus independent source ZU3 strict triangle without alive or organic filters', 'Native V43 f32 trigonometry, strict triangle fixed256 edge quantization and GroupEnumUnitsInRange center/order', 'Native ANbf/ACbf swept geometry, first impact, cap, native five-second burn tick phase, refresh/purge and immunity transitions', 'Original frost/fire breathoffire versus breathoffrost native order binding, Birth/Death sequence, captured50offset300ms delay, removed/dead caster and native audio event lifetime']
    dual.update({'slow': {'ability': slow_id, 'nativeFields': slow_fields, 'nativeFunctions': combat.ability_func[slow_id], 'buff': original_buff(combat, slow_fields['BuffID1']), 'casterEffect': original_effect(combat, combat.ability_func[slow_id]['Casterart'])}, 'triangle': {'length': length, 'initialRadius': start_radius, 'finalRadius': end_radius, 'rearApex': rear_apex, 'farDistance': far_distance, 'farHalfWidthFixed': rounded_integer(half_width, 256), 'searchRadius': integer(require_match(bodies['VF3'], r'GroupEnumUnitsInRange\(g,x,y,(\d+),')[1]), 'strictEdges': True}, 'frost': frost, 'fire': fire, 'nativeDamageFieldsPresent': {ident: ['DataA' + str(rank) in combat.tables['AbilityData'][ident] for rank in range(1, 5)] for ident in ['A0O7', 'A0OB', 'A0OC']}, 'simulationProfile': {'timers': 'integer-us300000delay-and50ms-native-wave-profile', 'triangle': 'fixed256-rounded-source-vertices-BigInt-cross-signs-strict-edges', 'nativeOmittedDamage': 'zero-profile-pending-native-own-row-default-verification', 'burn': 'five-one-second-ticks-first-at-hit-plus-one-second-refresh-replaces-native-profile-pending-observation', 'nativeObserved': False}, 'pendingNativeChecks': dual_checks, 'scriptFunctions': names[:9]})
    ice = abilities['A0O6']
    period_us = integer(require_match(bodies['ZN3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000)
    activation = integer(require_match(bodies['ZM3'], r'if NPI==(\d+) then')[1])
    tier_pairs = [(rounded_integer(value, 1000000), integer(rank)) for value, rank in re.findall(r'if DC1>=([\d.]+) then\nreturn (\d+)', bodies['DB1'])]
    if len(tier_pairs) != 24 or 'call TriggerEvaluate(t)' not in bodies['ZN3'] or 'call TriggerEvaluate(t)' not in bodies['ZM3']:
        raise ValueError('Jakiro Ice Path original timer/stun tiers changed')
    stun_row = combat.tables['AbilityData']['A0X6']
    tiers = [{'minimumUs': threshold, 'nativeRank': rank, 'stunMs': rounded_integer(stun_row.get('HeroDur' + str(rank), stun_row.get('Dur' + str(rank), 0)), 1000), 'unitStunMs': rounded_integer(stun_row.get('Dur' + str(rank), stun_row.get('HeroDur' + str(rank), 0)), 1000)} for threshold, rank in sorted(tier_pairs)]
    for rank in ice['levels']:
        rank.update({'damageHundredths': integer(require_match(bodies['ZJ3'], r'P6I\(P7I,P8I,1,(\d+)\)')[1], 100), 'pathDurationUs': 600000 + 400000 * rank['rank'], 'outerCleanupEvaluation': (1000000 + 400000 * rank['rank']) // period_us})
    splat_path = r'Splats\UberSplatData.slk'
    splat = slk(combat.read(splat_path))['IPTH']
    ice_checks = ['Original 50ms timer phase and same-tick ordering following explicit evaluation at count zero', 'Native ZL3 equality count with binary32 20*(0.6+0.4*rank), live rank mutation after endpoint and outer >= cleanup', 'Native DD1 victim-owned AHtb organic/ward/immunity/spellblock admission and DB1 f32 equal thresholds', 'Native CA1 center175 inclusivity, source group order, removed-caster handle behavior and once-only group membership', 'Original IPTH ubersplat texture/native blend/clock/color defaults and shared ubersplat rendering consumer', 'Original IcePath/FreezingBreath model/particle/audio lifetime and shared original framebuffer acceptance']
    ice.update({'periodUs': period_us, 'activationEvaluation': activation, 'activationDelayUs': activation * period_us, 'initialEvaluation': 0, 'visualCount': activation, 'centerCount': integer(require_match(bodies['ZL3'], r'exitwhen i>(\d+)')[1]) + 1, 'spacing': integer(require_match(bodies['ZL3'], r'x=x0\+(\d+)\*i')[1]), 'radius': sum(map(integer, require_match(bodies['ZL3'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+),').groups())), 'usesLiveRank': True, 'innerStopComparison': 'equal', 'outerStopComparison': 'greater-or-equal', 'excludedMarker': excluded, 'allowedAncientTypes': ancients, 'damageProfile': damage_profile, 'effect': original_effect(combat, require_match(bodies['ZM3'], r'AddSpecialEffect\("([^"]+)"')[1]), 'hitEffect': original_effect(combat, require_match(bodies['ZJ3'], r'AddSpecialEffect\("([^"]+)"')[1]), 'nativeProjectile': projectile_data(combat, 'A0O6'), 'stun': {'ability': 'A0X6', 'nativeFields': stun_row, 'tiers': tiers, 'fallbackRank': 1, 'proxyOwnedByVictim': True, 'buff': original_buff(combat, 'BPSE')}, 'ubersplat': {'id': 'IPTH', 'texture': combat.resource(splat['Dir'] + '\\' + splat['file'] + '.blp'), 'scale': integer(splat['Scale']), 'birthUs': integer(splat['BirthTime'], 1000000), 'pauseUs': integer(splat['PauseTime'], 1000000), 'decayUs': integer(splat['Decay'], 1000000), 'blendMode': integer(splat['BlendMode']), 'nativeFields': splat, 'source': splat_path, 'renderAlways': True}, 'simulationProfile': {'timing': 'integer-us-explicit-evaluation-count0-event-preincrement-native-f32-equality-pending', 'damage': 'source-DD1-stun-before-P6I1-damage-native-admission-profile', 'geometry': 'eleven-fixed256-inclusive-center-circles-stable-id-order', 'nativeObserved': False}, 'pendingNativeChecks': ice_checks, 'scriptFunctions': ['ZN3', 'ZM3', 'ZL3', 'ZJ3', 'ZS3', 'CA1', 'DD1', 'DB1']})
    ice['evaluationCounterProfile'] = {
        'initial': 0, 'incrementBeforeCondition': True, 'incrementOnExplicitEvaluation': False,
        'staticVerified': True, 'observed': False, 'counterOffset': 88,
        'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c',
        'evidenceIds': [
            'ev_57e952a8f1792753ee6dcb2041ecb0cf5225e24e570443b959de51c49c93ed06',
            'ev_08522d8a30b7e3b2d3811e65b4bddeba894bcbececea569b2c335c6c017fff60',
            'ev_e785d193e19c6e93052d187df08abfe6fbaaa2aa4cb273dc3f9428589540816d',
            'ev_d3a8dcb33e6aedc3e129efc1eb6ed094dd4eb9577c73c6349bb5992e423f1ad9',
        ],
    }
    creation = require_match(bodies['ZM3'], r'CreateUbersplat\(x,y,"IPTH",(\d+),(\d+),(\d+),(\d+),(true|false),(true|false)\)')
    ice['ubersplat'].update({'createColor': [integer(creation[index]) for index in range(1, 5)], 'forcePaused': creation[5] == 'true', 'noBirthTime': creation[6] == 'true', 'finishCalled': any('FinishUbersplat(' in bodies[name] for name in ['ZN3', 'ZM3', 'ZL3'])})
    liquid = abilities['A2VO']
    real_liquid = abilities['A2UM']
    slow_ids = [rawcode(value) for value in re.findall(r'IA1\(P8I,(\d+)\)', bodies['ZF3'])]
    for rank, actual, slow_id in zip(liquid['levels'], real_liquid['levels'], slow_ids):
        rank.update({**actual, 'damagePerTickHundredths': (4 * rank['rank'] + 8) * 50, 'slowAbility': slow_id, 'attackSlowBasisPoints': -integer(combat.tables['AbilityData'][slow_id]['DataA1'], 10000)})
    liquid_checks = ['Native AEpa SPELL_EFFECT identity A2UM and pre-damage B0GX marker ordering versus shared attackAbility lifecycle', 'Native AEpa missing Cost/DataA/DataB/DataC default fields, primary attack/orb priority, structure/ancient admission and native damage marker timing', 'Native zero timer unpoisonarrows scheduling versus forced-off manual-only profile, cancel/miss/disjoint and attack release cooldown', 'Native EVENT_UNIT_DAMAGED watcher registration/leak lifetime, duplicate watchers, reentrant marker removal and live A2VO/A2UM rank', 'Native CZ1+C41 GroupAddGroup order and325radius center boundary including mechanical/immune/invisible collateral', 'Native negative AIas ability stacking/refresh, purge, earliest overlapping timer removes-all-four and player-availability semantics', 'Original chest BreathOfFireDamage/DoomDeath exact particle/audio lifetime and11th-evaluation5.5second cleanup']
    liquid.update({'castAbility': 'A2UM', 'levels': liquid['levels'], 'targetTypes': real_liquid['targetTypes'], 'order': real_liquid['order'], 'animation': real_liquid['animation'], 'icon': real_liquid['icon'], 'hotkey': real_liquid['hotkey'], 'actualNativeFields': real_liquid['nativeFields'], 'markerBuff': rawcode(require_match(bodies['ZH3'], r'GetUnitAbilityLevel\(GetTriggerUnit\(\),(\d+)\)')[1]), 'radius': sum(map(integer, require_match(bodies['ZG3'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+),').groups())), 'periodUs': integer(require_match(bodies['ZF3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'damageEvaluations': integer(require_match(bodies['ZE3'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]), 'cleanupEvaluation': 11, 'watchHasSourceExpiry': False, 'forceAutocastOff': True, 'specialCollateralTypes': [rawcode(value) for value in re.findall(r'GetUnitTypeId\(GetFilterUnit\(\)\)==(\d+)', bodies['C41'])], 'slowAbilities': {ident: {'nativeFields': combat.tables['AbilityData'][ident], 'nativeFunctions': combat.ability_func[ident]} for ident in slow_ids}, 'excludedMarker': excluded, 'allowedAncientTypes': ancients, 'projectile': projectile_data(combat, 'A2UM'), 'effect': original_effect(combat, require_match(bodies['ZF3'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"')[1], 'chest'), 'hitEffect': original_effect(combat, require_match(bodies['ZF3'], r'AddSpecialEffect\("([^"]+)"')[1]), 'damageProfile': damage_profile, 'simulationProfile': {'nativeMarker': 'onBeforeAttackDamage-required-for-ZH3-native-marker-before-real-damage-event', 'timers': 'independent-ten-half-second-P6I1-damage-eleventh-cleanup-removes-all-four-AIas', 'nativeObserved': False}, 'pendingNativeChecks': liquid_checks, 'scriptFunctions': ['ZX3', 'ZY3', 'ZW3', 'ZV3', 'ZZ3', 'ZH3', 'ZG3', 'ZF3', 'ZE3', 'CZ1', 'C41']})
    macro = abilities['A0O5']
    enhanced = abilities['A1B1']
    for part, ident in [(macro, 'A0OE'), (enhanced, 'A1B2')]:
        fields = combat.tables['AbilityData'][ident]
        levels = [{'rank': rank, 'damagePerTickHundredths': integer(fields['DataA' + str(rank)], 100), 'secondaryDamagePerTickHundredths': integer(fields['DataC' + str(rank)], 100)} for rank in range(1, 4)]
        part['flame'] = {'ability': ident, 'nativeFields': fields, 'nativeFunctions': combat.ability_func[ident], 'levels': levels, 'radius': integer(fields['Area1']), 'periodUs': integer(fields['DataB1'], 1000000), 'secondaryPeriodUs': integer(fields['DataD1'], 1000000), 'durationUs': integer(fields['Dur1'], 1000000), 'heroDurationUs': integer(fields['HeroDur1'], 1000000), 'maximumTreeDamageHundredths': integer(fields['DataF1'], 100), 'effect': original_effect(combat, combat.ability_func[ident]['Effectart']), 'embers': original_effect(combat, combat.ability_func['XHfs']['Effectart']), 'buff': original_buff(combat, 'B06V'), 'targetTypes': fields['targs1'].split(',')}
    book_id = rawcode(require_match(bodies['EF1'], r'EE1==' + str(int.from_bytes(b'E00P', 'big')) + r' then\nreturn (\d+)')[1])
    book = combat.tables['AbilityData'][book_id]
    replacement_id = book['DataA1']
    replacement = combat.tables['AbilityData'][replacement_id]
    if replacement['DataC1'] != 'A0O5,A1B1':
        raise ValueError('Jakiro original Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    item_ids = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                item_ids.append(ident)
    periods = re.findall(r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', bodies['ZB3'])
    macro_checks = ['Native AHfs absent Cast1..3 initial delay, primary/secondary clock and Dur/HeroDur semantics versus seven/fourteen-second profile', 'Native overlapping AHfs fields, CBuffFlameStrike/Aoe source/rank replacement and nonstack/latest-field simulation profile', 'Native A0OE/A1B2 tree99999 damage, debris and air/immunity/ethereal admission and native damage tuple', 'Native global CAI original-player proxy override with concurrent casts, death/removal and live A0O5 endpoint', 'Native shared e00E global-entry stealth/timeout/order/cast lifecycle and owner credit versus captured logical proxy profile', 'Original FlameStrike1/embers/B06V/RainOfFireLoop model/audio phases and Scepter replacement lifecycle']
    macro.update({'periodUs': integer(periods[0], 1000000), 'normalOrderCount': integer(require_match(bodies['Z93'], r'local integer ZA3=(\d+)')[1]), 'upgradedOrderCount': integer(require_match(bodies['Z93'], r'set ZA3=(\d+)')[1]), 'spacing': integer(require_match(bodies['Z93'], r'IV1=x\+(\d+)\*NPI')[1]), 'sharedProxyByOriginalOwner': True, 'scepter': {'ability': 'A1B1', 'levels': enhanced['levels'], 'flame': enhanced['flame'], 'periodUs': integer(periods[1], 1000000), 'bookAbility': book_id, 'upgradeAbility': replacement_id, 'bookFields': book, 'replacementFields': replacement, 'itemIds': sorted(set(item_ids)), 'heroItemAlias': require_match(bodies['ED1'], r'EE1==' + str(int.from_bytes(b'E00P', 'big')) + r' then\nreturn (\w+)')[1]}, 'simulationProfile': {'orders': 'captured-aim-origin-period-live-base-presence-limit-current-owner-shared-proxy', 'nativeFlame': 'first-half-second-then-fourteen-or-twentyeight-half-second-pulses-latest-overlapping-field-per-original-owner-pending-native', 'trees': 'original-radius-inclusive-native99999tree-damage-profile-killTree-interface', 'nativeObserved': False}, 'pendingNativeChecks': macro_checks, 'scriptFunctions': ['ZB3', 'Z93', 'ZD3', 'WS1', 'EF1', 'ED1', 'EH1', 'P25', 'main']})
    explicit_sounds = {'jakiroMacropyreLoop': label_sound(combat, combat.ability_func['XHfs']['Effectsoundlooped'])}
    explicit_sounds['jakiroMacropyreLoop']['source'].update({'loopRequestedBy': 'XHfs.Effectsoundlooped', 'nativeLoopFlagPresent': explicit_sounds['jakiroMacropyreLoop']['source']['looping'], 'looping': True})
    models = {path for path in combat.resources - before if path.endswith('.mdx')}
    models.update([hero['model'], portrait, proxy['model'], hero['projectile']])
    closure, model_sounds = resource_closure(combat, models)
    profile = combat.func['E00P']
    taverns = {unit['type'] for unit in combat.scene['units'] if 'E00P' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Jakiro original tavern changed')
    checks = dual_checks + ice_checks + liquid_checks + macro_checks
    return {'heroSpec': {'key': 'jakiro', 'id': 'E00P', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in profile['Buttonpos'].split(',')]}, 'abilities': abilities, 'summonedUnits': {'e00E': proxy}, 'appearance': {'properNames': [clean(value) for value in combat.strings['E00P']['Propernames'].split(',')], 'rawHeroAbilityOrder': raw_skills, 'definition': hero, 'nativeProfile': profile, 'nativeGraphics': combat.tables['UnitUI']['E00P'], 'nativeBalance': combat.tables['UnitBalance']['E00P'], 'sequences': appearance['nativeSequences'], 'portrait': portrait}, 'sourceObjects': {'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'abilityOverrides': {'member': 'war3map.w3a', 'sha256': hashlib.sha256(combat.read('war3map.w3a')).hexdigest()}}, 'sourceFunctions': {name: combat.functions[name] for name in names}, 'modelSoundDependencies': model_sounds, 'resourceClosure': closure, 'explicitSounds': explicit_sounds, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'releaseReady': False, 'pendingNativeChecks': checks}
