import re

from economy_data import integer, rawcode
from extract import string_sections
from hero_data import build_hero
from jakiro_data import label_sound, original_buff, original_effect, projectile_data, resource_closure
from lion_data import lightning_data


def checked(body, pattern):
    found = re.search(pattern, body)
    if found is None:
        raise ValueError('Pugna map script no longer matches ' + pattern)
    return found


def scepter_profile(combat, bodies, upgraded):
    unit = int.from_bytes(b'H00H', 'big')
    book = rawcode(checked(bodies['EF1'], rf'EE1=={unit} then\nreturn (\d+)')[1])
    upgrade = combat.tables['AbilityData'][book]['DataA1']
    replacement = combat.tables['AbilityData'][upgrade]
    if replacement['DataC1'] != 'A0CC,A02Z' or 'RZ5(1093681987,1093677658)' not in bodies['P25']:
        raise ValueError('Native Pugna Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    ids = set()
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                ids.add(ident)
    return {
        'ability': upgraded['id'], 'levels': upgraded['levels'], 'itemIds': sorted(ids),
        'bookAbility': book, 'upgradeAbility': upgrade, 'replacementFields': replacement,
        'heroItemAlias': checked(bodies['ED1'], rf'EE1=={unit} then\nreturn (\w+)')[1],
    }


def build_pugna(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Item', 'Common']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    functions = 'LK1 LL1 NW AW5 AV5 AH5 AZ5 AC5 AG5 AF5 AE5 AD5 AJ5 AY5 AX5 P6I PJI PZI RKI QGI QFI QEI ED1 EF1 EH1 P25 main'.split()
    bodies = {name: combat.function(name) for name in functions}
    skills = combat.tables['UnitAbilities']['H00H']['heroAbilList'].split(',')
    abilities = {ident: combat.ability(ident) for ident in skills if ident != 'Aamk'}
    order = sorted(abilities, key=lambda ident: abilities[ident]['button'][0])
    if order != ['A0MT', 'A2TD', 'A09D', 'A0CC']:
        raise ValueError('Original Pugna skill order changed')
    taverns = {unit['type'] for unit in combat.scene['units'] if 'H00H' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Expected one Pugna tavern')
    spec = {'id': 'H00H', 'key': 'pugna', 'tavern': next(iter(taverns)), 'button': list(map(int, combat.func['H00H']['Buttonpos'].split(','))), 'abilities': order}
    hero = build_hero(combat, spec)
    upgraded_id = rawcode(checked(bodies['AJ5'], r'or GetSpellAbilityId\(\)==(\d+)')[1])
    abilities[upgraded_id] = combat.ability(upgraded_id)
    for ident, entry in abilities.items():
        fields = combat.ability_func[ident]
        entry.update(target={'A0MT':'point', 'A09D':'none'}.get(ident, 'unit'), nativeFunctions=fields, animation=fields.get('Animnames', 'spell'), targetTypes=entry['nativeFields']['targs1'].split(','))
    blast, banish, ward, drain = (abilities[ident] for ident in order)
    pending = [
        'AHbz release and native WispExplode scatter, structure rounding, cap and ethereal resistance order',
        'AW5 banish proxy admission, target/target-owner native alliance, timer order, overlapping B01N and delayed QFI refund',
        'ANsg ward birth offset, initial mana flare activation and Amfl effect versus spell start timing, visibility and immunity',
        'AF5 original damaged event values after 10000 armor and AD5 zero-delay life restoration versus positive fixed-hit profile',
        'AHdr native first and final tick, transfer versus resisted damage, allied transfer omission and AX5 overflow phase',
        'Original lightning and model attachment timing, loop sounds and particle lifetimes',
    ]
    blast_row = blast['nativeFields']
    blast_art = combat.ability_func[blast_row['EfctID1']]
    for level in blast['levels']:
        index = str(level['rank'])
        level.update(waves=integer(blast_row['DataA' + index]), damageHundredths=integer(blast_row['DataB' + index], 100),
                     shards=integer(blast_row['DataC' + index]), buildingBasisPoints=integer(blast_row['DataD' + index], 10000),
                     capHundredths=integer(blast_row['DataF' + index], 100))
    blast.update(effect=original_effect(combat, blast_art['Effectart']), soundKey='pugnaBlast', pendingNativeChecks=pending[:1])
    first, second = [rawcode(value) for value in re.findall(r'UnitAddAbility\(I01,(\d+)\)', bodies['AV5'])]
    preferred, alternate = [combat.tables['AbilityData'][ident] for ident in (first, second)]
    if 'IsUnitAlly(P8I,GetOwningPlayer(P8I))==true' not in bodies['AV5'] or preferred['BuffID1'] != alternate['BuffID1']:
        raise ValueError('Banish proxy owner test changed')
    exceptions = [rawcode(ident) for ident in re.findall(r'GetUnitTypeId\(GetSpellTargetUnit\(\)\)==(\d+)', bodies['AW5'])]
    for level in banish['levels']:
        index = str(level['rank'])
        level.update(durationMs=integer(preferred['Dur' + index], 1000), moveSlowBasisPoints=integer(preferred['DataA' + index], 10000),
                     alternateSlowBasisPoints=integer(alternate['DataA' + index], 10000))
    effect = original_buff(combat, preferred['BuffID1'])
    banish.update(primaryAbility=first, alternateAbility=second, ownerCheck='target-owner', exceptions=exceptions, buff=effect,
                  damageBasisPoints=integer(combat.misc['EtherealDamageBonus'].split(',')[0], 10000),
                  alliedRefundMillionths=integer(checked(bodies['AH5'], r'QGI\(P8I,GetEventDamage\(\)\*([\d.]+)')[1], 1000000),
                  hostileCorrectionMillionths=integer(checked(bodies['AH5'], r'P6I\(GetEventDamageSource\(\),P8I,1,GetEventDamage\(\)\*([\d.]+)')[1], 1000000),
                  exceptionEffect=original_effect(combat, checked(bodies['AV5'], r'AddSpecialEffect\("([^"]+)"')[1]),
                  exceptionColor=list(map(int, checked(bodies['AV5'], r'SetUnitVertexColor\(P8I,([\d,]+)\)')[1].split(','))),
                  pendingNativeChecks=pending[1:2], scriptFunctions=['LK1', 'AW5', 'AV5', 'AH5', 'AZ5', 'QGI', 'QFI', 'QEI'])
    banish['targetTypes'] = [kind for kind in banish['targetTypes'] if kind != 'organic']
    flare_id, aura_id = [rawcode(value) for value in re.findall(r'SetUnitAbilityLevelSwapped\((\d+),GetSummonedUnit', bodies['AG5'])]
    flare, aura = [combat.tables['AbilityData'][ident] for ident in (flare_id, aura_id)]
    ward_ids = {rawcode(value) for value in re.findall(r'GetUnitTypeId\(GetSummonedUnit\(\)\)==(\d+)', bodies['AC5'])}
    summons = {ident: combat.unit(ident) for ident in sorted(ward_ids)}
    for ident, definition in summons.items():
        definition['nativeSequences'] = original_effect(combat, definition['model'])['nativeSequences']
        definition['selectionScale'] = combat.tables['UnitUI'][ident]['scale']
    for level in ward['levels']:
        index = str(level['rank'])
        unit = ward['nativeFields']['UnitID' + index]
        if unit not in summons or flare['Area' + index] != aura['Area' + index]:
            raise ValueError('Nether Ward summon or aura changed')
        level.update(unit=unit, durationMs=integer(ward['nativeFields']['Dur' + index], 1000), radius=integer(flare['Area' + index]),
                     heroFlareBasisPoints=integer(flare['DataB' + index], 10000), unitFlareBasisPoints=integer(flare['DataA' + index], 10000),
                     heroFlareCapHundredths=integer(flare['DataD' + index], 100), unitFlareCapHundredths=integer(flare['DataC' + index], 100),
                     manaRegenHundredths=integer(aura['DataA' + index], 100))
    hero_hit, unit_hit = [integer(value, 100) for value in re.findall(r'AD5\(I01,GetEventDamage\(\)-([\d.]+)\)', bodies['AF5'])]
    caster_id, target_id = flare['BuffID1'].split(',')
    ward.update(flare=flare_id, aura=aura_id, nativeFlare=flare, nativeAura=aura,
                orderOn=checked(bodies['AG5'], r'IssueImmediateOrder\(GetSummonedUnit\(\),"([^"]+)"')[1],
                fixedHitPoints={'hero': hero_hit, 'unit': unit_hit}, timedBuff=ward['nativeFields']['BuffID1'],
                auraBuff=original_buff(combat, aura['BuffID1']), casterBuff=original_buff(combat, caster_id), targetBuff=original_buff(combat, target_id),
                missile=projectile_data(combat, target_id), impact=original_effect(combat, combat.ability_func[target_id]['Specialart']),
                lightning=lightning_data(combat, combat.ability_func[caster_id]['LightningEffect']),
                pendingNativeChecks=pending[2:4], scriptFunctions=['NW', 'AC5', 'AG5', 'AF5', 'AE5', 'AD5'])
    upgraded = abilities[upgraded_id]
    for definition in [drain, upgraded]:
        row = definition['nativeFields']
        for level in definition['levels']:
            index = str(level['rank'])
            level.update(damageHundredths=integer(row['DataA' + index], 100), periodMs=integer(row['DataC' + index], 1000), breakRange=integer(row['Area' + index]))
    caster_id = rawcode(checked(bodies['AX5'], r'GetUnitAbilityLevel\(P7I,(\d+)\)==0')[1])
    target_id = drain['nativeFields']['BuffID1'].split(',')[4]
    drain.update(scepter=scepter_profile(combat, bodies, upgraded), casterBuff=original_buff(combat, caster_id), targetBuff=original_buff(combat, target_id),
                 lightning=lightning_data(combat, drain['nativeFunctions']['LightningEffect'].split(',')[1]),
                 drainUsesEthereal=integer(combat.misc['DrainUsesEtheralBonus']) == 1, soundKey='pugnaLifeDrain',
                 pendingNativeChecks=pending[4:], scriptFunctions=['LL1', 'AJ5', 'AY5', 'AX5', 'ED1', 'EF1', 'EH1', 'P25'])
    sounds = {}
    for key, row, field in [
        ('pugnaBlast', blast_art, 'Effectsoundlooped'), ('pugnaBanish', banish['nativeFunctions'], 'Effectsound'),
        ('pugnaBanishLoop', effect['nativeFields'], 'Effectsoundlooped'), ('pugnaManaFlare', ward['casterBuff']['nativeFields'], 'Effectsoundlooped'),
        ('pugnaLifeDrain', drain['nativeFunctions'], 'Effectsoundlooped'),
    ]:
        sounds[key] = label_sound(combat, row[field])
        sounds[key]['source']['looping'] = field == 'Effectsoundlooped'
    models = {path for path in combat.resources - before if path.endswith('.mdx')}
    models.update([hero['model'], hero['portrait'], hero['projectile'], *(entry['model'] for entry in summons.values())])
    closure, model_sounds = resource_closure(combat, models)
    return {'heroSpec': spec, 'abilities': abilities, 'summonedUnits': summons,
            'appearance': {'sequences': original_effect(combat, hero['model'])['nativeSequences'], 'nativeGraphics': combat.tables['UnitUI']['H00H']},
            'sourceFunctions': {name: combat.functions[name] for name in functions}, 'resourceClosure': closure, 'modelSoundDependencies': model_sounds,
            'explicitSounds': sounds, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': pending}
