import re

from economy_data import clean, integer, rawcode
from extract import model_dependencies, string_sections
from natures_prophet_data import interface_error_sound
from queen_of_pain_data import label_sound
from silencer_data import native_unit
from skywrath_mage_data import scepter_data
from venomancer_data import buff_data, model_audio, original_effect


def require(body, pattern):
    result = re.search(pattern, body)
    if not result:
        raise ValueError('Obsidian Destroyer source changed: ' + pattern)
    return result


def value(body, pattern, scale=1):
    return integer(require(body, pattern)[1], scale)


def code(body, pattern):
    return rawcode(require(body, pattern)[1])


def floating(bodies, name):
    call = require(bodies[name], r'call UYI\([^\n]+,(\d+),.+?,([\d.]+),(\d+),(\d+),(\d+),(\d+)\)')
    velocity = require(bodies['UYI'], r'SetTextTagVelocity\(tt,([\d.]+),([\d.]+)\)')
    return {
        'fontSizeMillionths': integer(call[2], 1000000), 'colorRgba': [integer(call[i]) for i in range(3, 7)],
        'lifetimeMs': integer(call[1], 1000), 'fadeMs': value(bodies['UYI'], r'SetTextTagFadepoint\(tt,(\d+)\)', 1000),
        'velocityMillionths': [integer(velocity[i], 1000000) for i in [1, 2]],
        'height': value(bodies['UYI'], r'SetTextTagPosUnit\(tt,UXI,(\d+)\)'), 'visibility': 'source-visible-to-local-or-observer',
    }


def target_effect(combat, body):
    art = require(body, r'AddSpecialEffectTarget\("([^"]+)",.+?,"([^"]+)"\)')
    return original_effect(combat, art[1], art[2])


def orb_data(combat, bodies, ability):
    hit = bodies['HH4']
    functions = combat.ability_func[ability['id']]
    power = require(hit, r'set d=([\d.]+)\*\((\d+)\+GetUnitAbilityLevel')
    extra = value(hit, r'set d=d\+(\d+)\*GetUnitAbilityLevel', 100)
    marker = code(hit, r'UnitRemoveAbility\(GetTriggerUnit\(\),(\d+)\)')
    if marker not in ability['nativeFields']['BuffID1'].split(',') or 'P6I(GetEventDamageSource(),GetTriggerUnit(),3,d)' not in hit:
        raise ValueError('Arcane Orb event marker or damage mode changed')
    for rank in ability['levels']:
        rank.update({'manaDamageBasisPoints': integer(power[1], 10000) * (integer(power[2]) + rank['rank']), 'summonBonusHundredths': extra * rank['rank']})
    profile = require(bodies['P6I'], r'P9I==3 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+),')
    ability.update({
        'projectile': {'model': combat.resource(functions['Missileart']), 'speed': integer(functions['Missilespeed']), 'homing': functions['MissileHoming'] == '1'},
        'orderOn': functions['Orderon'], 'orderOff': functions['Orderoff'], 'buff': buff_data(combat, marker),
        'manaAddHundredths': value(hit, r'UNIT_STATE_MANA\)\+(\d+)\)', 100),
        'excludedTypes': [rawcode(i) for i in re.findall(r'GetUnitTypeId\(GetTriggerUnit\(\)\)!=(\d+)', hit)],
        'autoRestoreBasisPoints': value(hit, r'UNIT_STATE_MANA\)\+([\d.]+)\*GetUnitState', 10000),
        'damageProfile': {'attack': True, 'ranged': True, 'attackType': profile[1], 'damageType': profile[2]},
        'floatingText': floating(bodies, 'HH4'),
    })


def prison_data(combat, bodies, ability):
    cast, gate = bodies['HL4'], bodies['HN4']
    amount = require(cast, r'Q9I\(GetHeroInt\(P8I,false\),(\d+)\+SUI\*(\d+)\)')
    life = require(cast, r'UnitApplyTimedLife\(I01,(\d+),\(SUI\+(\d+)\)\)')
    if 'TriggerRegisterTimerEvent(t,SUI,false)' not in cast or 'TriggerRegisterUnitEvent(t,P7I,EVENT_UNIT_DEATH)' not in cast:
        raise ValueError('Astral Imprisonment timers changed')
    for level in ability['levels']:
        rank = level['rank']
        level.update({'exchange': integer(amount[1]) + rank * integer(amount[2]), 'durationMs': rank * 1000, 'viewerMs': (rank + integer(life[2])) * 1000})
    proxy = code(cast, r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+),')
    error = code(gate, r'GetObjectName\((\d+)\)')
    ability.update({
        'returnMs': value(cast, r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)', 1000),
        'pauseKey': value(cast, r'GetHandleId\(\(P8I\)\)\),\(\((\d+)\)\)'),
        'unitKey': value(cast, r'SaveUnitHandle\(LY,\(GetHandleId\(P7I\)\),\((\d+)\),\(P8I\)\)'),
        'timedLifeBuff': rawcode(life[1]), 'viewer': native_unit(combat, proxy),
        'disableHelpKey': value(gate, r'GetOwningPlayer\(GetSpellTargetUnit\(\)\)\)\),\((\d+)\)'),
        'error': {'id': error, 'text': clean(combat.strings[error]['Name']), 'sound': 'obsidianDestroyerDisableHelp'},
        'effect': original_effect(combat, require(cast, r'AddSpecialEffect\("([^"]+)"')[1]),
    })


