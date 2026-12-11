import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Silencer original source changed: ' + pattern)
    return match


def original_effect(combat, path, attachment='origin'):
    model = combat.resource(path.replace('\\\\', '\\'))
    body = combat.read(model)
    cursor = 4
    sequences = {}
    while cursor < len(body):
        kind, size = struct.unpack_from('<4sI', body, cursor)
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Silencer original model sequence changed')
            for offset in range(cursor + 8, cursor + 8 + size, 132):
                name = body[offset:offset + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', body, offset + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        cursor += size + 8
    if not sequences:
        raise ValueError('Silencer original model has no sequence')
    sequence = 'stand' if 'stand' in sequences else 'birth' if 'birth' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'nativeSequences': sequences, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeRuntimeObserved': False}


def native_ability(combat, ident):
    result = combat.ability(ident)
    result.update({'nativeFunctions': combat.ability_func[ident], 'nativeStrings': combat.ability_strings[ident], 'targetTypes': [value for value in result['nativeFields'].get('targs1', '').split(',') if value and value != '_'], 'animation': combat.ability_func[ident].get('Animnames', 'spell')})
    return result


def native_unit(combat, ident):
    fields = {key: combat.tables[key][ident] for key in ['UnitBalance', 'UnitWeapons', 'UnitData', 'UnitUI', 'UnitAbilities']}
    if fields['UnitUI']['file'] != '_':
        result = combat.unit(ident)
        result['nativeSequences'] = original_effect(combat, result['model'])['nativeSequences']
    else:
        balance, weapons, profile = fields['UnitBalance'], fields['UnitWeapons'], fields['UnitUI']
        result = {'id': ident, 'name': clean(combat.strings.get(ident, {}).get('Name', ident)), 'model': None, 'modelScale': profile.get('modelScale', '1'), 'hp': integer(balance['HP']), 'mana': integer(balance.get('mana0', 0)), 'maxMana': integer(balance.get('manaN', 0)), 'moveSpeed': integer(balance.get('spd', 0)), 'collision': integer(balance.get('collision', 0)), 'range': integer(weapons.get('rangeN1', 0)), 'attackMin': 0, 'attackMax': 0, 'attackTimeMs': integer(weapons.get('cool1', 0), 1000), 'attackPointMs': integer(weapons.get('dmgpt1', 0), 1000), 'attackType': weapons.get('atkType1', 'normal'), 'armorType': balance.get('defType', 'none'), 'armorHundredths': integer(balance.get('def', 0), 100), 'sight': {'day': integer(balance.get('sight', 0)), 'night': integer(balance.get('nsight', 0))}, 'nativeAbilityIds': [value for value in fields['UnitAbilities'].get('abilList', '').split(',') if value and value != '_'], 'unitTypes': [value for value in balance.get('type', '').split(',') if value and value != '_'], 'targetTypes': [value for value in fields['UnitData'].get('targType', '').split(',') if value and value != '_'], 'movementType': fields['UnitData'].get('movetp', '_'), 'deathMs': integer(fields['UnitData'].get('death', 0), 1000), 'nativeSequences': {}}
    result['nativeFields'] = fields
    return result


def native_buff(combat, ident):
    functions = combat.ability_func.get(ident, {})
    result = {'id': ident, 'nativeFunctions': functions, 'nativeStrings': combat.ability_strings.get(ident, {})}
    if functions.get('Buffart'):
        result['icon'] = combat.resource(functions['Buffart'])
    if functions.get('Targetart'):
        result['effect'] = original_effect(combat, functions['Targetart'], functions.get('Targetattach', 'origin'))
    return result


def build_silencer(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['N13', 'N23', 'N33', 'N43', 'N53', 'N63', 'N73', 'N83', 'N93', 'NB3', 'NC3', 'ND3', 'NE3', 'NF3', 'NG3', 'NH3', 'NI3', 'NJ3', 'NV3', 'NW3', 'NX3', 'NY3', 'NZ3', 'IJ1', 'ID1', 'D51', 'DI1', 'V51', 'IC1', 'CI1', 'TRI', 'VA1', 'V61', 'V71', 'V81', 'BZ1', 'UYI', 'P6I', 'NNI', 'EF1', 'ED1', 'EH1', 'F9O', 'FYO', 'main']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['N01A']['heroAbilList'].split(',')
    skills = sorted((ident for ident in raw_skills if ident != 'Aamk'), key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    if skills != ['A14L', 'A0LZ', 'A2NT', 'A0L3']:
        raise ValueError('Silencer original four command skills changed')
    abilities = {ident: native_ability(combat, ident) for ident in skills + ['A2QC', 'A0LS', 'A2NW', 'A0L2']}
    proxies = {ident: native_unit(combat, ident) for ident in ['e00E', 'o019', 'h0CP']}
    timed_table = {integer(index): rawcode(value) for index, value in re.findall(r'set T2\[(\d+)\]=(\d+)', bodies['VA1'])}
    timed_limit = integer(require_match(bodies['VA1'], r'set R2=(\d+)')[1])
    timed_exclusions = sorted({timed_table[index] for index in range(1, timed_limit + 1)})
    item_exclusions = sorted({rawcode(value) for value in re.findall(r'set ED0\[EE0\]=(\d+)', bodies['V71'])})
    native_exclusions = sorted({rawcode(value) for value in re.findall(r'id==(\d+)', bodies['V81'])})
    attack_exclusions = sorted({rawcode(value) for value in re.findall(r'id==(\d+)', bodies['BZ1'])})
    marker = rawcode(require_match(bodies['DI1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0')[1])
    ancient = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    damage_profiles = {'magic': {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}, 'pure': {'p6iMode': 3, 'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_MAGIC', 'attack': True, 'ranged': True}}
    curse = abilities['A14L']
    formula = require_match(bodies['NG3'], r'UNIT_STATE_MANA\)-([\d.]+)\*SUI\)\ncall P6I\(P7I,P8I,1,(\d+)\+(\d+)\*SUI\)')
    for level in curse['levels']:
        level.update(damageHundredths=(integer(formula[2]) + integer(formula[3]) * level['rank']) * 100, manaDrainHundredths=integer(formula[1], 100) * level['rank'])
    curse.update({'target': 'point', 'kind': 'active', 'radius': integer(require_match(bodies['NV3'], r'GetLocationY\(l\),(\d+),Condition')[1]), 'globalRadius': integer(require_match(bodies['NZ3'], r'GroupEnumUnitsInRange\(g,0,0,(\d+),')[1]), 'periodUs': integer(require_match(bodies['NH3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'ticks': integer(require_match(bodies['NG3'], r'NPI<\((\d+)\)')[1]), 'cleanupEvaluation': 7, 'capturedRank': True, 'marker': rawcode(require_match(bodies['NH3'], r'IA1\(P8I,(\d+)\)')[1]), 'buff': rawcode(require_match(bodies['NG3'], r'UnitRemoveAbility\(P8I,(\d+)\)\ncall FlushChildHashtable')[1]), 'markerFields': combat.tables['AbilityData']['A1PS'], 'effect': original_effect(combat, require_match(bodies['NH3'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"overhead"')[1], 'overhead'), 'groundEffect': original_effect(combat, require_match(bodies['NV3'], r'call U7I\("([^"]+)"')[1]), 'groundHandleUs': integer(require_match(bodies['NV3'], r'GetLocationY\(l\),([\d.]+)\)')[1], 1000000), 'explicitSpellExclusions': [rawcode(value) for value in re.findall(r'GetSpellAbilityId\(\)!=(\d+)', bodies['NG3'])], 'nativeSpellExclusions': native_exclusions, 'timedSpellExclusions': timed_exclusions, 'explicitException': rawcode(require_match(bodies['NG3'], r'TRI\(GetSpellAbilityId\(\)\)or GetSpellAbilityId\(\)==(\d+)')[1]), 'excludedMarker': marker, 'allowedAncientTypes': ancient, 'stopsOnCasterDeath': False, 'checksMarkerOnTick': False, 'damageProfile': damage_profiles['magic'], 'simulationProfile': {'time': 'six-captured-rank-one-second-ticks-then-seventh-callback-cleanup', 'positions': '375-inclusive-fixed256-hero-centers', 'overlap': 'independent-contexts-share-native-marker-with-no-marker-gate', 'nativeObserved': False}})
    glaives = abilities['A0LZ']
    coefficient = require_match(bodies['NB3'], r'set d=\(([\d.]+)\+([\d.]+)\*I2R')
    for level in glaives['levels']:
        level['intelligenceDamageBasisPoints'] = integer(coefficient[1], 10000) + integer(coefficient[2], 10000) * level['rank']
    functions = glaives['nativeFunctions']
    glaives.update({'target': 'unit', 'kind': 'active', 'buff': rawcode(require_match(bodies['NB3'], r'GetUnitAbilityLevel\(GetTriggerUnit\(\),(\d+)\)>0')[1]), 'projectile': {'model': combat.resource(functions['Missileart']), 'speed': integer(functions['Missilespeed']), 'arcBasisPoints': integer(functions['Missilearc'], 10000), 'homing': functions.get('MissileHoming') == '1'}, 'autocast': {'defaultEnabled': 'A0LZ' in combat.tables['UnitAbilities']['N01A'].get('auto', '').split(','), 'onOrder': functions['Orderon'], 'offOrder': functions['Orderoff'], 'activateIcon': combat.resource(functions['Art']), 'deactivateIcon': combat.resource(functions['Unart'])}, 'realFirstLearnOnly': 'IsUnitIllusion(GetTriggerUnit())==false' in bodies['NF3'], 'liveRank': True, 'liveTotalIntelligence': 'GetHeroInt(GetEventDamageSource(),true)' in bodies['NB3'], 'damageProfile': damage_profiles['pure'], 'floatingText': {'fontSizeMillionths': 23000, 'colorRgba': [3, 216, 216, 216], 'lifetimeMs': 1000, 'fadeMs': 2000, 'height': 64, 'velocityMillionths': [0, 35500]}, 'simulationProfile': {'attack': 'shared-native-physical-manual-and-autocast-release-cost', 'bonus': 'damage-observer-count-and-B05X-consumption-current-rank-total-INT-integer-hundredths-rational', 'nativeEventMicroOrder': 'pending-native-AEpa-buff-versus-life-settlement', 'nativeObserved': False}})
    word = abilities['A2NT']
    for level in word['levels']:
        level['damageHundredths'] = (100 + 50 * level['rank']) * 100
    silence = abilities['A0LS']
    disarm = abilities['A2NW']
    editor_body = combat.read(r'UI\UnitEditorData.txt')
    flag_rows = string_sections(editor_body)['silenceFlags']
    prevention_bits = {value.split(',')[1].rsplit('_', 1)[-1].lower(): 1 << integer(value.split(',')[0]) for key, value in flag_rows.items() if key.isdigit()}
    word.update({'target': 'unit', 'kind': 'active', 'watchUs': integer(require_match(bodies['N43'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000000), 'followPeriodUs': integer(require_match(bodies['N43'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'maximumFollowEvaluation': integer(require_match(bodies['N33'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]), 'silenceDelayUs': integer(require_match(bodies['N23'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000000), 'damageDelayUs': integer(require_match(bodies['N13'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000000), 'marker': 'A2NU', 'grantedAbility': 'A2NV', 'initialBuff': 'B05V', 'containerFields': combat.tables['AbilityData']['A2NU'], 'grantedFields': combat.tables['AbilityData']['A2NV'], 'proxy': proxies['o019'], 'castProxy': proxies['e00E'], 'effect': original_effect(combat, require_match(bodies['N43'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"overhead"')[1], 'overhead'), 'spellEffect': original_effect(combat, require_match(bodies['N13'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"overhead"')[1], 'overhead'), 'timeoutEffect': original_effect(combat, require_match(bodies['N23'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"overhead"')[1], 'overhead'), 'silence': {'ability': 'A0LS', 'nativeFields': silence['nativeFields'], 'targetTypes': silence['targetTypes'], 'levels': silence['levels'], 'buff': native_buff(combat, silence['nativeFields']['BuffID1'])}, 'disarm': {'ability': 'A2NW', 'nativeFields': disarm['nativeFields'], 'targetTypes': disarm['targetTypes'], 'attackPreventionFlags': integer(disarm['nativeFields']['DataA1']), 'levels': disarm['levels'], 'buff': native_buff(combat, disarm['nativeFields']['BuffID1'])}, 'specialImmediateEndAbilities': [rawcode(value) for value in re.findall(r'GetSpellAbilityId\(\)==(\d+)', bodies['N23'])], 'explicitSpellExclusions': [rawcode(value) for value in re.findall(r'GetSpellAbilityId\(\)!=(\d+)', bodies['N23'])], 'itemSpellExclusions': item_exclusions, 'nativeSpellExclusions': native_exclusions, 'attackSpellExclusions': attack_exclusions, 'liveRankAtEveryStage': True, 'damageProfile': damage_profiles['magic'], 'simulationProfile': {'timing': 'independent-us-queues-executed-within50ms-rule-ticks', 'nativeControls': 'source-organic-nonimmune-proxy-orders-and-shared-independent-disarm-consumer', 'rank': 'current-at-timeout-soulburn-and-delayed-damage-separately', 'nativeObserved': False}})
    word['disarm']['attackPreventionTypeBits'] = prevention_bits
    word['disarm']['editorSourceSha256'] = hashlib.sha256(editor_body).hexdigest()
    ultimate = abilities['A0L3']
    upgrade_id = rawcode(require_match(bodies['EF1'], r'EE1==1311781185 then\nreturn (\d+)')[1])
    replacement = combat.tables['AbilityData'][upgrade_id]
    upgraded = replacement['DataC1'].split(',')[1]
    if replacement['DataC1'] != 'A0L3,A2QC':
        raise ValueError('Silencer original Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item and combat.tables['ItemData'][rawcode(item[1])]['class'] == 'Permanent':
            items.append(rawcode(item[1]))
    global_silence = abilities['A0L2']
    base_misc_body = combat.read(r'Units\MiscGame.txt')
    map_misc_body = combat.read('war3mapMisc.txt')
    misc = {**string_sections(base_misc_body)['Misc'], **string_sections(map_misc_body)['Misc']}
    requirement_level = integer(global_silence['nativeFields']['reqLevel'])
    resist_ultimates = integer(misc['MagicImmunesResistUltimates'])
    admission = {'allowInvulnerable': 'invulnerable' in global_silence['targetTypes'], 'allowMagicImmune': requirement_level > 1 and resist_ultimates == 0, 'requirementLevel': requirement_level, 'magicImmunesResistUltimates': resist_ultimates, 'baseMiscSha256': hashlib.sha256(base_misc_body).hexdigest(), 'mapMiscSha256': hashlib.sha256(map_misc_body).hexdigest(), 'nativeRuntimeObserved': False, 'staticVerified': True}
    ultimate.update({'target': 'none', 'kind': 'active', 'nativeSilence': {'ability': 'A0L2', 'nativeFields': global_silence['nativeFields'], 'targetTypes': global_silence['targetTypes'], 'levels': global_silence['levels'], 'buff': native_buff(combat, global_silence['nativeFields']['BuffID1']), 'effect': original_effect(combat, global_silence['nativeFunctions']['Effectart'])}, 'proxy': proxies['e00E'], 'proxyLifetimeMs': integer(require_match(bodies['NJ3'], r'UnitApplyTimedLifeBJ\(([\d.]+),')[1], 1000), 'audioResetExtraUs': integer(require_match(bodies['NJ3'], r'TriggerRegisterTimerEvent\(t,SUI\+(\d+),')[1], 1000000), 'audioGroups': re.findall(r'VolumeGroupSetVolume\((SOUND_VOLUMEGROUP_\w+),', bodies['NJ3']), 'scepter': {'upgradeAbility': upgrade_id, 'castAbility': upgraded, 'nativeFields': replacement, 'heroItemAlias': require_match(bodies['ED1'], r'EE1==1311781185 then\nreturn (\w+)')[1], 'itemIds': sorted(set(items)), 'curseRequiresLearnedRank': 'if SUI>0 then' in bodies['NZ3']}, 'simulationProfile': {'silence': 'native-req6-99999organic-target-class-source-flags-separate-from-curse-RKI', 'audio': 'four-source-groups-mute-now-independent-rank-plus-two-second-reset-common-consumer-required', 'nativeObserved': False}})
    abilities['A2QC'].update(target='none', kind='active')
    ultimate['nativeSilence']['admission'] = admission
    intelligence = {'amount': integer(require_match(bodies['N73'], r'GetHeroInt\(IFO,false\)-(\d+),true')[1]), 'radius': integer(require_match(bodies['N73'], r'IsUnitInRange\(P7I,IFO,(\d+)\)')[1]), 'enumerationRadius': integer(require_match(bodies['N93'], r'GetUnitY\(GetTriggerUnit\(\)\),(\d+),')[1]), 'excludedHeroIds': [rawcode(value) for value in re.findall(r'id==(\d+)', bodies['V51'])], 'excludedCasterType': rawcode(require_match(bodies['D51'], r'GetUnitTypeId\(GetFilterUnit\(\)\)!=(\d+)')[1]), 'projectile': proxies['h0CP'], 'periodUs': integer(require_match(bodies['IJ1'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'speed': integer(require_match(bodies['N73'], r'"N63",(\d+),false')[1]), 'disjointable': False, 'requiresLearnedSkill': False, 'sourceMinimumClampPresent': 'RMax' in bodies['N73'], 'checksVictimVisibility': 'IsUnitVisible' in bodies['N73'], 'lossBeforeFlight': bodies['N73'].index('SetHeroInt') < bodies['N73'].index('call IJ1'), 'gainOnArrivalOnly': 'ExecuteFunc' in bodies['ID1'], 'cancelGainIfRecipientDead': 'IC1(P8I)and IX1==false' in bodies['ID1'], 'excludedMarker': marker, 'allowedAncientTypes': ancient, 'label': clean(combat.strings['n0JP']['Name']), 'floatingText': {'fontSizeMillionths': 23000, 'lossColorRgba': [255, 0, 0, 230], 'gainColorRgba': [0, 255, 0, 230], 'lifetimeMs': 3000, 'fadeMs': 2000, 'height': 64, 'velocityMillionths': [0, 35500]}, 'simulationProfile': {'storage': 'shared-Match-changeNativeIntelligence-signed-base-setter-no-owner-derived-stats-workaround', 'flight': 'source30ms13point5world-step-position-quantized-fixed256-after-each-step-arrival-after-moving', 'nativeSetterBoundary': 'no-source-floor-native-lower-bound-current-vitals-and-regen-common-acceptance-pending', 'nativeObserved': False}}
    taverns = {unit['type'] for unit in combat.scene['units'] if 'N01A' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Silencer original tavern changed')
    hero = combat.unit('N01A')
    portrait = hero['model'][:-4] + '_portrait.mdx'
    if combat.store.contains(portrait):
        combat.resource(portrait)
    from combat_data import sound_events
    dependencies = {'permanentAttributes': {'module': 'native-attributes.mjs', 'api': 'changeNativeIntelligence', 'integrated': False, 'requires': ['common-base-attributes-before-derived-stats', 'native-current-max-vitals-and-regen']}, 'independentDisarm': {'module': 'disarm.mjs', 'api': 'applyDisarm', 'storage': 'unit.skillState.disarms', 'integrated': True, 'requires': ['attack-disable-without-movement-disable']}, 'globalAudioGroups': {'integrated': False, 'requires': ['source-global-category-mute-and-each-reset']}, 'modelFreeUnits': {'integrated': False, 'requires': ['retain-o019-1800-800-vision-with-null-model-render-skip']}, 'nativeSilenceAdmission': {'module': 'silence.mjs', 'api': 'applySilence', 'integrated': True, 'requires': ['original-req6-invulnerable-organic-target-policy']}}
    pending = ['Native float32 damage/mana/hero INT quantization and native permanent SetHeroInt lower/current-max-vital boundary', 'Native AEpa mana/buff-before-damage event ordering and lethal physical versus bonus micro-order', 'Native ANso omitted damage/penalty defaults and ANdh attack prevention flags/purge/refresh ownership', 'Native unit eligibility beyond original script/native class definitions, immunity/ultimate/invulnerable admission', 'Native 10ms/20ms/30ms same-frame service versus declared deterministic microsecond queue order', 'Native A2NU container/A2NV permanent nested ability removal and shared buff overlap', 'Native raw MDX unit/effect particles, sound events, h0CP homing arrival and raw global volume group reset overlap']
    source_objects = {'abilityOverrides': {'member': 'war3map.w3a', 'sha256': hashlib.sha256(combat.read('war3map.w3a')).hexdigest()}, 'unitOverrides': {'member': 'war3map.w3u', 'present': combat.store.contains('war3map.w3u')}, 'functions': {name: combat.functions[name] for name in names}, 'timedSpellFilterLimit': timed_limit, 'itemSpellFilterAssignments': len(re.findall(r'set ED0\[EE0\]=(\d+)', bodies['V71']))}
    return {'heroSpec': {'key': 'silencer', 'id': 'N01A', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['N01A']['Buttonpos'].split(',')]}, 'abilities': abilities, 'summonedUnits': proxies, 'intelligence': intelligence, 'appearance': {'properNames': [clean(value) for value in combat.strings['N01A']['Propernames'].split(',')], 'rawHeroAbilityOrder': raw_skills, 'nativeProfile': combat.func['N01A'], 'nativeGraphics': combat.tables['UnitUI']['N01A'], 'sequences': original_effect(combat, hero['model'])['nativeSequences']}, 'sourceObjects': source_objects, 'modelSoundEvents': {path: sorted(sound_events(combat.read(path))) for path in sorted(combat.resources - before) if path.endswith('.mdx')}, 'resources': sorted(combat.resources - before), 'explicitSounds': {}, 'runtimeDependencies': dependencies, 'nativeRuntimeObserved': False, 'releaseReady': False, 'pendingNativeChecks': pending}
