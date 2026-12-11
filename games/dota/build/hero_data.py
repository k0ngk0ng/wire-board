from decimal import Decimal

from combat_data import clean, integer


def attribute_ability(combat, ident):
    ids = [value for value in combat.tables['UnitAbilities'][ident].get('heroAbilList', '').split(',') if value in ['Aamk', 'A0NR']]
    if len(ids) > 1:
        raise ValueError('Original hero has multiple attribute abilities: ' + ident)
    if not ids:
        return None
    raw = ids[0]
    fields = combat.tables['AbilityData'][raw]
    functions = {key.lower(): value for key, value in combat.ability_func[raw].items()}
    strings = combat.ability_strings[raw]
    levels = integer(fields['levels'])
    bonus = integer(fields['DataA1'])
    if any(integer(fields['Data' + channel + str(rank)]) != bonus * rank for rank in range(1, levels + 1) for channel in ['A', 'B', 'C'] if 'Data' + channel + str(rank) in fields):
        raise ValueError('Original attribute ability cumulative bonuses changed: ' + raw)
    return {'id': raw, 'name': clean(strings['Name']), 'levels': levels, 'bonus': bonus, 'minHeroLevel': integer(fields.get('reqLevel', 1)), 'levelSkip': integer(fields.get('levelSkip', 2)), 'icon': combat.resource(functions['art']), 'researchIcon': combat.resource(functions['researchart']), 'button': [integer(value) for value in functions['buttonpos'].split(',')], 'researchButton': [integer(value) for value in functions['researchbuttonpos'].split(',')], 'hotkey': clean(strings['Researchhotkey']), 'description': clean(strings['Researchubertip']), 'hiddenByRank': [bool(integer(fields.get('DataD' + str(rank), 0))) for rank in range(1, levels + 1)], 'nativeBonusFieldsPresent': [all('Data' + channel + str(rank) in fields for channel in ['A', 'B', 'C']) for rank in range(1, levels + 1)], 'simulationProfile': {'missingRankValues': 'retain-existing-uniform-increment-native-default-pending'}}


def build_hero(combat, specification):
    ident = specification['id']
    balance = combat.tables['UnitBalance'][ident]
    weapons = combat.tables['UnitWeapons'][ident]
    functions = combat.func[ident]
    strings = combat.strings[ident]
    hero = combat.unit(ident)
    attributes = {name: int(balance[name]) for name in ['STR', 'AGI', 'INT']}
    gains = {name: integer(balance[name + 'plus'], 100) for name in attributes}
    names = [clean(value) for value in strings.get('Propernames', functions.get('Propernames', strings['Name'])).split(',')]
    portrait = hero['model'][:-4] + '_portrait.mdx'
    hero.update({'key': specification['key'], 'abilities': list(specification['abilities']), 'tavern': specification['tavern'], 'button': list(specification['button']), 'properNames': names, 'properName': names[0], 'primary': balance['Primary'], 'attributesLevel1': attributes, 'attributeGainHundredths': gains, 'attributeGainTenths': {name: value // 10 for name, value in gains.items()}, 'baseHp': int(balance['HP']), 'baseMana': int(balance.get('manaN', 0)), 'hpPerStrength': int(Decimal(combat.misc['StrHitPointBonus'])), 'manaPerIntelligence': int(Decimal(combat.misc['IntManaBonus'])), 'baseAttackTimeMs': hero['attackTimeMs'], 'baseAttackPointMs': hero['attackPointMs'], 'castPointMs': integer(weapons.get('castpt', 0), 1000), 'castBackswingMs': integer(weapons.get('castbsw', 0), 1000), 'selectionScale': functions.get('Scale', combat.tables['UnitUI'][ident].get('scale', '1')), 'portrait': combat.resource(portrait) if combat.store.contains(portrait) else hero['model'], 'armorBaseHundredths': integer(balance.get('def', 0), 100) + integer(combat.misc['AgiDefenseBase'], 100), 'armorPerAgilityHundredths': integer(combat.misc['AgiDefenseBonus'], 100), 'nativeAbilityIds': [value for value in combat.tables['UnitAbilities'][ident].get('abilList', '').split(',') if value and value != '_']})
    if specification.get('auxiliaryAbilities'):
        hero['auxiliaryAbilities'] = [dict(value) for value in specification['auxiliaryAbilities']]
    hero['attributeAbility'] = attribute_ability(combat, ident)
    hero['hpLevel1Derived'] = hero['baseHp'] + attributes['STR'] * hero['hpPerStrength']
    hero['manaLevel1Derived'] = hero['baseMana'] + attributes['INT'] * hero['manaPerIntelligence']
    hero['armorHundredths'] = hero['armorBaseHundredths'] + attributes['AGI'] * hero['armorPerAgilityHundredths']
    hero['armor'] = hero['armorHundredths'] / 100
    hero['attackMin'] += attributes[hero['primary']]
    hero['attackMax'] += attributes[hero['primary']]
    return hero