def aura_data(combat, bodies, ability):
    effect, roll = bodies['HE4'], bodies['HH4']
    additions = [rawcode(i) for i in re.findall(r'IA1\(PKI,(\d+)\)', bodies['HG4'])]
    formula = require(effect, r'UNIT_STATE_MANA\)\+\(([\d.]+)\+([\d.]+)\*AK3\)')
    chance = value(roll, r'GetUnitAbilityLevel\(GetEventDamageSource\(\),\d+\)\*(\d+)\)and')
    for level, helper in zip(ability['levels'], additions, strict=True):
        row = combat.tables['AbilityData'][helper]
        if row['code'] != 'AImm' or row['levels'] != '1':
            raise ValueError('Essence Aura helper changed')
        level.update({
            'helper': helper, 'extraManaHundredths': integer(row['DataA1'], 100),
            'restoreBasisPoints': integer(formula[1], 10000) + integer(formula[2], 10000) * level['rank'],
            'orbChance': chance * level['rank'],
        })
    timed = {integer(i): rawcode(v) for i, v in re.findall(r'set T2\[(\d+)\]=(\d+)', bodies['VA1'])}
    count = value(bodies['VA1'], r'set R2=(\d+)')
    ability.update({
        'radius': integer(ability['nativeFields']['Area1']),
        'strictRange': value(effect, r'QVI\(PKI,HF4,(\d+)\)'),
        'chance': value(effect, r'GetRandomInt\(1,100\)<=(\d+)'),
        'buff': buff_data(combat, ability['nativeFields']['BuffID1']), 'proc': target_effect(combat, effect),
        'orbException': code(bodies['HD4'], r'or GetSpellAbilityId\(\)==(\d+)'),
        'timedExclusions': [timed[i] for i in range(1, count + 1)],
        'itemExclusions': sorted({rawcode(v) for v in re.findall(r'set ED0\[EE0\]=(\d+)', bodies['V71'])}),
        'nativeExclusions': sorted({rawcode(v) for v in re.findall(r'id==(\d+)', bodies['V81'])}),
        'explicitExclusions': sorted({rawcode(v) for v in re.findall(r'x==(\d+)', bodies['HB4'])}),
    })


def eclipse_data(combat, bodies, hero_id, ordinary, upgraded):
    cast, hit = bodies['ZI4'], bodies['HR4']
    damage = require(hit, r'UnitDamageTarget\(HF4,P8I,HP4\*HU4,true,false,(\w+),(\w+),')
    radius = require(cast, r'GroupEnumUnitsInRange\(Z51,x,y,(\d+)\+AK3\*(\d+)')
    ring = require(cast, r'x\+\((\d+)\+AK3\*(\d+)\)\*Cos')
    base = require(hit, r'local integer HU4=(\d+)\+(\d+)\*SUI')
    increment = value(hit, r'set HU4=\d+\+\d+\*SUI\+(\d+)')
    thresholds = [integer(v) for v in re.findall(r'set HQ4\[\d+\]=(\d+)', hit)]
    for definition in [ordinary, upgraded]:
        for level, limit in zip(definition['levels'], thresholds, strict=True):
            rank = level['rank']
            level.update({
                'multiplier': integer(base[1]) + integer(base[2]) * rank + (increment if definition is upgraded else 0),
                'radius': integer(radius[1]) + integer(radius[2]) * rank, 'ringRadius': integer(ring[1]) + integer(ring[2]) * rank,
                'drainThreshold': limit, 'scepter': definition is upgraded,
            })
    ordinary.update({
        'scepter': scepter_data(combat, bodies, hero_id, ordinary['id'], upgraded['id']),
        'remainingManaBasisPoints': value(hit, r'UNIT_STATE_MANA\)\*([\d.]+)\)', 10000),
        'angleStep': value(cast, r'DJ1=DJ1\+(\d+)'),
        'effect': original_effect(combat, require(cast, r'AddSpecialEffect\("([^"]+)"')[1]),
        'feedback': target_effect(combat, hit), 'floatingText': floating(bodies, 'HR4'),
        'damageProfile': {'attack': True, 'ranged': False, 'attackType': damage[1], 'damageType': damage[2]},
    })


