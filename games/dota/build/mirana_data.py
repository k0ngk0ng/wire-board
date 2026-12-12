import re

from economy_data import integer, rawcode
from extract import model_dependencies, string_sections
from lion_data import label_sound as ability_sound
from queen_of_pain_data import label_sound
from venomancer_data import buff_data, model_audio, original_effect


def require(body, pattern):
    result = re.search(pattern, body)
    if not result:
        raise ValueError('Mirana source changed: ' + pattern)
    return result


def value(body, pattern, scale=1):
    return integer(require(body, pattern)[1], scale)


def effect(combat, body):
    match = require(body, r'AddSpecialEffectTarget\("([^"]+)",[^,]+,"([^"]+)"\)')
    return original_effect(combat, match[1], match[2])


def damage(body):
    call = require(body, r'UnitDamageTarget\([^\n]+?,(true|false),(true|false),(ATTACK_TYPE_\w+),(DAMAGE_TYPE_\w+),WEAPON_TYPE_WHOKNOWS\)')
    return {'attack': call[1] == 'true', 'ranged': call[2] == 'true', 'attackType': call[3], 'damageType': call[4]}


def trigger_code(body):
    return rawcode(require(body, r'GetSpellAbilityId\(\)==\(?(\d+)')[1])


def starfall(combat, bodies, spell):
    script = bodies['XT3']
    if 'IsUnitVisible(GetFilterUnit(),GetOwningPlayer(GK))' not in bodies['C81'] or 'if IC1(P8I)then' not in bodies['XL3']:
        raise ValueError('Starfall visibility or dead target filter changed')
    timers = [integer(seconds, 1000) for seconds in re.findall(r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)', script)]
    raw = value(bodies['XN3'], r'set CNI=GetUnitAbilityLevel\(SFI,\d+\)\*(\d+)', 100)
    extra = value(bodies['XK3'], r'P6I\(SFI,P8I,1,([\d.]+)\*GetUnitAbilityLevel', 10000)
    radius = sum(map(integer, require(script, r'GetUnitY\(SFI\),(\d+)\+(\d+),Condition\(function C81').groups()))
    for rank in spell['levels']:
        rank['damageHundredths'] = raw * rank['rank']
        rank['secondDamageHundredths'] = rank['damageHundredths'] * extra // 10000
    spell.update({
        'scanRadius': value(script, r'GetUnitY\(SFI\),(\d+),Condition\(function C81'),
        'radius': value(bodies['XS3'], r'if QWI>(\d+) then'),
        'secondRadius': radius, 'firstMs': timers[0], 'retargetMs': timers[1],
        'secondDelayMs': value(bodies['XL3'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)', 1000),
        'excludedMarker': rawcode(require(bodies['C81'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        'caster': effect(combat, script), 'targetArt': effect(combat, bodies['XJ3']),
        'damageProfile': damage(bodies['P6I']),
    })


def arrow_data(combat, bodies, spell, bounds):
    launch, hit = bodies['YN3'], bodies['YM3']
    proxy_id = rawcode(require(launch, r'CreateUnit\(GetOwningPlayer\(SFI\),\((\d+)\)')[1])
    proxy = combat.unit(proxy_id)
    proxy['nativeSequences'] = original_effect(combat, proxy['model'])['nativeSequences']
    stun_id = rawcode(require(hit, r'IA1\(I01,\((\d+)\)\)')[1])
    stun = combat.tables['AbilityData'][stun_id]
    owner = rawcode(require(hit, r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+)')[1])
    damage_terms = require(hit, r'UnitDamageTarget\(SFI,P8I,(\d+)\*GetUnitAbilityLevel\(SFI,\(\d+\)\)-(\d+)\+\(YL3\(BA3,BB3,QXI,QYI\)-1\)\*(\d+)')
    tiers = require(bodies['YL3'], r'Q9I\(R2I\(QWI/(\d+)\),(\d+)\)')
    if stun['code'] != 'AHtb' or stun['levels'] != tiers[2] or 'IssueTargetOrder(I01,"thunderbolt",P8I)' not in hit:
        raise ValueError('Elune arrow stun helper changed')
    for rank in spell['levels']:
        rank['damageHundredths'] = integer(damage_terms[1], 100) * rank['rank'] - integer(damage_terms[2], 100)
    ranks = [str(index + 1) for index in range(integer(tiers[2]))]
    spell.update({
        'proxy': proxy, 'bounds': bounds,
        'distance': value(launch, r'QJI=PTI\(QXI\+(\d+)\*Cos'),
        'periodUs': value(launch, r'TimerStart\(t,([\d.]+),true,function YM3', 1000000),
        'step': value(hit, r'GetUnitX\(IG1\)\+(\d+)\*Cos'),
        'radius': value(hit, r'GroupEnumUnitsInRange\(Z51,IV1,IW1,(\d+),QL1'),
        'endSquared': value(hit, r'\(IW1-QKI\)\*\(IW1-QKI\)<(\d+)'),
        'distancePerLevel': integer(tiers[1]), 'maxLevel': integer(tiers[2]), 'bonusHundredths': integer(damage_terms[3], 100),
        'minLifeHundredths': value(bodies['YK3'], r'UNIT_STATE_LIFE\)>(\d+)', 100),
        'excludedMarkers': [rawcode(code) for code in re.findall(r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0', bodies['YK3'])],
        'damageProfile': damage(hit),
        'stun': {
            'id': stun_id, 'nativeFields': stun, 'proxy': combat.unit(owner), 'buff': buff_data(combat, stun['BuffID1']),
            'heroMs': [integer(stun['HeroDur' + suffix], 1000) for suffix in ranks],
            'unitMs': [integer(stun.get('Dur' + suffix, stun['HeroDur' + suffix]), 1000) for suffix in ranks],
            'unitDurationFromHeroField': [integer(suffix) for suffix in ranks if 'Dur' + suffix not in stun],
        },
    })


def leap_data(combat, bodies, spell, bounds, hero):
    cast, step, aura = bodies['YF3'], bodies['YA3'], bodies['Y33']
    if cast.index('call Y43(SFI)') >= cast.index('if QWI>') or 'call SetUnitPathing(SFI,true)' not in step:
        raise ValueError('Leap pre-movement aura or pathing restoration changed')
    bonus = rawcode(require(aura, r'IA1\(I01,\((\d+)\)')[1])
    buff = combat.tables['AbilityData'][bonus]
    helper = rawcode(require(aura, r'GetOwningPlayer\(SFI\),(\d+),0,0,0')[1])
    distance = require(cast, r'local real QWI=(\d+)\+(\d+)\*SUI')
    sequence = value(cast, r'SetUnitAnimationByIndex\(SFI,(\d+)\)')
    sequences = list(original_effect(combat, hero['model'])['nativeSequences'])
    for rank in spell['levels']:
        suffix = str(rank['rank'])
        rank.update({
            'distance': integer(distance[1]) + integer(distance[2]) * rank['rank'],
            'moveBasisPoints': integer(buff['DataA' + suffix], 10000),
            'attackBasisPoints': integer(buff['DataB' + suffix], 10000),
        })
    spell.update({
        'bounds': bounds, 'sequenceIndex': sequence, 'sequence': sequences[sequence],
        'periodUs': value(cast, r'TimerStart\(t,([\d.]+),true,function YA3', 1000000),
        'minimumDistance': value(cast, r'if QWI>(\d+) then'),
        'step': value(step, r'GetUnitX\(SFI\)\+(\d+)\*Cos'), 'height': value(step, r'local real YD3=(\d+)'),
        'radius': value(bodies['Y43'], r'GetUnitY\(SFI\),(\d+),Condition\(function Y23'),
        'durationMs': value(aura, r'UnitApplyTimedLife\(I01,\d+,(\d+)\)', 1000),
        'timedLifeBuff': rawcode(require(aura, r'UnitApplyTimedLife\(I01,(\d+),')[1]),
        'flightEnabler': rawcode(require(cast, r'IA1\(SFI,(\d+)')[1]),
        'orderPeriodMs': value(bodies['YX3'], r'TimerStart\(t2,([\d.]+),true,function YW3', 1000),
        'resumeDistance': value(bodies['YZ3'], r'GetOrderPointY\(\)\)>(\d+)'),
        'completeDistance': value(bodies['YW3'], r'\)<(\d+) then'),
        'bonus': {'id': bonus, 'nativeFields': buff, 'proxy': combat.unit(helper), 'buff': buff_data(combat, buff['BuffID1'])},
    })


def shadow_data(combat, bodies, spell):
    script = bodies['Y13']
    ability_id = rawcode(require(bodies['XU3'], r'IA1\(GetEnumUnit\(\),\((\d+)\)')[1])
    source = combat.tables['AbilityData'][ability_id]
    if source['code'] != 'Apiv' or 'UNIT_TYPE_HERO' not in bodies['XQ3'] or 'IsUnitAlly' not in bodies['XQ3']:
        raise ValueError('Moonlight Shadow cohort changed')
    for rank in spell['levels']:
        rank['fadeMs'] = integer(source['HeroDur' + str(rank['rank'])], 1000)
    spell.update({
        'invisibility': {'id': ability_id, 'nativeFields': source},
        'durationMs': value(script, r'local real DC1=(\d+)', 1000),
        'radius': value(script, r'GroupEnumUnitsInRange\(Z51,0,0,(\d+),Condition\(function XQ3'),
        'effect': effect(combat, bodies['XU3']),
    })


def build_mirana(combat):
    names = 'main QP1 WF1 C81 IC1 QLI QDI Q9I PTI PUI Q1I IA1 P6I UCI XJ3 XK3 XL3 XM3 XN3 XS3 XT3 XR3 NH1 XP3 XQ3 XU3 Y03 YI3 Y13 NG1 YO3 Y23 Y33 Y43 Y53 YA3 YF3 YH3 YZ3 YW3 YX3 YY3 NV1 YJ3 YK3 YL3 YM3 YN3 YS3 NZ1'.split()
    bodies = {name: combat.function(name) for name in names}
    if not all('call ExecuteFunc("' + name + '")' in bodies['WF1'] for name in ('NH1', 'NZ1', 'NV1', 'NG1')):
        raise ValueError('Mirana registration missing')
    for ident, row in string_sections(combat.read(r'Units\CommonAbilityFunc.txt')).items():
        combat.ability_func.setdefault(ident, row)
    hero_id = rawcode(require(bodies['YS3'], r'GetUnitTypeId\(.+?\)==(\d+)')[1])
    hero = combat.unit(hero_id)
    declared = combat.tables['UnitAbilities'][hero_id]['heroAbilList'].split(',')
    skills = sorted((ident for ident in declared if ident != 'Aamk'), key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    if skills != [trigger_code(bodies[name]) for name in ('XR3', 'YJ3', 'YO3', 'XP3')]:
        raise ValueError('Mirana skill and trigger order disagree')
    tavern, = [ident for ident, row in combat.func.items() if hero_id in row.get('Sellunits', '').split(',')]
    spec = {'key': 'mirana', 'id': hero_id, 'button': list(map(int, combat.func[hero_id]['Buttonpos'].split(','))), 'tavern': tavern, 'abilities': skills}
    abilities = {ident: combat.ability(ident) for ident in skills}
    for slot, ident in enumerate(skills):
        abilities[ident].update(target='point' if slot == 1 else 'none', kind='active', animation=combat.ability_func[ident].get('Animnames', ''))
    star, arrow, leap, shadow = [abilities[ident] for ident in skills]
    limits = require(bodies['main'], r'SetCameraBounds\(([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_LEFT\),([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_BOTTOM\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_RIGHT\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_TOP\)')
    margin = value(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')
    if value(bodies['PUI'], r'GetRectMinY\(bj_mapInitialPlayableArea\)\+(\d+)') != margin:
        raise ValueError('Asymmetric Mirana clip margins')
    bounds = [integer(limits[i]) + (margin if i < 3 else -margin) for i in range(1, 5)]
    starfall(combat, bodies, star)
    arrow_data(combat, bodies, arrow, bounds)
    leap_data(combat, bodies, leap, bounds, hero)
    shadow_data(combat, bodies, shadow)
    bank = combat.tables['UnitUI'][hero_id]['unitSound']
    sounds = {'mirana' + event: label_sound(combat, bank + suffix) for event, suffix in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    voices = sorted({path for entry in sounds.values() for path in entry['paths']})
    sounds['miranaLeap'] = ability_sound(combat, combat.ability_func[leap['id']]['Effectsound'], False)
    roots = {hero['model'], hero['icon'], hero['projectile'], hero['shadow']['texture'], combat.resource(hero['model'][:-4] + '_portrait.mdx')}
    for spell in abilities.values():
        roots.update([spell['icon'], spell['researchIcon'], *spell['effects']])
    for art in [star['caster'], star['targetArt'], arrow['proxy'], arrow['stun']['proxy'], arrow['stun']['buff'], leap['bonus']['proxy'], leap['bonus']['buff'], shadow['effect']]:
        roots.update(art[field] for field in ['model', 'icon'] if art.get(field))
    models = set()
    pending = sorted(path for path in roots if path.endswith('.mdx'))
    while pending:
        model = pending.pop()
        if model in models:
            continue
        models.add(model)
        for dependency in model_dependencies(combat.read(model)):
            path = combat.resource(dependency)
            if path:
                roots.add(path)
                if path.endswith('.mdx'):
                    pending.append(path)
    events = model_audio(combat, models)
    for entry in [*events.values(), *sounds.values()]:
        roots.update(entry['paths'])
    pending_native = [
        'GroupEnumUnitsInRange center admission and native ordering, GroupPickRandomUnit RNG, death and visibility callbacks',
        'Original timer quantization, initial playable area and float32 arrow and leap motion',
        'A0L7 zero requested level resolves to one for stun, raw YL3 still used for damage, absent Dur11 falls back to HeroDur11',
        'Target-owned e00E stun order timing and organic admission, h005 death timing and visibility',
        'A0LO owner aura activation, linger, Leap airborne order and landing path resolution',
        'A0KT permanent invisibility fade, death, mid-attack reveal and recast sequencing',
        'Warcraft III model animation, original sound and hit statistics chat observations',
    ]
    return {'heroSpec': spec, 'abilities': abilities, 'voiceFiles': voices, 'explicitSounds': sounds, 'modelSoundEvents': events, 'resourceModels': sorted(models), 'resources': sorted(roots), 'nativeRuntimeObserved': False, 'pendingNativeChecks': pending_native}
