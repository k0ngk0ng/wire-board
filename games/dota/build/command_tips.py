import csv
from decimal import Decimal
import re

from economy_data import integer
from extract import string_sections


def localized(value):
    return value.encode('latin1').decode('utf-8')


def fields(row):
    return {key.lower(): localized(value) for key, value in row.items()}


def text(row, key):
    return row.get(key, '').strip('"')


def reference(combat, match):
    code, key, modifier = match.groups()
    for table in ['AbilityData', 'UnitBalance', 'UnitWeapons', 'UnitData', 'ItemData']:
        row = combat.tables[table].get(code, {})
        for field, value in row.items():
            if field.lower() == key.lower():
                number = Decimal(value)
                if modifier == '%':
                    number *= 100
                return format(number.normalize(), 'f') if modifier == '.' else str(int(number))
    raise ValueError('Missing original tooltip field ' + match[0])


def resolve(combat, value):
    return re.sub(r'<([A-Za-z0-9]{4}),([A-Za-z0-9]+)(?:,([%.]))?>', lambda match: reference(combat, match), value)


def compact(values):
    while len(values) > 1 and values[-1] == values[-2]:
        values.pop()
    return values


def cards(combat, data):
    source = dict(combat.ability_strings)
    for group in ['Item', 'Common']:
        for code, row in string_sections(combat.read('Units\\' + group + 'AbilityStrings.txt')).items():
            source.setdefault(code, row)
    table = combat.tables['AbilityData']
    learned = {code for hero in data['heroes'].values() for code in hero['abilities']}
    learned.update(hero['attributeAbility']['id'] for hero in data['heroes'].values() if hero.get('attributeAbility'))
    active = set(data['abilities']) | learned
    for unit in data['summonedUnits'].values():
        for code in unit.get('nativeAbilityIds', []):
            if source.get(code, {}).get('Tip', '').strip('" '):
                active.add(code)
    parents = {}
    for code, ability in data['abilities'].items():
        active.update(variant['id'] for variant in ability.get('variants', []))
        active.update(ability.get('runtimeAbilities', []))
        active.update(ability.get('chargeAbilities', []))
        scepter = ability.get('scepter')
        if isinstance(scepter, dict):
            if scepter.get('ability'):
                active.add(scepter['ability'])
                parents[scepter['ability']] = code
            active.update(scepter.get('chargeIds', []))
        if ability.get('passiveIconAbility'):
            active.add(ability['passiveIconAbility'])
    rows = {}

    def strings(key):
        if key not in rows:
            rows[key] = fields(source[key])
        return rows[key]

    def count(key):
        return int(table[key].get('levels', 1))

    def sequence(key, field):
        raw = strings(key).get(field)
        if not raw:
            return ['']
        return next(csv.reader([raw], strict=True))[:count(key)]

    def display_keys(key):
        row, ability = table[key], data['abilities'].get(key, {})
        if row['code'] == 'AIsb':
            return [row['UnitID' + str(i + 1)] for i in range(count(key))]
        title = re.sub(r'\|c[\da-fA-F]{8}|\|r', '', sequence(key, 'tip')[0]).strip()
        if title and title != 'Channel':
            return [key]
        for field in ['runtimeAbilities', 'chargeAbilities', 'charges']:
            charges = ability.get(field)
            if isinstance(charges, list) and charges and isinstance(charges[-1], str):
                return [charges[-1]]
        for field in ['castAbility', 'rangedAbility', 'normalAbility', 'active', 'nativeAbility', 'effectAbility']:
            alternate = ability.get(field)
            if isinstance(alternate, str) and alternate in source:
                return [alternate]
        if ability.get('variants'):
            return [ability['variants'][-1]['id']]
        if key in parents and parents[key] != key:
            return display_keys(parents[key])
        return [key]

    selected = {key: display_keys(key) for key in sorted(active)}
    for ident in {key for group in selected.values() for key in group}:
        selected.setdefault(ident, [ident])
    result = {}
    for key in sorted(selected):
        ids = selected[key]
        maximum = count(key)
        choices = [(ids[min(i, len(ids) - 1)], i if len(ids) == 1 else 0) for i in range(maximum)]
        if key != ids[0] and data['abilities'].get(key, {}).get('effectAbility') == ids[0]:
            choices = [(ids[0], 0)]
        card = {}
        for field in ['tip', 'ubertip', 'unTip', 'unUbertip']:
            series = {ident: sequence(ident, field.lower()) for ident in ids}
            values = [resolve(combat, series[ident][min(i, len(series[ident]) - 1)]) for ident, i in choices]
            if field == 'tip':
                values = [v if v.strip() else text(strings(key), 'name') for v in values]
            if field in ['tip', 'ubertip'] or any(value.strip() for value in values):
                card[field] = compact(values)
        for field, native, scale in [('mana', 'Cost', 1), ('cooldownMs', 'Cool', 1000)]:
            amounts = []
            for ident, i in choices:
                level = min(i + 1, count(ident))
                raw = table[ident].get(native + str(level))
                captured = data['abilities'].get(ident, {}).get('levels', [])
                if not raw or raw in ['_', '-']:
                    amounts.append(captured[level - 1].get(field, 0) if len(captured) >= level else 0)
                else:
                    amounts.append(integer(raw, scale))
            card[field] = compact(amounts)
        for field in ['hotkey', 'unHotkey']:
            value = text(strings(ids[0]), field.lower()) or text(strings(key), field.lower())
            if value:
                card[field] = value
        if key in learned:
            for field in ['researchTip', 'researchUbertip', 'researchHotkey']:
                card[field] = resolve(combat, text(strings(key), field.lower()))
        result[key] = card
    return result


