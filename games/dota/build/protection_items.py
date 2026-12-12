import re

from economy_data import integer, rawcode
from extract import string_sections
from venomancer_data import original_effect


def find(source, expression):
    hit = re.search(expression, source)
    if not hit:
        raise ValueError('Original protection item source changed: ' + expression)
    return hit


def number(source, expression, scale=1):
    return integer(find(source, expression)[1], scale)


def item_active(combat, item, kind, target, functions):
    ability = item['abilities'][0]
    row = combat.tables['AbilityData'][ability]
    return {
        'type': kind, 'target': target, 'abilityId': ability,
        'cooldownMs': integer(row.get('Cool1', 0), 1000), 'manaCostHundredths': integer(row.get('Cost1', 0), 100),
        'castRange': integer(row.get('Rng1', 0)), 'effects': [], 'managesVisuals': True,
        'sourceFunctions': functions, 'nativeRuntimeObserved': False,
    }


def black_king_bars(combat, catalog, aliases, body):
    globals_by_name = {name: rawcode(code) for name, code in re.findall(r'(?m)^integer (\w+)=(\d{10})$', combat.jass)}
    shells = {globals_by_name[ability]: globals_by_name[shell] for ability, shell in re.findall(r'if i==(\w+) then\nreturn (\w+)', body['YGO'])}
    durations = {globals_by_name[ability]: integer(seconds, 1000) for ability, seconds in re.findall(r'if i==(\w+) then\nreturn (\d+)', body['YHO'])}
    transitions = {}
    for block in re.split(r'(?:else)?if E81==', body['NYO'])[1:]:
        previous = find(block, r'^(\w+) then')[1]
        following = find(block, r'FD1\(SWI,FR0\[(\w+)\],FF1\)')[1]
        stored = find(block, r'GetOwningPlayer\(SWI\)\)\),\((\d+)\),\((\d+)\)\)')
        transitions[aliases[previous]] = (aliases[following], integer(stored[2], 1000))
    if len(shells) != 7 or len(transitions) != 5 or set(shells) != set(durations):
        raise ValueError('Black King Bar duration or transformation dispatch changed')
    db = combat.tables['AbilityData']
    use = body['YVO']
    book = globals_by_name[find(use, r'O21\(SFI,(\w+),DC1\)')[1]]
    immunity = db[book]['DataA1']
    if db[book]['code'] != 'Aspb' or db[immunity]['code'] != 'Amim' or str(int.from_bytes(immunity.encode(), 'big')) not in body['RKI']:
        raise ValueError('Black King Bar original immunity book changed')
    scales = [integer(scale, 10000) for scale in re.findall(r'O01\(SFI,DC1,([\d.]+)\)', use)]
    key = number(body['EUO'], r'local integer FIO=[^\n]+,\((\d+)\)\)')
    period = number(body['O01'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000000)
    steps = number(body['IQ1'], r'if NPI>(\d+)')
    if period != number(body['IR1'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000000) or steps != number(body['IS1'], r'if NPI>(\d+)'):
        raise ValueError('Black King Bar size timers disagree')
    dynamic = find(body['WF1'], r'elseif WG1==(\d+) then\ncall ExecuteFunc\("TM1"\)')[1]
    effects = {}
    for item_id, item in catalog.items():
        if not item['abilities'] or item['abilities'][0] not in shells:
            continue
        data = item_active(combat, item, 'blackKingBar', 'self', ['YWO', 'YGO', 'YHO', 'YVO', 'O21', 'O11', 'O01', 'IQ1', 'IR1', 'IS1', 'YZO', 'NYO', 'G8O', 'DU1', 'RKI'])
        ability = data['abilityId']
        shell = shells[ability]
        row = db[shell]
        if row['code'] != 'Aams' or integer(row['HeroDur1'], 1000) != durations[ability]:
            raise ValueError('Black King Bar spell and anti-magic duration disagree')
        buff = row['BuffID1'].split(',')[0]
        visual = combat.ability_func[buff]
        avatar = original_effect(combat, visual['Targetart'], visual['Targetattach'])
        data.update(
            durationMs=durations[ability], playerKey=key, book=book, immunity=immunity, shell=shell, buff=buff,
            proxy=rawcode(find(use, r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+)')[1]),
            order=find(use, r'IssueTargetOrder\(I01,"([^"]+)"')[1],
            scaleBasisPoints=scales[1], specialScaleBasisPoints=scales[0], scalePeriodUs=period, scaleSteps=steps,
            specialScaleTypes=[rawcode(n) for name in ['RWI', 'RXI'] for n in re.findall(r'GetUnitTypeId\(SWI\)==(\d+)', body[name])],
            cleanse=[rawcode(n) for n in re.findall(r'UnitRemoveAbility\(SFI,(\d+)\)', use)],
            dynamicIds=[rawcode(n) for n in re.findall(r'set (?:FUI|G0I|GII|G1I)\[\d+\]=(\d+)', body['TM1'])],
            dynamicHero=rawcode(find(body['ZE1'], r'set DC0\[' + dynamic + r'\]=(\d+)')[1]),
            dynamicBuff=rawcode(find(body['DU1'], r'call UnitRemoveAbility\(P7I,(\d+)\)')[1]),
            avatarEffect=avatar, effects=[avatar['model']],
            pendingNativeChecks=['AHwe shell activation and Aams zero capacity versus Amim marker ordering', 'Avatar sound and neutral scale reset after concurrent forms'],
        )
        if item_id in transitions:
            destination, duration = transitions[item_id]
            if durations[catalog[destination]['abilities'][0]] != duration:
                raise ValueError('Black King Bar owner limit and replacement disagree')
            data['nextItem'] = destination
        effects[item_id] = data
    if len(effects) != len(shells):
        raise ValueError('Black King Bar stage missing from economy')
    return effects


def linken_spheres(combat, catalog, aliases, body):
    transfer, poll, handler, recharge = body['VYO'], body['VWO'], body['VXO'], body['VVO']
    ready = aliases[find(handler, r'VEO\(P7I,(\w+)\)')[1]]
    locked = aliases[find(transfer, r'VEO\(P7I,(\w+)\)')[1]]
    powerup = rawcode(find(transfer, r'F71\(P8I,(\d+)\)')[1])
    shield = combat.tables['ItemData'][powerup]['abilList']
    buff = combat.tables['AbilityData'][shield]['BuffID1']
    if combat.tables['AbilityData'][shield]['code'] != 'ANse' or buff != rawcode(find(handler, r'GetUnitAbilityLevel\(P8I,(\d+)\)')[1]):
        raise ValueError('Original Linken power-up or spell shield changed')
    duration = number(combat.jass, r'(?m)^constant real MV0=([\d.]+)$', 1000)
    link = find(transfer, r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"')
    dispel = find(recharge, r'AddSpecialEffectTarget\("([^"]+)",SFI,"([^"]+)"')
    link_art = original_effect(combat, link[1], link[2])
    break_art = original_effect(combat, dispel[1], dispel[2])
    keys = [integer(n) for n in re.findall(r'LoadBoolean\(LY,\(GetHandleId\(SFI\)\),\((\d+)\)\)', poll)]
    output = {}
    for ident in [ready, locked]:
        data = item_active(combat, catalog[ident], 'linkensSphere', 'ally' if ident == ready else 'self', ['VJO', 'VYO', 'VXO', 'VEO', 'VDO', 'VVO', 'VWO', 'VZO', 'VBO', 'F71', 'NNI'])
        data.update(
            readyItem=ready, lockedItem=locked, powerup=powerup, shieldAbility=shield, buff=buff, automatic=ident == locked,
            durationMs=duration, rechargeMs=duration, busyKey=keys[0], suppressionKey=keys[1],
            watchMs=number(body['main'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)\ncall TriggerAddCondition\(t,Condition\(function VWO\)\)', 1000),
            transferWatchMs=number(transfer, r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)', 1000),
            retryMs=number(body['VZO'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)', 1000),
            linkEffect=link_art, breakEffect=break_art, effects=[link_art['model'], break_art['model']],
            pendingNativeChecks=['ANse immediate shield consumption versus owner and transfer poll ordering', 'Death and inventory replacement timing during Linken recharge'],
        )
        output[ident] = data
    return output


def build_protection_items(combat, catalog):
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    functions = ('main NAO NNO YGO YHO YVO YWO YZO O21 O11 SMI O01 IQ1 IR1 IS1 RYI RWI RXI EUO NYO G8O DU1 TM1 WF1 ZE1 RKI '
                 'YPO U71 FYO VJO VYO VXO VEO VDO VVO VWO VZO VBO F71 NNI').split()
    body = {name: combat.function(name) for name in functions}
    aliases = {alias: ident for ident, item in catalog.items() for alias in item['aliases']}
    output = black_king_bars(combat, catalog, aliases, body)
    output.update(linken_spheres(combat, catalog, aliases, body))
    spell = rawcode(find(body['YPO'], r'GetSpellAbilityId\(\)==(\d+) then\ncall UnitResetCooldown\(GetTriggerUnit\(\)\)')[1])
    ident, = [key for key, item in catalog.items() if item['abilities'] and item['abilities'][0] == spell]
    refresh = item_active(combat, catalog[ident], 'refresherOrb', 'self', ['YPO', 'U71'])
    visual = original_effect(combat, combat.ability_func[spell]['Targetart'])
    refresh.update(refreshEffect=visual, effects=[visual['model']], pendingNativeChecks=['UnitResetCooldown invoked during item effect before the caster item receives its own cooldown'])
    output[ident] = refresh
    return output