def build_obsidian_destroyer(combat):
    names = 'main QP1 WF1 ZE1 HB4 HC4 HD4 HE4 HG4 N21 HH4 HZ4 HV4 HW4 HX4 N31 HY4 HK4 HL4 HM4 HN4 HS4 N41 HT4 HR4 Z04 ZI4 N51 IA1 IC1 NNI P6I PJI PZI Q9I QNI QVI TQI UYI UMI V81 VA1 V71 EF1 ED1 EH1 F9O'.split()
    bodies = {name: combat.function(name) for name in names}
    if 'set FDO=ED1(B71)' not in bodies['F9O'] or 'set EJ1=UnitAddItemById(B71,FR0[FDO])' not in bodies['F9O']:
        raise ValueError('Obsidian Destroyer Scepter conversion changed')
    for suffix, target in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for ident, row in string_sections(combat.read('Units\\CommonAbility' + suffix + '.txt')).items():
            target.setdefault(ident, row)
    index = require(bodies['WF1'], r'elseif\(WG1==(\d+)\)then\ncall ExecuteFunc\("N21"\)\ncall ExecuteFunc\("N31"\)\ncall ExecuteFunc\("N41"\)\ncall ExecuteFunc\("N51"\)')[1]
    ident = code(bodies['ZE1'], r'set DC0\[' + index + r'\]=(\d+)')
    hero = combat.unit(ident)
    declared = combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',')
    skills = sorted((i for i in declared if i != 'Aamk'), key=lambda i: integer(combat.ability_func[i]['Buttonpos'].split(',')[0]))
    if skills != [code(bodies[name], r'Get(?:LearnedSkill|SpellAbilityId)\(\)==(\d+)') for name in ['HX4', 'HM4', 'HC4', 'HT4']]:
        raise ValueError('Obsidian Destroyer learning position changed')
    tavern, = [i for i, row in combat.func.items() if ident in row.get('Sellunits', '').split(',')]
    spec = {'key': 'obsidianDestroyer', 'id': ident, 'abilities': skills, 'button': list(map(int, combat.func[ident]['Buttonpos'].split(','))), 'tavern': tavern}
    upgrade = code(bodies['HT4'], r'or GetSpellAbilityId\(\)==(\d+)')
    abilities = {i: combat.ability(i) for i in [*skills, upgrade]}
    for ability, mode in zip(abilities.values(), ['unit', 'unit', 'passive', 'point', 'point'], strict=True):
        ability.update(target=mode, kind='passive' if mode == 'passive' else 'active', animation=combat.ability_func[ability['id']].get('Animnames', ''))
    orb, prison, aura, eclipse, upgraded = abilities.values()
    orb_data(combat, bodies, orb)
    prison_data(combat, bodies, prison)
    aura_data(combat, bodies, aura)
    eclipse_data(combat, bodies, ident, eclipse, upgraded)
    bank = combat.tables['UnitUI'][ident]['unitSound']
    sounds = {'obsidianDestroyer' + event: label_sound(combat, bank + suffix) for event, suffix in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    voices = sorted({path for entry in sounds.values() for path in entry['paths']})
    sounds[prison['error']['sound']] = interface_error_sound(combat, bodies['PZI'])
    roots = {hero['model'], hero['icon'], hero['projectile'], hero['shadow']['texture'], combat.resource(hero['model'][:-4] + '_portrait.mdx')}
    for spell in abilities.values():
        roots.update([spell['icon'], spell['researchIcon'], *spell['effects']])
    for art in [orb['projectile'], orb['buff'], prison['effect'], aura['buff'], aura['proc'], eclipse['effect'], eclipse['feedback']]:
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
        'AEpa B06Y application versus the first positive physical damage and interrupted autocast watch order',
        'Orb projectile speed, ownership, true attack bonuses, 1/100 rounding and mana restoration rolls',
        'AOcl initial fields, spell block, ShowUnit, selection and PauseUnit ordering during imprisonment',
        'B06X native aura activation and linger, 1000 and 1400 visibility boundaries and AImm mana state',
        'AHbz point cast timing, AoE centered selection, hidden target re-entry, damage resistance and Scepter replacement',
        'Original client alternate visibility, sound timing, duration and release of imported effects',
    ]
    return {'heroSpec': spec, 'abilities': abilities, 'voiceFiles': voices, 'explicitSounds': sounds, 'modelSoundEvents': events, 'resourceModels': sorted(models), 'resources': sorted(roots), 'nativeRuntimeObserved': False, 'pendingNativeChecks': pending_native}
