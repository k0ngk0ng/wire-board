import re

from combat_data import sound_events
from combat_feedback_data import original_sequences
from economy_data import integer, rawcode
from extract import string_sections
from hero_data import build_hero


def find(body, pattern):
    match = re.search(pattern, body)
    if not match:
        raise ValueError('Legion Commander original source changed: ' + pattern)
    return match


def model(combat, path, attachment='origin'):
    name = combat.resource(path.replace('\\\\', '\\'))
    data = combat.read(name)
    sequences = {row['name']: row for row in original_sequences(data)}
    selected = next(key for key in ['birth', 'stand', 'death'] if key in sequences)
    return {'model': name, 'sequence': selected, 'attachment': attachment, 'modelDurationMs': sequences[selected]['durationMs'], 'nativeSequences': sequences, 'soundEvents': sorted(sound_events(data))}


def array_ids(body, name, first, length):
    entries = re.findall(r'set ' + name + r'\[(\d+)\]=(\d+)', body)
    if [int(key) for key, _ in entries] != list(range(first, first + length)):
        raise ValueError('Legion Commander array changed: ' + name)
    return [rawcode(value) for _, value in entries]


def odds_data(combat, bodies, ability):
    expression = find(bodies['IF6'], r',1,(\d+)\*JZI\+\((\d+)\+(\d+)\*JZI\)\*JGI\+\((\d+)\+(\d+)\*JZI\)\*JHI')
    for level in ability['levels']:
        rank = level['rank']
        level.update({
            'baseDamage': int(expression[1]) * rank,
            'unitDamage': int(expression[2]) + int(expression[3]) * rank,
            'heroDamage': int(expression[4]) + int(expression[5]) * rank,
        })
    group = find(bodies['IH6'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+),Condition\(function C51')
    weights = find(bodies['IH6'], r'call IE6\(P7I,(\d+)\*JHI\+(\d+)\*JGI\)')
    boost = find(bodies['IE6'], r'SetUnitAbilityLevel\(I01,(\d+),SUI/(\d+)\)')
    ability_id = rawcode(boost[1])
    fields = combat.tables['AbilityData'][ability_id]
    buff = fields['BuffID1']
    native = combat.ability_func[buff]
    speed = {
        'ability': ability_id, 'buff': buff, 'order': find(bodies['IE6'], r'IssueTargetOrder\(I01,"(\w+)"')[1],
        'heroWeight': int(weights[1]), 'unitWeight': int(weights[2]), 'divisor': int(boost[2]),
        'durationMs': integer(fields['HeroDur1'], 1000),
        'moveBasisPoints': [integer(fields['DataB' + str(rank)], 10000) for rank in range(1, int(fields['levels']) + 1)],
        'effect': model(combat, native['Targetart'], native['Targetattach']),
    }
    if fields['code'] != 'Ablo' or any(fields['BuffID' + str(i)] != buff or integer(fields['HeroDur' + str(i)], 1000) != speed['durationMs'] for i in range(1, int(fields['levels']) + 1)):
        raise ValueError('The original movement buff changed')
    proxy = rawcode(find(bodies['IE6'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])
    damage = find(bodies['P6I'], r'P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+)')
    ability.update({
        'radius': int(group[1]) + int(group[2]),
        'excludedMarker': rawcode(find(bodies['C51'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]),
        'ancientExceptions': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
        'summonBasisPoints': integer(find(bodies['IF6'], r'UNIT_STATE_MAX_LIFE\)\*([\d.]+)')[1], 10000),
        'damageProfile': {'attackType': damage[1], 'damageType': damage[2], 'attack': True, 'ranged': True},
        'effect': model(combat, find(bodies['IH6'], r'AddSpecialEffect\("([^"]+)"')[1]),
        'speed': speed, 'proxy': combat.unit(proxy),
        'scriptFunctions': ['PZ1', 'IZ6', 'IH6', 'IG6', 'IF6', 'IE6', 'C51', 'CI1', 'IC1', 'P6I'],
        'simulationProfile': {'damage': 'normal-fire magic settlement', 'levelOutsideTable': 'clamp to 1..25', 'casting': 'effect at combat cast point'},
        'pendingNativeChecks': ['AHbz event timing and native zero damage', 'Native Ablo admission and out-of-range SetUnitAbilityLevel', 'Original group order and summoned classification'],
    })


def press_data(combat, bodies, ability):
    rows = combat.tables['AbilityData']
    books = array_ids(bodies['PG1'], 'JFI', 1, 4)
    amounts = find(bodies['IB6'], r'UNIT_STATE_LIFE\)\+(\d+)\+(\d+)\*SUI')
    for level, book in zip(ability['levels'], books, strict=True):
        bonus = rows[book]['DataA1']
        if rows[book]['code'] != 'Aspb' or rows[bonus]['code'] != 'AIas':
            raise ValueError('Press The Attack container changed')
        level.update({
            'book': book, 'attackAbility': bonus, 'attackBasisPoints': integer(rows[bonus]['DataA1'], 10000),
            'healHundredths': 100 * (int(amounts[1]) + int(amounts[2]) * level['rank']),
        })
    dynamic = [rawcode(value) for value in re.findall(r'set (?:FUI|G0I|GII|G1I)\[\d+\]=(\d+)', bodies['TM1'])]
    index = find(bodies['WF1'], r'elseif WG1==(\d+) then\ncall ExecuteFunc\("TM1"\)')[1]
    cast = find(bodies['IC6'], r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"')
    tick = find(bodies['IB6'], r'call U5I\("([^"]+)",P8I,"([^"]+)",([\d.]+)\)')
    ability.update({
        'purgeIds': [rawcode(value) for value in re.findall(r'call EI1\((\d+)\)', bodies['main'])],
        'dynamicIds': dynamic, 'dynamicHero': rawcode(find(bodies['ZE1'], r'set DC0\[' + index + r'\]=(\d+)')[1]),
        'dynamicBuff': rawcode(find(bodies['DU1'], r'call UnitRemoveAbility\(P7I,(\d+)\)')[1]),
        'immediate': 'call TriggerEvaluate(t)' in bodies['IC6'],
        'periodMs': integer(find(bodies['IC6'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000),
        'healCount': int(find(bodies['IB6'], r'local integer MKO=(\d+)')[1]),
        'effect': model(combat, cast[1], cast[2]), 'pulse': model(combat, tick[1], tick[2]), 'pulseDurationMs': integer(tick[3], 1000),
        'scriptFunctions': ['PG1', 'ID6', 'IC6', 'IB6', 'EO1', 'EI1', 'DU1', 'TM1', 'U5I', 'U4I'],
        'pendingNativeChecks': ['ANcl ally and neutral spell admission', 'Removal of nonstandard disables by native buff removal', 'Simultaneous Aspb recasts and healing order'],
    })


def courage_data(combat, bodies, ability):
    rows = combat.tables['AbilityData']
    books = [rawcode(value) for value in re.findall(r'set id=(\d+)', bodies['I06'])]
    coefficients = [integer(value, 1000) for value in re.findall(r'set JDI\[\d+\]=([\d.]+)', bodies['PH1'])]
    for rank, book, coefficient in zip(ability['levels'], books, coefficients, strict=True):
        speed, leech, art = rows[book]['DataA1'].split(',')
        if [rows[key]['code'] for key in [book, speed, leech, art]] != ['Aspb', 'Aasl', 'AUav', 'AIde']:
            raise ValueError('Moment of Courage container changed')
        rank.update({
            'book': book, 'speedAbility': speed, 'leechAbility': leech, 'artAbility': art,
            'attackBasisPoints': integer(rows[speed]['DataB1'], 10000),
            'lifestealBasisPoints': integer(rows[leech]['DataA1'], 10000), 'chanceThousandths': coefficient,
        })
    fields = combat.ability_func[ability['levels'][0]['artAbility']]
    lock = find(bodies['I06'], r'call SCI\(P7I,(\d+),([\d.]+)\)')
    find(bodies['I06'], r'GetRandomReal\(0,100\)<\(NPI\+1\)\*JDI\[SUI\]')
    ability.update({
        'kind': 'passive', 'gateKey': int(lock[1]), 'gateMs': integer(lock[2], 1000),
        'timeoutMs': integer(find(bodies['I06'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000),
        'afterDamageMs': integer(find(bodies['UU5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000),
        'buffs': [rawcode(value) for value in re.findall(r'UnitRemoveAbility\(P7I,(\d+)\)', bodies['UU5'])],
        'effect': model(combat, fields['TargetArt'], fields['Targetattach']),
        'scriptFunctions': ['PH1', 'I16', 'II6', 'I06', 'UU5', 'SCI', 'SBI'],
        'simulationProfile': {'random': 'uniform 23-bit draw and strict integer threshold', 'attack': 'scale pending attack recovery and windup by attack speed, ordinary weapon settlement'},
        'pendingNativeChecks': ['Original random seed and GetRandomReal endpoints', 'Aasl speed cap, attack recovery phase and AUav eligibility', 'Overlapping container expiration and missing AEev and AIde defaults'],
    })


def duel_data(combat, bodies, ability):
    times = find(bodies['I66'], r'TimerGetElapsed\(M\)\)\+([\d.]+)\*SUI\+([\d.]+)')
    rewards = find(bodies['I26'], r'set I36=I36\+(\d+)\+(\d+)\*SUI')
    for level in ability['levels']:
        level['durationMs'] = integer(times[2], 1000) + integer(times[1], 1000) * level['rank']
        level['reward'] = int(rewards[1]) + int(rewards[2]) * level['rank']
    doom = rawcode(find(bodies['I56'], r'UnitAddAbility\(I01,(\d+)\)')[1])
    fields = combat.tables['AbilityData'][doom]
    proxy = rawcode(find(bodies['I56'], r'CreateUnit\(GetOwningPlayer\(P8I\),(\d+)')[1])
    art = find(bodies['I66'], r'AddSpecialEffectTarget\("([^"]+)",P7I,"([^"]+)"')
    label = find(bodies['I26'], r'call UYI\(GetUnitName\(P7I\)\+"([^"]+)",(\d+),P7I,([\d.]+),([,\d]+)\)')
    velocity = find(bodies['UYI'], r'SetTextTagVelocity\(tt,([\d.]+),([\d.]+)\)')
    misc = {**string_sections(combat.read(r'Units\MiscGame.txt'))['Misc'], **combat.misc}
    ids = array_ids(bodies['PV1'], 'JEI', 0, 9)
    find(bodies['I56'], r'GW1<\(TimerGetElapsed\(M\)\)')
    ability.update({
        'proxy': combat.unit(proxy),
        'doom': {'ability': doom, 'buff': fields['BuffID1'], 'durationMs': integer(fields['HeroDur1'], 1000), 'order': combat.ability_func[doom]['Order']},
        'effect': model(combat, art[1], art[2]),
        'firstMs': integer(find(bodies['I66'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000),
        'periodMs': integer(find(bodies['I66'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000),
        'bypassOrder': int(find(bodies['I56'], r'GetIssuedOrderId\(\)!=(\d+)')[1]),
        'rewardKey': int(find(bodies['I26'], r'SaveInteger\(LY,\(S5I\),\((\d+)\)')[1]),
        'bits': [{'id': key, 'damage': int(combat.tables['AbilityData'][key]['DataA1'])} for key in ids],
        'cyclone': rawcode(find(bodies['I46'], r'GetUnitAbilityLevel\(u,(\d+)\)==0')[1]),
        'pathingKey': int(find(bodies['BP1'], r'SaveInteger\(LY,\(S5I\),\((\d+)\)')[1]),
        'pathingAbility': rawcode(find(bodies['BS1'], r'UnitRemoveAbility\(u,(\d+)\)')[1]),
        'magicImmuneTargetsAllowed': integer(misc['MagicImmunesResistUltimates']) == 0,
        'winnerText': label[1],
        'floatingText': {
            'colorRgba': [int(value) for value in label[4].split(',')], 'fontSizeMillionths': integer(label[3], 1000000),
            'velocityMillionths': [integer(value, 1000000) for value in velocity.groups()],
            'height': int(find(bodies['UYI'], r'SetTextTagPosUnit\(tt,UXI,(\d+)\)')[1]),
            'fadeMs': integer(find(bodies['UYI'], r'SetTextTagFadepoint\(tt,([\d.]+)\)')[1], 1000),
            'lifetimeMs': integer(label[2], 1000), 'visibility': 'source-visible-to-local-or-observer',
        },
        'scriptFunctions': ['PV1','I76','I66','I56','I46','I26','IO6','BP1','BS1','PII','UYI','NNI'],
        'simulationProfile': {'order': 'force participants to attack through shared taunt locks', 'timer': 'first 10ms and 50ms callbacks quantized to the 50ms authority frame'},
        'pendingNativeChecks': ['Native ANdo admission and attack order overlap', 'Subframe order and trigger evaluation between forced attacks', 'Death and revival trigger order, pathing and spell shield handling'],
    })


def build_legion_commander(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = 'ZE1 WF1 main PZ1 PG1 PH1 PV1 I06 I16 II6 UU5 IB6 IC6 ID6 IE6 IF6 IG6 IH6 IZ6 I26 I46 I56 I66 I76 IO6 C51 CI1 IC1 P6I IA1 EO1 EI1 DU1 TM1 U5I U4I SCI SBI UYI NNI PII BP1 BS1'.split()
    bodies = {name: combat.function(name) for name in names}
    index = find(bodies['WF1'], r'elseif WG1==(\d+) then\ncall ExecuteFunc\("PG1"\)\ncall ExecuteFunc\("PH1"\)\ncall ExecuteFunc\("PZ1"\)\ncall ExecuteFunc\("PV1"\)')[1]
    ident = rawcode(find(bodies['ZE1'], r'set DC0\[' + index + r'\]=(\d+)')[1])
    skills = [rawcode(find(bodies[name], r'Get(?:SpellAbilityId|LearnedSkill)\(\)==(\d+)')[1]) for name in ['IZ6','ID6','I16','I76']]
    taverns = {unit['type'] for unit in combat.scene['units'] if ident in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1 or ident != 'E02K':
        raise ValueError('Legion Commander hero or tavern registration changed')
    spec = {'id': ident, 'key': 'legionCommander', 'tavern': next(iter(taverns)), 'button': list(map(int, combat.func[ident]['Buttonpos'].split(','))), 'abilities': skills}
    build_hero(combat, spec)
    abilities = {}
    for key, mode, build in zip(skills, ['point','unit','passive','unit'], [odds_data,press_data,courage_data,duel_data], strict=True):
        ability = combat.ability(key)
        ability.update({'target': mode, 'nativeRuntimeObserved': False, 'targetTypes': [value for value in ability['nativeFields']['targs1'].split(',') if value != '_']})
        build(combat, bodies, ability)
        abilities[key] = ability
    pending = [item for ability in abilities.values() for item in ability['pendingNativeChecks']]
    return {'heroSpec': spec, 'abilities': abilities, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': pending}
