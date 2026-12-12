import re

from bloodseeker_data import original_sound
from economy_data import clean, integer, rawcode
from extract import model_dependencies
from queen_of_pain_data import label_sound
from venomancer_data import buff_data, model_audio, original_effect


def require(body, pattern):
    found = re.search(pattern, body)
    if found is None:
        raise ValueError('Templar Assassin source changed: ' + pattern)
    return found


def target_effect(combat, body):
    effect = require(body, r'DestroyEffect\(AddSpecialEffectTarget\("([^"]+)",\w+,"([^"]+)"\)\)')
    return original_effect(combat, effect[1], effect[2])


def damage_profile(body, mode):
    call = require(body, r'elseif P9I==' + str(mode) + r' then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+),')
    return {'attackType': call[1], 'damageType': call[2], 'attack': True, 'ranged': True, 'p6iMode': mode}


def timer(body):
    return integer(require(body, r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000)


def trap_data(combat, bodies, definition):
    trap_id = rawcode(require(bodies['AF4'], r'call A54\(CreateUnit\(GetOwningPlayer\(GetTriggerUnit\(\)\),(\d+)')[1])
    trap = combat.unit(trap_id)
    trigger = rawcode(require(bodies['AH4'], r'GetSpellAbilityId\(\)==(\d+)')[1])
    if trigger not in trap['nativeAbilityIds'] or 'Apiv' not in trap['nativeAbilityIds'] or 'ACmi' not in trap['nativeAbilityIds']:
        raise ValueError('Psionic Trap original abilities changed')
    if combat.tables['UnitWeapons'][trap_id].get('weapsOn', '0') != '0':
        raise ValueError('Psionic Trap gained an enabled attack')
    trap.update({'range': 0, 'attackMin': 0, 'attackMax': 0, 'attackProjectileSpeed': 0, 'projectile': None, 'projectileVariants': [], 'detonateAbility': trigger, 'fadeMs': integer(combat.tables['AbilityData']['Apiv']['Dur1'], 1000)})
    limit = require(bodies['A64'], r'GetUnitAbilityLevel\(u,\d+\)\*(\d+)\+(\d+)')
    for rank in definition['levels']:
        rank['limit'] = rank['rank'] * integer(limit[1]) + integer(limit[2])
    thresholds = re.findall(r'if TB2>(\d+) then\nset SUI=(\d+)', bodies['A94'])
    thresholds.reverse()
    slow_id, unordered = [rawcode(value) for value in re.findall(r'call IA1\(I01,(\d+)\)', bodies['A84'])]
    row = combat.tables['AbilityData'][slow_id]
    if [integer(rank) for _, rank in thresholds] != list(range(2, int(row['levels']) + 1)):
        raise ValueError('Trap charge levels changed')
    if re.findall(r'IssueTargetOrder\(I01,"([^"]+)"', bodies['A84']) != ['slow']:
        raise ValueError('Trap helper no longer orders only slow')
    levels = []
    for rank in range(1, int(row['levels']) + 1):
        suffix = str(rank)
        levels.append({'rank': rank, 'moveBasisPoints': integer(row['DataA' + suffix], 10000), 'attackBasisPoints': integer(row.get('DataB' + suffix, 0), 10000), 'durationMs': integer(row['Dur' + suffix], 1000), 'heroDurationMs': integer(row['HeroDur' + suffix], 1000)})
    definition.update({
        'trapId': trap_id,
        'effect': original_effect(combat, require(bodies['A94'], r'AddSpecialEffect\("([^"]+)"')[1]),
        'radius': integer(require(bodies['A94'], r'GroupEnumUnitsInRange\(g,x,y,(\d+),Condition\(function C51\)')[1]),
        'searchRadius': integer(require(bodies['AE4'], r'GetUnitY\(GetTriggerUnit\(\)\),(\d+),Condition\(function AA4\)')[1]),
        'thresholdsMs': [integer(seconds, 1000) for seconds, _ in thresholds],
        'slow': {'id': slow_id, 'levels': levels, 'buff': buff_data(combat, row['BuffID1']), 'nativeFields': row},
        'addedWithoutOrder': unordered,
        'helper': rawcode(require(bodies['A84'], r'CreateUnit\(GetOwningPlayer\(GetTriggerUnit\(\)\),(\d+)')[1]),
    })
    return trap


def build_templar_assassin(combat):
    names = 'main QP1 WF1 IA1 IC1 P6I IO1 QGI QFI QEI UYI UTI SCI SBI NKI NYI NXI CA1 CI1 C51 AO4 A54 A64 A84 A94 AA4 AB4 AE4 AF4 AG4 AH4 AZ4 AV4 SY1 AW4 AR4 BO4 B24 B34 B44 B54 B64 SX1 B74 B84 B94 BA4 BB4 BC4 BD4 SW1 BE4 BF4 BG4 BZ4 BV4 BW4 BX4 SV1'.split()
    bodies = {name: combat.function(name) for name in names}
    if not all('call ExecuteFunc("' + n + '")' in bodies['WF1'] for n in ['SV1', 'SW1', 'SX1', 'SY1']):
        raise ValueError('Missing Templar Assassin initialization')
    hero_id = rawcode(require(bodies['AO4'], r'GetUnitTypeId\(SFI\)!=(\d+)')[1])
    profile = combat.func[hero_id]
    hero = combat.unit(hero_id)
    declared = combat.tables['UnitAbilities'][hero_id]['heroAbilList'].split(',')
    skills = sorted((ident for ident in declared if ident != 'Aamk'), key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    tavern, = [ident for ident, row in combat.func.items() if hero_id in row.get('Sellunits', '').split(',')]
    detonate = rawcode(require(bodies['AZ4'], r'IA1\(GetTriggerUnit\(\),(\d+)')[1])
    spec = {'key': 'templarAssassin', 'id': hero_id, 'button': list(map(int, profile['Buttonpos'].split(','))), 'tavern': tavern, 'abilities': skills, 'auxiliaryAbilities': [{'command': 5, 'abilityId': detonate, 'rankSlot': 3, 'fixedRank': 1, 'cooldownSlot': 4, 'immediateOrder': True}]}
    abilities = {ident: combat.ability(ident) for ident in [*skills, detonate]}
    for ident, target in zip([*skills, detonate], ['none', 'none', 'passive', 'point', 'none'], strict=True):
        abilities[ident].update({'target': target, 'kind': 'passive' if target == 'passive' else 'active', 'animation': combat.ability_func[ident].get('Animnames', '')})
    refraction, meld, blades, traps = [abilities[ident] for ident in skills]
    shield, attack, damage = [rawcode(value) for value in re.findall(r'call IA1\(SFI,(\d+)\)', bodies['BA4'])]
    fields = combat.tables['AbilityData']
    counters = re.findall(r'call SaveInteger\(LY,\(S5I\),\((\d+)\),\(GetUnitAbilityLevel\(SFI,\d+\)\+(\d+)\)\)', bodies['BA4'])
    if len(counters) != 2 or counters[0][1] != counters[1][1] or 'BQO>0 and GetEventDamage()>0' not in bodies['B84']:
        raise ValueError('Refraction independent counters changed')
    for rank in refraction['levels']:
        rank.update({'charges': rank['rank'] + integer(counters[0][1]), 'durationMs': timer(bodies['BA4']), 'attackBonusHundredths': integer(fields[attack]['DataA' + str(rank['rank'])], 100)})
    refraction.update({
        'shieldKey': integer(counters[0][0]), 'attackKey': integer(counters[1][0]),
        'shieldAbility': shield, 'shieldBuff': buff_data(combat, fields[shield]['BuffID1']),
        'attackAbility': attack, 'attackMarker': damage, 'attackBuff': buff_data(combat, fields[damage]['BuffID1']),
        'shieldThresholdHundredths': integer(require(bodies['B74'], r'GetEventDamage\(\)>(\d+) then')[1], 100),
        'lifeThresholdHundredths': integer(require(bodies['QGI'], r'GetUnitState\(SWI,UNIT_STATE_LIFE\)>(\d+)')[1], 100),
        'impact': target_effect(combat, bodies['B74']),
    })
    armor = rawcode(require(bodies['BF4'], r'IA1\(P8I,(\d+)\)')[1])
    damage = require(bodies['BF4'], r'P6I\(P7I,P8I,(\d+),(\d+)\*GetUnitAbilityLevel')
    for rank in meld['levels']:
        rank.update({'armorHundredths': integer(fields[armor]['DataA' + str(rank['rank'])], 100), 'damageHundredths': integer(damage[2], 100) * rank['rank']})
    text = require(bodies['BF4'], r'\)\),(\d+),P8I,([\d.]+),(\d+),(\d+),(\d+),(\d+)\)')
    velocity = require(bodies['UYI'], r'SetTextTagVelocity\(tt,([\d.]+),([\d.]+)\)')
    meld.update({
        'buff': buff_data(combat, meld['nativeFields']['BuffID1']), 'armorAbility': armor, 'effect': target_effect(combat, bodies['BW4']),
        'periodMs': integer(require(bodies['BW4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000),
        'watchMs': timer(bodies['BZ4']), 'armorMs': timer(bodies['BF4']), 'damageProfile': damage_profile(bodies['P6I'], integer(damage[1])),
        'floatingText': {'fontSizeMillionths': integer(text[2], 1000000), 'colorRgba': [integer(text[i]) for i in range(3, 7)], 'lifetimeMs': integer(text[1], 1000), 'fadeMs': integer(require(bodies['UYI'], r'SetTextTagFadepoint\(tt,(\d+)\)')[1], 1000), 'velocityMillionths': [integer(velocity[i], 1000000) for i in [1, 2]], 'height': integer(require(bodies['UYI'], r'SetTextTagPosUnit\(tt,UXI,(\d+)\)')[1]), 'visibility': 'source-visible-to-local-or-observer'},
    })
    upgrade = rawcode(require(bodies['B54'], r'SetPlayerTechResearched\(GetOwningPlayer\(GetTriggerUnit\(\)\),(\d+)')[1])
    tech = combat.tables['UpgradeData'][upgrade]
    if upgrade not in combat.tables['UnitBalance'][hero_id]['upgrades'].split(',') or tech['effect1'] != 'ratr':
        raise ValueError('Psi Blades range upgrade changed')
    half = require(bodies['AR4'], r'local real AP4=\((\d+)\+(\d+)\*SUI\)\*2')
    for rank in blades['levels']:
        rank.update({'rangeBonus': integer(tech['base1']) + integer(tech['mod1']) * (rank['rank'] - 1), 'halfLength': integer(half[1]) + integer(half[2]) * rank['rank']})
    width = require(bodies['AR4'], r'local real AQ4=(\d+)\+(\d+)')
    blades.update({
        'upgrade': upgrade, 'width': integer(width[1]) + integer(width[2]),
        'offset': integer(require(bodies['AR4'], r'\(AP4/2-(\d+)\)')[1]),
        'perpendicularMarginHundredths': integer(require(bodies['AR4'], r'Pow\(y,-1\),([\d.]+)\+AP4/2')[1], 100),
        'minimumHundredths': integer(require(bodies['BO4'], r'GetEventDamage\(\)>(\d+)')[1], 100),
        'impact': target_effect(combat, bodies['AR4']), 'watchMs': timer(bodies['B24']),
        'guardMs': integer(require(bodies['B34'], r'SCI\(P7I,\d+,([\d.]+)\)')[1], 1000),
        'damageProfile': damage_profile(bodies['P6I'], integer(require(bodies['AR4'], r'P6I\(P7I,AU4,(\d+),PAI\)')[1])),
    })
    for definition, fn in [(blades, 'CA1'), (traps, 'C51')]:
        definition['targetFilter'] = {'marker': rawcode(require(bodies[fn], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0')[1]), 'allowedAncients': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]}
    trap = trap_data(combat, bodies, traps)
    trigger = trap['detonateAbility']
    abilities[trigger] = combat.ability(trigger)
    abilities[trigger]['target'] = 'none'
    abilities[detonate]['description'] = clean(combat.ability_strings[trigger]['Ubertip'])
    sound = combat.tables['UnitUI'][hero_id]['unitSound']
    sounds = {'templarAssassin' + event: label_sound(combat, sound + suffix) for event, suffix in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    voices = sorted({path for entry in sounds.values() for path in entry['paths']})
    for ability, name in [('BA4', 'Refraction'), ('BW4', 'Meld')]:
        variable = require(bodies[ability], r'IO1\((\w+),')[1]
        sounds['templarAssassin' + name] = original_sound(combat, bodies['main'], variable)
    roots = {hero['icon'], hero['model'], hero['projectile'], combat.resource(hero['model'][:-4] + '_portrait.mdx'), trap['model'], trap['icon']}
    for entry in abilities.values():
        roots.update([entry['icon'], entry['researchIcon'], *entry['effects']])
    for art in [refraction['attackBuff'], refraction['shieldBuff'], refraction['impact'], meld['effect'], meld['buff'], blades['impact'], traps['effect'], traps['slow']['buff']]:
        roots.update(art[key] for key in ['icon', 'model'] if key in art)
    models = set()
    pending = sorted(path for path in roots if path.endswith('.mdx'))
    while pending:
        model = pending.pop()
        if model in models:
            continue
        models.add(model)
        for path in model_dependencies(combat.read(model)):
            resource = combat.resource(path)
            if resource:
                roots.add(resource)
                if resource.endswith('.mdx'):
                    pending.append(resource)
    events = model_audio(combat, models)
    for entry in [*sounds.values(), *events.values()]:
        roots.update(entry['paths'])
    checks = ['B84 GetEventDamage value during EVENT_PLAYER_UNIT_ATTACKED, attack cancellation and shield event sequencing', 'QGI zero timer modeled at next 50 ms boundary and native life clamp', 'Meld native AOwk movement, fade and spell interruption phase', 'Psi Blades native floating point and group enumeration, zero-vector handling, native damage-type matrix and order against other damage listeners', 'A0RQ immediate order latency, Apiv appearance timing, equal-distance trap ordering and Aslo native application versus spell immunity', 'Original client GPU, text and audio observations']
    return {'heroSpec': spec, 'abilities': abilities, 'summonedUnits': {trap['id']: trap}, 'explicitSounds': sounds, 'voiceFiles': voices, 'modelSoundEvents': events, 'resourceModels': sorted(models), 'resources': sorted(roots), 'nativeRuntimeObserved': False, 'pendingNativeChecks': checks}
