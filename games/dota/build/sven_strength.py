import re
import struct

from archive import normalize
from economy_data import integer, rawcode
from extract import model_dependencies, slk
from level_up import animation


def require(condition, field):
    if not condition:
        raise ValueError('DotA 6.83d God’s Strength mismatch: ' + field)


def single(pattern, text, field):
    matches = re.findall(pattern, text, re.MULTILINE)
    require(len(matches) == 1, field)
    return matches[0]


def trigger(combat):
    require('call ExecuteFunc("T01")' in combat.function('WF1'), 'T01 startup')
    registration = combat.function('T01')
    require('call UMI(t,EVENT_PLAYER_UNIT_SPELL_EFFECT)\ncall TriggerAddCondition(t,Condition(function SR3))' in registration, 'spell effect')
    spell, unit = single(r'if GetSpellAbilityId\(\)==(\d+) and GetUnitTypeId\(GetTriggerUnit\(\)\)==(\d+) then\ncall ST3\(\)', combat.function('SR3'), 'cast filter')
    require((rawcode(spell), rawcode(unit)) == ('A1WH', 'H001'), 'spell and hero')
    start = combat.function('ST3')
    require('local unit SFI=GetTriggerUnit()' in start and f'local integer SUI=GetUnitAbilityLevel(SFI,{spell})' in start, 'caster and rank')
    require('call UMI(t,EVENT_PLAYER_UNIT_SPELL_EFFECT)\ncall TriggerAddCondition(t,Condition(function SS3))' in start, 'callback')
    require('call SaveUnitHandle(LY,(S5I),(14),(SFI))\ncall SaveInteger(LY,(S5I),(34),(0))\ncall SaveInteger(LY,(S5I),(5),(SUI))' in start, 'stored cast state')
    timers = [integer(seconds, 1000) for seconds in re.findall(r'call TriggerRegisterTimerEvent\(t,([\d.]+),false\)', start)]
    require(start.count('TriggerRegisterTimerEvent') == 2 and timers == [25000, 310], 'independent timers')
    callback = combat.function('SS3')
    require('local unit SFI=(LoadUnitHandle(LY,(S5I),(14)))\nlocal integer NPI=(LoadInteger(LY,(S5I),(34)))\nlocal integer SUI=(LoadInteger(LY,(S5I),(5)))' in callback, 'loaded cast state')
    require('local boolean CK3=SN3(SFI)\nif GetTriggerEventId()!=EVENT_PLAYER_UNIT_SPELL_EFFECT then\nset NPI=NPI+1\ncall SaveInteger(LY,(S5I),(34),(NPI))\nendif' in callback, 'callback count')
    guard = '(GetTriggerEventId()!=EVENT_PLAYER_UNIT_SPELL_EFFECT and NPI>1)'
    require('if' + guard + 'or(GetTriggerEventId()==EVENT_PLAYER_UNIT_SPELL_EFFECT and E31(GetSpellAbilityId())and GetSpellTargetUnit()==SFI)then\nif' + guard + 'then\nif IC1(SFI)==false then' in callback, 'timer-only cleanup')
    require('return GetUnitTypeId(u)<1 or IsUnitType(u,UNIT_TYPE_DEAD)==true' in combat.function('IC1'), 'death condition')
    require('endif\ncall FlushChildHashtable(LY,(S5I))\ncall S0I(t)\nendif\nelseif GetTriggerEventId()!=EVENT_PLAYER_UNIT_SPELL_EFFECT then' in callback, 'trigger disposal')
    cleanup = [rawcode(value) for value in re.findall(r'call UnitRemoveAbility\(SFI,(\d+)\)', callback)]
    require(cleanup == 'A2Z7 A2Z9 A2Z8 A0WO A31E B009 B0DP B0HN B0HO'.split(), 'removal list')
    dispels = [rawcode(value) for value in re.findall(r'IB1==(\d+)', combat.function('E31'))]
    require(dispels == 'AIpg A02V ACpu A18D A1OU AIcy A1SA A2T2'.split(), 'spell event filter')
    return callback, {'ability': rawcode(spell), 'casterType': rawcode(unit), 'delayMs': timers[1], 'durationMs': timers[0],
                      'cleanup': cleanup, 'dispelAbilities': dispels}


