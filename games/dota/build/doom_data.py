import re

from economy_data import clean, integer, rawcode
from extract import model_dependencies, string_sections
from lion_data import label_sound as ability_sound, lightning_data
from queen_of_pain_data import label_sound
from skywrath_mage_data import scepter_data
from venomancer_data import buff_data, model_audio, original_effect


def require(body, pattern):
    result = re.search(pattern, body)
    if not result:
        raise ValueError('Doom source changed: ' + pattern)
    return result


def value(body, pattern, scale=1):
    return integer(require(body, pattern)[1], scale)


def code(body, pattern):
    return rawcode(require(body, pattern)[1])


def profile(body, mode, index=0):
    part = body.split('if P9I==' + str(mode) + ' then\n', 1)[1].split('elseif P9I', 1)[0]
    attack, damage = re.findall(r'UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+),', part)[index]
    return {'attack': True, 'ranged': True, 'attackType': attack, 'damageType': damage, 'dispatch': mode}


def original_unit(combat, ident):
    result = combat.unit(ident)
    result['unitTypes'] = sorted(set(result['unitTypes'] + ['summoned']))
    result['nativeSequences'] = original_effect(combat, result['model'])['nativeSequences']
    return result


def spell_data(combat, ident, mode):
    fields = combat.tables['AbilityData'][ident]
    functions = combat.ability_func[ident]
    if fields.get('Area1') == 'MBUR':
        combat.tables['AbilityData'][ident] = {**fields, 'Area1': '0'}
        try:
            spell = combat.ability(ident)
        finally:
            combat.tables['AbilityData'][ident] = fields
        spell['nativeFields'] = fields
    else:
        spell = combat.ability(ident)
    spell.update({'target': mode, 'kind': 'passive' if mode == 'passive' else 'active', 'animation': functions.get('Animnames', '')})
    return spell


def eat_data(combat, bodies, spell):
    cast, transfer, timer, gold = (bodies[i] for i in ['TY4', 'TC4', 'TZ4', 'OL1'])
    if 'then\nendif' not in bodies['TJ4'] or 'call TB4(P7I)' not in transfer or 'call ShowUnit(P8I,false)' not in cast:
        raise ValueError('Devour target and replacement flow changed')
    grants = {}
    for target, first, second in re.findall(r'if TD4==(\d+) then\nset TE4=(\d+)(?:\nset TF4=(\d+))?', transfer):
        grants[rawcode(target)] = [rawcode(first)] + ([rawcode(second)] if second else [])
    remove = [rawcode(i) for i in re.findall(r'UnitRemoveAbility\(P7I,(\d+)\)', bodies['TB4'])]
    if set(remove) != {i for ids in grants.values() for i in ids}:
        raise ValueError('Devour remove and transfer sets disagree')
    price = value(timer, r'OL1\(GetOwningPlayer\(SFI\),SFI,(\d+)\*SUI\)')
    for level in spell['levels']:
        level['gold'] = price * level['rank']
    ray = require(cast, r'UGI\("(\w+)".*?GetUnitY\(P8I\),([\d.]+),([\d.]+),([\d.]+),([\d.]+),([\d.]+)\)')
    lightning = lightning_data(combat, ray[1])
    lightning['durationMs'] = integer(ray[6], 1000)
    lightning['color'] = [integer(ray[i], 255) for i in range(2, 6)]
    native = require(cast, r'UnitDamageTarget\(I01,P8I,([\d.]+),true,false,(\w+),(\w+),')
    rgba = require(gold, r'SetTextTagColor\(t,(\d+),(\d+),(\d+),(\d+)\)')
    spell.update({
        'grants': grants, 'removeIds': remove, 'lightning': lightning,
        'progressAbility': code(cast, r'IA1\(SFI,(\d+)\)'),
        'periodMs': value(cast, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000),
        'progressThresholds': [integer(v) for v in re.findall(r'if TH4>(\d+) then', bodies['TG4'])],
        'fontSizeMillionths': value(timer, r'TW4/HP\),([\d.]+)\)', 1000000),
        'proxy': combat.unit(code(cast, r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+),0,0,0\)')),
        'effect': original_effect(combat, require(cast, r'AddSpecialEffect\("([^"]+)"')[1]),
        'execution': {'attackType': native[2], 'damageType': native[3], 'attack': True, 'ranged': False, 'damage': integer(native[1])},
        'removeAbility': code(cast, r'UnitRemoveAbility\(P8I,(\d+)\)'),
        'goldText': {
            'colorRgba': [integer(v) for v in rgba.groups()], 'height': value(gold, r'SetTextTagPosUnit\(t,SWI,(\d+)\)'),
            'lifetimeMs': value(gold, r'SetTextTagLifespan\(t,([\d.]+)\)', 1000),
            'fadeMs': value(gold, r'SetTextTagFadepoint\(t,([\d.]+)\)', 1000),
            'fontSizeMillionths': value(gold, r'I2S\(ROI\),([\d.]+)\)', 1000000),
            'velocityMillionths': [0, value(gold, r'SetTextTagVelocity\(t,0,([\d.]+)\)', 1000000)],
            'visibility': 'owner-only',
        },
        'frostMoveBasisPoints': integer(combat.misc['FrostMoveSpeedDecrease'], 10000),
        'frostAttackBasisPoints': integer(combat.misc['FrostAttackSpeedDecrease'], 10000),
    })


