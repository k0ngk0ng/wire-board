from decimal import Decimal

from combat_data import clean, integer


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
    hero['hpLevel1Derived'] = hero['baseHp'] + attributes['STR'] * hero['hpPerStrength']
    hero['manaLevel1Derived'] = hero['baseMana'] + attributes['INT'] * hero['manaPerIntelligence']
    hero['armorHundredths'] = hero['armorBaseHundredths'] + attributes['AGI'] * hero['armorPerAgilityHundredths']
    hero['armor'] = hero['armorHundredths'] / 100
    hero['attackMin'] += attributes[hero['primary']]
    hero['attackMax'] += attributes[hero['primary']]
    return hero
