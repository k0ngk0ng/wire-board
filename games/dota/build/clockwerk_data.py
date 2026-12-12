from copy import copy
import hashlib
import re

from economy_data import clean, integer, rawcode
from extract import string_sections
from hero_data import build_hero
from jakiro_data import original_effect, original_buff, projectile_data, resource_closure
from pathing import texture_mask
from queen_of_pain_data import label_sound
from venomancer_data import unit_data


def check(body, pattern):
    found = re.search(pattern, body)
    if not found:
        raise ValueError('Clockwerk 6.83d source mismatch ' + pattern)
    return found


def timer(body, repeat=False):
    return integer(check(body, r'TriggerRegisterTimerEvent\(t,([\d.]+),' + ('true' if repeat else 'false') + r'\)')[1], 1000000)


def bolt(combat, body, spell):
    ident = rawcode(check(body, r'IA1\(I01,(\d+)\)')[1])
    proxy = rawcode(check(body, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1])
    row, profile = combat.tables['AbilityData'][ident], combat.ability_func[ident]
    order = check(body, r'IssueTargetOrder\(I01,"([^"]+)",P8I\)')[1]
    if row['code'] != 'AHtb' or profile['Order'] != order:
        raise ValueError('Clockwerk original proxy order changed')
    spell['bolt'] = {'ability': ident, 'proxy': proxy, 'order': order, 'targetTypes': row['targs1'].split(','),
                     'buff': original_buff(combat, row['BuffID1']), 'speed': integer(profile['Missilespeed'])}
    for level in spell['levels']:
        n = str(level['rank'])
        level.update(damageHundredths=integer(row['DataA' + n], 100), stunMs=integer(row['HeroDur' + n], 1000),
                     unitStunMs=integer(row['Dur' + n], 1000))
    if profile.get('Missileart'):
        spell['projectile'] = projectile_data(combat, ident)


def battery_data(combat, bodies, spell):
    start, tick, pulse = bodies['D03'], bodies['CU3'], bodies['CQ3']
    bolt(combat, pulse, spell)
    art = check(pulse, r'AddSpecialEffectTarget\("([^"]+)",P7I,"([^"]+)"')
    spell.update(explicitFirst='call TriggerEvaluate(t)' in start, periodUs=timer(start, True),
                 lastEvaluation=integer(check(tick, r'if NPI>(\d+) or')[1]),
                 radius=integer(check(pulse, r'GroupEnumUnitsInRange\(g,x,y,(\d+),Condition\(function CF1')[1]),
                 effect=original_effect(combat, art[1], art[2]), scriptFunctions='TC1 DI3 D03 CU3 CQ3 CF1 RKI CI1 IC1'.split())


