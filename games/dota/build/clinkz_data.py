from copy import copy
import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import model_dependencies, slk
from hero_data import build_hero
from queen_of_pain_data import label_sound
from venomancer_data import buff_data, model_audio, original_effect


def source_match(body, expression):
    result = re.search(expression, body)
    if not result:
        raise ValueError('Missing Clinkz original source expression ' + expression)
    return result


def native_orders(combat):
    engine = (combat.store.root / '.local/dota/source/Game.dll').read_bytes()
    digest = hashlib.sha256(engine).hexdigest()
    if digest != '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c':
        raise ValueError('Unrecognized Warcraft III 1.26a Game.dll')
    pe, = struct.unpack_from('<I', engine, 60)
    sections = pe + 24 + struct.unpack_from('<H', engine, pe + 20)[0]
    rows = [struct.unpack_from('<8sIIII', engine, sections + i * 40) for i in range(struct.unpack_from('<H', engine, pe + 6)[0])]
    base, = struct.unpack_from('<I', engine, pe + 52)
    orders = []
    for offset, label in zip([0x22a672, 0x22a683, 0x22a694], ['flamingarrowstarg', 'flamingarrows', 'unflamingarrows'], strict=True):
        push, address, second_push, number = struct.unpack_from('<BIBI', engine, offset)
        section = next(row for row in rows if row[2] <= address - base < row[2] + row[3])
        name = address - base - section[2] + section[4]
        if (push, second_push) != (104, 104) or not engine.startswith(label.encode() + b'\0', name):
            raise ValueError('Native Searing Arrows order registration changed')
        orders.append({'name': label, 'id': number, 'registrationFileOffset': offset})
    return {'sha256': digest, 'orders': orders, 'runtimeObserved': False}


def bit_objects(combat, main, setter, variable):
    bits = []
    limit = int(source_match(setter, r'set EU1=(\d+)')[1])
    for i in range(limit + 1):
        ident = rawcode(source_match(main, r'(?m)^set ' + variable + r'\[' + str(i) + r'\]=(\d+)$')[1])
        row = combat.tables['AbilityData'][ident]
        value = integer(row['DataA1'])
        if value != 1 << i:
            raise ValueError('Clinkz binary stat object changed: ' + ident)
        bits.append({'id': ident, 'value': value, 'nativeCode': row['code']})
    return bits