def unit_tip(combat, ident, cost):
    row = fields(combat.strings[ident])
    result = {'tip': text(row, 'tip') or text(row, 'name'), 'ubertip': text(row, 'ubertip'), 'cost': cost}
    hotkey = text(row, 'hotkey')
    if hotkey:
        result['hotkey'] = hotkey
    return result


def build_command_tips(combat, data):
    native = combat.read(r'Units\CommandStrings.txt').decode('utf-8-sig')
    commands = {}
    for name, body in re.findall(r'(?m)^\[([^\]]+)\]([\s\S]*?)(?=^\[|\Z)', native):
        if name not in combat.scene['commands']:
            continue
        row = {key.lower(): value for key, value in re.findall(r'(?m)^(\w+)=([^\r\n]*)', body)}
        commands[name] = {field: text(row, field) for field in ['tip', 'ubertip', 'hotkey']}
    if set(commands) != set(combat.scene['commands']):
        raise ValueError('Missing original command strings')
    heroes = {}
    for key, hero in data['heroes'].items():
        ident = hero['id']
        heroes[key] = unit_tip(combat, ident, int(combat.tables['UnitBalance'][ident]['goldcost']))
    shops = {}
    for shop in data['shopCatalog']:
        for offer in shop['offers'] + shop.get('proxyOnlyOffers', []):
            proxy = offer['proxyId']
            if proxy in shops and shops[proxy]['cost'] != offer['cost']:
                raise ValueError('Conflicting original command price ' + proxy)
            shops[proxy] = unit_tip(combat, proxy, offer['cost'])
    items = {}
    for ident, item in data['itemCatalog'].items():
        row = fields(combat.items[ident])
        tip = {'tip': text(row, 'name'), 'ubertip': text(row, 'ubertip'), 'cost': item['nativeCost']}
        active = item.get('active')
        if active:
            tip['mana'] = active.get('manaCostHundredths', 0) // 100
            tip['cooldownMs'] = active.get('cooldownMs', 0)
        items[ident] = tip
    data['commandTips'] = {'schema': 1, 'abilities': cards(combat, data), 'heroes': heroes, 'shops': shops, 'items': items, 'commands': commands}
    return data['commandTips']
