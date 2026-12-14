import re

from combat_data import clean
from economy_data import rawcode
from extract import string_sections
from rune_items import ensure_abilities, model_fields


def referenced_buffs(value, field=''):
    if isinstance(value, dict):
        for key, child in value.items():
            if key not in ('nativeAbilities', 'nativeFields', 'sourceObjects', 'nativeFunctions', 'nativeStrings', 'resources'):
                yield from referenced_buffs(child, key)
    elif isinstance(value, list):
        for child in value:
            yield from referenced_buffs(child, field)
    elif isinstance(value, str) and (field in ('id', 'buff', 'buffs', 'buffIds', 'buffId', 'marker', 'markers') or field.endswith('Buff')):
        if re.fullmatch(r'B[a-zA-Z0-9]{3}', value):
            yield value


def timed_buffs(combat):
    abilities = combat.tables['AbilityData']
    warcry = rawcode(re.search(r'AX1\(GetEnumUnit\(\),E1I,1,8,(\d+)\)', combat.function('SK3'))[1])
    for book in re.findall(r'set E1I=(\d+)', combat.function('SL3')):
        if not any(abilities[key].get('BuffID1') == warcry for key in abilities[rawcode(book)]['DataA1'].split(',')):
            raise ValueError('Warcry spellbook lacks original move speed buff')
    strength = rawcode(re.search(r'SetUnitAbilityLevel\(SFI,(\d+),SUI\)', combat.function('SS3'))[1])
    book = abilities[strength]
    caster = {abilities[book['DataA' + str(rank)]]['BuffID1'] for rank in range(1, int(book['levels']) + 1)}
    if len(caster) != 1:
        raise ValueError('Sven damage buff differs by rank')
    headshot = rawcode(re.search(r'call IA1\(P8I,(\d+)\)', combat.function('S33'))[1])
    shrapnel = rawcode(re.search(r'call IA1\(I01,(\d+)\)', combat.function('NS3'))[1])
    return {'warcry': warcry, 'strength': caster.pop(), 'headshot': abilities[abilities[headshot]['DataA1']]['BuffID1'],
            'shrapnel': abilities[shrapnel]['BuffID1']}


def regeneration_buffs(data):
    result = {}
    for entry in data['itemCatalog'].values():
        active = entry.get('active', {})
        if active.get('type') != 'regenerate':
            continue
        ability = entry['nativeAbilities'][active['abilityId']]
        if ability['code'] != 'AIrg':
            continue
        duration = active['durationMs']
        life, mana = (active.get(field, 0) for field in ('hpHundredths', 'manaHundredths'))
        rates = [(amount * 1000 + duration // 2) // duration for amount in (life, mana)]
        key = '/'.join(map(str, rates))
        index = 0 if life and mana else 1 if life else 2
        buff = ability['BuffID1'].split(',')[index]
        if result.setdefault(key, buff) != buff:
            raise ValueError('Ambiguous native regeneration profile')
    return result


def plain(value):
    return clean(value).replace('|n', '\n').strip()


def build_unit_buffs(combat, data):
    timers = timed_buffs(combat)
    regen = regeneration_buffs(data)
    ids = set(timers.values()) | set(regen.values()) | set(data['statuses']) | set(data['spellProtection']['spellBlock']['indicators'])
    for source in [data['abilities'], data['runeRules'], data['powerups']['abilities'], data['roshan']['combat']]:
        ids.update(referenced_buffs(source))
    for entry in data['itemCatalog'].values():
        ids.update(referenced_buffs(entry.get('active')))
        ids.update(referenced_buffs(entry.get('attack')))
    art = dict(combat.ability_func)
    tips = dict(combat.ability_strings)
    for kind in ('Common', 'Item'):
        for section, target in [('Func', art), ('Strings', tips)]:
            target.update(string_sections(combat.read('Units\\' + kind + 'Ability' + section + '.txt')))
    rows = {}
    for code in sorted(ids):
        fields = tips.get(code, {})
        name = plain(fields.get('Bufftip', ''))
        path = plain(art.get(code, {}).get('Buffart', ''))
        if not name or not path or path == '_':
            continue
        if not combat.store.contains(path):
            path = re.sub(r'\.tga$', '', path, flags=re.I)
            if not combat.store.contains(path + '.blp'):
                continue
            path += '.blp'
        icon = combat.resource(path)
        if not icon:
            continue
        description = plain(fields.get('Buffubertip', ''))
        rows[code] = [icon, name, description] if description else [icon, name]
    ensure_abilities(combat)
    effects = {buff: model_fields(combat, buff) for buff in sorted(set(regen.values()))}
    return {'rows': rows, 'timers': timers, 'regeneration': regen, 'regenerationEffects': effects}