def scepter(combat, data, delay):
    alias = single(r'if ES1\(SWI,FR0\[(\w+)\]\)!=null then\nreturn true', combat.function('SN3'), 'scepter check')
    lookup = combat.function('ES1')
    last = single(r'set MLI=0\nloop\nexitwhen MLI>(\d+)\nset UAI=UnitItemInSlot\(SWI,MLI\)', lookup, 'inventory slots')
    require(last == '5' and 'if(UAI!=null)and(GetItemTypeId(UAI)==U9I)then' in lookup and 'set MLI=MLI+1\nendloop' in lookup, 'inventory scan')
    branch = r'elseif EE1==1211117617 or EE1==1211122513 then\nreturn '
    require(alias == 'L50' and single(branch + r'(\w+)', combat.function('ED1'), 'item mapping') == alias, 'hero scepter')
    pattern = r'set FT0\[GO0\]=(\d+)\nset FR0\[GO0\]=(\d+)\nset FP0\[GO0\]=0\nset FQ0\[GO0\]=(\d+)\nset G00\[GO0\]=[^\n]+\nset GI0\[GO0\]=\d+\nset ' + alias + '=GO0'
    ids = single(pattern, combat.function('CHO'), 'scepter definition')
    require(ids == single(pattern, combat.function('main'), 'scepter initialization'), 'duplicate item mapping')
    ground, held, shared = map(rawcode, ids)
    item = data['itemCatalog'].get(held, {})
    require((ground, held, shared) == ('I0R6', 'I0R7', 'I0R8') and item.get('groundId') == ground and alias in item.get('aliases', []), 'carried item')
    rows = combat.tables['AbilityData']
    book = rawcode(single(branch + r'(\d+)', combat.function('EF1'), 'scepter upgrade'))
    upgrade = rows.get(book, {})
    require(upgrade.get('code') == 'Aspb' and upgrade.get('levels') == '1', 'scepter upgrade book')
    ident = upgrade['DataA1']
    ability = rows.get(ident, {})
    require(ability.get('code') == 'ANeg' and ability.get('levels') == '1' and all(ability.get('Data' + key + '1') == 'A1WH,A1WH' for key in 'CDEF'), 'scepter replacement')
    return {'scepterItemId': held, 'scepter': {'alias': alias, 'groundId': ground, 'slots': int(last) + 1,
                                                'upgradeBook': book, 'upgradeAbility': ident, 'checkAtMs': delay}}


def aura(combat, buffs, book, level, kind, icon):
    rows = combat.tables['AbilityData']
    source = rows.get(book, {})
    require(source.get('code') == 'Aspb' and source.get('levels') == ('3' if kind == 'normal' else '1'), book)
    ident = source.get('DataA' + str(level))
    row = rows.get(ident, {})
    require(row.get('code') == 'AOac' and row.get('levels') == '1', book + ' command aura')
    buff = row.get('BuffID1')
    code = buffs.get(buff, {}).get('code')
    expected = {'normal': ('B009', 'Bcsd'), 'scepter': ('B0HO', 'BOae'), 'ally': ('B0HE', 'Bcsd')}
    require((buff, code) == expected[kind], ident + ' buff')
    art = combat.ability_func.get(buff, {})
    require(normalize(art.get('Buffart', '')) == icon and art.get('Targetart') == '', buff + ' art')
    targets = row['targs1'].split(',')
    radius = integer(row.get('Area1', 0))
    require((targets, radius) == (('air friend ground invulnerable vulnerable'.split(), 900) if kind == 'ally' else (['self'], 0)), ident + ' targets')
    melee, ranged, flat = (integer(row.get('Data' + key + '1', 0)) for key in 'BCD')
    require((melee, ranged, flat) == (1, 1, 0), ident + ' damage flags')
    return {'book': book, 'bookLevel': level, 'id': ident, 'code': row['code'], 'buff': buff, 'buffCode': code,
            'targets': targets, 'radius': radius, 'damageBonusBasisPoints': integer(row['DataA1'], 10000),
            'dataB': melee, 'dataC': ranged, 'melee': bool(melee), 'ranged': bool(ranged), 'flatBonus': bool(flat)}


def spellbooks(combat, callback, icon):
    require('call UnitAddAbility(SFI,IB1)\ncall UnitMakeAbilityPermanent(SFI,true,IB1)' in combat.function('IA1'), 'permanent book')
    normal = single(r'else\ncall IA1\(SFI,(\d+)\)\ncall SetUnitAbilityLevel\(SFI,\1,SUI\)\ncall UnitMakeAbilityPermanent\(SFI,true,\1\)\ncall SetPlayerAbilityAvailable\(GetOwningPlayer\(SFI\),\1,false\)', callback, 'normal book')
    require('if CK3 then\nif SUI==1 then' in callback, 'scepter branch')
    branches = re.findall(r'if SUI==(\d+) then\n([\s\S]*?)\nendif', callback)
    require([index for index, _ in branches] == ['1', '2', '3'], 'scepter ranks')
    buffs = slk(combat.read(r'Units\AbilityBuffData.slk'))
    require(buffs.get('B0DP', {}).get('code') == 'BEme', 'transformation buff')
    levels = []
    for index, branch in branches:
        rank = int(index)
        ids = re.findall(r'call IA1\(SFI,(\d+)\)\ncall SetPlayerAbilityAvailable\(GetOwningPlayer\(SFI\),\1,false\)', branch)
        require(len(ids) == 2, 'hidden scepter books ' + index)
        ally, personal = map(rawcode, ids)
        level = {'rank': rank, 'normal': aura(combat, buffs, rawcode(normal), rank, 'normal', icon),
                 'scepter': aura(combat, buffs, personal, 1, 'scepter', icon), 'ally': aura(combat, buffs, ally, 1, 'ally', icon)}
        require(level['normal']['damageBonusBasisPoints'] == level['scepter']['damageBonusBasisPoints'] == level['ally']['damageBonusBasisPoints'] * 2, 'scepter percentages ' + index)
        levels.append(level)
    return levels


