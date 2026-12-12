import math
import re

from economy_data import integer, rawcode
from extract import string_sections
from hero_data import build_hero
from jakiro_data import label_sound, original_buff, original_effect, resource_closure
from lion_data import lightning_data


def original(body, pattern):
    value = re.search(pattern, body)
    if not value:
        raise ValueError('Disruptor source expression missing: ' + pattern)
    return value


def proxy_effect(combat, body):
    ident = rawcode(original(body, r'local unit IG1=CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])
    unit = combat.unit(ident)
    if unit['sight']['day'] != unit['sight']['night'] or unit['movementType'] != 'fly':
        raise ValueError('Disruptor proxy sight changed')
    return {**original_effect(combat, unit['model']), 'id': ident, 'height': integer(unit['defaultFlyHeight']), 'scale': unit['modelScale'], 'sight': unit['sight']['day']}


def scepter_data(combat, bodies, advanced):
    unit = int.from_bytes(b'E02J', 'big')
    book_id = rawcode(original(bodies['EF1'], rf'EE1=={unit} then\nreturn (\d+)')[1])
    upgrade_id = combat.tables['AbilityData'][book_id]['DataA1']
    upgrade = combat.tables['AbilityData'][upgrade_id]
    if upgrade['DataC1'] != 'A1U6,A2V8' or 'RZ5(1093752118,1093817912)' not in bodies['P25']:
        raise ValueError('Disruptor Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    items = set()
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.add(ident)
    return {
        'ability': advanced['id'], 'bookAbility': book_id, 'upgradeAbility': upgrade_id,
        'itemIds': sorted(items), 'levels': advanced['levels'], 'replacementFields': upgrade,
        'heroItemAlias': original(bodies['ED1'], rf'EE1=={unit} then\nreturn (\w+)')[1],
        'pulses': integer(original(bodies['NJ5'], r'set MKO=(\d+)')[1]),
    }


def build_disruptor(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Item', 'Common']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = 'WF1 RP1 RR1 RS1 RT1 NX5 NW5 NV5 NZ5 U5I U4I NF5 NE5 ND5 NH5 NG5 D51 NC5 NB5 NA5 N95 N85 I41 I21 NL5 NK5 NJ5 NY5 TOI NNI RKI CA1 CI1 CH1 IC1 P6I SCI P25 ED1 EF1 EH1 main'.split()
    bodies = {name:combat.function(name) for name in names}
    native_order = combat.tables['UnitAbilities']['E02J']['heroAbilList'].split(',')
    if native_order != ['Aamk','A1SU','A1TV','A1SW','A1U6']:
        raise ValueError('Disruptor raw ability order changed')
    original(bodies['WF1'], r'WG1==49 then\ncall ExecuteFunc\("RS1"\)\ncall ExecuteFunc\("RT1"\)\ncall ExecuteFunc\("RR1"\)\ncall ExecuteFunc\("RP1"\)')
    abilities = {ident:combat.ability(ident) for ident in [*native_order[1:], 'A2V8']}
    ordered = sorted(native_order[1:], key=lambda ident: abilities[ident]['button'][0])
    taverns = {unit['type'] for unit in combat.scene['units'] if 'E02J' in combat.func.get(unit['type'],{}).get('Sellunits','').split(',')}
    if len(taverns) != 1:
        raise ValueError('Disruptor tavern changed')
    spec = {'id':'E02J', 'key':'disruptor', 'abilities':ordered, 'button':[integer(v) for v in combat.func['E02J']['Buttonpos'].split(',')], 'tavern':next(iter(taverns))}
    hero = build_hero(combat,spec)
    appearance = original_effect(combat, hero['model'])
    for ident, ability in abilities.items():
        functions = combat.ability_func[ident]
        ability.update({'target': 'unit' if ident in ordered[:2] else 'point', 'targetTypes': ability['nativeFields']['targs1'].split(','), 'animation': functions.get('Animnames','spell'), 'nativeFunctions': functions})
    strike, glimpse, field, storm = [abilities[ident] for ident in ordered]
    excluded = rawcode(original(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)')[1])
    ancients = [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])]
    damage = {'p6iMode':1, 'attackType':'ATTACK_TYPE_NORMAL', 'damageType':'DAMAGE_TYPE_FIRE', 'attack':True, 'ranged':True}

    def period(name):
        return integer(original(bodies[name],r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1],1000000)

    def ground(name):
        return original_effect(combat, original(bodies[name],r'AddSpecialEffect\("([^"]+)"')[1])

    multiplier, base = map(integer,original(bodies['NV5'],r'P6I\(P7I,P8I,1,SUI\*(\d+)\+(\d+)\)').groups())
    for level in strike['levels']:
        level['damageHundredths'] = (base+multiplier*level['rank'])*100
    ground_model, ground_ms = original(bodies['NV5'],r'U5I\("([^"]+)",P8I,"origin",([\d.]+)\)').groups()
    chain = rawcode(original(bodies['NW5'],r'IA1\(I01,(\d+)\)')[1])
    hit_model, attachment = original(bodies['NZ5'],r'AddSpecialEffectTarget\("([^"]+)",GetEnumUnit\(\),"([^"]+)"').groups()
    strike.update({
        'scriptFunctions':['NX5','NW5','NV5','NZ5'], 'periodUs':period('NW5'),
        'evaluations':[integer(value) for value in re.findall(r'NPI==(\d+)',bodies['NV5'])],
        'radius':sum(map(integer,original(bodies['NV5'],r'GetUnitY\(P8I\),(\d+)\+(\d+),Condition').groups())),
        'excludedMarker':excluded,'allowedAncientTypes':ancients, 'damageProfile':damage,
        'cloud':proxy_effect(combat,bodies['NW5']), 'ground':original_effect(combat,ground_model),
        'groundMs':integer(ground_ms,1000), 'chainAbility':chain, 'impact':original_effect(combat,hit_model,attachment),
        'lightning':lightning_data(combat,combat.ability_func[chain]['LightningEffect']),
        'carrierImpact':original_effect(combat,combat.ability_func[chain]['Targetart']),
    })
    maximum, speed = original(bodies['NE5'],r'RMaxBJ\(d/([\d.]+),(\d+)\)').groups()
    original(bodies['NG5'],r'7400\+i-1.+7400\+i')
    original(bodies['NG5'],r'7500\+i-1.+7500\+i')
    original(bodies['NE5'],r'call TriggerEvaluate\(t\)')
    tag, seconds = original(bodies['ND5'],r'SCI\(P8I,(\d+),([\d.]+)\)').groups()
    glimpse.update({
        'scriptFunctions':['RR1','NH5','NG5','D51','NF5','NE5','ND5'],
        'periodUs':period('NE5'), 'samplePeriodUs':period('RR1'),
        'historyLength':integer(original(bodies['NG5'],r'exitwhen i>(\d+)')[1])+1,
        'excludedType':rawcode(original(bodies['D51'],r'GetUnitTypeId\(GetFilterUnit\(\)\)!=(\d+)')[1]),
        'minimumSpeed':integer(speed), 'maxTravelMs':integer(maximum,1000),
        'arrivalRange':integer(original(bodies['ND5'],r'if d<(\d+) then')[1]),
        'orb':proxy_effect(combat,bodies['NE5']), 'destinationEffect':ground('NE5'),
        'targetEffect':original_effect(combat,original(bodies['NE5'],r'AddSpecialEffectTarget\("([^"]+)"')[1],'overhead'),
        'marker':integer(tag),'markerMs':integer(seconds,1000),
    })
    radius = integer(original(combat.jass,r'(?m)^constant real XYI=(\d+)$')[1])
    final = integer(original(bodies['N95'],r'exitwhen i>(\d+)')[1])
    divisor = integer(original(bodies['N95'],r'360\.0\*i/(\d+)\.0')[1])
    sight_ms, sight = original(bodies['NB5'],r'I41\(GetOwningPlayer\(P7I\),([\d.]+),QXI,QYI,(\d+)\)').groups()
    tag, seconds = original(bodies['N85'],r'SCI\(P8I,(\d+),([\d.]+)\)').groups()
    base, increment = original(bodies['N95'],r'GetTriggerEvalCount\(t\)>\(50\*\((\d+)\+([\d.]+)\*GetUnitAbilityLevel').groups()
    for level in field['levels']:
        level['durationMs'] = integer(base,1000) + level['rank']*integer(increment,1000)
    field.update({
        'scriptFunctions':['RS1','NC5','NB5','NA5','N95','N85','I41'], 'periodUs':period('NA5'),
        'delayUs':integer(original(bodies['NB5'],r'TriggerRegisterTimerEvent\(t,([\d.]+),false')[1],1000000),
        'offsets':[[round(axis(i*math.tau/divisor)*radius*256) for axis in [math.cos,math.sin]] for i in range(final+1)],
        'radius':radius, 'probeRadius':integer(original(bodies['N95'],r'GroupEnumUnitsInRange\(g,x,y,(\d+),')[1]),
        'push':integer(original(bodies['N85'],r'GetUnitX\(P8I\)\+(\d+)\*Cos')[1]),
        'marker':integer(tag), 'markerMs':integer(seconds,1000), 'sight':integer(sight), 'sightMs':integer(sight_ms,1000),
        'startEffect':ground('NB5'), 'standEffect':ground('NA5'),
    })
    normal, bonus = map(integer,original(bodies['NJ5'],r'XMI=0\.25\*\((\d+)\+(\d+)\*SUI\)').groups())
    for ability in [storm, abilities['A2V8']]:
        for level in ability['levels']:
            level['maxDps'] = normal + bonus*level['rank']
    clouds = [rawcode(value) for value in re.findall(r'IA1\(I01,(\d+)\)',bodies['NK5'])]
    cloud = combat.tables['AbilityData'][clouds[0]]
    doom = rawcode(original(bodies['NY5'],r'IA1\(I01,(\d+)\)')[1])
    doom_row = combat.tables['AbilityData'][doom]
    storm.update({
        'scriptFunctions':['RT1','NL5','NK5','NJ5','NY5','CH1'], 'periodUs':period('NK5'),
        'pulses':integer(original(bodies['NJ5'],r'local integer MKO=(\d+)')[1]),
        'radius':integer(original(bodies['NJ5'],r'GetUnitY\(IG1\),(\d+),Condition')[1]),
        'damageProfile':damage, 'scepter':scepter_data(combat,bodies,abilities['A2V8']),
        'cloudIds':clouds, 'silenceRadius':integer(cloud['Area1']), 'silenceBuff':original_buff(combat,cloud['BuffID1']),
        'silenceDurationsMs':[integer(cloud['HeroDur'+str(rank)],1000) for rank in [1,2]],
        'doom':doom,'muteMs':integer(doom_row['HeroDur1'],1000),'muteBuff':doom_row['BuffID1'],
        'effect':proxy_effect(combat,bodies['NK5']),
        'hitEffect':original_effect(combat,original(bodies['NY5'],r'AddSpecialEffectTarget\("([^"]+)"')[1]),
    })
    sound = label_sound(combat,original(bodies['main'],r'SetSoundParamsFromLabel\(EF,"([^"]+)"')[1])
    sound['source'].update({'looping':True,'volume':integer(original(bodies['NK5'],r'SetSoundVolume\(EF,(\d+)\)')[1]),'pitchMilli':integer(original(bodies['main'],r'SetSoundPitch\(EF,([\d.]+)\)')[1],1000)})
    models = {path for path in combat.resources-before if path.endswith('.mdx')}
    models.update([hero['model'],hero['portrait'],hero['projectile']])
    closure, model_sounds = resource_closure(combat,models)
    pending = ['Native Aclf silence admission and linger, Doom item suppression versus 50ms simulation', 'Native collision and displacement order for overlapping 20ms field probes, f32 travel steps and position snapping', 'Native flying vision proxy visibility, effect playback and global EF channel reuse', 'Native event phase at simultaneous sample and cast, removed targets, magic immunity and secondary damage order']
    return {
        'heroSpec':spec, 'abilities':abilities, 'appearance':{'sequences':appearance['nativeSequences'],'rawHeroAbilityOrder':native_order},
        'sourceFunctions':{name:combat.functions[name] for name in names},'resourceClosure':closure,'modelSoundDependencies':model_sounds,
        'explicitSounds':{'disruptorStormLoop':sound}, 'resources':sorted(combat.resources-before),
        'nativeRuntimeObserved':False,'pendingNativeChecks':pending,
    }
