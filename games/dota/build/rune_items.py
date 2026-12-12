import re

from economy_data import clean, integer, rawcode
from extract import string_sections
from jakiro_data import original_effect, resource_closure


def original(body, pattern):
    result = re.search(pattern, body)
    if not result:
        raise ValueError('Original rune expression missing: ' + pattern)
    return result


def ensure_abilities(combat):
    for kind in ['Item', 'Common']:
        for ident, row in string_sections(combat.read('Units\\' + kind + 'AbilityFunc.txt')).items():
            combat.ability_func.setdefault(ident, row)


def forms(bodies):
    aliases = {}
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if not item:
            continue
        for name in re.findall(r'(?m)^set (\w+)=GO0$', block):
            aliases[name] = rawcode(item[1])
    captured = {rawcode(value): aliases[alias] for value, alias in re.findall(r'FE1==(\d+) then\nreturn (\w+)', bodies['VTO'])}
    expected = {aliases[alias] for alias in re.findall(r'id==(\w+)', bodies['E91'])}
    if len(captured) != 6 or set(captured.values()) != expected:
        raise ValueError('Rune or Bottle alias mismatch in VTO/E91')
    partial = [aliases[name] for name in re.findall(r'E81==(\w+)', bodies['HPO'])]
    full = aliases[original(bodies['VPO'], r'FD1\(u,FR0\[(\w+)\],FF1\)')[1]]
    return {'forms': captured, 'partial': partial, 'empty': partial[0], 'full': full}


def model_fields(combat, ident, kind='target'):
    fields = {key.lower(): value for key, value in combat.ability_func[ident].items()}
    return original_effect(combat, fields[kind + 'art'], fields.get(kind + 'attach') or 'origin')


def build_rune_items(combat, catalog):
    ensure_abilities(combat)
    names = 'main VRO VTO VUO VPO W0O E91 HPO FD1 EL1'.split()
    bodies = {name: combat.function(name) for name in names}
    metadata = forms(bodies)
    abilities = {}
    for item_id, rune_id in [(metadata['empty'], None), *[(ident, rune) for rune, ident in metadata['forms'].items()]]:
        item = catalog[item_id]
        ability = item['abilities'][0]
        native = item['nativeAbilities'][ability]
        fields = combat.ability_func[ability]
        if native['code'] != 'ANcl' or not item['usable'] or item['perishable']:
            raise ValueError('Original Bottle activation changed: ' + item_id)
        definition = {
            'type': 'bottleRune' if rune_id else 'bottleStore', 'target': 'self' if rune_id else 'point',
            'abilityId': ability, 'cooldownMs': integer(native['Cool1'], 1000),
            'manaCostHundredths': integer(native.get('Cost1', 0), 100), 'castRange': integer(native['Rng1']),
            'nativeVisualFields': fields, 'effects': [combat.resource(fields['Effectart'])] if fields.get('Effectart') else [],
            'sourceFunctions': ['VRO', 'W0O', 'VTO', 'VUO', 'VPO', 'E91'], 'nativeRuntimeObserved': False,
        }
        if rune_id:
            definition['runeId'] = rune_id
        abilities[item_id] = definition
    audio = {}
    for key, path, label, local in [
        ('runeBounty', original(bodies['main'], r'set AG=CreateSound\("([^"]+)"')[1], original(bodies['main'], r'SetSoundParamsFromLabel\(AG,"([^"]+)"')[1], False),
        ('bottleRefill', original(bodies['HPO'], r'PEI\(GetOwningPlayer\(SFI\),"([^"]+)"')[1], 'HealTarget', True),
    ]:
        resource = combat.resource(path.replace('\\\\', '\\'))
        combat.read(resource)
        audio[key] = {'paths': [resource], 'source': {'label': label, 'source': 'scripts\\war3map.j', 'looping': False, 'is3d': not local, 'ownerOnly': local}}
    abilities[metadata['empty']]['explicitSounds'] = audio
    return abilities


