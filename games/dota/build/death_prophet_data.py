import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import slk, string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Death Prophet original source changed: ' + pattern)
    return match


def original_effect(combat, path, attachment='origin'):
    model = combat.resource(path)
    body = combat.read(model)
    cursor = 4
    sequences = {}
    while cursor < len(body):
        kind, size = struct.unpack_from('<4sI', body, cursor)
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Death Prophet original model sequence changed')
            for offset in range(cursor + 8, cursor + 8 + size, 132):
                name = body[offset:offset + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', body, offset + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin, 'nonLooping': struct.unpack_from('<I', body, offset + 92)[0]}
        cursor += size + 8
    if not sequences:
        raise ValueError('Death Prophet original model has no sequence')
    sequence = 'stand' if 'stand' in sequences else 'birth' if 'birth' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'nativeSequences': sequences, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeRuntimeObserved': False}


def native_ability(combat, ident):
    result = combat.ability(ident)
    functions = combat.ability_func[ident]
    result.update({'nativeFunctions': functions, 'nativeStrings': combat.ability_strings[ident], 'targetTypes': [value for value in result['nativeFields'].get('targs1', '').split(',') if value and value != '_'], 'animation': functions.get('Animnames', 'spell').replace(',', ' ')})
    return result


def native_buff(combat, ident):
    functions = combat.ability_func[ident]
    result = {'id': ident, 'nativeFunctions': functions, 'nativeStrings': combat.ability_strings[ident]}
    if functions.get('Buffart'):
        result['icon'] = combat.resource(functions['Buffart'])
    if functions.get('Targetart'):
        result['effect'] = original_effect(combat, functions['Targetart'], functions.get('Targetattach', 'origin'))
    return result


def original_sound(combat, label):
    member = r'UI\SoundInfo\AbilitySounds.slk'
    body = combat.read(member)
    row = slk(body)[label]
    paths = [combat.resource(row['DirectoryBase'].rstrip('\\') + '\\' + name) for name in row['FileNames'].split(',') if name and name != '_']
    for path in paths:
        combat.read(path)
    return {'paths': paths, 'source': {'label': label, 'source': member, 'sourceSha256': hashlib.sha256(body).hexdigest(), 'definition': row, 'volume': integer(row['Volume']), 'is3d': 'WANT3D' in row.get('Flags', ''), 'looping': True, 'stopWhenOutOfRange': True}}


def build_death_prophet(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['PA5', 'P95', 'P85', 'ZE1', 'EF1', 'P25', 'U81', 'U71']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['UC76']['heroAbilList'].split(',')
    skills = sorted((ident for ident in raw_skills if ident != 'Aamk'), key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    if skills != ['A02M', 'A0P6', 'A02C', 'A073']:
        raise ValueError('Death Prophet original native four-skill order changed')
    witch_row = combat.tables['AbilityData']['A02C']
    chains = {}
    for slot, field in [('0', 'DataE'), ('1', 'DataC'), ('3', 'DataD')]:
        chain = [skills[int(slot)]]
        for level in range(1, 5):
            source, target = witch_row[field + str(level)].split(',')
            if source != chain[-1]:
                raise ValueError('Death Prophet original ANeg replacement chain changed')
            chain.append(target)
        chains[slot] = chain
    identities = list(dict.fromkeys(skills + [ident for chain in chains.values() for ident in chain]))
    abilities = {ident: native_ability(combat, ident) for ident in identities}
    for ident in chains['0']:
        value = abilities[ident]
        row = value['nativeFields']
        for level in value['levels']:
            level.update(damageHundredths=integer(row['DataA' + str(level['rank'])], 100))
        functions = value['nativeFunctions']
        value.update({'kind': 'active', 'target': 'unit-or-point', 'startRadius': integer(row['Area1']), 'endRadius': integer(row['DataD1']), 'distance': integer(row['DataC1']), 'maximumDamageHundredths': integer(row['DataB1'], 100), 'projectile': {'model': combat.resource(functions['Missileart']), 'speed': integer(functions['Missilespeed']), 'visual': original_effect(combat, functions['Missileart'])}, 'impactEffect': original_effect(combat, functions['Specialart']), 'simulationProfile': {'nativeFamily': 'AUcs', 'nativeObserved': False, 'geometry': 'source-100ms-expanding-circular-queries-fixed256-final-endpoint-profile-native-collision-and-completion-service-pending', 'damage': 'native-Spells-Sonic-tuple-query-budget-divided-before-batch-actual-life-loss-settlement'}})
    silence_buff = native_buff(combat, 'BNsi')
    for ident in chains['0']:
        abilities[ident]['nativeController'] = {'periodUs': 100000, 'markerDurationUs': 120000, 'maximumTargetsPerQuery': 64, 'initialQuery': True, 'budgetSettlement': 'actual-life-delta', 'batchAllocation': 'minimum-data-a-or-current-budget-divided-by-query-count', 'marker': 'BUcs', 'evidenceIds': ['ev_5202a241ac76f976051ec5802de85cb7029a208c985a810419987248c06e1855', 'ev_80ab731d203072cd9bdbf2e1df18f6e1d324f81929b9e6ae4fe19b4a88a62f91', 'ev_305c42721d48e0057790974f7d47d376ad651bb2e8c771cf5db839d878b01eb5', 'ev_70940c115812f2126c6d2d0450861f7938f032357a0760c64ec93f4d7b1960a9'], 'nativeRuntimeObserved': False}
        abilities[ident]['nativeDamageProfile'] = {'origin': 'script', 'attackType': 'spells', 'damageType': 'DAMAGE_TYPE_SONIC'}
    for ident in chains['1']:
        value = abilities[ident]
        value.update({'kind': 'active', 'target': 'point', 'buff': silence_buff, 'effect': original_effect(combat, value['nativeFunctions']['Effectart']), 'admission': {'allowInvulnerable': 'invulnerable' in value['targetTypes'], 'allowMagicImmune': False, 'requirementLevel': integer(value['nativeFields']['reqLevel']), 'nativeRuntimeObserved': False}, 'simulationProfile': {'control': 'shared-buff-bound-silence-original-req1-organic-native-target-admission', 'nativeObserved': False}})
    witch = abilities['A02C']
    for level in witch['levels']:
        level['moveBasisPoints'] = integer(witch_row['DataA' + str(level['rank'])], 10000)
    witch.update({'kind': 'passive', 'target': 'passive', 'buff': native_buff(combat, witch_row['BuffID1']), 'nativeDefaults': {'damageBonusDataBPresent': ['DataB' + str(level) in witch_row for level in range(1, 5)], 'damageBonusFallbackResolved': False}, 'simulationProfile': {'movement': 'shared-native-positive-speed-modifier-before-items-slows-cap-no-private-postcap-multiplier', 'replacements': 'source-ANeg-chains-preserve-command-learned-rank-and-captured-native-cast-identity', 'nativeObserved': False}})
    ghost = combat.unit('u00G')
    ghost['nativeSequences'] = original_effect(combat, ghost['model'])['nativeSequences']
    ghost['nativeFields'] = {name: combat.tables[name]['u00G'] for name in ['UnitAbilities', 'UnitBalance', 'UnitWeapons', 'UnitData', 'UnitUI']}
    controller = {'maximumSpirits': 40, 'firstReleaseDelayUs': 0, 'maximumCasterDistanceMultiplier': 3, 'forcedReturnTimeoutUs': 7000000, 'targetWeightScale': 1024, 'targetSelection': 'highest-missing-life-fraction-then-nearest', 'casterAnimationProperty': 'alternate', 'casterAnimationToken': 11, 'healingDelivery': 'per-spirit-return-notification-then-clear-reserve', 'evidenceIds': ['ev_e778f42b11c216f61f254ed18ef06d97a1cbf2c7adf63393d7b4ec26a8208e59', 'ev_6bb633f064f23fb4c311c7a120e544a2746f36c8da1ac94fcfa652ce35a4b7c8', 'ev_e54f007208162324ba13b6787b5b7d41088fe29f05e98539f6769f36f385f3d2', 'ev_e00ed1d851f04744f49bc576d911919ab7ba01bde8f4ef49ddfe79173f65850a', 'ev_e816e4ff4132a4fd397adc32d91319324b123bce4363e336d1070e2402d5e591', 'ev_a15a1fd72b791836953354d9859714e2565b4996f18acbfa4bfce0ea80f7a98b'], 'nativeRuntimeObserved': False}
    for ident in chains['3']:
        controller['damageAccounting'] = 'post-damage-event-minimum-current-life-or-defense-settled-damage'
        value = abilities[ident]
        row = value['nativeFields']
        for level in value['levels']:
            suffix = str(level['rank'])
            level.update(spiritCount=integer(row['DataA' + suffix]), unitReleaseUs=integer(row['DataB' + suffix], 1000000), maximumPerTarget=integer(row['DataC' + suffix]), healingBasisPoints=integer(row['DataD' + suffix], 10000), damageReturnThresholdHundredths=integer(row['DataE' + suffix], 100), unitId=row['UnitID' + suffix])
        value.update({'kind': 'active', 'target': 'none', 'periodUs': integer(row['DataB1'], 1000000), 'maximumPerTarget': integer(row['DataC1']), 'healingBasisPoints': integer(row['DataD1'], 10000), 'damageReturnThresholdHundredths': integer(row['DataE1'], 100), 'spirit': ghost, 'nativeController': controller, 'nativeSoundKey': 'deathProphetExorcism', 'simulationProfile': {'nativeFamily': 'AUls-and-CAbilityLocust', 'nativeObserved': False, 'motion': 'real-u00G-random-radial-goals-fixed256-50ms-vector-profile-native-turning-and-arrival-service-pending', 'healing': 'per-ghost-quarter-reserve-overkill-clamped-after-synchronous-life-guards-physical-return-required'}})
    animation_caster = rawcode(require_match(bodies['PA5'], r'GetUnitTypeId\(GetTriggerUnit\(\)\)==(\d+)')[1])
    animation_abilities = [rawcode(value) for value in re.findall(r'GetSpellAbilityId\(\)==(\d+)', bodies['PA5'])]
    if animation_abilities != chains['3'] or animation_caster == 'UC76':
        raise ValueError('Death Prophet shared Rubick animation exception changed')
    if re.search(r'\b' + str(int.from_bytes(b'UC76', 'big')) + r'\b', bodies['EF1']):
        raise ValueError('Death Prophet original Scepter support changed')
    taverns = {unit['type'] for unit in combat.scene['units'] if 'UC76' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Death Prophet original tavern changed')
    hero = combat.unit('UC76')
    portrait = hero['model'][:-4] + '_portrait.mdx'
    if combat.store.contains(portrait):
        combat.resource(portrait)
    sound = original_sound(combat, abilities['A073']['nativeFunctions']['Effectsoundlooped'])
    from combat_data import sound_events
    pending = ['AUcs native collision/body geometry, full flag65/81 and special target admission, movement completion/final-query service and binary32 marker clock parity', 'AUls fixed256-50ms vector movement is a declared preparation profile; native turnRate0.2 arcs, random stream and movement/arrival queue ordering require original native acceptance', 'Native CAbilityLocust weapon/evasion/neverMiss/aura/incoming-damage/credit closure and per-target reservation lifecycle under concurrent contexts', 'Shared onDamage must expose settlementHpBefore after synchronous life guards and before subtraction; native quarter-reserve binary32 and threshold boundary parity remain unobserved', 'Native engineering upgrade DataA movement application and missing DataB fallback, level/rank/cooldown/current-cast/context preservation', 'Native AUls alternate property token11 lifecycle is source-closed; actual original Banshee rendering and property fallback require scene acceptance', 'Native model/particle/audio loop lifetime, Effectsound and Effectsoundlooped same-label duplication/retirement and source-camera platform playback']
    return {'heroSpec': {'key': 'deathProphet', 'id': 'UC76', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['UC76']['Buttonpos'].split(',')]}, 'abilities': abilities, 'summonedUnits': {'u00G': ghost}, 'witchcraft': {'abilityIdsBySlot': chains, 'unusedReplacement': [witch_row['DataF' + str(level)] for level in range(1, 5)]}, 'sharedAnimationException': {'caster': animation_caster, 'abilityIds': animation_abilities, 'appliesToHero': False, 'delayUs': integer(require_match(bodies['P95'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000000), 'property': 'alternate', 'enabled': False}, 'scepter': {'supported': False, 'source': 'EF1', 'hero': 'UC76'}, 'appearance': {'properNames': [clean(value) for value in combat.strings['UC76']['Propernames'].split(',')], 'rawHeroAbilityOrder': raw_skills, 'nativeProfile': combat.func['UC76'], 'nativeGraphics': combat.tables['UnitUI']['UC76'], 'nativeSequences': original_effect(combat, hero['model'])['nativeSequences']}, 'sourceObjects': {'functions': {name: combat.functions[name] for name in names}, 'abilityOverridesSha256': hashlib.sha256(combat.read('war3map.w3a')).hexdigest()}, 'explicitSounds': {'deathProphetExorcism': sound}, 'modelSoundEvents': {path: sorted(sound_events(combat.read(path))) for path in sorted(combat.resources - before) if path.endswith('.mdx')}, 'resources': sorted(combat.resources - before), 'pendingNativeChecks': pending, 'nativeRuntimeObserved': False, 'releaseReady': False}
