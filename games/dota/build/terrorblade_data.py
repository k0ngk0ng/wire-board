import hashlib
import re

from bloodseeker_data import original_sound
from economy_data import clean, integer, rawcode
from extract import string_sections
from hero_data import build_hero
from jakiro_data import original_buff, original_effect, projectile_data, resource_closure


def checked(body, pattern):
    value = re.search(pattern, body)
    if not value:
        raise ValueError('Terrorblade source changed: ' + pattern)
    return value


def image_data(combat, body, ability):
    proxy = rawcode(checked(body, r'CreateUnit\(GetOwningPlayer\(\w+\),(\d+)')[1])
    image = rawcode(checked(body, r'SetUnitAbilityLevel\(I01,(\d+),SUI\)')[1])
    order = integer(checked(body, r'IssueTargetOrderById\(I01,(\d+),')[1])
    native = combat.tables['AbilityData'][image]
    buff = native['BuffID1']
    if native['code'] != 'AIil':
        raise ValueError('Terrorblade mirror image native base changed')
    for level in ability['levels']:
        n = str(level['rank'])
        level.update(durationMs=integer(native['HeroDur' + n], 1000), unitDurationMs=integer(native['Dur' + n], 1000),
                     outgoingBasisPoints=integer(native['DataA' + n], 10000),
                     incomingBasisPoints=integer(native.get('DataB' + n, 0), 10000))
    ability['image'] = {'id': image, 'buff': buff, 'orderId': order, 'proxy': proxy, 'nativeFields': native,
                        'effect': original_effect(combat, combat.ability_func[image]['Targetart']),
                        'death': original_effect(combat, combat.ability_func[buff]['Specialart'])}


