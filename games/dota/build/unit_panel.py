import re

from extract import string_sections


def panel_labels(combat):
    strings = {}
    for source in (r'UI\FrameDef\GlobalStrings.fdf', r'UI\FrameDef\InfoPanelStrings.fdf'):
        text = combat.read(source).decode('utf-8-sig')
        strings.update(re.findall(r'(?m)^\s*(\w+)\s+"([^"]*)"\s*,', text))
    fields = ('damage', 'armor', 'strength', 'agility', 'intellect', 'status')
    labels = {field: strings['COLON_' + field.upper()] for field in fields}
    invulnerable = re.fullmatch(r'\|cff([0-9a-f]{6})(.+)\|r', strings['INVULNERABLE'], re.I)
    labels.update(invulnerable=invulnerable[2], invulnerableColor='#' + invulnerable[1].lower(), level=strings['LEVEL'], levelClass=strings['INFOPANEL_LEVEL_CLASS'], inventory=strings['INVENTORY'])
    return labels


def panel_upgrades(combat, data):
    units = combat.tables['UnitBalance']
    upgrades = combat.tables['UpgradeData']
    ids = set()

    def collect(value):
        if isinstance(value, dict):
            for key in ('id', 'type'):
                ident = value.get(key)
                if isinstance(ident, str) and ident in units:
                    ids.add(ident)
            for item in value.values():
                collect(item)
        elif isinstance(value, list):
            for item in value:
                collect(item)

    collect(data)
    profiles = {}
    classes = {'melee': 'attack', 'ranged': 'attack', 'armor': 'armor'}
    for ident in sorted(ids):
        profile = {'attack': None, 'armor': None}
        for upgrade in units[ident].get('upgrades', '').split(','):
            field = classes.get(upgrades.get(upgrade, {}).get('class'))
            if field and profile[field] is None:
                profile[field] = upgrade
        profiles[ident] = profile
    return profiles


def build_unit_panel(combat, data):
    skins = string_sections(combat.read(r'UI\War3skins.txt'))
    custom = string_sections(combat.read('war3mapSkin.txt').removeprefix(b'\xef\xbb\xbf'))
    skin = {**skins['Default'], **skins['NightElf'], **custom['CustomSkin']}

    def texture(key):
        return combat.resource(skin[key])

    def icons(kind, names, neutral):
        return {name: texture('InfoPanelIcon' + kind + name.title() + ('Neutral' if neutral and not (kind == 'Armor' and name in ('hero', 'divine')) else '')) for name in names}

    attacks = ('unknown', 'normal', 'melee', 'pierce', 'siege', 'magic', 'chaos', 'hero')
    armors = ('unknown', 'small', 'medium', 'large', 'fort', 'normal', 'hero', 'divine', 'none')
    return {
        'attack': icons('Damage', attacks, False),
        'armor': icons('Armor', armors, False),
        'neutralAttack': icons('Damage', attacks, True),
        'neutralArmor': icons('Armor', armors, True),
        'primary': {stat: texture('InfoPanelIconHeroIcon' + stat) for stat in ('STR', 'AGI', 'INT')},
        'bars': {
            'xp': texture('SimpleXpBarConsole'),
            'xpBorder': texture('SimpleXpBarBorder'),
            'hp': texture('SimpleHpBarConsole'),
            'mana': texture('SimpleManaBarConsole'),
            'hpSmall': texture('SimpleHpBarConsoleSmall'),
            'manaSmall': texture('SimpleManaBarConsoleSmall'),
            'xpColor': [139, 0, 131],
            'hpColor': [0, 255, 0],
            'manaColor': [0, 0, 255],
            'backgroundColor': [0, 0, 0],
        },
        'inventoryCover': texture('ConsoleInventoryCoverTexture'),
        'inventoryNoCapacity': texture('ConsoleInventoryNoCapacity'),
        'upgrades': panel_upgrades(combat, data),
        'labels': panel_labels(combat),
    }
