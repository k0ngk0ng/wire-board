import re

from bane_data import original_sound
from economy_data import clean, integer, rawcode
from extract import string_sections
from hero_data import build_hero
from jakiro_data import original_buff, original_effect, projectile_data, resource_closure


def checked(body, pattern):
    value = re.search(pattern, body)
    if not value:
        raise ValueError('Naga Siren source changed: ' + pattern)
    return value


def mirror_data(combat, bodies, spell):
    native, fields = spell['nativeFields'], spell['nativeFunctions']
    for level in spell['levels']:
        n = str(level['rank'])
        level.update(images=integer(native['DataA' + n]), outgoingBasisPoints=integer(native['DataB' + n], 10000),
                     incomingBasisPoints=integer(native['DataC' + n], 10000), splitMs=integer(native['DataD' + n], 1000))
    gate = checked(bodies['B11'], r'SCI\(GetTriggerUnit\(\),(\d+),([\d.]+)\)')
    buff = native['BuffID1']
    spell.update(buff=buff, disjointKey=integer(gate[1]), disjointMs=integer(gate[2], 1000),
                 caster=original_effect(combat, fields['Specialart']), targetArt=original_effect(combat, fields['Targetart']),
                 missile=projectile_data(combat, spell['id']), death=original_effect(combat, combat.ability_func[buff]['Specialart']),
                 scriptFunctions='B11 SCI SBI'.split())


