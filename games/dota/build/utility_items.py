import re


def build_utility_items(combat, catalog):
    from economy_data import integer, rawcode
    from venomancer_data import original_effect
    aliases = {alias: key for key, item in catalog.items() for alias in item['aliases']}
    listener_names = 'JKO JJO JYO JFO JHO JVO V91 TRI VA1 V81 D01 CI1 X8O NAO'.split()
    names = ['ERO', 'EPO', 'EUO', 'MFO', 'MEO', 'P6I', 'XFO', 'XEO', 'XGO', 'F51', 'CGO', 'VU2', *listener_names]
    source = {name: combat.function(name) for name in names}
    result = {}

    def find(name, pattern):
        found = re.search(pattern, source[name])
        if found is None:
            raise ValueError('Missing original utility item rule ' + name + ' ' + pattern)
        return found

    def ability(key, target, kind, functions):
        item = catalog[key]
        ident = item['abilities'][0] if item['abilities'] else ''
        row = item['nativeAbilities'].get(ident, {})
        active = {'family': 'utility', 'type': kind, 'abilityId': ident, 'target': target,
                  'castRange': integer(row.get('Rng1', 0)), 'cooldownMs': integer(row.get('Cool1', 0), 1000),
                  'manaCostHundredths': integer(row.get('Cost1', 0), 100), 'targetTypes': row.get('targs1', '').split(',') if row else [],
                  'sourceFunctions': functions, 'effects': []}
        if row.get('code') == 'Aeat':
            profile = combat.ability_func[ident]
            art = original_effect(combat, profile['Specialart'], profile['Specialattach'])
            active.update({'art': art, 'effects': [art['model']], 'managesVisuals': True, 'order': profile['Order']})
        result[key] = active
        return active

    axe_id = rawcode(find('MFO', r'GetSpellAbilityId\(\)==(\d+)')[1])
    wards = [rawcode(value) for value in re.findall(r'GetUnitTypeId\(GetSpellTargetUnit\(\)\)==(\d+)', source['MFO'])]
    amount = integer(find('MEO', r'P6I\(GetTriggerUnit\(\),GetSpellTargetUnit\(\),2,(\d+)\)')[1], 100)
    attack, damage = find('P6I', r'elseif P9I==2 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+),').groups()
    restricted = rawcode(find('EUO', r'\(E81==HL0 or E81==HM0\)and\(EE1==(\d+)\)')[1])
    find('EUO', r'EM1\(u,FR0\[HL0\],BA1\)!=null or EM1\(u,FR0\[HM0\],BA1\)!=null')
    for before, after in [('HL0', 'HM0'), ('HM0', 'HL0')]:
        find('ERO', r'elseif E81==' + before + r' then\nset JK=GetItemPlayer\(BA1\)\ncall EL1\(BA1\)\nset VK=UnitAddItemById\(u,FR0\[' + after + r'\]\)')
        key = aliases[before]
        axe = ability(key, 'point', 'quellingBlade', ['ERO', 'EPO', 'EUO', 'MFO', 'MEO', 'P6I'])
        passive = catalog[key]['nativeAbilities'][catalog[key]['abilities'][1]]
        if passive['code'] != 'ANde' or axe['abilityId'] != axe_id or len(wards) != 2:
            raise ValueError('Quelling Blade proxy or passive changed')
        axe.update({'meleeId': aliases['HL0'], 'rangedId': aliases['HM0'], 'restrictedHero': restricted, 'wards': wards,
                    'wardDamageHundredths': amount, 'wardProfile': {'attackType': attack, 'damageType': damage, 'attack': True, 'ranged': True},
                    'attackAbility': passive['alias'], 'attackBasisPoints': integer(passive['DataC1'], 10000),
                    'attackTargets': passive['targs1'].split(',')})

    shared = rawcode(find('XGO', r'UnitAddItemById\(GetSpellTargetUnit\(\),(\d+)\)')[1])
    trigger_ids = [rawcode(value) for value in re.findall(r'GetSpellAbilityId\(\)==(\d+)', source['XGO'])]
    refresh = rawcode(find('XEO', r'GetSpellAbilityId\(\)==(\d+)')[1])
    numerator, denominator = map(int, find('XEO', r'GetUnitState\(P7I,UNIT_STATE_LIFE\)\+(\d+)/(\d+)').groups())
    aura = rawcode(find('XFO', r'IA1\(P7I,(\d+)\)')[1])
    buff = combat.tables['AbilityData'][aura]['BuffID1']
    initial = integer(find('XFO', r'\(34\),\((\d+)\)\)')[1])
    if initial != integer(find('XEO', r'\(34\),\((\d+)\)\)')[1]) or len(trigger_ids) != 2:
        raise ValueError('Tango refresh counter changed')
    find('XGO', r'GetSpellTargetDestructable\(\)!=null then\ncall XFO\(\)')
    for key in [aliases['Z80'], shared]:
        split = key != shared
        tango = ability(key, 'treeOrAlly' if split else 'point', 'tango', ['XEO', 'XFO', 'XGO', 'F51'])
        if tango['abilityId'] not in trigger_ids or ('friend' in tango['targetTypes']) != split:
            raise ValueError('Tango target flags do not match original script')
        tango.update({'ticks': initial, 'tickMs': integer(find('XFO', r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000),
                      'refreshAbility': refresh, 'refreshesDuration': tango['abilityId'] == refresh, 'immediateEvaluation': 'call TriggerEvaluate(t)' in source['XFO'],
                      'sharedId': shared, 'aura': aura, 'buff': buff, 'hpNumerator': numerator, 'hpDenominator': denominator,
                      'tickHundredths': (numerator // denominator) * 100, 'nativeDivisionRequiresRuntimeCheck': True})

    for key in [aliases['XG0'], aliases['XH0'], aliases['ZF0']]:
        entry = catalog[key]
        if any(proxy in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')
               for unit in combat.scene['units'] for proxy in entry['shopProxyIds']):
            raise ValueError('Original unlisted item now has shop stock ' + key)
        if any(str(int.from_bytes(proxy.encode('ascii'), 'big')) in source['VU2'] for proxy in entry['shopProxyIds']):
            raise ValueError('Original unlisted item now has dynamic stock ' + key)
        if key == aliases['ZF0']:
            unavailable = ability(key, 'point', 'poisonPowder', ['F51', 'VU2'])
            code = str(int.from_bytes(unavailable['abilityId'].encode('ascii'), 'big'))
            if code in combat.jass:
                raise ValueError('Recheck native Powder ability registration')
            unavailable['reason'] = 'no-standard-stock-or-script-handler'
        else:
            if entry['abilities'] or entry['cooldownGroup'] != 'A2N1':
                raise ValueError('Original peach has gained an active ability')
            unavailable = ability(key, 'self', 'peach', ['CGO', 'VU2'])
            unavailable['reason'] = 'no-standard-stock-or-native-ability'
        unavailable['unavailable'] = True
    timed = {int(slot): rawcode(value) for slot, value in re.findall(r'set T2\[(\d+)\]=(\d+)', source['VA1'])}
    maximum = int(find('VA1', r'set R2=(\d+)')[1])
    excluded = {timed[index] for index in range(1, maximum + 1)}
    excluded.update(rawcode(value) for value in re.findall(r'set EB0\[EC0\]=(\d+)', source['V91']))
    excluded.update(rawcode(value) for value in re.findall(r'id==(\d+)', source['V81']))
    limits = [int(value) for value in re.findall(r'GetItemCharges\(UnitItemInSlot\(SFI,i\)\)==(\d+)', source['JYO'])]
    art = find('JYO', r'AddSpecialEffectTarget\("([^"]+)",SFI,"([^"]+)"\)')
    stick, wand = aliases['HK0'], aliases['X10']
    rule = {
        'sourceFunctions': listener_names, 'limit': limits[1], 'stickId': stick, 'wandId': wand,
        'radius': integer(find('JJO', r'GroupEnumUnitsInRange\(g,x,y,(\d+),')[1]),
        'marker': rawcode(find('JKO', r'GetUnitAbilityLevel\(GetTriggerUnit\(\),(\d+)\)')[1]),
        'excludedSource': rawcode(find('NAO', r'GetUnitTypeId\(GetTriggerUnit\(\)\)==(\d+)')[1]),
        'allowedAncients': [rawcode(value) for value in re.findall(r'==(\d{10})', source['CI1'])],
        'excluded': sorted(excluded), 'chargeKey': integer(find('JFO', r'SaveInteger\(LY,\(S5I\),\((\d+)\)')[1]),
        'transferKey': integer(find('X8O', r'LoadBoolean\(LY,\(GetHandleId\(SFI\)\),\((\d+)\)')[1]),
        'art': original_effect(combat, art[1], art[2]),
    }
    catalog[stick]['chargeListener'] = rule
    catalog[wand]['chargeListener'] = {'limit': limits[0], 'sourceItem': stick}
    for key in ['I0AP', 'I0AO', 'I0AN', 'I05D', 'I05F']:
        record = catalog[key]
        form = record['active']
        native = record['nativeAbilities'][form['abilityId']]
        if native['code'] != 'AIrg' or not {'friend', 'self'} <= set(native['targs1'].split(',')):
            raise ValueError('Original contact consumable changed ' + key)
        form['nativeRangePresent'] = 'Rng1' in native
        form['contactRange'] = not form['nativeRangePresent']
    return result
