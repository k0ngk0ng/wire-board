import re

from bloodseeker_data import original_sound
from combat_data import clean, sound_events
from combat_feedback_data import original_sequences
from economy_data import integer, rawcode
from extract import slk, string_sections
from hero_data import build_hero
from techies_data import scepter


def find(body, pattern):
    match = re.search(pattern, body)
    if not match:
        raise ValueError('Grand Magus original script changed: ' + pattern)
    return match


def art(combat, path, sustained=False):
    name = combat.resource(path.replace('\\\\', '\\'))
    body = combat.read(name)
    sequences = {value['name']: value for value in original_sequences(body)}
    options = ['stand','birth','death'] if sustained else ['death','birth','stand']
    sequence = next(key for key in options if key in sequences)
    return {'model': name, 'sequence': sequence, 'attachment': 'origin', 'nativeSequences': sequences,
            'modelDurationMs': sequences[sequence]['durationMs'], 'soundEvents': sorted(sound_events(body))}


def groups(bodies, definition, name):
    definition.update({
        'excludedMarker': rawcode(find(bodies[name], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        'ancientExceptions': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
    })


def telekinesis(combat, bodies, spell, land, summons):
    groups(bodies, spell, 'CA1')
    cast, hold, fall, landing = [bodies[key] for key in ['RA5','R85','R55','R45']]
    duration = find(cast, r'R2I\(\(([\d.]+)\+([\d.]+)\*SUI\)/([\d.]+)\)')
    other = find(bodies['R35'], r',([\d.]+)\+([\d.]+)\*GetUnitAbilityLevel')
    proxy = rawcode(find(cast, r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+)')[1])
    summons[proxy] = combat.unit(proxy)
    stun = rawcode(find(cast, r'UnitAddAbility\(I01,(\d+)')[1])
    splash = rawcode(find(bodies['DD1'], r'UnitAddAbility\(I01,(\d+)')[1])
    rows = combat.tables['AbilityData']
    stuns = [(integer(t, 1000), int(level)) for t, level in re.findall(r'DC1>=([\d.]+) then\nreturn (\d+)', bodies['DB1'])]
    for level in spell['levels']:
        rank = level['rank']
        ms = integer(other[1], 1000) + integer(other[2], 1000) * rank
        splash_level = next(i for threshold, i in stuns if threshold <= ms)
        count = (integer(duration[1], 1000) + integer(duration[2], 1000) * rank) // integer(duration[3], 1000)
        level.update({'stunMs': integer(rows[stun]['HeroDur' + str(rank)], 1000), 'otherStunMs': integer(rows[splash]['HeroDur' + str(splash_level)], 1000),
                      'otherStunLevel': splash_level, 'evaluations': count})
    regions = {}
    for key, values in re.findall(r'(?m)^set (\w+)=Rect\(([-\d.,]+)\)$', bodies['main']):
        regions[key] = [integer(value) for value in values.split(',')]
    camera = find(bodies['main'], r'SetCameraBounds\(([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_LEFT\),([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_BOTTOM\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_RIGHT\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_TOP\)')
    spell.update({
        'proxy': proxy, 'stun': stun, 'stunBuff': rows[stun]['BuffID1'], 'otherStun': splash, 'otherBuff': rows[splash]['BuffID1'],
        'periodUs': integer(duration[3], 1000000), 'descentSteps': int(find(landing, r'if NPI==(\d+) then')[1]),
        'maximumDistance': int(find(fall, r'R75\)>(\d+) then')[1]),
        'landingRadius': int(find(landing, r'GetUnitY\(P8I\),(\d+),Condition')[1]), 'treeExtent': int(find(landing, r'GetUnitY\(P8I\),(\d+)\)')[1]),
        'riseSteps': int(find(hold, r'if NPI<(\d+) then')[1]), 'height': int(find(hold, r'P8I,(\d+)\+R95')[1]),
        'riseStep': int(find(hold, r'P8I,NPI\*(\d+)')[1]), 'oscillationLimit': int(find(hold, r'if R95==(\d+) then')[1]),
        'oscillationStep': int(find(hold, r'R95=R95\+(\d+)')[1]),
        'fallStart': int(find(landing, r'SetUnitFlyHeight\(P8I,(\d+)-')[1]), 'fallStep': int(find(landing, r'P8I,\d+-(\d+)\*NPI')[1]),
        'regions': [regions[name] for name in re.findall(r'RegionAddRect\(LN,(\w+)\)', bodies['main'])],
        'regionStep': int(find(bodies['BN1'], r'set IV1=x\+i\*(\d+)')[1]), 'regionLimit': int(find(bodies['BN1'], r'exitwhen i>(\d+)')[1]),
        'bounds': [integer(value) for value in camera.groups()], 'margin': int(find(bodies['PTI'], r'PlayableArea\)\+(\d+)')[1]),
        'landingMargin': int(find(bodies['PPI'], r'PlayableArea\)\+(\d+)')[1]),
        'disableBuffs': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(\(u\),\((\d+)\)\)', bodies['BG1'])],
        'disableKeys': [int(value) for value in re.findall(r'\(\((\d+)\)\)\)==1', bodies['BG1'])],
        'noFly': [rawcode(value) for value in re.findall(r'GetUnitTypeId\(u\)==(\d+)', bodies['RNI'])],
        'effect': art(combat, find(cast, r'AddSpecialEffectTarget\("([^"]+)"')[1], True),
        'landing': art(combat, find(landing, r'AddSpecialEffect\("([^"]+)"')[1]),
        'scriptFunctions': ['P61','RA5','RB5','R85','R55','R45','R35','DD1','DB1','BN1','RNI','BG1','UPI'],
        'simulationProfile': {'position': 'integer microseconds and fixed256 movement, LN rectangle fallback in original diagonal order'},
        'pendingNativeChecks': ['Native AHtb stun admission, purging and reaction time', 'Original floating-point trajectory and region boundary rounding', 'AntiGravity animation and simultaneous target death'],
    })
    land.update({'marker': art(combat, find(cast, r'AddSpecialEffect\("([^"]+)"')[1], True), 'scriptFunctions': ['R85','R55'],
                 'pendingNativeChecks': ['Native targeting of units with a point-only landing command']})


def fade(combat, bodies, spell):
    groups(bodies, spell, 'CF1')
    native = rawcode(find(bodies['RF5'], r'IA1\(I01,(\d+)\)')[1])
    values = combat.tables['AbilityData'][native]
    func = combat.ability_func[native]
    ability_ids = [rawcode(value) for value in re.findall(r'AH1\(P8I,(\d+),1,10\)', bodies['RC5'])]
    for level, hero, unit in zip(spell['levels'], ability_ids[:4], ability_ids[4:], strict=True):
        level.update({
            'damageHundredths': integer(values['DataA' + str(level['rank'])], 100), 'heroAbility': hero, 'unitAbility': unit,
            'heroReduction': -integer(combat.tables['AbilityData'][hero]['DataA1'], 100), 'unitReduction': -integer(combat.tables['AbilityData'][unit]['DataA1'], 100),
        })
    code = func['LightningEffect']
    row = slk(combat.read(r'Splats\LightningData.slk'))[code]
    lightning = {'type': code, 'texture': combat.resource(row['Dir'].rstrip('\\') + '\\' + row['file']), 'segmentLength': integer(row['AvgSegLen']),
                 'width': integer(row['Width']), 'noiseBasisPoints': integer(row.get('NoiseScale', 0), 10000), 'uvScaleBasisPoints': integer(row['TexCoordScale'], 10000),
                 'color': [integer(row[key]) for key in ['R','G','B','A']], 'durationMs': integer(row['Duration'], 1000), 'nativeFields': row}
    spell.update({
        'native': native, 'nativeRadius': integer(values['Area1']), 'maxDamageTargets': integer(values['DataB1']),
        'retainedBasisPoints': 10000 - integer(values['DataC1'], 10000), 'speed': integer(func['Missilespeed']),
        'scriptRadius': sum(map(int, find(bodies['RE5'], r'GroupEnumUnitsInRange\(g,x,y,(\d+\+\d+)')[1].split('+'))),
        'scriptLimit': int(find(bodies['RE5'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]) + 1,
        'scriptPeriodMs': integer(find(bodies['RF5'], r'TriggerRegisterTimerEvent\(t,([\d.]+)')[1], 1000),
        'debuffMs': integer(find(bodies['RC5'], r'AH1\(P8I,\d+,1,(\d+)\)')[1], 1000),
        'soundKey': 'rubickBolt', 'lightning': lightning, 'effect': art(combat, func['Targetart']),
        'scriptFunctions': ['P71','RC5','RD5','RE5','RF5','RG5','CF1','AH1','AG1','AE1'],
        'simulationProfile': {'native': 'AOcl next visible target by range and ID, distance divided by native missile speed', 'script': 'independent 250 ms RC5 nearest chain and live ranks'},
        'pendingNativeChecks': ['Native AOcl bounce timing and original victim selection', 'Original overlapping AIat expiry', 'FADE absent NoiseScale default'],
    })


def null_field(combat, bodies, spell):
    groups(bodies, spell, 'CU1')
    for level, value in zip(spell['levels'], re.findall(r'IA1\(GetEnumUnit\(\),(\d+)\)', bodies['P45']), strict=True):
        book = rawcode(value)
        nested = combat.tables['AbilityData'][book]['DataA1']
        level.update({'book': book, 'resistance': nested, 'damageTakenBasisPoints': integer(combat.tables['AbilityData'][nested]['DataE1'], 10000)})
    spell.update({
        'periodMs': integer(find(bodies['P65'], r'TriggerRegisterTimerEvent\(t,([\d.]+)')[1], 1000),
        'radius': int(find(bodies['P55'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)')[1]),
        'visualRadius': integer(spell['nativeFields']['Area1']), 'buff': spell['nativeFields']['BuffID1'],
        'excludedTypes': [rawcode(value) for value in re.findall(r'id==(\d+)', bodies['BJ1'])],
        'effect': art(combat, combat.ability_func[spell['id']]['Targetart'], True),
        'scriptFunctions': ['P91','P75','P65','P55','P45','P35','BJ1','CU1'],
        'pendingNativeChecks': ['Original AOae visual linger and native resistance stacking order'],
    })


def floating_text(bodies, source):
    label = find(bodies[source], r'UYI\(GetObjectName\(RN5\),([\d.]+),\w+,([\d.]+),([,\d]+)\)')
    speed = find(bodies['UYI'], r'SetTextTagVelocity\(tt,([\d.]+),([\d.]+)\)')
    return {'lifetimeMs': integer(label[1], 1000), 'fontSizeMillionths': integer(label[2], 1000000),
            'colorRgba': list(map(int, label[3].split(','))), 'velocityMillionths': [integer(value, 1000000) for value in speed.groups()],
            'height': int(find(bodies['UYI'], r'SetTextTagPosUnit\(tt,UXI,(\d+)')[1]),
            'fadeMs': integer(find(bodies['UYI'], r'SetTextTagFadepoint\(tt,([\d.]+)')[1], 1000), 'visibility': 'source-visible-to-local-or-observer'}


def spell_steal(combat, bodies, spell, spec, spells, summons):
    upgrade = rawcode(find(bodies['PO5'], r'or GetSpellAbilityId\(\)==(\d+)')[1])
    elevated = combat.ability(upgrade)
    elevated.update({'target': 'unit', 'nativeRuntimeObserved': False})
    spells[upgrade] = elevated
    selected = find(bodies['RQ5'], r'IJ1\(P8I,P7I,(\d+),"RR5",(\d+),false\)')
    missile = rawcode(selected[1])
    summons[missile] = combat.unit(missile)
    period = integer(find(bodies['IJ1'], r'TriggerRegisterTimerEvent\(t,([\d.]+)')[1], 1000000)
    duration = find(bodies['RR5'], r'RP5=(\d+)\*\((\d+)\+GetUnitAbilityLevel')
    for entry in [spell,elevated]:
        for level in entry['levels']:
            level['durationMs'] = 1000 * int(duration[1]) * (int(duration[2]) + level['rank'])
    warning = rawcode(find(bodies['RT5'], r'GetObjectName\((\d+)\)')[1])
    spell.update({
        'projectile': missile, 'speed': int(selected[2]), 'periodUs': period, 'stepFixed': int(selected[2]) * period * 256 // 1000000,
        'scepter': scepter(combat, bodies, spec['id'], spell['id'], elevated),
        'excluded': [rawcode(value) for value in re.findall(r'call RY5\((\d+)\)', bodies['P25'])],
        'pairs': [[rawcode(left),rawcode(right)] for left,right in re.findall(r'call RZ5\((\d+),(\d+)\)', bodies['P25'])],
        'cleanup': [rawcode(value) for value in re.findall(r'UnitRemoveAbility\(u,(\d+)\)', bodies['RL5'])],
        'transferKeys': [int(value) for value in re.findall(r'if\(LoadInteger\(LY,\(GetHandleId\(P8I\)\),\((\d+)\)', bodies['RR5'])],
        'spellKey': int(find(bodies['RK5'], r'\((\d+)\),\(GetSpellAbilityId\(')[1]),
        'rankKey': int(find(bodies['RK5'], r'\((\d+)\),\(GetUnitAbilityLevel\(')[1]),
        'activeKey': int(find(bodies['RR5'], r'GetHandleId\(P7I\)\),\((\d+)\),\(RN5\)')[1]),
        'warningText': clean(combat.strings[warning]['Name']), 'warningMs': integer(find(bodies['RR5'], r'TriggerRegisterTimerEvent\(t,RP5-(\d+)')[1], 1000),
        'warningDisplayMs': integer(find(bodies['RT5'], r'GetOwningPlayer\(P7I\),0,0,(\d+)')[1], 1000),
        'cleanupSeconds': int(find(bodies['RM5'], r'GetTriggerEvalCount\(t\)>\((\d+)-XD4')[1]),
        'effect': art(combat, find(bodies['P05'], r'AddSpecialEffectTarget\("([^"]+)"')[1]),
        'launchSound': 'rubickLaunch', 'arrivalSound': 'rubickReceive', 'launchText': floating_text(bodies,'RQ5'), 'arrivalText': floating_text(bodies,'RR5'),
        'scriptFunctions': ['P81','P25','RK5','RH5','RJ5','RX5','PO5','P05','RQ5','RR5','RT5','RL5','RS5','RM5','IJ1','ID1','IO1','UYI'],
        'simulationProfile': {'commands': 'fixed command 6 for the selected source spell and 7 for its linked native command', 'borrowedButton': [1,1], 'secondaryButton': [2,1]},
        'pendingNativeChecks': ['Original button displacement and hotkey collision', 'Native reset and cooldown retention after rapid replacement', 'Special transformations, forms, channel control and donor-specific event subscriptions'],
    })


def build_rubick(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common','Item']:
            for key, value in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(key, value)
    names = 'ZE1 WF1 main R35 R45 R55 R85 RA5 RB5 P61 RC5 RD5 RE5 RF5 RG5 P71 RH5 RZ5 RX5 RY5 RJ5 RK5 RL5 RM5 RS5 RT5 RR5 RQ5 P05 PO5 P25 P81 P35 P45 P55 P65 P75 P91'.split()
    names += 'CA1 CF1 CU1 CI1 IC1 BJ1 BG1 RKI RNI DD1 DB1 IJ1 ID1 NKI NXI NYI BN1 PPI Q0I PTI PUI UPI URI RJI IO1 UYI AH1 AG1 AE1 EF1 ED1 EH1 F9O NNI'.split()
    bodies = {key: combat.function(key) for key in names}
    index = find(bodies['WF1'], r'elseif WG1==(\d+) then\ncall ExecuteFunc\("P61"\)\ncall ExecuteFunc\("P71"\)\ncall ExecuteFunc\("P81"\)\ncall ExecuteFunc\("P91"\)')[1]
    ident = rawcode(find(bodies['ZE1'], r'set DC0\[' + index + r'\]=(\d+)')[1])
    skills = sorted([key for key in combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',') if key != 'A0NR'], key=lambda key: int(combat.ability_func[key]['Buttonpos'].split(',')[0]))
    land = rawcode(find(bodies['R85'], r'GetSpellAbilityId\(\)==(\d+)')[1])
    taverns = {unit['type'] for unit in combat.scene['units'] if ident in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1 or ident != 'E02X' or len(skills) != 4:
        raise ValueError('Original Grand Magus hero registration changed')
    spec = {'id': ident, 'key': 'rubick', 'tavern': next(iter(taverns)), 'button': list(map(int, combat.func[ident]['Buttonpos'].split(','))), 'abilities': skills,
            'auxiliaryAbilities': [{'command': key, 'abilityId': land if key == 5 else skills[3], 'rankSlot': 0 if key == 5 else 3, 'cooldownSlot': key, 'fixedRank': 1} for key in [5,6,7]]}
    build_hero(combat, spec)
    spells = {}
    for key, mode in zip([*skills, land], ['unit','unit','passive','unit','point'], strict=True):
        row = combat.ability(key)
        row.update({'target': mode, 'kind': 'passive' if mode == 'passive' else 'active', 'nativeRuntimeObserved': False,
                    'targetTypes': [value for value in row['nativeFields']['targs1'].split(',') if value != '_']})
        spells[key] = row
    for key, placeholder in zip(skills[:3], re.findall(r'UnitRemoveAbility\(GetTriggerUnit\(\),(\d+)\)', bodies['RH5']), strict=True):
        spells[key]['placeholder'] = rawcode(placeholder)
    summons = {}
    telekinesis(combat, bodies, spells[skills[0]], spells[land], summons)
    fade(combat, bodies, spells[skills[1]])
    null_field(combat, bodies, spells[skills[2]])
    spell_steal(combat, bodies, spells[skills[3]], spec, spells, summons)
    sounds = {name: original_sound(combat, bodies['main'], variable) for name, variable in [('rubickBolt','PF'),('rubickLaunch','NF'),('rubickReceive','SF')]}
    resources = combat.resources - before
    resources.update(value['model'] for value in summons.values())
    for sound in sounds.values():
        resources.update(sound['paths'])
    pending = [check for spell in spells.values() for check in spell.get('pendingNativeChecks', [])]
    return {'heroSpec': spec, 'abilities': spells, 'summonedUnits': summons, 'explicitSounds': sounds, 'resources': sorted(resources),
            'nativeRuntimeObserved': False, 'pendingNativeChecks': pending}
