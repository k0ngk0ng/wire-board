import csv
import re

from economy_data import clean, integer, rawcode
from extract import string_sections
from global_entry_data import build_global_entry
from hero_data import build_hero
from jakiro_data import original_buff, original_effect, resource_closure


def original(body, pattern):
    match = re.search(pattern, body)
    if not match:
        raise ValueError('Ancient Apparition source expression missing: ' + pattern)
    return match


def proxy(combat, body):
    ident = rawcode(original(body, r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])
    unit = combat.unit(ident)
    if unit['sight']['day'] != unit['sight']['night']:
        raise ValueError('Ancient Apparition carrier sight changed')
    return {**original_effect(combat, unit['model']), 'id': ident, 'height': integer(unit['defaultFlyHeight']), 'scale': unit['modelScale'], 'sight': unit['sight']['day'], 'movementType': unit['movementType']}


def scepter_data(combat, bodies, advanced):
    unit = int.from_bytes(b'N0HP', 'big')
    upgrade_id = rawcode(original(bodies['EF1'], rf'EE1=={unit} then\nreturn (\d+)')[1])
    upgrade = combat.tables['AbilityData'][upgrade_id]
    if upgrade['DataC1'] != 'A1MI,A2QE' or 'RZ5(1093750089,1093816645)' not in bodies['P25']:
        raise ValueError('Ancient Apparition Scepter replacement changed')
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
        'ability': advanced['id'], 'upgradeAbility': upgrade_id, 'itemIds': sorted(items), 'levels': advanced['levels'],
        'replacementFields': upgrade, 'heroItemAlias': original(bodies['ED1'], rf'EE1=={unit} then\nreturn (\w+)')[1],
        'frostMs': integer(original(combat.jass, r'(?m)^constant real WEI=([\d.]+)$')[1], 1000),
    }