def net_data(combat, bodies, spell):
    proxy = rawcode(checked(bodies['KE3'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])
    ensnare = rawcode(checked(bodies['KE3'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    data = combat.tables['AbilityData'][ensnare]
    air, ground = data['BuffID1'].split(',')
    for level in spell['levels']:
        n = str(level['rank'])
        level.update(rootMs=integer(data['HeroDur' + n], 1000), unitRootMs=integer(data['Dur' + n], 1000))
    spell.update(
        proxy=proxy, proxyAbility=ensnare, nativeProxy=data, orderId=checked(bodies['KE3'], r'IssueTargetOrder\(I01,"([^"]+)"')[1],
        illusionType=rawcode(checked(bodies['KF3'], r'GetUnitTypeId\(GetFilterUnit\(\)\)==(\d+)')[1]),
        illusionRadius=integer(checked(bodies['KZ3'], r'GetUnitY\(SFI\),(\d+),Condition\(function KF3')[1]),
        air=original_buff(combat, air), ground=original_buff(combat, ground), missile=projectile_data(combat, ensnare),
        scriptFunctions='YC1 KV3 KE3 KZ3 KF3 KH3 KG3 NNI'.split())


def tide_data(combat, bodies, spell):
    hit = bodies['K83']
    books = [rawcode(value) for value in re.findall(r' id=(\d+)', hit)]
    formula = checked(hit, r'P6I\(P7I,P8I,1,(\d+)\+(\d+)\*SUI\)')
    for level, book in zip(spell['levels'], books, strict=True):
        marker, armor = combat.tables['AbilityData'][book]['DataA1'].split(',')
        level.update(book=book, armorAbility=armor, armorHundredths=integer(combat.tables['AbilityData'][armor]['DataA1'], 100),
                     damageHundredths=integer(formula[1], 100) + level['rank'] * integer(formula[2], 100))
    fields = combat.ability_func[marker]
    path, location = checked(hit, r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"\)').groups()
    attack = checked(bodies['P6I'], r'if P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,(true|false),(true|false),(\w+),(\w+),')
    spell.update(
        markerAbility=marker, marker=original_effect(combat, fields['TargetArt'], fields['Targetattach']),
        armorExclusions=[rawcode(value) for value in re.findall(r'id==(\d+)', bodies['BJ1'])],
        durationMs=integer(checked(hit, r'AH1\(P8I,id,1,(\d+)\)')[1], 1000),
        radius=sum(integer(value) for value in checked(bodies['KA3'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+)').groups()),
        effect=original_effect(combat, checked(bodies['KA3'], r'AddSpecialEffect\("([^"]+)"')[1]),
        hit=original_effect(combat, path, location),
        excludedAbility=rawcode(checked(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        allowedAncients=[rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
        damageProfile={'p6iMode': 1, 'attack': attack[1] == 'true', 'ranged': attack[2] == 'true', 'attackType': attack[3], 'damageType': attack[4]},
        scriptFunctions='YB1 KD3 KC3 KB3 KA3 K93 K83 CA1 RKI AH1 AG1 BJ1 P6I'.split())


def song_data(combat, bodies, spell, cancel):
    start, tick = bodies['K63'], bodies['K53']
    proxy = rawcode(checked(start, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])
    sleep = rawcode(checked(start, r'UnitAddAbility\(I01,(\d+)\)')[1])
    data = combat.tables['AbilityData'][sleep]
    buffs = [rawcode(value) for value in re.findall(r'UnitRemoveAbility\(GetEnumUnit\(\),(\d+)\)', bodies['K33'])]
    if data['BuffID1'].split(',') != buffs or 'structure' not in data['targs1'] or data['code'] != 'AUsl':
        raise ValueError('Song of the Siren sleep object changed')
    path, point = checked(start, r'AddSpecialEffectTarget\("([^"]+)",P7I,"([^"]+)"\)').groups()
    fields = spell['nativeFunctions']
    spell.update(
        proxy=proxy, sleepAbility=sleep, nativeSleep=data, buffs=buffs, cancel=cancel,
        sleepMs=integer(data['HeroDur1'], 1000), invulnerableMs=integer(data['DataA1'], 1000),
        radius=sum(integer(value) for value in checked(tick, r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+)').groups()),
        periodMs=integer(checked(start, r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000),
        cancelEvaluation=integer(checked(tick, r'GetTriggerEvalCount\(t\)==(\d+)')[1]),
        endEvaluation=integer(checked(tick, r'GetTriggerEvalCount\(t\)>(\d+)')[1]) + 1,
        disableKey=integer(checked(tick, r'LoadInteger\(LY,\(GetHandleId\(P7I\)\),\((\d+)\)')[1]),
        availableValue=integer(checked(tick, r'\)\)==(\d+) then\ncall SetPlayerAbilityAvailable')[1]),
        caster=original_effect(combat, fields['Casterart'], fields['Casterattach']), effect=original_effect(combat, path, point),
        sleep=original_buff(combat, buffs[0]), sleepSpecial=original_buff(combat, buffs[1]), soundKey='nagaSirenSleep',
        scriptFunctions='YA1 K73 K63 K53 K43 K23 K33 C31 IC1 CI1'.split())


def build_naga_siren(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = 'WF1 B11 SCI SBI YC1 KV3 KE3 KZ3 KF3 KH3 KG3 NNI YB1 KD3 KC3 KB3 KA3 K93 K83 CA1 RKI AH1 AG1 BJ1 YA1 K73 K63 K53 K43 K23 K33 C31 IC1 CI1 P6I main'.split()
    bodies = {name: combat.function(name) for name in names}
    abilities = {ident: combat.ability(ident) for ident in combat.tables['UnitAbilities']['HC49']['heroAbilList'].split(',') if ident != 'Aamk'}
    order = sorted(abilities, key=lambda key: abilities[key]['button'][0])
    taverns = {unit['type'] for unit in combat.scene['units'] if 'HC49' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if order != ['A063', 'A24D', 'A2KU', 'A07U'] or len(taverns) != 1:
        raise ValueError('Naga Siren command panel or tavern changed')
    cancel = rawcode(checked(bodies['K53'], r'IA1\(P7I,(\d+)\)')[1])
    abilities[cancel] = combat.ability(cancel)
    abilities[cancel]['description'] = clean(combat.ability_strings[cancel]['Ubertip'].split('","')[0])
    for ident, entry in abilities.items():
        fields = combat.ability_func[ident]
        entry.update(target='unit' if ident == 'A24D' else 'none', nativeFunctions=fields,
                     animation=fields.get('Animnames', 'spell').split(',')[0], targetTypes=entry['nativeFields']['targs1'].split(','),
                     researchHotkey=clean(combat.ability_strings[ident].get('Researchhotkey', '')))
    spec = {'id': 'HC49', 'key': 'nagaSiren', 'tavern': next(iter(taverns)), 'abilities': order,
            'button': list(map(int, combat.func['HC49']['Buttonpos'].split(','))),
            'auxiliaryAbilities': [{'command': 5, 'abilityId': cancel, 'rankSlot': 3, 'cooldownSlot': 5, 'fixedRank': 1}]}
    hero = build_hero(combat, spec)
    mirror, net, tide, song = [abilities[key] for key in order]
    mirror_data(combat, bodies, mirror)
    net_data(combat, bodies, net)
    tide_data(combat, bodies, tide)
    song_data(combat, bodies, song, cancel)
    pending = [
        'A063 split placement and inherited item, health, attack, purging and order behavior during the native AOmi window',
        'KG3 previous global D3I facing, native A0BA tracking and flight, spell immunity, root refresh and status admission',
        'KA3 radius and group ordering, per-book native armor expiry, AH1 duplicate instances and BJ1 exceptions',
        'Native A07T invulnerable structure eligibility, overlapping sleep buffs, registration phase, entry scans and cancel timing',
        'Native effect sequences and death tails, simultaneous model audio and CreepSleepSnoreLoop spatial deduplication',
    ]
    for index, key in enumerate(order):
        abilities[key]['pendingNativeChecks'] = [pending[index], pending[-1]]
    sounds = {song['soundKey']: original_sound(combat, song['sleep']['nativeFields']['Effectsoundlooped'])}
    models = {path for path in combat.resources - before if path.endswith('.mdx')}
    models.update([hero['model'], hero['portrait'], mirror['caster']['model'], mirror['missile']['model'], mirror['targetArt']['model'],
                   mirror['death']['model'], net['missile']['model'], net['air']['model'], net['ground']['model'], tide['effect']['model'],
                   tide['hit']['model'], tide['marker']['model'], song['effect']['model'], song['caster']['model'], song['sleep']['model'], song['sleepSpecial']['model']])
    closure, model_sounds = resource_closure(combat, models)
    return {'heroSpec': spec, 'abilities': abilities, 'summonedUnits': {},
            'appearance': {'sequences': original_effect(combat, hero['model'])['nativeSequences'], 'nativeGraphics': combat.tables['UnitUI']['HC49']},
            'sourceFunctions': {name: combat.functions[name] for name in names}, 'resourceClosure': closure, 'modelSoundDependencies': model_sounds,
            'explicitSounds': sounds, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': pending}