def borrowed_data(combat, ident):
    fields = combat.tables['AbilityData'][ident]
    kind = fields['code']
    functions = combat.ability_func[ident]
    mode = {'AOcl': 'unit', 'AUfu': 'unit', 'AHtc': 'none', 'AEmb': 'unit', 'Aprg': 'unit', 'AOsh': 'point', 'Anhe': 'unit', 'AOws': 'none', 'ANto': 'point', 'Arai': 'none', 'Aens': 'unit'}.get(kind, 'passive')
    spell = spell_data(combat, ident, mode)
    spell['description'] = clean(combat.ability_strings[ident].get('Ubertip', '').split('","')[0])
    if functions.get('Orderon'):
        spell.update({'orderOn': functions['Orderon'], 'orderOff': functions['Orderoff'], 'offIcon': combat.resource(functions['Unart'])})
    if functions.get('LightningEffect'):
        spell['lightning'] = [lightning_data(combat, entry) for entry in functions['LightningEffect'].split(',') if entry]
    if fields.get('BuffID1'):
        spell['buffs'] = [buff_data(combat, i) for i in fields['BuffID1'].split(',')]
    if functions.get('Targetart'):
        spell['targetArt'] = original_effect(combat, functions['Targetart'], functions.get('Targetattach', 'origin'))
    if functions.get('Casterart'):
        spell['casterArt'] = original_effect(combat, functions['Casterart'], functions.get('Casterattach', 'origin'))
    if functions.get('Missileart'):
        spell['projectile'] = {**original_effect(combat, functions['Missileart']), 'speed': integer(functions.get('Missilespeed', 0)), 'homing': functions.get('MissileHoming') == '1'}
    if kind == 'AOcl':
        spell.update({'hits': integer(fields['DataB1']), 'damageHundredths': integer(fields['DataA1'], 100), 'reductionBasisPoints': integer(fields['DataC1'], 10000), 'jumpMs': 250})
    elif kind == 'AUfu':
        spell.update({'armorHundredths': integer(fields['DataB1'], 100), 'frostMs': value(spell['description'], r'for (\d+) seconds', 1000)})
    elif kind == 'AHtc':
        spell.update({'damageHundredths': integer(fields['DataA1'], 100), 'moveSlow': integer(fields['DataC1'], 10000), 'attackSlow': integer(fields['DataD1'], 10000)})
    elif kind == 'AEmb':
        spell['burnHundredths'] = integer(fields['DataA1'], 100)
    elif kind == 'Aprg':
        spell.update({'slowDivisor': integer(fields['DataA1']), 'summonDamageHundredths': integer(fields['DataC1'], 100), 'special': original_effect(combat, functions['Specialart'])})
    elif kind == 'AOsh':
        spell.update({'damageHundredths': integer(fields['DataA1'], 100), 'distance': integer(fields['DataC1']), 'finalRadius': integer(fields['DataD1'])})
    elif kind == 'AOcr':
        spell.update({'chanceBasisPoints': integer(fields['DataA1'], 100), 'multiplierBasisPoints': integer(fields['DataB1'], 10000)})
    elif kind == 'Anhe':
        spell['healHundredths'] = integer(fields['DataA1'], 100)
    elif kind == 'AOws':
        spell.update({'damageHundredths': integer(fields['DataA1'], 100), 'unitDurationMs': integer(fields['Dur1'], 1000)})
    elif kind == 'Aven':
        spell.update({'poisonHundredths': integer(fields['DataA1'], 100), 'poisonMs': integer(fields['Dur1'], 1000)})
    elif kind == 'ANto':
        storm = combat.tables['AbilityData']['Atdg']
        slow = combat.tables['AbilityData']['Aasl']
        spell.update({
            'summon': fields['UnitID1'], 'radius': integer(storm['Area1']), 'innerRadius': integer(storm['DataB1']),
            'damageHundredths': integer(storm['DataA1'], 100), 'innerDamageHundredths': integer(storm['DataC1'], 100),
            'moveSlow': -integer(slow['DataA1'], 10000), 'attackSlow': -integer(slow['DataB1'], 10000),
            'slowBuff': buff_data(combat, slow['BuffID1']), 'soundKey': 'doomTornado',
        })
    elif kind == 'Arai':
        spell.update({'summon': fields['UnitID1'], 'count': integer(fields['DataA1']), 'effect': original_effect(combat, functions['Effectart'])})
    elif kind in ['AUau', 'AOac', 'AOae', 'AHad', 'AHab']:
        spell['aura'] = {
            'radius': integer(fields['Area1']), 'hpRegen': integer(fields['DataB1'], 100) if kind == 'AUau' else 0,
            'manaRegen': integer(fields['DataA1'], 100) if kind == 'AHab' else 0,
            'armorHundredths': integer(fields['DataA1'], 100) if kind == 'AHad' else 0,
            'damageBasisPoints': integer(fields['DataA1'], 10000) if kind == 'AOac' else 0,
            'moveBasisPoints': integer(fields.get('DataA1', 0), 10000) if kind == 'AOae' else 0,
            'attackBasisPoints': integer(fields.get('DataB1', 0), 10000) if kind == 'AOae' else 0,
        }
    return spell