def reflection_data(combat, bodies, spell, blizzard):
    begin, summon = bodies['EY5'], bodies['EX5']
    image_data(combat, begin, spell)
    values = checked(begin, r'AX1\(P8I,(\d+),1,([\d.]+)\+SUI,(\d+)\)')
    book, buff = rawcode(values[1]), rawcode(values[3])
    marker, slow = combat.tables['AbilityData'][book]['DataA1'].split(',')
    slow_fields = combat.tables['AbilityData'][slow]
    if slow_fields['BuffID1'] != buff or any(level['durationMs'] != integer(values[2], 1000) + level['rank'] * 1000 for level in spell['levels']):
        raise ValueError('Reflection aura or duration changed')
    fields = combat.ability_func[marker]
    art = original_buff(combat, buff)
    attachments = [art['nativeFields']['Targetattach' + (str(i) if i else '')] for i in range(integer(art['nativeFields']['Targetattachcount']))]
    transparency = integer(checked(summon, r'SetUnitVertexColorBJ\(IYO,100,100,100,(\d+)\)')[1])
    if 'PercentTo255(100.0-transparency)' not in blizzard:
        raise ValueError('Warcraft vertex color transparency changed')
    spell.update(
        slowBook=book, slowAbility=slow, markerAbility=marker, marker=original_effect(combat, fields['TargetArt'], fields['Targetattach']),
        buff=art, attachments=attachments, moveSlowBasisPoints=-integer(slow_fields['DataA1'], 10000),
        attackSlowBasisPoints=-integer(slow_fields['DataB1'], 10000), excludedTypes=[rawcode(value) for value in re.findall(r'id==(\d+)', bodies['BJ1'])],
        locust=rawcode(checked(summon, r'UnitAddAbility\(IYO,(\d+)\)')[1]),
        speed=integer(checked(summon, r'SetUnitMoveSpeed\(IYO,(\d+)\)')[1]),
        offset=[integer(value) for value in checked(summon, r'GetUnitX\(P8I\)\+(\d+),GetUnitY\(P8I\)\+(\d+)').groups()],
        opacityByte=(100 - transparency) * 255 // 100,
        periodMs=integer(checked(summon, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000),
        soundKey='terrorbladeReflection', scriptFunctions='M11 EJ5 EY5 EX5 EW5 AX1 AW1 AZ1 BJ1 RKI IO1'.split())


def morph_data(combat, spell, hero, spec, sequences):
    forms = []
    for level in spell['levels']:
        n = str(level['rank'])
        ident = spell['nativeFields']['UnitID' + n]
        original = build_hero(combat, {**spec, 'id': ident})
        native = combat.func[ident]
        if spell['nativeFields']['DataA' + n] != hero['id'] or original['model'] != hero['model']:
            raise ValueError('Metamorphosis form changed')
        fields = ['id', 'name', 'model', 'modelScale', 'selectionScale', 'icon', 'attackMin', 'attackMax', 'attackDice', 'attackType',
                  'attackTimeMs', 'attackPointMs', 'baseAttackTimeMs', 'baseAttackPointMs', 'range', 'weaponType', 'weaponIndex', 'weaponVisual',
                  'attackTargetTypes', 'attackProjectileSpeed', 'nativeAttackProjectileSpeed', 'projectile', 'projectileVariants', 'collision',
                  'castPointMs', 'castBackswingMs', 'moveSpeed', 'sight', 'movementType', 'defaultFlyHeightFixed', 'defaultFlyHeight', 'shadow']
        form = {key: original[key] for key in fields}
        form.update(animationProperties=native['Animprops'].lower().split(','), attachmentAnimationProperties=native['Attachmentanimprops'].lower().split(','))
        forms.append(form)
    spell.update(forms=forms, buff=original_buff(combat, spell['nativeFields']['BuffID1']),
                 enterMs=sequences['morph']['durationMs'], exitMs=sequences['morph alternate']['durationMs'],
                 scriptFunctions='FKO EQO EPO ETO'.split())


def sunder_data(combat, bodies, spell):
    start, swap = bodies['EZ5'], bodies['ED5']
    proxies = re.findall(r'CreateUnit\(GetOwningPlayer\(\w+\),(\d+)', start)
    bolts = re.findall(r'IA1\(I01,(\d+)\)', start)
    if len(set(proxies)) != 1 or len(set(bolts)) != 1 or len(proxies) != len(bolts):
        raise ValueError('Sunder proxy identities changed')
    bolt = rawcode(bolts[0])
    row = combat.tables['AbilityData'][bolt]
    rules = re.findall(r'GetUnitLifePercent\(P8I\)<([\d.]+) and SUI==(\d+) and GetUnitState\(P8I,UNIT_STATE_LIFE\)>(\d+) then\ncall SetUnitLifePercentBJ\(P8I,([\d.]+)\)', swap)
    if len(rules) != len(spell['levels']) or len(set(rule[2] for rule in rules)) != 1:
        raise ValueError('Sunder health ratio thresholds changed')
    for cutoff, rank, guard, replacement in rules:
        spell['levels'][integer(rank) - 1].update(cutoffBasisPoints=integer(cutoff, 100), replacementBasisPoints=integer(replacement, 100))
    spell.update(
        casterMinimumBasisPoints=integer(checked(swap, r'local real EG5=([\d.]+)')[1], 10000),
        targetGuardHundredths=integer(rules[0][2], 100), proxy=rawcode(proxies[0]), proxyCount=len(proxies), proxyAbility=bolt,
        proxyOrder=checked(start, r'IssueTargetOrder\(I01,"([^"]+)"')[1], proxyMs=integer(checked(start, r'UnitApplyTimedLife\(I01,\d+,([\d.]+)')[1], 1000),
        missile=projectile_data(combat, bolt), impact=original_effect(combat, combat.ability_func[bolt]['SpecialArt']),
        stunMs=integer(row['HeroDur1'], 1000), stunBuff=row['BuffID1'], nativeProxy=row,
        scriptFunctions='MI1 EV5 EZ5 EH5 ED5'.split())


def build_terrorblade(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = 'M11 EJ5 EY5 EX5 EW5 AX1 AW1 AZ1 BJ1 RKI M21 EQ5 EU5 M41 EN5 EL5 EK5 FKO EQO EPO ETO MI1 EV5 EZ5 EH5 ED5 IO1 main'.split()
    bodies = {name: combat.function(name) for name in names}
    blizzard = combat.read(r'Scripts\Blizzard.j')
    abilities = {ident: combat.ability(ident) for ident in combat.tables['UnitAbilities']['Eevi']['heroAbilList'].split(',') if ident != 'Aamk'}
    order = sorted(abilities, key=lambda key: abilities[key]['button'][0])
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Eevi' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if order != ['A2KZ', 'A0H4', 'A1RI', 'A07Q'] or len(taverns) != 1:
        raise ValueError('Original Soul Keeper command order changed')
    spec = {'key': 'terrorblade', 'id': 'Eevi', 'tavern': next(iter(taverns)), 'button': list(map(int, combat.func['Eevi']['Buttonpos'].split(','))), 'abilities': order}
    hero = build_hero(combat, spec)
    sequences = original_effect(combat, hero['model'])['nativeSequences']
    pending = [
        'AOcl targeting and immunity, native A24K lacking DataB, Aloc pathing and EX5 vertex opacity and attachment timing',
        'ANcl 200ms release, AIil placement and attribute, HP, damage and transformation inheritance across morph boundaries',
        'ANcr conversion timing, original Morph and Morph Alternate tracks, FKO ranged and melee inventory aliases, death and selection portrait transitions',
        'Acri target admission, independent A07R native effect and mini-stun phase, saved health percentages and native binary32 cutoffs',
        'Original positional ZigguratUpgradeWhat sound attenuation and animation sound timing',
    ]
    for index, ident in enumerate(order):
        fields = combat.ability_func[ident]
        abilities[ident].update(target='unit' if index in [0, 3] else 'none', nativeFunctions=fields,
                                animation=fields.get('Animnames', 'morph' if index == 2 else 'spell'),
                                targetTypes=abilities[ident]['nativeFields']['targs1'].split(','),
                                researchHotkey=clean(combat.ability_strings[ident].get('Researchhotkey', '')),
                                pendingNativeChecks=[pending[index], pending[-1]])
    reflect, conjure, morph, sunder = [abilities[key] for key in order]
    reflection_data(combat, bodies, reflect, blizzard.decode('latin1'))
    image_data(combat, bodies['EU5'], conjure)
    conjure.update(excludedSummonMarker=rawcode(checked(bodies['EL5'], r'GetUnitAbilityLevel\(GetSummonedUnit\(\),(\d+)\)')[1]),
                   scriptFunctions='M21 EQ5 EU5 M41 EN5 EL5 EK5'.split())
    morph_data(combat, morph, hero, spec, sequences)
    sunder_data(combat, bodies, sunder)
    variable = checked(bodies['EY5'], r'IO1\((\w+),')[1]
    audio = original_sound(combat, bodies['main'], variable)
    audio['source']['distanceCutoff'] = integer(checked(bodies['main'], r'SetSoundDistanceCutoff\(' + variable + r',([\d.]+)')[1])
    models = {path for path in combat.resources - before if path.endswith('.mdx')}
    models.update([hero['model'], hero['portrait'], hero['projectile'], *(form['projectile'] for form in morph['forms']),
                   reflect['image']['death']['model'], reflect['image']['effect']['model'], reflect['marker']['model'], reflect['buff']['model'],
                   sunder['missile']['model'], sunder['impact']['model']])
    closure, model_sounds = resource_closure(combat, models)
    return {'heroSpec': spec, 'abilities': abilities, 'summonedUnits': {},
            'appearance': {'sequences': sequences, 'nativeGraphics': combat.tables['UnitUI']['Eevi']},
            'sourceFunctions': {name: combat.functions[name] for name in names}, 'blizzardSha256': hashlib.sha256(blizzard).hexdigest(),
            'resourceClosure': closure, 'modelSoundDependencies': model_sounds,
            'explicitSounds': {reflect['soundKey']: audio}, 'resources': sorted(combat.resources - before),
            'nativeRuntimeObserved': False, 'pendingNativeChecks': pending}
