from attack_items import build_attack_items
from disable_items import build_disable_items
from mirror_items import build_mirror_items
from mobility_items import build_mobility_items
from protection_items import build_protection_items
from reaction_items import build_reaction_items
from rune_items import build_rune_items
from summon_items import build_summon_items
from support_items import build_support_items
from utility_items import build_utility_items
from veil_items import build_veil_items


def build_active_items(combat, data):
    catalog = data['itemCatalog']
    families = {
        'attack': build_attack_items,
        'disable': build_disable_items,
        'mirror': build_mirror_items,
        'mobility': build_mobility_items,
        'protection': build_protection_items,
        'reaction': build_reaction_items,
        'rune': build_rune_items,
        'summon': build_summon_items,
        'support': build_support_items,
        'utility': build_utility_items,
        'veil': build_veil_items,
    }
    registered = set()
    for family, build in families.items():
        for ident, definition in build(combat, catalog).items():
            if ident in registered or ident not in catalog:
                raise ValueError('Duplicate or missing original item ' + ident)
            registered.add(ident)
            active = dict(definition, family=family)
            if not active.get('automatic'):
                for key in ['cooldownMs', 'manaCostHundredths', 'castRange']:
                    if type(active.get(key)) is not int or active[key] < 0:
                        raise ValueError('Invalid item value ' + ident + ' ' + key)
            for key in ['abilities', 'summonedUnits', 'explicitSounds']:
                for raw, value in active.pop(key, {}).items():
                    previous = data[key].get(raw)
                    if previous and key == 'summonedUnits' and family == 'summon' and value.get('role') == previous.get('role') == 'courier':
                        data[key][raw] = {**previous, **value}
                        continue
                    if previous and previous != value:
                        raise ValueError('Conflicting item dependency ' + ident + ' ' + raw)
                    data[key][raw] = value
            item = catalog[ident]
            if active['type'] == 'courier':
                active = {**item.get('active', {}), **active}
            item['active'] = active
            item['unresolvedAbilities'] = [code for code in item['unresolvedAbilities'] if code != active.get('abilityId')]
            if ident in data['consumables']:
                data['consumables'][ident]['active'] = active
