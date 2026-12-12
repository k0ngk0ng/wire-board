import csv
import re

from economy_data import clean, integer, rawcode
from extract import model_dependencies, string_sections
from global_entry_data import build_global_entry
from hero_data import build_hero
from jakiro_data import label_sound, original_buff, original_effect, resource_closure
from lion_data import lightning_data
from natures_prophet_data import interface_error_sound


def original(body, pattern):
    match = re.search(pattern, body)
    if not match:
        raise ValueError('Wisp source expression missing: ' + pattern)
    return match


def build_wisp(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Item', 'Common']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = 'WF1 P01 RQ1 RU1 PI1 SJ5 SY5 SG5 SF5 SE5 SD5 SC5 SO5 S15 NU5 NP5 NR5 NM5 SB5 SA5 S65 S55 S45 S35 S25 QGI QFI QEI SR5 ST5 SS5 SN5 SM5 SL5 SK5 CA1 CY1 CJ1 D21 CI1 IC1 RKI SCI SBI I41 UPI P6I BN1 B51 PTI PUI BE1 BG1 TII AX1 AW1 PZI main'.split()
    bodies = {name: combat.function(name) for name in names}
    raw = combat.tables['UnitAbilities']['O01F']['heroAbilList'].split(',')
    if raw != ['A0NR', 'A1T8', 'A1TA', 'A1TB', 'A28Q']:
        raise ValueError('Wisp original hero abilities changed')
    original(bodies['WF1'], r'WG1==29 then\ncall ExecuteFunc\("RQ1"\)\ncall ExecuteFunc\("RU1"\)\ncall ExecuteFunc\("P01"\)\ncall ExecuteFunc\("PI1"\)')
    helpers = [rawcode(original(bodies['SY5'], r'IA1\(P7I,(\d+)\)')[1]), *[rawcode(v) for v in re.findall(r'GetSpellAbilityId\(\)==(\d+)', bodies['NU5'])[:2]]]
    auxiliary = [{'command': index + 5, 'abilityId': ident, 'rankSlot': 0 if not index else 1, 'cooldownSlot': index + 5, 'fixedRank': 1} for index, ident in enumerate(helpers)]
    abilities = {ident: combat.ability(ident) for ident in [*raw[1:], *helpers]}
    ordered = sorted(raw[1:], key=lambda ident: abilities[ident]['button'][0])
    taverns = {unit['type'] for unit in combat.scene['units'] if 'O01F' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Wisp tavern changed')
    spec = {'id': 'O01F', 'key': 'wisp', 'abilities': ordered, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['O01F']['Buttonpos'].split(',')], 'auxiliaryAbilities': auxiliary}
    hero = build_hero(combat, spec)
    appearance = original_effect(combat, hero['model'])
    table = combat.tables['AbilityData']
    for ident, mode in zip([*ordered, *helpers], ['unit', 'none', 'none', 'point', 'none', 'none', 'none'], strict=True):
        item = abilities[ident]
        fields = combat.ability_func[ident]
        text = combat.ability_strings[ident]
        tips = next(csv.reader([text['Ubertip']]))
        item.update({
            'levelDescriptions': [clean(value) for value in tips[:len(item['levels'])]], 'target': mode,
            'targetTypes': [value for value in item['nativeFields'].get('targs1', '').split(',') if value and value != '_'],
            'animation': fields.get('Animnames', 'spell'), 'nativeFunctions': fields,
        })
    tether, spirits, charge, relocate = [abilities[ident] for ident in ordered]
    filters = {
        'excludedMarker': rawcode(original(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)')[1]),
        'allowedAncientTypes': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])],
    }

    def timer(name):
        return integer(original(bodies[name], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000)

    def attached(name):
        path, point = original(bodies[name], r'AddSpecialEffectTarget\("([^"]+)",\w+(?:\(\))?,"([^"]+)"').groups()
        return original_effect(combat, path, point)

    def effect(name):
        return original_effect(combat, original(bodies[name], r'AddSpecialEffect\("([^"]+)"')[1])

    rects = {ident: [integer(value) for value in coords.split(',')] for ident, coords in re.findall(r'(?m)^set (\w+)=Rect\(([-\d.,]+)\)$', bodies['main'])}

    def region(name, scope):
        return [rects[ident] for ident in re.findall(r'RegionAddRect\(' + name + r',(\w+)\)', bodies[scope])]

    slow, base, gain, buff = original(bodies['SC5'], r'AX1\(GetEnumUnit\(\),(\d+),1,([\d.]+)\+([\d.]+)\*Y3I,(\d+)\)').groups()
    books = [rawcode(value) for value in re.findall(r'set X63=(\d+)', bodies['SY5'])]
    for level, book in zip(tether['levels'], books, strict=True):
        speed = table[book]['DataA1']
        level.update({'book': book, 'speed': speed, 'moveBasisPoints': integer(table[speed]['DataA1'], 10000), 'slowMs': integer(base, 1000) + integer(gain, 1000) * level['rank']})
    colors = re.findall(r'SetLightningColor\(UZI,([\d.]+),([\d.]+),([\d.]+),a\)', bodies['SG5'])
    pull_stop, maximum = original(bodies['SF5'], r'if d<(\d+) or d>(\d+) then').groups()
    tether.update({
        **filters, 'scriptFunctions': ['P01', 'SJ5', 'SY5', 'SG5', 'SF5', 'SE5', 'SD5', 'SC5', 'BN1'],
        'periodUs': timer('SY5'), 'evaluations': integer(original(bodies['SG5'], r'NPI>(\d+) and SE5')[1]),
        'breakRange': integer(original(bodies['SG5'], r'\(d>(\d+) and')[1]), 'pullRange': integer(original(bodies['SY5'], r'if d>(\d+) then')[1]),
        'pullStop': integer(pull_stop), 'pullMaximum': integer(maximum), 'pullStep': integer(original(bodies['SF5'], r'GetUnitX\(P7I\)\+(\d+)\*Cos')[1]),
        'pullMarker': integer(original(bodies['SY5'], r'\(\((\d+)\)\),\(1\)')[1]),
        'landingRects': region('LN', 'B51'), 'landingSteps': integer(original(bodies['BN1'], r'exitwhen i>(\d+)')[1]),
        'landingStep': integer(original(bodies['BN1'], r'set IV1=x\+i\*(\d+)')[1]), 'treeRadius': integer(original(bodies['SF5'], r'UPI\(x,y,(\d+)')[1]),
        'speedBuff': original_buff(combat, table[tether['levels'][0]['speed']]['BuffID1']),
        'slowAbility': rawcode(slow), 'slowBuff': original_buff(combat, rawcode(buff)),
        'movePenalty': -integer(table[rawcode(slow)]['DataA1'], 10000), 'attackPenalty': -integer(table[rawcode(slow)]['DataB1'], 10000),
        'samples': integer(original(bodies['SD5'], r'exitwhen i>(\d+)')[1]), 'radius': integer(original(bodies['SD5'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)')[1]),
        'lightning': lightning_data(combat, original(bodies['SY5'], r'AddLightning\("([^"]+)"')[1]),
        'colors': [[*[integer(value, 255) for value in row], 255] for row in colors],
        'impact': attached('SC5'), 'pullEffect': attached('SY5'), 'release': helpers[0],
        'shareBasisPoints': integer(original(bodies['SG5'], r'local real SX5=([\d.]+)')[1], 10000),
        'shareLimit': integer(original(bodies['SG5'], r'\(SV5-SH5\)<([\d.]+)')[1], 10000),
        'lifeGate': integer(original(bodies['SG5'], r'\(\((4298)\)\)')[1]),
        'boundsFixed256': build_global_entry(combat)['rect']['boundsFixed256'], 'margin': integer(original(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1]),
    })
    carrier = rawcode(original(bodies['S15'], r'R74=CreateUnit\(GetOwningPlayer\(P7I\),(\d+)')[1])
    unit = combat.unit(carrier)
    reveal, life = original(bodies['NP5'], r'UnitApplyTimedLife\(CreateUnit\(GetOwningPlayer\(P7I\),(\d+),[^\n]+\),\d+,([\d.]+)\)').groups()
    base, gain = map(integer, original(bodies['NM5'], r'P6I\(XRI,P8I,1,(\d+)\+(\d+)\*Y0I\)').groups())
    damage = integer(original(bodies['NP5'], r'XQI=(\d+)\*Y0I')[1])
    for level in spirits['levels']:
        level.update({'grazeHundredths': (base + level['rank'] * gain) * 100, 'blastHundredths': level['rank'] * damage * 100})
    durations = [0] * 5
    for count, seconds in re.findall(r'S05==(\d+) then\nset Q4I=([\d.]+)', bodies['NU5']):
        durations[integer(count) - 1] = integer(seconds, 1000)
    spirits.update({
        **filters, 'scriptFunctions': ['RQ1', 'SO5', 'S15', 'NU5', 'NP5', 'NR5', 'NM5', 'D21', 'CJ1', 'CY1'],
        'periodUs': timer('S15'), 'lastEvaluation': integer(original(bodies['NU5'], r'NPI==(\d+) or\(IC1')[1]),
        'activations': [0, *[integer(value) for value in re.findall(r'if NPI==(\d+) then\ncall ShowUnit', bodies['NU5'])]],
        'orbitDurationsMs': durations, 'spawnRadius': integer(original(bodies['S15'], r'GetUnitX\(P7I\)\+(\d+)\*Cos')[1]),
        'initialRadius': integer(original(bodies['S15'], r'\(138\),\(\((\d+)\)\*1.0\)')[1]),
        'minimumRadius': integer(original(bodies['NU5'], r'RMaxBJ\(d-\d+,(\d+)\)')[1]), 'maximumRadius': integer(original(bodies['NU5'], r'RMinBJ\(d\+\d+,(\d+)\)')[1]),
        'radiusStep': integer(original(bodies['NU5'], r'RMaxBJ\(d-(\d+)')[1]), 'impactRadius': integer(original(bodies['NU5'], r'GroupEnumUnitsInRange\(g,x,y,(\d+),Condition\(function D21')[1]),
        'grazeRadius': integer(original(bodies['NU5'], r'GroupEnumUnitsInRange\(g,x,y,(\d+),Condition\(function CY1')[1]),
        'blastRadius': integer(original(bodies['NP5'], r'GetUnitY\(NQ5\),(\d+),Condition')[1]),
        'lockBase': integer(original(bodies['NM5'], r'NS5=(\d+)-1\+NN5')[1]), 'lockMs': integer(original(bodies['NM5'], r'SOI\+(\d+)')[1], 1000),
        'carrier': {**original_effect(combat, unit['model']), 'id': carrier, 'height': integer(unit['defaultFlyHeight']), 'scale': unit['modelScale']},
        'sightCarrier': rawcode(reveal), 'sight': integer(combat.tables['UnitBalance'][rawcode(reveal)]['sight']),
        'sightMs': integer(life, 1000), 'explosion': effect('NP5'),
        'damageProfile': {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True},
    })
    books = [rawcode(value) for value in re.findall(r'IA1\(u,(\d+)\)', bodies['S55'])]
    reduction = integer(original(bodies['S25'], r'GetEventDamage\(\)\*([\d.]+)\*SUI')[1], 10000)
    for level, book in zip(charge['levels'], books, strict=True):
        attachment, attack = table[book]['DataA1'].split(',')
        level.update({'book': book, 'attackAbility': attack, 'attachment': attachment, 'attackBasisPoints': integer(table[attack]['DataA1'], 10000), 'refundBasisPoints': reduction * level['rank']})
    fields = combat.ability_func[charge['levels'][0]['attachment']]
    tick, drain = original(bodies['S65'], r'S85=([\d.]+)\*\(GetUnitState\(P7I,UNIT_STATE_LIFE\)\*([\d.]+)').groups()
    charge.update({
        'scriptFunctions': ['RU1', 'SB5', 'SA5', 'S65', 'S55', 'S45', 'S35', 'S25', 'QGI', 'QFI', 'QEI'],
        'periodUs': timer('SA5'), 'drainBasisPoints': integer(tick, 1000) * integer(drain, 10000) // 1000,
        'floorHundredths': integer(original(bodies['S65'], r'-S85,(\d+)\)')[1], 100),
        'effects': [original_effect(combat, path, fields['Targetattach' + (str(index) if index else '')]) for index, path in enumerate(fields['TargetArt'].split(','))],
        'buffs': [original_buff(combat, ident) for ident in charge['nativeFields']['BuffID1'].split(',')],
        'off': {'icon': combat.resource(charge['nativeFunctions']['Unart']), 'name': charge['name']},
    })
    base, gain = original(bodies['SS5'], r'GetTriggerEvalCount\(t\)==\(([\d.]+)-([\d.]+)\*SUI\)').groups()
    for level in relocate['levels']:
        level['delayMs'] = integer(base, 1000) - level['rank'] * integer(gain, 1000)
    warning, radius = original(bodies['ST5'], r'I41\(BO\[1\],([\d.]+),x,y,(\d+)\)').groups()
    outgoing, back = re.findall(r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)', bodies['SS5'])
    passenger, seconds = original(bodies['SN5'], r'SCI\(P8I,(\d+),([\d.]+)\)').groups()
    errors = [clean(combat.strings[rawcode(value)]['Name']) for value in re.findall(r'GetObjectName\((\d+)\)', bodies['SR5'])[:2]]
    style = original(bodies['PZI'], r'DisplayTimedTextToPlayer\(PVI,([-\d.]+),([-\d.]+),([-\d.]+),"\|c([0-9a-fA-F]+)"')
    ping = original(bodies['ST5'], r'call PingMinimapEx\(x,y,([\d.]+),(\d+),(\d+),(\d+),(true|false)\)')
    indicator = original_effect(combat, string_sections(combat.read(r'UI\War3skins.txt'))['Default']['MinimapIndicator'])
    indicator['textures'] = [combat.resource(path) for path in model_dependencies(combat.read(indicator['model']))]
    indicator['color'] = [integer(ping[index]) for index in [2, 3, 4]]
    indicator['extraEffects'] = ping[5] == 'true'
    relocate.update({
        'scriptFunctions': ['PI1', 'SR5', 'SK5', 'ST5', 'SS5', 'SN5', 'SM5', 'SL5'],
        'forbidden': [region('Y5I', 'PI1'), region('Y4I', 'PI1')], 'errors': errors, 'periodUs': timer('ST5'),
        'errorStyle': {'sound': 'wispError', 'position': [integer(style[i], 100) for i in [1, 2]], 'color': list(bytes.fromhex(style[4])), 'durationMs': integer(style[3], 1000)},
        'outboundUs': integer(outgoing, 1000000), 'returnMs': integer(back, 1000),
        'warningSight': integer(radius), 'warningMs': integer(warning, 1000),
        'originSight': integer(original(bodies['SS5'], r'GetUnitY\(P7I\),(\d+),true,true')[1]),
        'marker': integer(original(bodies['ST5'], r'\(\((4294)\)\)')[1]),
        'passengerMarker': integer(passenger), 'passengerMs': integer(seconds, 1000),
        'treeRadius': integer(original(bodies['SN5'], r'UPI\(QJI,QKI,(\d+)\)')[1]),
        'ground': effect('ST5'), 'castEffect': attached('ST5'), 'tripEffect': effect('SN5'),
        'pingMs': integer(ping[1], 1000), 'minimapIndicator': indicator,
        'interruptMarkers': [rawcode(value) for name in ['BE1', 'BG1'] for value in re.findall(r'GetUnitAbilityLevel\(\(u\),\((\d+)\)\)', bodies[name])],
        'countdown': {
            'fontSizeMillionths': integer(original(bodies['SL5'], r'SetTextTagText\(tt,UWI,([\d.]+)')[1], 1000000),
            'height': integer(original(bodies['SL5'], r'SetTextTagPosUnit\(tt,P8I,(\d+)\)')[1]),
            'colorRgba': [integer(value) for value in original(bodies['SL5'], r'SetTextTagColor\(tt,([\d,]+)\)')[1].split(',')],
            'velocityMillionths': [integer(value, 1000000) for value in original(bodies['SL5'], r'SetTextTagVelocity\(tt,([\d.]+),([\d.]+)\)').groups()],
            'lifetimeMs': integer(original(bodies['SL5'], r'SetTextTagLifespan\(tt,([\d.]+)')[1], 1000),
            'fadeMs': integer(original(bodies['SL5'], r'SetTextTagFadepoint\(tt,([\d.]+)')[1], 1000),
            'visibility': 'target-visible-to-local-or-observer',
        },
    })
    explicit = {'wispCharge': label_sound(combat, charge['nativeFunctions']['Effectsound']), 'wispError': interface_error_sound(combat, bodies['PZI'])}
    models = {path for path in combat.resources - before if path.endswith('.mdx')}
    models.update([hero['model'], hero['portrait'], hero['projectile']])
    closure, sounds = resource_closure(combat, models)
    return {
        'heroSpec': spec, 'abilities': abilities, 'appearance': {'sequences': appearance['nativeSequences'], 'rawHeroAbilityOrder': raw},
        'sourceFunctions': {name: combat.functions[name] for name in names}, 'resourceClosure': closure, 'modelSoundDependencies': sounds,
        'explicitSounds': explicit, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False,
        'pendingNativeChecks': [
            'BN1 region boundary membership, f32 pull steps and lightning clipping during camera pan',
            'Spirit carrier initial visibility, hidden terminal bursts and simultaneous RKI transitions',
            'S65 ANms ability order timing, concurrent damage, last-life prevention and zero timer refunds',
            'Relocate blink admission, source team vision, return placement, passenger player flag and individual camera handling',
        ],
    }