def earth_data(combat, bodies, spell):
    rows = combat.tables['AbilityData']
    books = [rawcode(v) for v in re.findall(r'call IA1\(P7I,(\d+)\)', bodies['TS4'])]
    duration = require(bodies['TS4'], r'TriggerRegisterTimerEvent\(t,(\d+)\+(\d+)\*SUI,false\)')
    for level, book in zip(spell['levels'], books, strict=True):
        damage, regen = rows[book]['DataA1'].split(',')
        pulse, boost = rows[damage], rows[regen]
        if pulse['code'] != 'Atdg' or boost['code'] != 'AUau' or boost['targs1'] != 'player,self':
            raise ValueError('Scorched Earth spellbook changed')
        level.update({
            'book': book, 'damageAbility': damage, 'boostAbility': regen,
            'damageHundredths': integer(pulse['DataA1'], 100), 'regenHundredths': integer(boost['DataB1'], 100),
            'moveBasisPoints': integer(boost['DataA1'], 10000), 'radius': integer(pulse['Area1']), 'ownerRadius': integer(boost['Area1']),
            'durationMs': integer(duration[1], 1000) + integer(duration[2], 1000) * level['rank'],
        })
    spell.update({
        'aura': original_effect(combat, combat.ability_func[regen]['Targetart']),
        'damageArt': original_effect(combat, combat.ability_func[damage]['TargetArt']),
        'buff': buff_data(combat, boost['BuffID1']), 'periodMs': 1000,
    })