def build_clinkz(parent):
    combat = copy(parent)
    combat.resources = set()
    ident = 'E004'
    skills = sorted((i for i in combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',') if i != 'Aamk'), key=lambda i: int(combat.ability_func[i]['Buttonpos'].split(',')[0]))
    tavern, = [i for i, row in combat.func.items() if ident in row.get('Sellunits', '').split(',')]
    spec = {'key': 'clinkz', 'id': ident, 'abilities': skills, 'button': list(map(int, combat.func[ident]['Buttonpos'].split(','))), 'tavern': tavern}
    hero = build_hero(combat, spec)
    names = ['MJ1', 'H34', 'H24', 'MK1', 'HA4', 'H64', 'H44', 'G21', 'G61', 'RYI', 'RWI', 'RXI', 'IA1', 'P6I', 'main', 'EF1']
    bodies = {name: combat.function(name) for name in names}
    abilities = {i: combat.ability(i) for i in skills}
    strafe, arrow, walk, pact = abilities.values()
    for definition, target in zip(abilities.values(), ['none', 'unit', 'none', 'unit'], strict=True):
        definition['target'] = target
        definition['targetTypes'] = [t for t in definition['nativeFields']['targs1'].split(',') if t != '_']
    strafe['buff'] = buff_data(combat, strafe['nativeFields']['BuffID1'])
    for level in strafe['levels']:
        level['attackBasisPoints'] = integer(strafe['nativeFields']['DataB' + str(level['rank'])], 10000)
    native_id = rawcode(source_match(bodies['H24'], r'call IA1\(P7I,(\d+)\)')[1])
    native = combat.ability(native_id)
    f = combat.ability_func[native_id]
    proof = native_orders(combat)
    manual, on, off = proof['orders']
    native.update({'order': manual['name'], 'orderId': manual['id'], 'target': 'unit', 'targetTypes': native['nativeFields']['targs1'].split(','), 'attackModifier': True, 'animation': f['Animnames'], 'projectile': {'model': combat.resource(f['Missileart']), 'speed': integer(f['Missilespeed']), 'homing': f['MissileHoming'] == '1', 'arcExplicit': 'Missilearc' in f}})
    for level in native['levels']:
        level['bonusDamage'] = integer(native['nativeFields']['DataA' + str(level['rank'])])
    arrow.update({'castAbility': native_id, 'hotkey': native['hotkey'], 'variants': [native], 'firstLearnRemoves': rawcode(source_match(bodies['H24'], r'call UnitRemoveAbility\(P7I,(\d+)\)')[1]), 'attackModifier': True, 'autocast': {'onOrder': on['name'], 'offOrder': off['name'], 'onOrderId': on['id'], 'offOrderId': off['id'], 'activateIcon': combat.resource(f['Art']), 'deactivateIcon': combat.resource(f['Unart']), 'defaultEnabled': native_id in combat.tables['UnitAbilities'][ident]['auto'].split(','), 'nativeOrderStatic': proof}})
    walk['buff'] = buff_data(combat, walk['nativeFields']['BuffID1'])
    for level in walk['levels']:
        suffix = str(level['rank'])
        level.update({'fadeMs': integer(walk['nativeFields']['DataA' + suffix], 1000), 'moveBasisPoints': integer(walk['nativeFields']['DataB' + suffix], 10000), 'backstabDamage': integer(walk['nativeFields'].get('DataC' + suffix, 0))})
    for level in pact['levels']:
        for key, variable in [('damage', 'H84'), ('life', 'H94')]:
            formula = source_match(bodies['H64'], r'local integer ' + variable + r'=R2I\(\(([\d.]+)\+([\d.]+)\*SUI\)\*H74\)')
            level[key + 'Formula'] = {'baseBasisPoints': integer(formula[1], 10000), 'perRankBasisPoints': integer(formula[2], 10000)}
    marker = rawcode(source_match(bodies['H64'], r'call IA1\(P7I,(\d+)\)')[1])
    blood = source_match(bodies['H64'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"\)')
    art = combat.ability_func[pact['id']]
    pact.update({'marker': marker, 'buff': buff_data(combat, combat.tables['AbilityData'][marker]['BuffID1']), 'castBuff': buff_data(combat, pact['nativeFields']['BuffID1']), 'blood': original_effect(combat, blood[1], blood[2]), 'casterEffect': original_effect(combat, art['Casterart']), 'targetEffect': original_effect(combat, art['TargetArt'], art['Targetattach']), 'durationMs': integer(source_match(bodies['H64'], r'TriggerRegisterTimerEvent\(t,(\d+),false\)')[1], 1000), 'minimumCasterLifeHundredths': integer(source_match(bodies['HA4'], r'UNIT_STATE_LIFE\)>([\d.]+)')[1], 100), 'targetLifeHundredths': integer(source_match(bodies['H64'], r'SetUnitState\(P8I,UNIT_STATE_LIFE,(\d+)\)')[1], 100), 'excludedTypes': [rawcode(i) for key in ['RWI', 'RXI'] for i in re.findall(r'GetUnitTypeId\(SWI\)==(\d+)', bodies[key])], 'damageBits': bit_objects(combat, bodies['main'], bodies['G21'], 'BS'), 'lifeBits': bit_objects(combat, bodies['main'], bodies['G61'], 'DS'), 'packets': []})
    for mode, amount in re.findall(r'call P6I\(P7I,P8I,(\d+),(\d+)\)', bodies['H64']):
        pair = source_match(bodies['P6I'], r'P9I==' + mode + r' then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+)')
        pact['packets'].append({'mode': int(mode), 'amountHundredths': integer(amount, 100), 'attackType': pair[1], 'damageType': pair[2]})
    voice = combat.tables['UnitUI'][ident]['unitSound']
    sounds = {'clinkz' + name: label_sound(combat, voice + suffix) for name, suffix in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    sound_table = r'UI\SoundInfo\AbilitySounds.slk'
    sound = combat.ability_func[walk['id']]['Effectsound']
    row = slk(combat.read(sound_table))[sound]
    sounds['clinkzWindWalk'] = {'paths': [combat.resource(row['DirectoryBase'].rstrip('\\') + '\\' + name) for name in row['FileNames'].split(',')], 'source': {'source': sound_table, 'label': sound, 'definition': row}}
    resources = set(combat.resources)
    pending = [p for p in resources if p.endswith('.mdx')]
    models = set()
    while pending:
        path = pending.pop()
        if path in models:
            continue
        models.add(path)
        for dependency in model_dependencies(combat.read(path)):
            child = combat.resource(dependency)
            if child and child.endswith('.mdx'):
                pending.append(child)
    events = model_audio(combat, models)
    parent.resources.update(combat.resources)
    return {'heroSpec': spec, 'abilities': abilities, 'appearance': {'nativeProfile': combat.func[ident], 'rawHeroAbilityOrder': combat.tables['UnitAbilities'][ident]['heroAbilList'].split(','), 'sequences': original_effect(combat, hero['model'])['nativeSequences']}, 'explicitSounds': sounds, 'resources': sorted(combat.resources), 'modelSoundEvents': events, 'nativeRuntimeObserved': False, 'pendingNativeChecks': ['Original AHfa projectile arc absent from profile, native attack bonus and order phases, auto attack range, item orbs, target flags and immunity', 'AOwk native BOwk alongside B076, collision phase, purge, instant cast timing and reveal on attack or spell', 'Absk cast order, speed defaults and sustain/release animation', 'Ainf native autocast service and per-target immunity, SetUnitState on a dying unit, data caps, UI and native audiovisual timing']}