def build_rune_rules(combat, powerups):
    before = set(combat.resources)
    ensure_abilities(combat)
    names = 'main VU2 IU2 CBO CAO C8O C9O N1I X22 BW2 X8O GOO FMO FUO AA1 G1O FPO FQO E91 VTO VRO VUO VPO W0O HPO HQO HUO Z0O NNO NAO FD1 EL1 A11'.split()
    bodies = {name: combat.function(name) for name in names}
    table = combat.tables['AbilityData']
    producer = powerups['runeProducer']
    items = powerups['items']
    ordered = [rawcode(value) for value in re.findall(r'i==(\d+)', bodies['C8O'])]
    selection = re.findall(r'CCO==(\d+) then\ncall CreateItem\((\d+),x1,y1\)', bodies['CBO'])
    power_ids = [rawcode(ident) for _, ident in sorted(selection, key=lambda pair: integer(pair[0]))]
    bounty_id = rawcode(original(bodies['CBO'], r'set VK=CreateItem\((\d+),x2,y2\)')[1])
    if ordered != producer['itemIds'] or len(power_ids) != 5 or set(power_ids + [bounty_id]) != set(items):
        raise ValueError('Original CBO power selection changed')
    if 'GetRandomInt(1,2)' not in bodies['CBO'] or 'exitwhen i!=J30' not in bodies['CAO']:
        raise ValueError('Original CBO draw order changed')
    if not all(value in bodies['IU2'] for value in ['if r==0 then', 'if P0==false then', 'TriggerRegisterTimerEvent(J20,120,true)', 'TriggerEvaluate(J20)']):
        raise ValueError('Original game start rune timer changed')
    if not all('set ' + location + '=GetRectCenter(' + rect + ')' in bodies['main'] for location, rect in [('F1', 'G4'), ('G1', 'D4')]):
        raise ValueError('Original rune rect centers changed')
    first_key = integer(original(bodies['FUO'], r'GetHandleId\(BA1\)\),\((\d+)\)')[1])
    if bodies['CBO'].count(f'({first_key}),(true)') != 2 or bodies['CBO'].count(f'({first_key}),(false)') != 1:
        raise ValueError('Original opening bounty flag changed')
    producer.update({'enabled': True, 'bountyId': bounty_id, 'firstSpawnKey': first_key})
    producer.pop('reasonDisabled', None)
    producer['selection']['powerItems'] = power_ids
    for ident in ordered:
        items[ident]['implemented'] = True
        producer['inventory'][ident]['implemented'] = True
    kinds = {'I006': 'haste', 'I008': 'regeneration', 'I00J': 'invisibility', 'I00K': 'doubleDamage', 'I007': 'illusion', 'I0RC': 'bounty'}
    for ident, item in items.items():
        item['runeKind'] = kinds[ident]
    rewards = {}
    for key, variable in [('experience', 'XP'), ('gold', 'ROI')]:
        base, gain = original(bodies['FUO'], rf'local integer {variable}=(\d+)\+(\d+)\*G0O').groups()
        rewards[key] = {'base': integer(base), 'perMinute': integer(gain), 'initial': integer(original(bodies['FUO'], rf'set {variable}=(\d+)')[1])}
    gold = bodies['AA1']
    rewards.update({
        'minuteMs': integer(original(bodies['FUO'], r'TimerGetElapsed\(M\)\)/(\d+)')[1], 1000),
        'clockLimitMs': integer(original(bodies['main'], r'call TimerStart\(M,([\d.]+),false,null\)')[1], 1000),
        'effect': original_effect(combat, original(gold, r'set s="([^"]+\.mdl)"')[1], 'overhead'),
        'floatingText': {
            'height': integer(original(gold, r'SetTextTagPosUnit\(t,AD1,(\d+)')[1]),
            'fontSizeMillionths': integer(original(gold, r'I2S\(AC1\),([\d.]+)')[1], 1000000),
            'colorRgba': [integer(value) for value in original(gold, r'SetTextTagColor\(t,([\d,]+)\)')[1].split(',')],
            'velocityMillionths': [integer(value, 1000000) for value in original(gold, r'SetTextTagVelocity\(t,([\d.]+),([\d.]+)\)').groups()],
            'lifetimeMs': integer(original(gold, r'SetTextTagLifespan\(t,([\d.]+)')[1], 1000),
            'fadeMs': integer(original(gold, r'SetTextTagFadepoint\(t,([\d.]+)')[1], 1000),
            'visibility': 'owner-only',
        },
    })
    items[bounty_id]['reward'] = {'experience': rewards['experience'], 'gold': rewards['gold']}
    haste = table[items['I006']['abilityIds'][0]]
    regen = table[items['I008']['abilityIds'][0]]
    invis = table[items['I00J']['abilityIds'][0]]
    illusion = {}
    for name, code in zip(['melee', 'ranged'], re.findall(r'UnitAddAbility\(I01,(\d+)\)', bodies['G1O']), strict=True):
        ident = rawcode(code)
        row = table[ident]
        illusion[name] = {'id': ident, 'outgoingBasisPoints': integer(row['DataA1'], 10000), 'incomingBasisPoints': integer(row['DataB1'], 10000), 'durationMs': integer(row['HeroDur1'], 1000)}
    orders = re.findall(r'IssueTargetOrderById\(I01,(\d+),u\)', bodies['G1O'])
    illusion.update({'orders': len(orders), 'orderId': integer(orders[0])})
    bottle = forms(bodies)
    bottle.update({
        'autoMs': integer(original(bodies['VUO'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000),
        'refillMs': integer(original(bodies['main'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)\ncall TriggerAddCondition\(t,Condition\(function Z0O\)')[1], 1000),
        'refillRadius': integer(original(bodies['Z0O'], r'GroupEnumUnitsInRange\(g,QS,US,(\d+)')[1]),
        'effect': original_effect(combat, original(bodies['HPO'], r'AddSpecialEffectTarget\("([^"]+)"')[1], 'overhead'),
        'slowBuff': rawcode(original(bodies['HPO'], r'UnitRemoveAbility\(SFI,(\d+)\)')[1]),
        'fountainTypes': [rawcode(value) for value in re.findall(r'GetUnitTypeId\(GetSpellTargetUnit\(\)\)==(\d+)', bodies['VRO'])],
    })
    strings = [clean(combat.strings[rawcode(value)]['Name']) for value in re.findall(r'GetObjectName\((\d+)\)', bodies['FMO'])]
    result = {
        'sourceHashes': {name: combat.functions[name]['sha256'] for name in names},
        'bounty': rewards, 'illusion': illusion, 'bottle': bottle,
        'haste': {'speed': integer(combat.misc['MaxUnitSpeed']), 'buff': haste['BuffID1'], 'durationMs': integer(haste['HeroDur1'], 1000), 'effect': model_fields(combat, haste['BuffID1'])},
        'regeneration': {
            'buff': regen['BuffID1'], 'durationMs': integer(regen['HeroDur1'], 1000),
            'lifeHundredths': integer(regen['DataA1'], 100), 'manaHundredths': integer(regen['DataB1'], 100),
            'dispelMask': integer(regen['DataC1']), 'periodMs': integer(original(bodies['FQO'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true')[1], 1000),
            'removeBuffs': list(dict.fromkeys(rawcode(value) for value in re.findall(r'UnitRemoveAbility\(SFI,(\d+)\)', bodies['FPO']))),
            'effect': model_fields(combat, regen['BuffID1']), 'castEffect': model_fields(combat, 'AIsl', 'caster'),
        },
        'invisibility': {
            'buff': invis['BuffID1'], 'durationMs': integer(invis['HeroDur1'], 1000),
            'phaseBuff': rawcode(original(bodies['GOO'], r'GetUnitAbilityLevel\(SFI,(\d+)\)>0')[1]), 'castEffect': model_fields(combat, 'AIv1'),
        },
        'messages': {'store': strings[6], 'release': strings[8], 'acquire': strings[10], 'noun': strings[7]},
        'nativeRuntimeObserved': False,
        'pendingNativeChecks': [
            'Timer M origin relative to lobby time and game mode startup, C9O region enumeration and simultaneous pickup order',
            'AIrg regeneration substeps, break sources, ability purge order and AIvi fade timing',
            'A0H6 target resolution from quantized point commands, delayed item user data and owner transfers',
            'VPO timer phase on death, original handle identity and self-drink versus rune release order',
        ],
    }
    models = {value for value in combat.resources - before if value.endswith('.mdx')}
    resource_closure(combat, models)
    powerups['resources'] = sorted(set(powerups['resources']) | (combat.resources - before))
    return result