def cogs_data(combat, bodies, spell):
    start, scan, push, move = [bodies[k] for k in ['CC3', 'C23', 'BQ3', 'BR3']]
    cog = rawcode(check(start, r'local integer ID=(\d+)')[1])
    effect = rawcode(check(bodies['C53'], r'CreateUnit\(p,(\d+),')[1])
    path = combat.tables['UnitData'][cog]['pathTex']
    mask_bytes = combat.read(path)
    mask = texture_mask(mask_bytes)
    fields = combat.tables['AbilityData']
    block, = [key for key in combat.tables['UnitAbilities'][cog]['abilList'].split(',') if fields[key]['code'] == 'Assk']
    tier = fields[block]
    if integer(tier['DataA1']) != 100 or tier['DataD1'] != '1' or tier['DataE1'] != '1':
        raise ValueError('Power Cog original Assk gates changed')
    d = integer(check(start, r'local real d=(\d+)')[1])
    offsets = []
    for x, y in re.findall(r'set x2=x1([+-]d)?\nset y2=y1([+-]d)?\nset C63=CreateUnit', start):
        offsets.append([{'': 0, '-d': -d, '+d': d}[offset] for offset in (x, y)])
    hp = integer(check(start, r'local integer HP=(\d+)')[1])
    upgrade = check(start, r'if SUI==(\d+) then\nset HP=(\d+)')
    duration = integer(check(start, r'local real DC1=(\d+)\+SUI')[1], 1000000)
    energy = check(move, r'local integer BP3=(\d+)\+(\d+)\*SUI')
    art = check(push, r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"')
    flash = check(bodies['C33'], r'I41\(p,([\d.]+),x,y,(\d+)\)')
    outer = integer(check(scan, r'local real BU3=(\d+)')[1])
    if check(push, r'local real BU3=(\d+)')[1] != str(outer) or len(offsets) != 8:
        raise ValueError('Power Cog square footprint changed')
    profile = {'texture': path, 'width': len(mask[0]), 'height': len(mask), 'rows': mask, 'cellWorld': 32,
               'sha256': hashlib.sha256(mask_bytes).hexdigest()}
    spell.update(unit=cog, deathUnit=effect, offsets=offsets, placementUs=timer(bodies['CE3']), periodUs=timer(start, True),
                 footprint={'id': cog, 'hpHundredths': integer(combat.tables['UnitBalance'][cog]['HP'], 100), 'pathing': profile},
                 block={'ability': block, 'minimum': integer(tier['DataB1'], 100), 'reduction': integer(tier['DataC1'], 100)},
                 halfWidth=d, trapHalfWidth=d + integer(check(start, r'set d=d\+(\d+)')[1]), outerHalfWidth=d + outer,
                 pushThreshold=d + outer // 2, step=integer(check(move, r'local real RS2=(\d+)')[1]),
                 moves=integer(check(move, r'GetTriggerEvalCount\(t\)>(\d+) then')[1]), pushPeriodUs=timer(push, True),
                 clearRadius=integer(check(move, r'UPI\(x,y,(\d+)\)')[1]),
                 finishRadius=integer(check(move, r'UPI\(GetUnitX\(P8I\),GetUnitY\(P8I\),(\d+)\)')[1]),
                 spentColor=list(map(integer, check(bodies['CI3'], r'SetUnitVertexColor\(C13,([\d,]+)\)')[1].split(','))),
                 spentKey=integer(check(bodies['CI3'], r'GetHandleId\(C13\)\),\((\d+)\)')[1]),
                 shockKey=integer(check(push, r'GetHandleId\(\(P8I\)\)\),\(\((\d+)\)')[1]),
                 fixedKey=integer(check(move, r'LoadInteger\(LY,\(GetHandleId\(\(P8I\)\)\),\(\((\d+)\)')[1]),
                 effect=original_effect(combat, art[1], art[2]), visionDelayUs=timer(bodies['C73']),
                 visionMs=integer(flash[1], 1000), visionRadius=integer(flash[2]),
                 deathBurnCalled='PowerCog_DeathBurn' in bodies['C83'],
                 scriptFunctions='TD1 CF3 CE3 CC3 C93 C83 CA3 C23 CO3 CI3 BX3 BW3 BQ3 BF3 BE3 BR3 CB3 C73 C53 C33 DO1 CE1 UPI URI I41'.split())
    for rank in spell['levels']:
        n = rank['rank']
        rank.update(hp=integer(upgrade[2]) if n == integer(upgrade[1]) else hp, durationUs=duration + n * 1000000,
                    shockHundredths=integer(energy[1], 100) + n * integer(energy[2], 100))


def flare_data(combat, bodies, spell):
    launch, step, burst = bodies['BC3'], bodies['B93'], bodies['B83']
    vision = check(burst, r'I41\(GetOwningPlayer\(P7I\),(\d+),x,y,(\d+)\)')
    damage = check(burst, r'local real PAI=(\d+)\+(\d+)\*SUI')
    offsets = [[integer(x or 0), integer(y or 0)] for x, y in re.findall(r'set x1=x([+-]\d+)?\nset y1=y([+-]\d+)?\ncall DestroyEffect', burst)]
    spell.update(unit=rawcode(check(launch, r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+),')[1]),
                 step=integer(check(step, r'PTI\(QXI\+(\d+)\*Cos')[1]), arrival=integer(check(step, r'UTI\(QJI,QKI,IV1,IW1\)<=(\d+)')[1]),
                 margin=integer(check(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1]), periodUs=timer(launch, True),
                 offsets=offsets, effect=original_effect(combat, check(burst, r'AddSpecialEffect\("([^"]+)",x1,y1')[1]),
                 radius=integer(check(burst, r'GroupEnumUnitsInRange\(g,x,y,(\d+),Condition')[1]),
                 visionMs=integer(vision[1], 1000), visionRadius=integer(vision[2]),
                 excludedTypes=[rawcode(n) for n in re.findall(r'GetUnitTypeId\(SWI\)==(\d+)', bodies['RWI'] + bodies['RXI'])],
                 scriptFunctions='TE1 BD3 BC3 B93 B83 B73 RYI RWI RXI I41 PTI PUI CA1 UTI P6I'.split())
    for level in spell['levels']:
        level['damageHundredths'] = integer(damage[1], 100) + level['rank'] * integer(damage[2], 100)


def scepter_data(combat, bodies, normal, upgraded):
    rows = combat.tables['AbilityData']
    alias = check(bodies['ED1'], r'EE1==1211117652 then\nreturn (\w+)')[1]
    book = rawcode(check(bodies['EF1'], r'EE1==1211117652 then\nreturn (\d+)')[1])
    replacement = rows[book]['DataA1']
    pairs = {rows[replacement]['Data' + name + '1'] for name in 'CDEF'}
    if rows[replacement]['code'] != 'ANeg' or pairs != {normal + ',' + upgraded}:
        raise ValueError('Clockwerk Scepter upgrade changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1'])) | {alias}
    items = set()
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        labels = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        match = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if match and labels & aliases:
            ident = rawcode(match[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.add(ident)
    return {'ability': upgraded, 'book': book, 'replacement': replacement, 'itemIds': sorted(items)}


def hook_data(combat, bodies, spell, upgrade):
    start, extend, pull = bodies['CS3'], bodies['CJ3'], bodies['CZ3']
    bolt(combat, bodies['CG3'], spell)
    length = check(start, r'set CT3=(\d+)\+(\d+)\*SUI')
    stride = integer(check(start, r'set MKO=CT3/(\d+)')[1])
    if 'NPI>MKO' not in extend or 'local boolean CK3=true' not in start or 'if P8I==null then' not in pull:
        raise ValueError('Hookshot return branch changed')
    spell.update(nativeTargetMode=integer(spell['nativeFields']['DataB1']), followThroughMs=integer(spell['nativeFields']['DataA1'], 1000),
                 strokeUs=integer(check(start, r'TriggerRegisterTimerEvent\(t,([\d.]+)/MKO,true')[1], 1000000),
                 step=stride, firstRadius=integer(check(extend, r'set CY3=(\d+)')[1]), radius=integer(check(extend, r'local real CY3=(\d+)')[1]),
                 collideRadius=integer(check(pull, r'local real CY3=(\d+)')[1]), lastRadius=integer(check(pull, r'set CY3=(\d+)')[1]),
                 head=rawcode(check(extend, r'set ID=(\d+)')[1]), link=rawcode(check(extend, r'local integer ID=(\d+)')[1]),
                 clearRadius=integer(check(pull, r'UPI\(GetUnitX\(SFI\),GetUnitY\(SFI\),(\d+)\)')[1]),
                 excludedHook=rawcode(re.findall(r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)', bodies['C21'])[-1]),
                 scepter=scepter_data(combat, bodies, spell['id'], upgrade['id']),
                 scriptFunctions='TF1 CP3 CS3 CJ3 CZ3 CH3 CG3 C21 CD1 UEI UPI URI EF1 ED1 EH1'.split())
    for rank, upgraded in zip(spell['levels'], upgrade['levels'], strict=True):
        actual = integer(length[1]) + integer(length[2]) * rank['rank']
        if rank['castRange'] != actual or actual % stride or integer(spell['nativeFields']['DataB' + str(rank['rank'])]) != 2:
            raise ValueError('Hookshot range or target class changed')
        rank['maximum'] = actual // stride
        for name in ['maximum', 'damageHundredths', 'stunMs', 'unitStunMs']:
            upgraded[name] = rank[name]


def build_clockwerk(parent):
    combat = copy(parent)
    combat.resources = set()
    combat.ability_func = dict(parent.ability_func)
    combat.ability_strings = dict(parent.ability_strings)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for name in ['Common', 'Item']:
            for key, fields in string_sections(combat.read('Units\\' + name + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(key, fields)
    ident = 'H00T'
    names = 'WF1 TC1 TD1 TE1 TF1 DI3 D03 CU3 CQ3 CF1 CE1 CA1 CD1 CI1 RKI IC1 IA1 CF3 CE3 CC3 C93 C83 CA3 C23 CO3 CI3 BX3 BW3 BQ3 BF3 BE3 BR3 CB3 C73 C53 C33 DO1 UPI URI N1I RJI PowerCog_DeathBurn BD3 BC3 B93 B83 B73 RYI RWI RXI I41 I21 PTI PUI UTI P6I CP3 CS3 CJ3 CZ3 CH3 CG3 C21 UEI EF1 ED1 EH1 main'
    bodies = {name: combat.function(name) for name in names.split()}
    registered = check(bodies['WF1'], r'elseif WG1==' + combat.tables['UnitData'][ident]['points'] + r' then\n([\s\S]+?)elseif')[1]
    tavern, = {unit['type'] for unit in combat.scene['units'] if ident in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    keys = [k for k in combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',') if k != 'Aamk']
    keys.sort(key=lambda k: integer(combat.ability_func[k]['Buttonpos'].split(',')[0]))
    spec = {'id': ident, 'key': 'clockwerk', 'tavern': tavern, 'button': [integer(v) for v in combat.func[ident].get('Buttonpos', '0,0').split(',')], 'abilities': keys}
    hero = build_hero(combat, spec)
    appearance = {'sequences': original_effect(combat, hero['model'])['nativeSequences']}
    special = rawcode(check(bodies['CP3'], r'or GetSpellAbilityId\(\)==(\d+)')[1])
    abilities = {key: combat.ability(key) for key in [*keys, special]}
    for spell, mode in zip(abilities.values(), ['none', 'none', 'point', 'point', 'point'], strict=True):
        fields = combat.ability_func[spell['id']]
        targets = spell['nativeFields'].get('targs1', '').split(',')
        spell.update(target=mode, targetTypes=[t for t in targets if t and t != '_'], nativeFunctions=fields,
                     animation=fields.get('Animnames', 'spell').lower(), nativeRuntimeObserved=False,
                     researchHotkey=clean(combat.ability_strings[spell['id']].get('Researchhotkey', spell['hotkey'])))
    battery, cogs, flare, hook, upgrade = abilities.values()
    battery_data(combat, bodies, battery)
    cogs_data(combat, bodies, cogs)
    flare_data(combat, bodies, flare)
    hook_data(combat, bodies, hook, upgrade)
    packet = check(bodies['P6I'], r'P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+)')
    for spell, filter_name in zip([battery, cogs, flare, hook], ['CF1', 'CE1', 'CA1', 'CD1'], strict=True):
        spell['allowedAncientTypes'] = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
        spell['excludedMarker'] = rawcode(check(bodies[filter_name], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    for spell in [cogs, flare]:
        spell['damageProfile'] = {'attack': True, 'ranged': True, 'attackType': packet[1], 'damageType': packet[2], 'p6iMode': 1}
    units = {key: unit_data(combat, key) for key in [battery['bolt']['proxy'], cogs['unit'], cogs['deathUnit'], flare['unit'], hook['head'], hook['link']]}
    voice = combat.tables['UnitUI'][ident]['unitSound']
    sounds = {'clockwerk' + key: label_sound(combat, voice + suffix) for key, suffix in [('Select', 'What'), ('Move', 'Yes'), ('Ready', 'Ready')]}
    sounds['clockwerkAttack'] = sounds['clockwerkMove']
    metadata, model_sounds = resource_closure(combat, [path for path in combat.resources if path.endswith('.mdx')])
    parent.resources.update(combat.resources)
    return {'heroSpec': spec, 'resolvedHero': hero, 'abilities': abilities, 'appearance': appearance,
            'registrationOrder': re.findall(r'ExecuteFunc\("(\w+)"\)', registered), 'summonedUnits': units,
            'explicitSounds': sounds, 'modelSoundDependencies': model_sounds, 'modelDependencies': metadata,
            'resources': sorted(combat.resources), 'nativeRuntimeObserved': False,
            'pendingNativeChecks': ['Battery Assault actual AHtb projectile timing, mini-stun and explicit evaluation ordering.',
                                    'Power Cog native placement, Assk order, 10 ms contact ordering, SetUnitPosition and vision overlap.',
                                    'Flare fixed256 movement, native visibility and projectile animations through fog.',
                                    'Hookshot native group order, timer fraction and collision rounding, immunity and removal races.',
                                    'GoblinZeppelin lacks a separate YesAttack label. Uses its original Yes acknowledgment.']}