def curse_data(combat, bodies, primary, upgrade, hero_id):
    source = bodies['TP4']
    for skill, name in [(primary, 'local real PAI'), (upgrade, 'set PAI')]:
        formula = require(source, name + r'=(\d+)\+(\d+)\*SUI')
        for level in skill['levels']:
            level['damageHundredths'] = integer(formula[1], 100) + level['rank'] * integer(formula[2], 100)
            level['upgraded'] = skill is upgrade
        skill['buff'] = buff_data(combat, skill['nativeFields']['BuffID1'])
    limit = require(bodies['TR4'], r'if NPI>(\d+)\*(\d+) then')
    part = bodies['P6I'].split('elseif P9I==7 then')[1].split('elseif')[0]
    primary.update({
        'scepter': scepter_data(combat, bodies, hero_id, primary['id'], upgrade['id']),
        'periodMs': value(bodies['TQ4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000),
        'checkPeriodMs': value(bodies['TQ4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)\ncall TriggerAddCondition\(t,Condition\(function TR4', 1000),
        'rangeLimit': value(bodies['TR4'], r'QLI\(P7I,P8I\)>(\d+)'),
        'outsideLimit': integer(limit[1]) * integer(limit[2]),
        'alternateMarkers': [rawcode(i) for i in re.findall(r'GetUnitAbilityLevel\(P8I,(\d+)\)>0', part)],
        'alternateDamage': profile(bodies['P6I'], 7), 'damageProfile': profile(bodies['P6I'], 7, 1),
    })


def build_doom(combat):
    names = 'main QP1 WF1 ZE1 KP1 KQ1 KU1 L01 T84 TA4 TB4 TC4 TG4 TZ4 TY4 TJ4 TK4 TL4 TM4 TN4 TS4 TT4 TR4 TP4 TQ4 TU4 IA1 IC1 NNI OL1 P6I QDI QLI UGI UFI UMI EF1 ED1 EH1 F9O'.split()
    bodies = {name: combat.function(name) for name in names}
    for suffix, target in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                target.setdefault(ident, row)
    index = require(bodies['WF1'], r'elseif\(WG1==(\d+)\)then\ncall ExecuteFunc\("KP1"\)\ncall ExecuteFunc\("KQ1"\)\ncall ExecuteFunc\("KU1"\)\ncall ExecuteFunc\("L01"\)')[1]
    ident = code(bodies['ZE1'], r'set DC0\[' + index + r'\]=(\d+)')
    hero = combat.unit(ident)
    declared = combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',')
    skills = sorted((i for i in declared if i not in ['Aamk', 'A0NR']), key=lambda i: integer(combat.ability_func[i]['Buttonpos'].split(',')[0]))
    if skills != [code(bodies[fn], r'GetSpellAbilityId\(\)==(\d+)') for fn in ['TM4', 'TT4', 'TA4', 'TU4']]:
        raise ValueError('Doom skill order changed')
    tavern, = [i for i, row in combat.func.items() if ident in row.get('Sellunits', '').split(',')]
    spec = {'key': 'doom', 'id': ident, 'abilities': skills, 'button': list(map(int, combat.func[ident]['Buttonpos'].split(','))), 'tavern': tavern}
    upgrade = code(bodies['TU4'], r'or GetSpellAbilityId\(\)==(\d+)')
    abilities = {i: spell_data(combat, i, mode) for i, mode in zip([*skills, upgrade], ['unit', 'none', 'unit', 'unit', 'unit'], strict=True)}
    eat, earth, death, curse, enhanced = abilities.values()
    eat_data(combat, bodies, eat)
    earth_data(combat, bodies, earth)
    source = bodies['T84']
    divisor = value(source, r'ModuloInteger\(T94,(\d+)-SUI\)')
    for rank in death['levels']:
        rank.update({'divisor': divisor - rank['rank'], 'damageHundredths': integer(death['nativeFields']['DataA' + str(rank['rank'])], 100)})
    func = combat.ability_func[death['id']]
    death.update({
        'exceptionLevel': value(source, r'or T94==(\d+)'),
        'bonusBasisPoints': value(source, r'UNIT_STATE_MAX_LIFE\)\*([\d.]+)', 10000),
        'projectile': {'model': combat.resource(func['Missileart']), 'speed': integer(func['Missilespeed']), 'homing': func['MissileHoming'] == '1'},
        'effect': original_effect(combat, func['TargetArt']),
        'bonusEffect': original_effect(combat, require(source, r'AddSpecialEffectTarget\("([^"]+)"')[1], 'chest'),
        'damageProfile': profile(bodies['P6I'], 1),
    })
    curse_data(combat, bodies, curse, enhanced, ident)
    controls = {}
    for offset, item in enumerate([eat['progressAbility'], *eat['removeIds']]):
        spell = spell_data(combat, item, 'passive') if offset == 0 else borrowed_data(combat, item)
        abilities[item] = spell
        controls[item] = {'command': offset + 5, 'abilityId': item, 'rankSlot': 0, 'fixedRank': 1, 'cooldownSlot': offset + 4}
    spec['auxiliaryAbilities'] = list(controls.values())
    eat['commandById'] = {name: row['command'] for name, row in controls.items()}
    summons = {spell['summon']: original_unit(combat, spell['summon']) for spell in abilities.values() if 'summon' in spell}
    bank = combat.tables['UnitUI'][ident]['unitSound']
    sounds = {'doom' + event: label_sound(combat, bank + suffix) for event, suffix in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    voices = sorted({path for entry in sounds.values() for path in entry['paths']})
    storm, = [entry for entry in abilities.values() if entry['nativeFields']['code'] == 'ANto']
    sounds[storm['soundKey']] = ability_sound(combat, storm['buffs'][0]['nativeFunctions']['Effectsoundlooped'], True)
    roots = {hero['model'], hero['icon'], hero['shadow']['texture']}
    def add_paths(entry):
        if isinstance(entry, list):
            for item in entry:
                add_paths(item)
        elif isinstance(entry, dict):
            for name, value in entry.items():
                if name in ['nativeFields', 'nativeFunctions']:
                    continue
                if name in ['texture', 'icon', 'model', 'offIcon', 'researchIcon', 'projectile'] and isinstance(value, str):
                    roots.add(value)
                if name == 'effects' and isinstance(value, list):
                    roots.update(path for path in value if path)
                if isinstance(value, (list, dict)):
                    add_paths(value)
    add_paths(abilities)
    add_paths(summons)
    models = set()
    pending = sorted(path for path in roots if path.endswith('.mdx'))
    while pending:
        current = pending.pop()
        if current in models:
            continue
        models.add(current)
        for dependency in model_dependencies(combat.read(current)):
            path = combat.resource(dependency)
            if path:
                roots.add(path)
                if path.endswith('.mdx'):
                    pending.append(path)
    events = model_audio(combat, models)
    for entry in [*events.values(), *sounds.values()]:
        roots.update(entry['paths'])
    pending_native = [
        'Devour native targeting, timed digestion and text tag alignment. TJ4 empty high-level branch has no added rejection',
        'Post-Devour passive and active native orders, interruption and cooldown reset, corpse eligibility and autoselection',
        'AOcl first impact and bounce order, wave width interpolation, poison tick cadence, A1OR slow duration and overlapping aura precedence',
        'ANto channel, Arai corpse removal and summon positions, Aens aerial transition and target classification',
        'Scorched Earth original Atdg and AUau cadence and owner-only effect timing',
        'ANfb projectile and T84 independent bonus relative to spell block and native stun callbacks',
        'ANdo silence, item mute, positive buff purge, last tick ordering, absent count field for nbal and native passive suppression',
        'Original client MDX attachments, text tags, lightning, spatial audio and priority',
    ]
    return {'heroSpec': spec, 'abilities': abilities, 'summonedUnits': summons, 'voiceFiles': voices, 'explicitSounds': sounds, 'modelSoundEvents': events, 'resourceModels': sorted(models), 'resources': sorted(roots), 'nativeRuntimeObserved': False, 'pendingNativeChecks': pending_native}
