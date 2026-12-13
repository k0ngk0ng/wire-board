import re

from economy_data import rawcode


def require(value, field):
    if not value:
        raise ValueError('DotA 6.83d Take Aim source mismatch at ' + field)


def registration(combat, scripts, point):
    require('call TriggerRegisterEnterRectSimple(t,bj_mapInitialPlayableArea)\ncall TriggerAddCondition(t,Condition(function QX1))\ncall TriggerAddAction(t,function QP1)' in combat.function('main'), 'hero entry')
    require('IsUnitType(GetTriggerUnit(),UNIT_TYPE_HERO)==true and IsUnitIllusion(GetTriggerUnit())==false and HaveSavedBoolean(LY,GetHandleId(GetTriggerUnit()),85)==false and QW1(GetTriggerUnit())' in scripts['QX1'], 'hero filter')
    excluded = re.findall(r'GetUnitTypeId\(u\)!=(\d+)', scripts['QW1'])
    require(len(excluded) == 7 and 'Usyl' not in [rawcode(value) for value in excluded], 'hero exclusions')
    require('local unit PKI=GetTriggerUnit()' in scripts['QP1'] and 'if HaveSavedBoolean(LY,600+GetUnitPointValue(PKI),87)==false then\ncall SaveBoolean(LY,(600+GetUnitPointValue(PKI)),(87),(true))\ncall WF1(PKI)\nendif' in scripts['QP1'], 'one registration per point value')
    require('local integer WG1=GetUnitPointValue(SFI)' in scripts['WF1'], 'hero dispatch')
    branches = re.findall(r'elseif\(WG1==(\d+)\)then\n((?:call ExecuteFunc\("\w+"\)\n)+)', scripts['WF1'])
    require([index for index, calls in branches if 'call ExecuteFunc("YQ1")' in calls] == [point] and point == '26', 'YQ1 dispatch')
    require('call UMI(t,EVENT_PLAYER_HERO_SKILL)\ncall TriggerAddCondition(t,Condition(function NK3))\ncall TriggerAddAction(t,function NL3)' in scripts['YQ1'], 'learning event')
    require('local integer MLI=0\nloop\ncall TriggerRegisterPlayerUnitEvent(t,Player(MLI),UNI,Condition(function ULI))\nset MLI=MLI+1\nexitwhen MLI==16\nendloop' in scripts['UMI'] and '\nreturn true\nendfunction' in scripts['ULI'], 'players')
    learned = re.search(r'\nreturn GetLearnedSkill\(\)==(\d+)\nendfunction$', scripts['NK3'])
    action = re.search(r'\ncall SetPlayerTechResearchedSwap\((\d+),GetUnitAbilityLevelSwapped\((\d+),GetTriggerUnit\(\)\),GetOwningPlayer\(GetLearningUnit\(\)\)\)\nendfunction$', scripts['NL3'])
    require(learned and action and learned[1] == action[2] and rawcode(learned[1]) == 'A03U', 'skill and research owner')
    return rawcode(action[1])


def attach_take_aim(combat, ability):
    tables = combat.tables
    scripts = {name: combat.function(name) for name in 'QX1 QW1 QP1 WF1 YQ1 UMI ULI NK3 NL3'.split()}
    upgrade = registration(combat, scripts, tables['UnitData']['Usyl']['points'])
    require(upgrade == 'R005' and tables['UnitBalance']['Usyl']['upgrades'] == upgrade, 'unit upgrade')
    require(ability['id'] == 'A03U' and ability['kind'] == 'passive' and ability['id'] in tables['UnitAbilities']['Usyl']['heroAbilList'].split(','), 'unit skill')
    skill = tables['AbilityData'][ability['id']]
    tech = tables['UpgradeData'][upgrade]
    require(skill['code'] == 'Amgl' and skill['levels'] == tech['maxlevel'] == '4' and [row['rank'] for row in ability['levels']] == [1, 2, 3, 4], 'levels')
    require([tech['effect' + str(i)] for i in range(1, 5)] == ['ratr', '_', '_', '_'] and tech['inherit'] == '1', 'attack range upgrade')
    weapon = tables['UnitWeapons']['Usyl']
    require(weapon['weapsOn'] == '1' and weapon['weapTp1'] == 'missile', 'active attack')
    base, step, initial, acquire, buffer = [int(value) for value in (tech['base1'], tech['mod1'], weapon['rangeN1'], weapon['acquire'], weapon['RngBuff1'])]
    require((base, step, initial, acquire, buffer) == (100, 100, 550, 950, 250), 'weapon and range increments')
    for row in ability['levels']:
        row['rangeBonus'] = base + step * (row['rank'] - 1)
    ability['scriptFunctions'] = list(scripts)
    ability['takeAim'] = {'unit': 'Usyl', 'upgrade': upgrade, 'effect': tech['effect1'], 'baseRange': initial, 'acquireRange': acquire,
                          'rangeBuffer': buffer, 'baseBonus': base, 'stepBonus': step}
    ability['source'] = list(dict.fromkeys([*ability['source'], r'Units\UnitData.slk', r'Units\UnitAbilities.slk', r'Units\UnitBalance.slk',
                                           r'Units\UnitWeapons.slk', r'Units\UpgradeData.slk', r'scripts\war3map.j']))
