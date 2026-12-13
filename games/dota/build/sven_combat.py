import hashlib
import re
import struct

from archive import normalize
from economy_data import integer, rawcode
from extract import model_dependencies, model_path, slk, string_sections
from level_up import animation


def require(valid, key):
    if not valid:
        raise ValueError('Sven 6.83d combat source mismatch: ' + key)


def warcry_script(combat):
    require('call ExecuteFunc("SU1")' in combat.function('WF1'), 'Warcry startup')
    require('call UMI(t,EVENT_PLAYER_UNIT_SPELL_EFFECT)\ncall TriggerAddCondition(t,Condition(function SM3))' in combat.function('SU1'), 'Warcry trigger')
    require('if GetSpellAbilityId()==1093814611 then\ncall SL3()' in combat.function('SM3'), 'Warcry id')
    cast = combat.function('SL3')
    require('local integer SUI=GetUnitAbilityLevel(P7I,1093814611)' in cast, 'ability level')
    books = [(int(level), rawcode(code)) for level, code in re.findall(r'if SUI==(\d+) then\nset E1I=(\d+)', cast)]
    require(books == [(1, 'A1F6'), (2, 'A1F7'), (3, 'A1F3'), (4, 'A1F5')], 'Warcry spellbooks')
    radius = re.findall(r'GroupEnumUnitsInRange\(g,GetUnitX\(P7I\),GetUnitY\(P7I\),(\d+),Condition\(function CK1\)\)\ncall ForGroup\(g,function SK3\)', cast)
    require(radius == ['925'], 'Warcry radius')
    art = re.findall(r'call DestroyEffect\(AddSpecialEffectTarget\("([^"]+)",P7I,"([^"]+)"\)\)', cast)
    require(len(art) == 1 and art[0][1] == 'overhead', 'Warcry effect')
    apply = combat.function('SK3')
    require('if BJ1(GetEnumUnit())then\nreturn\nendif' in apply and 'call SetPlayerAbilityAvailable(GetOwningPlayer(GetEnumUnit()),E1I,false)' in apply, 'caster exceptions')
    timing = re.findall(r'call AX1\(GetEnumUnit\(\),E1I,1,(\d+),(\d+)\)', apply)
    require(timing == [('8', '1110458966')], 'Warcry timer')
    require('IsUnitEnemy(GetTriggerUnit(),GetOwningPlayer(GetFilterUnit()))==false and(GetUnitAbilityLevel(GetFilterUnit(),1093678162)==0 and IsUnitType(GetFilterUnit(),UNIT_TYPE_STRUCTURE)==false and IC1(GetFilterUnit())==false)and(IsUnitType(GetFilterUnit(),UNIT_TYPE_ANCIENT)==false or CI1(GetFilterUnit()))' in combat.function('CK1'), 'Warcry targets')
    require('GetUnitTypeId(u)<1 or IsUnitType(u,UNIT_TYPE_DEAD)==true' in combat.function('IC1'), 'death filter')
    allowed = [rawcode(code) for code in re.findall(r'C11==(\d+)', combat.function('CI1'))]
    excluded = [rawcode(code) for code in re.findall(r'id==(\d+)', combat.function('BJ1'))]
    require(allowed == 'n004 n01G n01C n018 e00K e00I e00L e01J'.split(), 'ancient exceptions')
    require(excluded == 'n027 u014 u015 u016 u01D u01E u01F u017 u019 u018 u01A u01B u01C'.split(), 'summon exceptions')
    require('call UnitAddAbility(SFI,IB1)\ncall UnitMakeAbilityPermanent(SFI,true,IB1)' in combat.function('IA1'), 'book installation')
    require('call TriggerRegisterUnitEvent(t,P8I,EVENT_UNIT_DEATH)\ncall TriggerRegisterTimerEvent(t,M5I,false)\ncall TriggerAddCondition(t,Condition(function AW1))' in combat.function('AX1'), 'independent duration')
    require('call TriggerRegisterTimerEvent(t,1,true)\ncall TriggerAddCondition(t,Condition(function AZ1))' in combat.function('AW1') and combat.function('AZ1').count('LoadInteger(LY,(S5I),(59))') == 2, 'retry')
    rules = {'schema': 1, 'ability': 'A2IS', 'radius': int(radius[0]), 'durationMs': integer(timing[0][0], 1000),
             'retryMs': 1000, 'excludedAbility': rawcode(1093678162), 'allowedAncientTypes': allowed,
             'excludedUnitTypes': excluded, 'buff': rawcode(timing[0][1]), 'nativeRuntimeObserved': False}
    return rules, books, model_path(art[0][0].replace('\\\\', '\\'))


def original_model(combat, name):
    body = combat.read(name)
    require({name, *(normalize(path) for path in model_dependencies(body))} <= combat.resources, name + ' dependencies')
    return body


