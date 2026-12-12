import re

from economy_data import clean, integer, rawcode
from extract import model_dependencies


def capture(body, pattern):
    found = re.search(pattern, body)
    if not found:
        raise ValueError('Missing 6.83d fortification branch ' + pattern)
    return found


def build_fortify(combat):
    from venomancer_data import original_effect
    names = 'HD1 ULI UMI NAO JQO JPO JTO TII JNO JSO JLO AX2 AY2 AZ2 AL2 AJ2 AS2 CC3 main'.split()
    bodies = {name: combat.function(name) for name in names}
    if 'call UMI(t,EVENT_PLAYER_UNIT_SPELL_EFFECT)\ncall TriggerAddCondition(t,Condition(function NAO))' not in bodies['main'] or 'call JQO()' not in bodies['NAO'] or 'call JPO()' not in bodies['JQO']:
        raise ValueError('Unexpected Glyph of Fortification registration')
    abilities = combat.tables['AbilityData']
    balances = combat.tables['UnitBalance']
    gate = bodies['JNO']
    if 'IsUnitType(GetFilterUnit(),UNIT_TYPE_STRUCTURE)' not in gate or 'IsUnitAlly(GetFilterUnit(),NG0)==true' not in gate:
        raise ValueError('Unexpected fortification recipients')
    excluded = [rawcode(key) for key in re.findall(r'GetUnitTypeId\(GetFilterUnit\(\)\)!=(\d+)', gate)]
    owner = capture(gate, r'GetOwningPlayer\(GetFilterUnit\(\)\)!=(\w+)')[1]
    neutral = integer(capture(bodies['main'], r'set ' + owner + r'=Player\((\d+)\)')[1])
    area = capture(bodies['JPO'], r'GroupEnumUnitsInRange\(g,(-?\d+),(-?\d+),(\d+),Condition\(function JNO\)\)')
    cast = bodies['JSO']
    clock = capture(cast, r'TriggerRegisterTimerEvent\(t,(\w+),false\)')[1]
    duration = integer(capture(combat.jass, r'(?m)^constant real ' + clock + r'=([\d.]+)$')[1], 1000)
    codes = re.findall(r'UnitAddAbility\(JMO,(\d+)\)', cast)
    armor, resistance = [rawcode(code) for code in codes]
    if abilities[armor]['code'] != 'AIde' or abilities[resistance]['code'] != 'AIsr':
        raise ValueError('Unexpected fortification bonuses')
    cleanup = bodies['JLO']
    if 'TriggerRegisterUnitEvent(t,JMO,EVENT_UNIT_DEATH)' not in cast or 'GetTriggerEventId()!=EVENT_UNIT_DEATH' not in cleanup or re.findall(r'UnitRemoveAbility\(JMO,(\d+)\)', cleanup) != codes or 'DestroyEffect' not in cleanup:
        raise ValueError('Unexpected fortification cleanup')
    attach = capture(cast, r'AddSpecialEffectTarget\(s,JMO,"([^"]+)"\)')[1]
    models = re.findall(r'set s="([^"]+)"', cast)
    circle = rawcode(capture(bodies['AX2'], r'GetUnitTypeId\(GetFilterUnit\(\)\)==(\d+)')[1])
    seats = [int(v) for v in re.findall(r'set i=(\d+)', bodies['JTO'])]
    orders = re.findall(r'IssueImmediateOrder\(D30\[i\],"([^"]+)"\)', bodies['JTO'])
    if len(seats) != 10 or len(orders) != 10 or len(set(orders)) != 1 or 'IsPlayerAlly(GetOwningPlayer(GetFilterUnit()),JK)==true' not in bodies['AX2']:
        raise ValueError('Unexpected shared circle order')
    circles = {int(i): handle for i, handle in re.findall(r'set D30\[(\d+)\]=(\w+)', bodies['HD1'])}
    sentinels = [int(v) for v in re.findall(r'T1I==BO\[(\d+)\]', bodies['TII'])]
    spells = re.findall(r'GetSpellAbilityId\(\)==(\d+)', bodies['JQO'])
    if len(spells) != 2 or len(models) != 2 or 'if TII(NG0)then' not in cast or 'call ForGroup(g,function JSO)' not in bodies['JPO']:
        raise ValueError('Unexpected fortification team variants')
    accessible = re.findall(r'CreateUnit\([^,\n]+,(\d+),', combat.jass)
    accessible.append(capture(bodies['CC3'], r'local integer ID=(\d+)')[1])
    structures = sorted({rawcode(value) for value in accessible if balances.get(rawcode(value), {}).get('isbldg') == '1'} - set(excluded))
    teams = []
    cooldowns = set()
    for team, (code, model, condition, action) in enumerate(zip(spells, models, ['AZ2', 'AL2'], ['AJ2', 'AS2'])):
        ability = rawcode(code)
        row, profile, text = abilities[ability], combat.ability_func[ability], combat.ability_strings[ability]
        if row['code'] != 'ANcl' or row['DataF1'] != orders[0] or profile['Order'] != orders[0]:
            raise ValueError('Unexpected original circle order ' + ability)
        cooldowns.add(integer(row['Cool1'], 1000))
        faction = [seat for seat in seats if (seat in sentinels) == (team == 0)]
        for seat in faction:
            handle = circles[seat]
            creation = capture(bodies['HD1'], rf'set {handle}=CreateUnit\(Player\({seat}\),(\d+),[^\n]+\ncall UnitAddAbility\({handle},(\d+)\)')
            if rawcode(creation[1]) != circle or creation[2] != code:
                raise ValueError('Original Glyph circle owner changed')
        if f'call UnitRemoveAbility(u,{code})\ncall UnitAddAbility(u,{code})' not in bodies['AY2']:
            raise ValueError('Unexpected Glyph cooldown refresh')
        tower_types = {rawcode(v) for v in re.findall(r'GetUnitTypeId\(GetDyingUnit\(\)\)==(\d+)', bodies[condition])}
        towers = [handle for handle, branch in re.findall(r'if\(GetDyingUnit\(\)==(\w+)\)then\n([\s\S]*?)\nendif', bodies[action]) if 'call AY2(GetOwningPlayer(GetTriggerUnit()))' in branch]
        owner_slot = integer(capture(bodies['main'], rf'set {["BO", "CO"][team]}\[0\]=Player\((\d+)\)')[1])
        placements = [u for u in combat.scene['units'] if u['team'] == owner_slot and balances[u['type']].get('isbldg') == '1' and u['type'] not in excluded]
        if len(faction) != 5 or len(towers) != 3 or not all(any(u['id'] == key and u['type'] in tower_types for u in placements) for key in towers):
            raise ValueError('Unexpected original tower or player group')
        effect = original_effect(combat, model, attach)
        for path in model_dependencies(combat.read(effect['model'])):
            combat.resource(path)
        icon = combat.resource(profile['Art'])
        disabled = combat.resource('ReplaceableTextures\\CommandButtonsDisabled\\DIS' + icon.rsplit('\\', 1)[-1])
        teams.append({
            'abilityId': ability, 'icon': icon, 'disabledIcon': disabled, 'seats': faction,
            'button': [int(v) for v in profile['Buttonpos'].split(',')], 'hotkey': clean(text['Hotkey']),
            'name': clean(text['Name']), 'tip': text['Tip'].strip('"'), 'ubertip': text['Ubertip'].strip('"'),
            'effect': effect, 'resetTowers': towers,
            'buildings': [{'id': u['id'], 'x': integer(u['x']), 'y': integer(u['y']), 'scale': u['scale']} for u in placements],
        })
    cooldown, = cooldowns
    return {
        'unitId': circle, 'order': orders[0], 'cooldownMs': cooldown, 'durationMs': duration,
        'center': [int(area[1]), int(area[2])], 'radius': int(area[3]),
        'minLifeExclusiveHundredths': integer(capture(gate, r'UNIT_STATE_LIFE\)>([\d.]+)')[1], 100),
        'excludedOwner': neutral, 'excludedTypes': excluded, 'dynamicStructures': structures,
        'armorAbility': armor, 'armorHundredths': integer(abilities[armor]['DataA1'], 100),
        'resistanceAbility': resistance, 'damageTakenBasisPoints': 10000 - integer(abilities[resistance]['DataB1'], 10000),
        'teams': teams, 'sourceFunctions': names, 'nativeRuntimeObserved': False,
    }