def build_ancient_apparition(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Item', 'Common']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = 'WF1 R01 RI1 R11 RO1 R21 XO5 X15 XI5 X05 WU5 WQ5 WP5 WR5 WT5 XG5 XF5 XE5 XD5 XB5 XA5 X95 X65 X55 X45 X35 X25 WJ5 WX5 WY5 PTI PUI V51 CA1 CR1 CI1 BJ1 IC1 RKI NNI P6I SCI SBI UYI QNI QCI P25 ED1 EF1 EH1 main'.split()
    bodies = {name: combat.function(name) for name in names}
    native = combat.tables['UnitAbilities']['N0HP']['heroAbilList'].split(',')
    if native != ['Aamk', 'A1HS', 'A1MG', 'A1MI', 'A1HQ']:
        raise ValueError('Ancient Apparition raw ability order changed')
    original(bodies['WF1'], r'WG1==97 then\ncall ExecuteFunc\("R01"\)\ncall ExecuteFunc\("RI1"\)\ncall ExecuteFunc\("R11"\)\ncall ExecuteFunc\("RO1"\)\ncall ExecuteFunc\("R21"\)')
    release_id = rawcode(original(bodies['X95'], r'IA1\(P7I,(\d+)\)')[1])
    abilities = {ident: combat.ability(ident) for ident in [*native[1:], release_id, 'A2QE']}
    ordered = sorted(native[1:], key=lambda ident: abilities[ident]['button'][0])
    taverns = {unit['type'] for unit in combat.scene['units'] if 'N0HP' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Ancient Apparition tavern changed')
    auxiliary = {'command': 5, 'abilityId': release_id, 'rankSlot': 3, 'cooldownSlot': 5, 'fixedRank': 1}
    spec = {'id': 'N0HP', 'key': 'ancientApparition', 'abilities': ordered, 'button': [integer(v) for v in combat.func['N0HP']['Buttonpos'].split(',')], 'tavern': next(iter(taverns)), 'auxiliaryAbilities': [auxiliary]}
    hero = build_hero(combat, spec)
    appearance = original_effect(combat, hero['model'])
    for ident, ability in abilities.items():
        functions = combat.ability_func[ident]
        strings = combat.ability_strings[ident]
        tips = next(csv.reader([strings['Ubertip']]))
        ability['levelDescriptions'] = [clean(value) for value in tips[:len(ability['levels'])]]
        if ident == release_id:
            ability['name'] = clean(next(csv.reader([strings['Tip']]))[0])
            ability['description'] = ability['levelDescriptions'][0]
        target = 'unit' if ident == ordered[0] else 'none' if ident == release_id else 'point'
        ability.update({'target': target, 'targetTypes': ability['nativeFields']['targs1'].split(','), 'animation': functions.get('Animnames', 'spell'), 'nativeFunctions': functions})
    feet, vortex, touch, blast = [abilities[ident] for ident in ordered]
    tables = combat.tables['AbilityData']
    damage = {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}
    original(bodies['P6I'], r'if P9I==1 then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,ATTACK_TYPE_NORMAL,DAMAGE_TYPE_FIRE')
    filters = {
        'excludedMarker': rawcode(original(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)')[1]),
        'allowedAncientTypes': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
    }

    def period(name):
        return integer(original(bodies[name], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000)

    def target_effect(name):
        path, attach = original(bodies[name], r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"').groups()
        return original_effect(combat, path, attach)

    def buff(marker):
        return original_buff(combat, tables[marker]['BuffID1'])

    marker = rawcode(original(bodies['X15'], r'IA1\(P8I,(\d+)\)')[1])
    stun = rawcode(original(bodies['XI5'], r'IA1\(I01,(\d+)\)')[1])
    base, step, divisor = map(integer, original(bodies['XI5'], r'local real PAI=\((\d+)\+(\d+)\*SUI\)/(\d+)').groups())
    for level in feet['levels']:
        rank = level['rank']
        level['damageHundredths'] = (base + step * rank) // divisor * 100
        level['stunMs'] = integer(tables[stun]['HeroDur' + str(rank)], 1000)
        level['unitStunMs'] = integer(tables[stun]['Dur' + str(rank)], 1000)
    feet.update({
        'scriptFunctions': ['RI1', 'XO5', 'X15', 'XI5'], 'periodUs': period('X15'), 'damageProfile': damage,
        'marker': marker, 'buff': buff(marker), 'stunAbility': stun, 'stunBuff': buff(stun),
        'ground': original_effect(combat, original(bodies['X15'], r'local string s="([^"]+)"')[1]),
        'overhead': target_effect('X15'), 'escapeRadius': integer(original(bodies['XI5'], r'GetUnitY\(P8I\)\)>(\d+)')[1]),
        'evaluations': [integer(value, 10) for value in re.findall(r'GetTriggerEvalCount\(t\)==\(10\*([\d.]+)\)', bodies['XI5'])],
        'freezeAfter': integer(original(bodies['XI5'], r'GetTriggerEvalCount\(t\)>\(10\*([\d.]+)\)')[1], 10),
    })
    books = [rawcode(value) for value in re.findall(r'IA1\(GetEnumUnit\(\),(\d+)\)', bodies['WP5'])]
    for level, book in zip(vortex['levels'], books, strict=True):
        slow, spell = tables[book]['DataA1'].split(',')
        level.update({'book': book, 'slowAbility': slow, 'spellAbility': spell, 'moveBasisPoints': -integer(tables[slow]['DataA1'], 10000), 'damageTakenBasisPoints': integer(tables[spell]['DataE1'], 10000)})
    vortex.update({
        **filters, 'scriptFunctions': ['R01', 'X05', 'WU5', 'WQ5', 'WP5', 'WR5', 'WT5'],
        'periodUs': period('WU5'), 'exitPeriodUs': period('WR5'), 'proxy': proxy(combat, bodies['WU5']),
        'buff': buff(vortex['levels'][0]['slowAbility']), 'excludedTypes': [rawcode(value) for value in re.findall(r'id==(\d+)', bodies['BJ1'])],
        'radius': integer(original(bodies['WQ5'], r'GroupEnumUnitsInRange\(g,x,y,(\d+),')[1]),
        'durationMs': integer(original(bodies['WU5'], r'UnitApplyTimedLife\(I01,\d+,(\d+)\)')[1], 1000),
        'lingerUs': integer(original(bodies['WT5'], r'if LVO\+([\d.]+)<')[1], 1000000),
    })
    marker, penalty = [rawcode(value) for value in re.findall(r'IA1\(P8I,(\d+)\)', bodies['XE5'])]
    base, step = map(integer, original(bodies['XB5'], r'P6I\(P7I,P8I,1,(\d+)\+(\d+)\*SUI\)').groups())
    extra = integer(original(bodies['XE5'], r'\(449\),\((\d+)\+SUI\)')[1])
    for level in touch['levels']:
        level.update({'charges': extra + level['rank'], 'damageHundredths': (base + step * level['rank']) * 100})
    lock, seconds = original(bodies['XD5'], r'SCI\(P7I,(\d+),([\d.]+)\)').groups()
    label = original(bodies['XB5'], r'UYI\("\+"\+I2S\(\d+\+\d+\*SUI\),([\d.]+),P7I,([\d.]+),([,\d]+)\)')
    touch.update({
        'floatingText': {
            'fontSizeMillionths': integer(label[2], 1000000), 'lifetimeMs': integer(label[1], 1000),
            'colorRgba': [integer(value) for value in label[3].split(',')],
            'height': integer(original(bodies['UYI'], r'SetTextTagPosUnit\(tt,UXI,(\d+)\)')[1]),
            'velocityMillionths': [integer(value, 1000000) for value in original(bodies['UYI'], r'SetTextTagVelocity\(tt,([\d.]+),([\d.]+)\)').groups()],
            'fadeMs': integer(original(bodies['UYI'], r'SetTextTagFadepoint\(tt,([\d.]+)\)')[1], 1000),
            'visibility': 'target-visible-to-local-or-observer',
        },
        **filters, 'scriptFunctions': ['R21', 'XG5', 'XF5', 'XE5', 'XD5', 'XB5'], 'marker': marker, 'buff': buff(marker),
        'slowAbility': penalty, 'attackBasisPoints': -integer(tables[penalty]['DataA1'], 10000),
        'handEffect': target_effect('XE5'), 'hands': re.findall(r'AddSpecialEffectTarget\("[^"]+",P8I,"([^"]+)"', bodies['XE5']),
        'ground': original_effect(combat, original(bodies['XF5'], r'AddSpecialEffect\("([^"]+)"')[1]),
        'radius': sum(map(integer, original(bodies['XF5'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)\+(\d+),').groups())),
        'durationMs': integer(original(bodies['XE5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false')[1], 1000),
        'watchMs': integer(original(bodies['XD5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false')[1], 1000),
        'chargeKey': integer(original(bodies['XE5'], r'SaveInteger\(LY,\(GetHandleId\(P8I\)\),\((\d+)\)')[1]),
        'lock': integer(lock), 'lockMs': integer(seconds, 1000), 'damageProfile': damage,
        'damageThresholdHundredths': integer(original(bodies['XB5'], r'GetEventDamage\(\)>(\d+)')[1], 100),
    })
    base, step = map(integer, original(bodies['X25'], r'P6I\(P7I,P8I,1,(\d+)\+(\d+)\*SUI\)').groups())
    pulse = [integer(value, 100) for value in re.findall(r'P6I\(WBI\[id\],P8I,1,([\d.]+)\)', bodies['WX5'])]
    duration = integer(original(bodies['WJ5'], r'\(TimerGetElapsed\(M\)\)\+(\d+)\+SUI')[1], 1000)
    threshold, bonus = [integer(value, 10000) for value in original(bodies['WY5'], r'UNIT_STATE_MAX_LIFE\)\*\(([\d.]+)\+([\d.]+)\*SUI\)').groups()]
    upgrade = scepter_data(combat, bodies, abilities['A2QE'])
    for definition in [blast, abilities['A2QE']]:
        for level in definition['levels']:
            rank = level['rank']
            level.update({'damageHundredths': (base + step * rank) * 100, 'pulseHundredths': pulse[rank - 1], 'thresholdBasisPoints': threshold + rank * bonus, 'frostMs': duration + rank * 1000 if definition is blast else upgrade['frostMs']})
    marker, book = [rawcode(value) for value in re.findall(r'IA1\(P8I,(\d+)\)', bodies['WJ5'])]
    base, add, grow, multiplier, maximum = map(integer, original(bodies['X55'], r'QCI\((\d+)\+(\d+)\+(\d+)\*C54\*(\d+),(\d+)\)').groups())
    flight, speed, interval = original(bodies['X55'], r'QCI\(([\d.]+)/\(QWI/(\d+)\),([\d.]+)\)').groups()
    if not all(f'+{speed}*Cos(RM2)' in bodies[key] for key in ['X45', 'X65']):
        raise ValueError('Ancient Apparition movement step changed')
    blast.update({
        **filters, 'scriptFunctions': ['R11', 'XA5', 'X95', 'X65', 'X55', 'X45', 'X35', 'X25', 'WJ5', 'RO1', 'WX5', 'WY5'],
        'release': release_id, 'scepter': upgrade, 'damageProfile': damage,
        'tracer': proxy(combat, bodies['X95']), 'projectile': proxy(combat, bodies['X55']), 'periodUs': period('X95'), 'step': integer(speed),
        'boundsFixed256': build_global_entry(combat)['rect']['boundsFixed256'], 'margin': integer(original(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1]),
        'destination': original_effect(combat, original(bodies['X65'], r'set s="([^"]+)"')[1]),
        'markerSight': integer(original(bodies['X65'], r'FOG_OF_WAR_VISIBLE,x,y,(\d+)')[1]),
        'minRadius': base + add, 'growthPerSecond': grow * multiplier, 'maxRadius': maximum, 'maxFlightUs': integer(flight, 1000000), 'maxPeriodUs': integer(interval, 1000000),
        'arrivalRadius': integer(original(bodies['X45'], r'QKI\)<(\d+)')[1]), 'impactExtra': integer(original(bodies['X45'], r'CY3\+(\d+)')[1]),
        'trailRadius': integer(original(bodies['X45'], r'GroupEnumUnitsInRange\(g,x,y,(\d+),')[1]),
        'impact': target_effect('X25'), 'shatter': target_effect('WY5'), 'shatterAttachments': re.findall(r'AddSpecialEffectTarget\("[^"]+",P8I,"([^"]+)"', bodies['WY5']),
        'marker': marker, 'buff': buff(marker), 'book': book, 'hiddenAbility': tables[book]['DataA1'],
        'excludedTypes': [rawcode(value) for value in re.findall(r'id==(\d+)', bodies['V51'])],
        'frostPeriodUs': period('RO1'), 'ticksPerPulse': integer(original(bodies['WX5'], r'if WCI\[id\]==(\d+)')[1]),
        'guard': integer(original(bodies['WY5'], r'GetHandleId\(\(P8I\)\)\),\(\((\d+)\)\)')[1]),
        'removeAbility': rawcode(re.findall(r'UnitRemoveAbility\(P8I,(\d+)\)', bodies['WY5'])[-1]),
    })
    models = {path for path in combat.resources - before if path.endswith('.mdx')}
    models.update([hero['model'], hero['portrait'], hero['projectile']])
    closure, sounds = resource_closure(combat, models)
    return {
        'heroSpec': spec, 'abilities': abilities, 'appearance': {'sequences': appearance['nativeSequences'], 'rawHeroAbilityOrder': native},
        'sourceFunctions': {name: combat.functions[name] for name in names}, 'resourceClosure': closure, 'modelSoundDependencies': sounds,
        'explicitSounds': {}, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False,
        'pendingNativeChecks': [
            'XI5 integer operands versus tooltip fractional damage and native dummy thunderbolt admission',
            'WT5 stale enumeration context and native repeated aura admission when overlapping or dispelled',
            'XB5 same-frame damage trigger ordering and concurrent touch refreshes',
            'X65 spell/death timing, f32 movement, visibility and proxy collision versus 50ms presentation',
            'WX5 global timer origin, simultaneous regeneration and nested WY5 damage or death interactions',
        ],
    }