def battle_cry(combat, data, callback):
    path, attachment = single(r'call DestroyEffect\(AddSpecialEffectTarget\("([^"]+)",SFI,"([^"]+)"\)\)', callback, 'effect')
    model = normalize(path.replace('\\\\', '\\'))
    require(model == r'war3mapimported\battlecrycaster.mdx' and attachment == 'overhead' and model in data['abilities']['A1WH']['effects'], 'effect attachment')
    body = combat.read(model)
    chunks, sequence = animation(body, 'Birth', False)
    events = chunks.get(b'EVTS', b'')
    require(len(events) == 112, 'sound node bounds')
    size, name = struct.unpack_from('<I80s', events)
    require(size == 96 and name.partition(b'\0')[0] == b'SNDXABTR', 'battle cry event')
    track, count, clock, frame = struct.unpack_from('<4sIiI', events, size)
    require((track, count, clock, frame) == (b'KEVT', 1, -1, sequence['beginMs']), 'first-frame sound')
    event = name[4:8].decode('ascii')
    key = 'model:' + event
    record = data['modelSounds'].get(event, {})
    lookup = slk(combat.read(r'UI\SoundInfo\AnimLookups.slk')).get(event)
    sound = slk(combat.read(r'UI\SoundInfo\AnimSounds.slk')).get('BattleRoar')
    require(lookup and lookup['SoundLabel'] == 'BattleRoar' and sound and record.get('definition') == sound and record.get('lookup') == lookup, 'sound source')
    require(record.get('key') == key and record['available'] and not record['missingFiles'] and record['models'].count(model) == 1, 'sound binding')
    audio = normalize(sound['DirectoryBase'].rstrip('\\') + '\\' + sound['FileNames'])
    require(data['sounds'].get(key) == [audio] and data['source']['sounds'].get(key, {}).get('file') == audio, 'sound file')
    dependencies = {model, audio, *(normalize(name) for name in model_dependencies(body))}
    require(dependencies <= combat.resources and all(combat.store.contains(path) for path in dependencies), 'preloaded effect assets')
    return {'model': model, 'attachment': attachment, **sequence, 'soundEvent': event, 'soundKey': key, 'soundAtMs': frame - sequence['beginMs']}


def build_sven_strength(combat, data):
    callback, cast = trigger(combat)
    ident = cast['ability']
    ability = data['abilities'][ident]
    row = combat.tables['AbilityData'][ident]
    require(row['code'] == 'ANcr' and row['levels'] == '3' and len(ability['levels']) == 3, 'native ability')
    transformed = row['UnitID1']
    transform_ms = integer(row['Dur1'], 1000)
    require(transformed == ability['transform']['type'] == 'H0CQ' and transform_ms == 300, 'transformation')
    for hero in (cast['casterType'], transformed):
        require(ident in combat.tables['UnitAbilities'][hero]['heroAbilList'].split(','), 'hero spells')
    require('allied heroes' in combat.ability_strings[ident]['Researchubertip'], 'ally tooltip')
    levels = spellbooks(combat, callback, ability['icon'])
    for rank, public in enumerate(ability['levels'], 1):
        suffix = str(rank)
        require(public['rank'] == rank and row['DataA' + suffix] == cast['casterType'] and row['UnitID' + suffix] == transformed and row['BuffID' + suffix] == 'B0DP', 'hero form ' + suffix)
        require(integer(row['Dur' + suffix], 1000) == transform_ms and integer(row['HeroDur' + suffix], 1000) == cast['durationMs'], 'duration ' + suffix)
        require(integer(row['Cost' + suffix]) == public['mana'] and integer(row['Cool' + suffix], 1000) == public['cooldownMs'], 'mana and cooldown ' + suffix)
    result = {'schema': 1, **cast, 'transformType': transformed, 'transformBuffId': row['BuffID1'], 'transformMs': transform_ms,
              **scepter(combat, data, cast['delayMs']), 'tooltipAlliedHeroes': True, 'levels': levels,
              'effect': battle_cry(combat, data, callback), 'nativeRuntimeObserved': False}
    for public, level in zip(ability['levels'], levels):
        public.update({'durationMs': cast['durationMs'], 'damageBonusBasisPoints': level['normal']['damageBonusBasisPoints'],
                       'scepterAuraRadius': level['ally']['radius'], 'scepterAllyDamageBonusBasisPoints': level['ally']['damageBonusBasisPoints']})
    return result
