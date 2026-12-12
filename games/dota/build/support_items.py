import math
import re

from economy_data import clean, integer, rawcode
from extract import string_sections
from jakiro_data import original_effect, resource_closure
from natures_prophet_data import interface_error_sound


def original(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Original support item expression missing: ' + pattern)
    return match


def build_support_items(combat, catalog):
    before = set(combat.resources)
    for kind in ['Item', 'Common', 'Human', 'Undead', 'Orc', 'Neutral', 'NightElf']:
        fields = string_sections(combat.read('Units\\' + kind + 'AbilityFunc.txt'))
        for ident, row in fields.items():
            combat.ability_func.setdefault(ident, row)
    names = 'main YJO YYO YXO YNO YMO YLO YKO YRO YTO YSO JEO JCO JBO J9O L5O L4O L3O NVO NXO EUO G3O F41 M2O MOO M1O MIO M6O ZQO CS1 CM1 CP1 C81 D01 BJ1 CI1 T2I BU1 P6I PZI SCI SBI AX1 AW1'.split()
    bodies = {name: combat.function(name) for name in names}
    table = combat.tables['AbilityData']
    aliases = {alias: ident for ident, item in catalog.items() for alias in item['aliases']}
    result = {}
    excluded = rawcode(original(bodies['CS1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1])
    allowed = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    style = original(bodies['PZI'], r'DisplayTimedTextToPlayer\(PVI,([-\d.]+),([-\d.]+),([-\d.]+),"\|c([0-9a-fA-F]+)"')
    error_style = {'sound': 'supportError', 'position': [integer(style[i], 100) for i in [1, 2]], 'color': list(bytes.fromhex(style[4])), 'durationMs': integer(style[3], 1000)}

    def fields(ident):
        return {key.lower(): value for key, value in combat.ability_func.get(ident, {}).items()}

    def target_art(ident):
        row = fields(ident)
        return original_effect(combat, row['targetart'], row.get('targetattach') or 'origin')

    def base(item_id, kind, functions, trigger=None):
        item = catalog[item_id]
        ability_id = item['abilities'][0]
        native = item['nativeAbilities'][ability_id]
        if trigger and rawcode(original(bodies[trigger], r'GetSpellAbilityId\(\)==(\d+)')[1]) != ability_id:
            raise ValueError('Mismatched support item trigger ' + item_id)
        cast_fields = fields(ability_id)
        effects = [combat.resource(cast_fields['casterart'])] if cast_fields.get('casterart') else []
        result[item_id] = {
            'type': kind, 'target': 'self', 'abilityId': ability_id, 'effects': effects,
            'nativeVisualFields': combat.ability_func.get(ability_id, {}),
            'cooldownMs': integer(native.get('Cool1', 0), 1000), 'manaCostHundredths': integer(native.get('Cost1', 0), 100),
            'castRange': integer(native.get('Rng1', 0)), 'excludedMarker': excluded,
            'sourceFunctions': [trigger] if trigger else [],
            'sourceHashes': {name: combat.functions[name]['sha256'] for name in functions.split()},
            'nativeRuntimeObserved': False,
        }
        return result[item_id], native

    def aura(ability_id):
        entry = table[ability_id]
        return {'ability': ability_id, 'buff': entry['BuffID1'], 'radius': integer(entry['Area1'])}

    def regeneration(ability_id):
        return {**aura(ability_id), 'hpRegen': integer(table[ability_id]['DataB1'], 100)}

    def radius(name):
        return integer(original(bodies[name], r'GetUnitY\(P7I\),(\d+),Condition')[1])

    def lock(name):
        ident, seconds = original(bodies[name], r'SCI\(GetEnumUnit\(\),(\d+),([\d.]+)\)').groups()
        labels = [clean(combat.strings[rawcode(value)]['Name']) for value in re.findall(r'GetObjectName\((\d+)\)', bodies[name])]
        return {'lock': integer(ident), 'lockMs': integer(seconds, 1000), 'errorParts': labels, 'errorStyle': error_style}

    def block(ability_id):
        row = table[ability_id]
        if row['code'] != 'Assk':
            raise ValueError('Native damage block changed: ' + ability_id)
        return {'ability': ability_id, 'chanceBasisPoints': integer(row['DataA1'], 100), 'minimum': integer(row.get('DataB1', 0), 100), 'reduction': integer(row['DataC1'], 100)}

    for ident, kind in [('I066', 'buckler'), ('I093', 'mekansm')]:
        active, native = base(ident, kind, 'YJO YYO YXO CS1 PZI SCI SBI' if kind == 'mekansm' else '', 'YJO' if kind == 'mekansm' else None)
        active.update({
            'radius': integer(native['Area1']), 'armorHundredths': integer(native['DataA1'], 100),
            'durationMs': integer(native['Dur1'], 1000), 'heroDurationMs': integer(native['HeroDur1'], 1000),
            'buff': native['BuffID1'], 'armorArt': target_art(native['BuffID1']),
        })
    mek = result['I093']
    mek.update({
        **lock('YXO'), 'healRadius': radius('YYO'), 'healHundredths': integer(original(bodies['YXO'], r'UNIT_STATE_LIFE\)\+(\d+)\)')[1], 100),
        'aura': regeneration('A0MR'), 'healArt': target_art(mek['abilityId']),
        'explicitSounds': {'supportError': interface_error_sound(combat, bodies['PZI'])},
    })
    pipe, _ = base('I0K6', 'pipe', 'YRO YTO YSO CP1 CI1 PZI SCI SBI', 'YRO')
    shell_id = rawcode(original(bodies['YTO'], r'UnitAddAbility\(NA0,(\d+)\)')[1])
    shell = table[shell_id]
    buffs = [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(GetEnumUnit\(\),(\d+)\)==0', bodies['YSO'])]
    if buffs != shell['BuffID1'].split(','):
        raise ValueError('Pipe shell buff guard changed')
    pipe.update({
        **lock('YSO'), 'carrier': shell_id, 'radius': radius('YTO'), 'nativeRange': integer(shell['Rng1']),
        'shieldHundredths': integer(shell['DataC1'], 100), 'durationMs': integer(shell['HeroDur1'], 1000),
        'buffs': buffs, 'shieldArt': target_art(buffs[0]), 'allowedAncients': allowed, 'aura': regeneration('A2X1'),
    })
    crimson, _ = base('I0QY', 'crimsonGuard', 'YNO YMO YLO YKO ZQO CS1 PZI SCI SBI', 'YNO')
    book, armor, sphere = [rawcode(value) for value in re.findall(r'IA1\(GetEnumUnit\(\),(\d+)\)', bodies['YLO'])]
    passive_armor, melee, ranged = [rawcode(value) for value in original(bodies['ZQO'], r'==Z40 then\ncall IA1\(SFI,(\d+)\)\nif IsUnitType\(SFI,UNIT_TYPE_MELEE_ATTACKER\)==true then\ncall IA1\(SFI,(\d+)\)[^\n]*\n[^\n]+\nelse\ncall IA1\(SFI,(\d+)\)').groups()]
    sound_path = combat.resource(original(bodies['main'], r'set BG=CreateSound\("([^"]+)"')[1].replace('\\\\', '\\'))
    label = original(bodies['main'], r'SetSoundParamsFromLabel\(BG,"([^"]+)"')[1]
    crimson.update({
        **lock('YLO'), 'radius': radius('YMO'), 'book': book, 'armorAbility': armor, 'effectAbility': sphere,
        'durationMs': integer(original(bodies['YLO'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false')[1], 1000),
        'armorHundredths': integer(table[armor]['DataA1'], 100), 'shieldArt': target_art(sphere),
        'block': block(table[book]['DataA1']), 'melee': block(melee), 'ranged': block(ranged),
        'passiveArmorAbility': passive_armor, 'passiveArmorHundredths': integer(table[passive_armor]['DataA1'], 100),
        'explicitSounds': {'supportCrimson': {'paths': [sound_path], 'source': {'label': label, 'source': 'scripts\\war3map.j', 'looping': False, 'is3d': True}}},
    })
    drum, _ = base('I0NE', 'drum', 'L5O L4O L3O CM1 T2I BJ1 AX1 AW1 NXO EUO', 'L5O')
    spell, status = [rawcode(value) for value in original(bodies['L3O'], r'AX1\(GetEnumUnit\(\),(\d+),1,NL0,(\d+)\)').groups()]
    bonus, auxiliary = table[spell]['DataA1'].split(',')
    empty = original(bodies['NXO'], r'elseif E81==HP0 and GetItemCharges\(AO1\)==0 then[\s\S]*?FD1\(SWI,FR0\[(\w+)\]')[1]
    drum.update({
        'radius': radius('L4O'), 'book': spell, 'modifier': bonus, 'auxiliary': auxiliary, 'buff': status,
        'emptyId': aliases[empty], 'durationMs': integer(original(combat.jass, r'(?m)^constant real NL0=([\d.]+)$')[1], 1000),
        'moveBasisPoints': integer(table[bonus]['DataA1'], 10000), 'attackBasisPoints': integer(table[bonus]['DataB1'], 10000),
        'excludedTypes': [rawcode(value) for value in re.findall(r'id==(\d+)', bodies['BJ1'])],
        'aura': {**aura('A20Q'), 'moveBasisPoints': integer(table['A20Q']['DataA1'], 10000), 'attackBasisPoints': integer(table['A20Q']['DataB1'], 10000), 'art': target_art(table['A20Q']['BuffID1'])},
    })
    shiva, _ = base('I00Z', 'shivasGuard', 'JEO JCO JBO J9O C81 P6I', 'JEO')
    unit_id = rawcode(original(bodies['JCO'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+)')[1])
    unit = combat.unit(unit_id)
    slow_id = rawcode(original(bodies['JCO'], r'UnitAddAbility\(JDO,(\d+)\)')[1])
    slow = table[slow_id]
    last = integer(original(bodies['JBO'], r'exitwhen i>(\d+)')[1])
    divisor = integer(original(bodies['JBO'], r'360\*i/(\d+)\*bj_DEGTORAD')[1])
    hit_path, attach = original(bodies['J9O'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"').groups()
    shiva.update({
        'periodUs': integer(original(bodies['JCO'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000000),
        'steps': integer(original(bodies['JBO'], r'GetTriggerEvalCount\(t\)>(\d+)')[1]),
        'step': integer(original(bodies['JBO'], r'set d=NPI\*(\d+)')[1]),
        'probeRadius': integer(original(bodies['JBO'], r'GroupEnumUnitsInRange\(g,x,y,(\d+),Condition')[1]),
        'offsets': [[round(axis(i * math.tau / divisor) * 1000000) for axis in [math.cos, math.sin]] for i in range(last + 1)],
        'slowAbility': slow_id, 'moveBasisPoints': integer(slow['DataA1'], 10000), 'buff': slow['BuffID1'],
        'durationMs': integer(slow['HeroDur1'], 1000), 'slowArt': target_art(slow['BuffID1']),
        'damageHundredths': integer(original(bodies['J9O'], r'P6I\(P7I,P8I,1,(\d+)\)')[1], 100),
        'damageProfile': {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True},
        'impact': original_effect(combat, hit_path, attach),
        'wave': {**original_effect(combat, unit['model']), 'id': unit_id, 'scale': unit['modelScale'], 'height': integer(unit['defaultFlyHeight']), 'sight': unit['sight']['day'], 'fly': unit['movementType'] == 'fly'},
        'aura': {**aura('A0SY'), 'attackPenalty': -integer(table['A0SY']['DataB1'], 10000), 'art': target_art(table['A0SY']['BuffID1'])},
    })
    switches = dict(re.findall(r'if E81==(\w+) then\nset FF1=A11\(SWI,AO1\)\nset JK=GetItemPlayer\(GetManipulatedItem\(\)\)\ncall RemoveItem\(AO1\)\nset VK=FD1\(SWI,FR0\[(\w+)\]', bodies['NVO']))
    for item_id in ['I067', 'I06A', 'I0P1', 'I0P4']:
        item = catalog[item_id]
        toggle, _ = base(item_id, 'armorAuraToggle', 'NVO')
        alias = item['aliases'][0]
        mana_id, armor_id = item['abilities'][-2:]
        if table[mana_id]['Area1'] != table[armor_id]['Area1'] or switches.get(switches[alias]) != alias:
            raise ValueError('Ring native aura or transformation changed')
        toggle['transformTo'] = aliases[switches[alias]]
        toggle['aura'] = {
            **aura(armor_id), 'manaAbility': mana_id, 'manaBuff': table[mana_id]['BuffID1'],
            'heroesOnlyArmor': 'hero' in table[armor_id]['targs1'].split(','),
            'armorHundredths': integer(table[armor_id]['DataA1'], 100), 'manaRegen': integer(table[mana_id]['DataA1'], 100),
            'art': target_art(table[armor_id]['BuffID1']),
        }
    dust, native = base('I0GH', 'dust', 'M2O MOO M1O MIO BU1 D01 CI1 G3O F41 M6O', 'M2O')
    slow_id = rawcode(original(bodies['MIO'], r'IA1\(P7I,(\d+)\)')[1])
    gem = aliases['GZ0']
    gem_ability = catalog[gem]['abilities'][0]
    indicator = rawcode(original(bodies['G3O'], r'call IA1\(P7I,(\d+)\)')[1])
    ward = rawcode(original(bodies['M6O'], r'set M9O=(\d+)\nset M5I=60\*4')[1])
    ward_ability = next(value for value in combat.tables['UnitAbilities'][ward]['abilList'].split(',') if table.get(value, {}).get('code') == 'Adet')
    dust.update({
        'radius': integer(native['Area1']), 'durationMs': integer(native['HeroDur1'], 1000), 'buff': native['BuffID1'],
        'watchRadius': sum(map(integer, original(bodies['MOO'], r'GetUnitY\(P7I\),(\d+)\+(\d+),Condition').groups())),
        'periodUs': integer(original(bodies['M1O'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000000),
        'slowAbility': slow_id, 'slowBuff': table[slow_id]['BuffID1'], 'moveBasisPoints': -integer(table[slow_id]['DataA1'], 10000),
        'invisibilityMarkers': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['BU1'])],
        'allowedAncients': allowed,
        'gem': {'id': gem, 'courierId': aliases['GV0'], 'ability': gem_ability, 'radius': integer(table[gem_ability]['Rng1']), 'indicator': target_art(indicator), 'dropOnDeath': catalog[gem]['nativeFields']['drop'] == '1'},
        'sentry': {'unit': ward, 'ability': ward_ability, 'radius': integer(table[ward_ability]['Rng1'])},
    })
    models = {value for value in combat.resources - before if value.endswith('.mdx')}
    resource_closure(combat, models)
    return result
