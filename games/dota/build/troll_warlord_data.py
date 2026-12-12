from copy import copy
import hashlib
import json
from pathlib import Path
import re
import struct

from economy_data import clean, integer, rawcode
from extract import string_sections
from hero_data import build_hero
from jakiro_data import original_buff, original_effect, resource_closure
from queen_of_pain_data import label_sound
from venomancer_data import unit_data


def checked(body, pattern):
    match = re.search(pattern, body)
    if not match:
        raise ValueError('Troll Warlord 6.83d source mismatch ' + pattern)
    return match


def timer(body):
    return integer(checked(body, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000)


def bash_data(combat, bash):
    root = Path(__file__).resolve().parents[3]
    path = root / '.local/dota/validation/native-bash/result.json'
    life = root / '.local/dota/validation/native-life-precision/result.json'
    source = path.read_bytes()
    life_source = life.read_bytes()
    facts = json.loads(source)['facts']
    if hashlib.sha256(source).hexdigest() != '839d144b70266b15c5b595f4c95f2e8fb8def0de36ef17f4857e3d86e7f418ed' or facts['abilityClass'] != 'CAbilityBash':
        raise ValueError('Original CAbilityBash proof mismatch')
    if hashlib.sha256(life_source).hexdigest() != '90cfc25cf4085999fa46bee5e37a5bbd7b154fe53230ee48bb7365e7a2c0d98a' or facts['nativeCode'] != bash['nativeFields']['code']:
        raise ValueError('Original AHbh life proof mismatch')
    row = bash['nativeFields']
    for rank in bash['levels']:
        n = str(rank['rank'])
        damage = integer(row['DataC' + n])
        rank.update(chanceBasisPoints=integer(row['DataA' + n], 100), nativeDamageHundredths=damage * 100,
                    nativeDamageBits=struct.unpack('<I', struct.pack('<f', damage))[0], heroStunMs=integer(row['HeroDur' + n], 1000),
                    unitStunMs=integer(row['Dur' + n], 1000))
    bash.update(kind='passive', target='passive', buff=original_buff(combat, row['BuffID1']),
                nativeProducer={'staticConsumerVerified': True, 'runtimeIntegrated': True, 'nativeRuntimeObserved': False,
                                'proofPath': str(path.relative_to(root)), 'proofSha256': hashlib.sha256(source).hexdigest(),
                                'lifeProofPath': str(life.relative_to(root)), 'lifeProofSha256': hashlib.sha256(life_source).hexdigest(),
                                'coefficientNumerators': facts['random']['coefficientNumerators'],
                                'coefficientDenominator': facts['random']['coefficientDenominator'], 'channel': 3,
                                'packet': {'attackTypeIndex': 0, 'damageTypeIndex': 17, 'damageMask': 0x20000, 'nativeDamageFlags': 0}})


def rage_data(combat, bodies, rage, bash, spec):
    row = rage['nativeFields']
    fields = rage['nativeFunctions']
    strings = combat.ability_strings[rage['id']]
    forms = {}
    for rank in rage['levels']:
        n = str(rank['rank'])
        key = row['UnitID' + n]
        if row['DataA' + n] != spec['id']:
            raise ValueError('Original ranged form changed')
        if key not in forms:
            form = build_hero(combat, {**spec, 'id': key})
            if bash['id'] not in form['nativeAbilityIds']:
                raise ValueError('Missing native melee Bash')
            forms[key] = {name: form[name] for name in ['id', 'model', 'portrait', 'range', 'moveSpeed', 'attackMin', 'attackMax',
                          'attackDice', 'attackType', 'weaponType', 'weaponIndex', 'attackTargetTypes', 'attackProjectileSpeed',
                          'attackTimeMs', 'baseAttackTimeMs', 'attackPointMs', 'baseAttackPointMs', 'nativeAbilityIds', 'armorBaseHundredths',
                          'armorHundredths', 'armor', 'baseHp', 'hp', 'hpLevel1Derived', 'animationProperties']}
        rank['form'] = key
    rage.update(forms=forms, bash=bash['id'], rangedIcon=combat.resource(fields['Unart']),
                rangedName=clean(strings['Untip']).split(' - ')[0], rangedDescription=clean(strings['Unubertip']),
                removeBuff=rawcode(checked(bodies['IC4'], r'UnitRemoveAbility\(P7I,(\d+)\)')[1]),
                scriptFunctions='JU1 IB4 ID4 IC4 K01 IE4 IF4'.split())


def blade_data(combat, bodies, skill, ranged):
    script = ('IU4', 'IT4', 'IN4') if ranged else ('IM4', 'IJ4', 'IX4')
    launch, step, impact = [bodies[key] for key in script]
    created = [rawcode(n) for n in re.findall(r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),', launch)]
    axe, = set(created[:-1])
    proxy = created[-1]
    ability = rawcode(checked(launch, r'UnitAddAbility\(I01,(\d+)\)')[1])
    debuff = combat.tables['AbilityData'][ability]
    order = checked(impact, r'IssueTargetOrder\(I01,"([^"]+)",P8I\)')[1]
    if order != combat.ability_func[ability]['Order'] or 'SetUnitOwner(I01,GetOwningPlayer(P8I),false)' not in impact:
        raise ValueError('Whirling Axes proxy owner or order changed')
    splash = checked(impact, r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"')
    radius, = set(re.findall(r',(\d+),Condition\(function CA1\)', step))
    packet = checked(bodies['P6I'], r'P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+)')
    skill.update(axe=axe, proxy=proxy, count=len(created) - 1, periodUs=timer(launch), radius=integer(radius),
                 lastEvaluation=integer(checked(step, r'GetTriggerEvalCount\(t\)>(\d+) then')[1]) + 1,
                 margin=integer(checked(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1]),
                 allowedAncientTypes=[rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
                 excludedMarker=rawcode(checked(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
                 damageProfile={'attack': True, 'ranged': True, 'attackType': packet[1], 'damageType': packet[2], 'p6iMode': 1},
                 impact=original_effect(combat, splash[1], splash[2]),
                 debuff={'ability': ability, 'order': order, 'buff': original_buff(combat, debuff['BuffID1']), 'targetTypes': debuff['targs1'].split(',')})
    if ranged:
        stride = checked(step, r'set d=d\+(\d+)/([\d.]+)')
        skill.update(firstMilliDegrees=-integer(checked(step, r'local real a=.*?-\b([\d.]+)')[1], 1000),
                     stepMilliDegrees=integer(checked(step, r'set a=a\+([\d.]+)')[1], 1000),
                     step=integer(stride[1]) // integer(stride[2]), scriptFunctions='O04 IU4 IT4 IS4 IN4 PTI PUI CA1 CI1 P6I'.split())
        base = integer(checked(impact, r'P6I\(P7I,P8I,1,(\d+)\)')[1], 100)
        rate = 0
        skill['debuff']['casterEffect'] = original_effect(combat, combat.ability_func[ability]['Casterart'])
    else:
        skill.update(turnMilliDegrees=integer(checked(step, r'set a=a\+(\d+)')[1], 1000),
                     separationMilliDegrees=integer(checked(step, r'set a=a\+(\d+)\ncall SetUnitX\(IL4')[1], 1000),
                     outwardEnd=integer(checked(step, r'if GetTriggerEvalCount\(t\)<=(\d+) then')[1]),
                     step=integer(checked(step, r'set d=d\+(\d+)')[1]), scriptFunctions='O04 IM4 IJ4 IY4 IX4 PTI PUI CA1 CI1 P6I'.split())
        base, rate = [integer(value, 100) for value in checked(impact, r'P6I\(P7I,P8I,1,(\d+)\+(\d+)\*SUI\)').groups()]
    for level in skill['levels']:
        n = str(level['rank'])
        level.update(damageHundredths=base + rate * level['rank'], debuffMs=integer(debuff['HeroDur' + n], 1000),
                     unitDebuffMs=integer(debuff['Dur' + n], 1000))
        level['moveBasisPoints' if ranged else 'missBasisPoints'] = integer(debuff['DataA' + n], 10000)


def axes_data(combat, bodies, axes, ranged, melee):
    poll = bodies['OI4']
    melee_keys = checked(poll, r'GetUnitTypeId\(P7I\)==(\d+) or GetUnitTypeId\(P7I\)==(\d+)')
    modes = re.findall(r'GetHandleId\(\(P7I\)\)\),\(\((\d+)\)\)\)\)==1', poll)
    melee_flag, ranged_flag = map(integer, modes)
    axes.update(periodUs=timer(bodies['O14']), meleeFlag=melee_flag, rangedFlag=ranged_flag,
                meleeTypes=[rawcode(i) for i in melee_keys.groups()], rangedType=rawcode(checked(poll, r'elseif GetUnitTypeId\(P7I\)==(\d+)')[1]),
                rangedAbility=ranged['id'], meleeAbility=melee['id'], scriptFunctions='K11 OO4 O14 OI4 O04'.split())
    blade_data(combat, bodies, ranged, True)
    blade_data(combat, bodies, melee, False)
    if ranged['proxy'] != melee['proxy']:
        raise ValueError('Whirling Axes carriers disagree')
    return {key: unit_data(combat, key) for key in [ranged['axe'], melee['axe'], ranged['proxy']]}


def fervor_data(combat, bodies, skill):
    body = bodies['IH4']
    marker = rawcode(checked(body, r'Q6I\(Z4O,\((\d+)\),IW4\)')[1])
    lock = checked(body, r'SCI\(Z4O,(\d+),([\d.]+)\)')
    maximum = integer(checked(body, r'Q9I\(QX2\+1,1\+(\d+)\)')[1])
    row = combat.tables['AbilityData'][marker]
    levels = integer(row['levels'])
    if row['code'] != 'AIas' or levels != 1 + len(skill['levels']) * maximum or integer(checked(body, r'IW4=QX2\+(\d+)\*')[1]) != maximum:
        raise ValueError('Fervor AIas bank disagrees with IH4')
    speeds = [integer(row.get('DataA' + str(n), 0), 10000) for n in range(1, levels + 1)]
    skill.update(kind='passive', target='passive', hotkey=clean(combat.ability_strings[skill['id']].get('Hotkey', '')),
                 marker=marker, gateKey=integer(lock[1]), gateUs=integer(lock[2], 1000000),
                 maximum=maximum, speedBasisPoints=speeds, scriptFunctions='KI1 IG4 IH4 Q6I Q9I QAI SCI SBI NKI NYI NXI'.split())


def trance_data(combat, bodies, skill):
    apply = checked(bodies['I84'], r'AX1\(GetEnumUnit\(\),(\d+),FOI,F1I,(\d+)\)')
    book, buff = [rawcode(value) for value in apply.groups()]
    rows = combat.tables['AbilityData']
    art = rows[book]['DataA1'].split(',')[0]
    properties = combat.ability_func[art]
    hands = [original_effect(combat, properties['TargetArt'], properties[key].replace(',', ' ')) for key in ['Targetattach', 'Targetattach1']]
    skill.update(book=book, art=art, hands=hands, buff=original_buff(combat, buff),
                 radius=integer(checked(bodies['I94'], r'GroupEnumUnitsInRange\(g,0,0,(\d+)')[1]),
                 durationUs=integer(checked(bodies['I94'], r'set F1I=(\d+)')[1], 1000000),
                 allowedAncientTypes=[rawcode(v) for v in re.findall(r'C11==(\d+)', bodies['CI1'])],
                 excludedMarker=rawcode(checked(bodies['CQ1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
                 scriptFunctions='KO1 IA4 I94 I84 CQ1 CI1 AX1 AW1 AZ1'.split())
    for level in skill['levels']:
        effect, aura = rows[book]['DataA' + str(level['rank'])].split(',')
        row = rows[aura]
        if effect != art or row['code'] != 'AOae' or row['BuffID1'] != buff or row['targs1'] != 'self':
            raise ValueError('Original Battle Trance aura mismatch')
        level.update(aura=aura, speedBasisPoints=integer(row['DataB1'], 10000))


def build_troll_warlord(parent):
    combat = copy(parent)
    combat.resources = set()
    combat.ability_func = dict(parent.ability_func)
    combat.ability_strings = dict(parent.ability_strings)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for name in ['Common', 'Item']:
            for key, fields in string_sections(combat.read('Units\\' + name + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(key, fields)
    ident = 'N016'
    names = 'WF1 JU1 K01 KI1 K11 KO1 IB4 IC4 ID4 IE4 IF4 IG4 IH4 IX4 IY4 IJ4 IM4 IN4 IS4 IT4 IU4 O04 OI4 O14 OO4 I84 I94 IA4 CQ1 CA1 CI1 Q6I QAI Q9I SCI SBI NKI NYI NXI PTI PUI UEI IC1 Q1I P6I AX1 AW1 AZ1 IA1'
    bodies = {name: combat.function(name) for name in names.split()}
    point = combat.tables['UnitData'][ident]['points']
    registrations = checked(bodies['WF1'], r'elseif\(WG1==' + point + r'\)then\n([\s\S]+?)elseif')[1]
    tavern, = {unit['type'] for unit in combat.scene['units'] if ident in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    keys = [k for k in combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',') if k != 'Aamk']
    keys.sort(key=lambda k: integer(combat.ability_func[k]['Buttonpos'].split(',')[0]))
    extra = [rawcode(v) for v in re.findall(r'GetSpellAbilityId\(\)==(\d+)', bodies['O04'])]
    extra.append(rawcode(checked(bodies['IC4'], r'SetUnitAbilityLevel\(P7I,(\d+),')[1]))
    aux = [{'command': i, 'abilityId': code, 'rankSlot': 0 if i == 7 else 1, 'cooldownSlot': i} for i, code in enumerate(extra, 5)]
    spec = {'id': ident, 'key': 'trollWarlord', 'tavern': tavern, 'button': [integer(v) for v in combat.func[ident]['Buttonpos'].split(',')],
            'abilities': keys, 'auxiliaryAbilities': aux}
    hero = build_hero(combat, spec)
    appearance = {'sequences': original_effect(combat, hero['model'])['nativeSequences']}
    abilities = {key: combat.ability(key) for key in [*keys, *extra]}
    for spell, mode in zip(abilities.values(), ['none', 'passive', 'passive', 'none', 'point', 'none', 'passive'], strict=True):
        fields = combat.ability_func[spell['id']]
        targets = spell['nativeFields'].get('targs1', '').split(',')
        spell.update(target=mode, targetTypes=[t for t in targets if t and t != '_'], nativeFunctions=fields,
                     animation=fields.get('Animnames', 'spell'), nativeRuntimeObserved=False,
                     researchHotkey=clean(combat.ability_strings[spell['id']].get('Researchhotkey', spell['hotkey'])))
    rage, axes, fervor, trance, ranged, melee, bash = abilities.values()
    bash_data(combat, bash)
    rage_data(combat, bodies, rage, bash, spec)
    units = axes_data(combat, bodies, axes, ranged, melee)
    fervor_data(combat, bodies, fervor)
    trance_data(combat, bodies, trance)
    voice = combat.tables['UnitUI'][ident]['unitSound']
    sounds = {'trollWarlord' + key: label_sound(combat, voice + suffix) for key, suffix in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    metadata, model_sounds = resource_closure(combat, [path for path in combat.resources if path.endswith('.mdx')])
    parent.resources.update(combat.resources)
    return {'heroSpec': spec, 'resolvedHero': hero, 'abilities': abilities, 'appearance': appearance,
            'registrationOrder': re.findall(r'ExecuteFunc\("(\w+)"\)', registrations), 'summonedUnits': units,
            'explicitSounds': sounds, 'modelSoundDependencies': model_sounds, 'modelDependencies': metadata,
            'resources': sorted(combat.resources), 'nativeRuntimeObserved': False,
            'pendingNativeChecks': ['Abrf in-form upgrade and current HP adjustment, animation and zero-delay IC4 ordering.',
                                    'AHbh random instance lifetime across morph, immunity and base attack event order.',
                                    'Whirling Axes 30 ms float32 positions, proxy admission and final cleanup versus 50 ms frames.',
                                    'Attack start suppression timing, Fervor rank changes and retained targets after death.',
                                    'Battle Trance hand attachment overlap, AOae refresh and death or dispel timing.']}