def warcry_effects(combat, data, rules, caster):
    require(caster in data['abilities']['A2IS']['effects'], 'caster model')
    chunks, sequence = animation(original_model(combat, caster), 'Birth', False)
    events = chunks.get(b'EVTS', b'')
    require(len(events) == 112 and events[4:12] == b'SNDXABTR', 'sound node')
    require(struct.unpack_from('<4sIiI', events, 96) == (b'KEVT', 1, -1, sequence['beginMs']), 'sound track')
    sound = data['modelSounds']['ABTR']
    require(sound['available'] and caster in sound['models'] and data['sounds'][sound['key']] == [r'abilities\spells\nightelf\battleroar\battleroar.wav'], 'sound clip')
    rules['effect'] = {'model': caster, 'attachment': 'overhead', **sequence, 'soundEvent': 'ABTR', 'soundKey': sound['key'], 'soundAtMs': 0}
    art = combat.ability_func[rules['buff']]
    name = normalize(model_path(art['Targetart']))
    points = [art['Targetattach' + (str(i) if i else '')] for i in range(int(art['Targetattachcount']))]
    require(name == r'abilities\spells\orc\voodoo\voodooauratarget.mdx' and points == ['overhead', 'chest', 'head'], 'status art')
    require(normalize(art['Buffart']) == data['abilities']['A2IS']['icon'], 'status icon')
    body = original_model(combat, name)
    require(body[:4] == b'MDLX' and struct.unpack_from('<4sI', body, 396) == (b'SEQS', 396), 'status sequences')
    phases = {}
    for i, (phase, start, end) in enumerate([('Birth', 2600, 3100), ('Stand', 4333, 8133), ('Death', 8467, 9100)]):
        label, begin, finish, flags = struct.unpack_from('<80sII4xI', body, 404 + 132 * i)
        require((label.partition(b'\0')[0].decode(), begin, finish, flags) == (phase, start, end, int(phase != 'Stand')), phase)
        phases[phase.lower()] = {'sequence': phase, 'sequenceIndex': i, 'beginMs': begin, 'endMs': finish, 'durationMs': finish - begin, 'nonLooping': bool(flags)}
    rules['buffEffect'] = {'model': name, 'attachment': points[0], 'attachments': points, 'sequences': phases}


def warcry_levels(combat, ability, rules, books):
    rows = combat.tables['AbilityData']
    spell = rows['A2IS']
    move = rows['A1F4']
    require(move['targs1'] == 'self' and move['code'] == 'Aasl' and move['BuffID1'] == rules['buff'], 'movement aura')
    change = integer(move['DataA1'], 10000)
    require(change == 1200 and 'DataA1' not in rows['A1FE'], 'movement rate')
    rules['moveAbility'] = move['alias']
    rules['buffCode'] = slk(combat.read(r'Units\AbilityBuffData.slk'))[rules['buff']]['code']
    require(spell['levels'] == '4' and len(ability['levels']) == 4, 'Warcry ranks')
    result = []
    for rank, book in books:
        row = rows[book]
        key = str(rank)
        level = ability['levels'][rank - 1]
        require(row['code'] == 'Aspb' and row['levels'] == '1', book)
        armor = ['A2MF', 'A2MH', 'A2MG', 'A2MI'][rank - 1]
        require(row['DataA1'].split(',') == ['A1FE', 'A1F4', armor] and rows[armor]['code'] == 'AIde', book + ' contents')
        amount = integer(rows[armor]['DataA1'])
        require(amount == rank * 4 and level['mana'] == int(spell['Cost' + key]) and level['cooldownMs'] == integer(spell['Cool' + key], 1000), book + ' stats')
        result.append({**level, 'book': book, 'armorAbility': armor, 'armorBonus': amount, 'moveSpeedBasisPoints': change, 'durationMs': rules['durationMs'], 'aoe': rules['radius']})
    return result


def cleave(combat, ability):
    engine = (combat.store.root / '.local/dota/source/Game.dll').read_bytes()
    require(hashlib.sha256(engine).hexdigest() == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', '1.26.0.6401')
    row = combat.tables['AbilityData']['A01K']
    require(row['code'] == 'ANca' and row['levels'] == '4' and len(ability['levels']) == 4, 'cleave ranks')
    targets = row['targs1'].split(',')
    require(targets == ['ground', 'enemy', 'neutral'], 'cleave targets')
    levels = []
    for level, rate in zip(ability['levels'], [2000, 3500, 5000, 6500]):
        key = str(level['rank'])
        area = integer(row['Area' + key])
        percentage = integer(row['DataA' + key], 10000)
        require(row['targs' + key].split(',') == targets and area == 300 and percentage == rate, 'cleave level ' + key)
        levels.append({**level, 'aoe': area, 'damageBasisPoints': percentage})
    art = combat.ability_func['A01K']
    name = normalize(model_path(art['Specialart']))
    require(name in ability['effects'] and art['Specialattach'] == 'chest', 'cleave art')
    _, sequence = animation(original_model(combat, name), 'Birth', False)
    radius = levels[0]['aoe']
    return {'schema': 1, 'ability': 'A01K', 'code': row['code'], 'targets': targets, 'radius': radius, 'forwardOffset': radius,
            'minimumCollision': 1, 'positionScale': 32, 'boundaryToleranceMillionths': 1000, 'damageType': 'DAMAGE_TYPE_ENHANCED',
            'damageTypeMask': 32, 'effect': {'model': name, 'attachment': art['Specialattach'], **sequence}, 'nativeRuntimeObserved': False}, levels


def attach_sven_combat(combat, data):
    abilities = data['abilities']
    rules, books, caster = warcry_script(combat)
    caster = normalize(caster)
    warcry = warcry_levels(combat, abilities['A2IS'], rules, books)
    warcry_effects(combat, data, rules, caster)
    rules_cleave, slash = cleave(combat, abilities['A01K'])
    for ident, race in [('A2IS', 'NightElf'), ('A01K', 'Neutral')]:
        for suffix, table in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
            path = 'Units\\' + race + 'Ability' + suffix + '.txt'
            require(string_sections(combat.read(path))[ident] == table[ident], path)
    for ident, race in [('A2IS', 'NightElf'), ('A01K', 'Neutral')]:
        abilities[ident]['source'] = [name.replace('CampaignAbility', race + 'Ability') for name in abilities[ident]['source']]
    abilities['A2IS'].update({'warcry': rules, 'levels': warcry})
    abilities['A01K'].update({'cleave': rules_cleave, 'levels': slash})
