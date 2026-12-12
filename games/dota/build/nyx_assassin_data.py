from copy import copy
import hashlib
import re

from economy_data import integer, rawcode
from extract import model_dependencies, string_sections
from hero_data import build_hero
from impale_data import build_impale, stun_rank
from lion_data import label_sound as ability_sound, lightning_data
from queen_of_pain_data import label_sound
from venomancer_data import buff_data, model_audio, original_effect


def capture(body, pattern):
    match = re.search(pattern, body)
    if not match:
        raise ValueError('Missing Nerubian Assassin source field ' + pattern)
    return match


def damage_profile(bodies, mode):
    packet = capture(bodies['P6I'], rf'P9I=={mode} then\ncall UnitDamageTarget\(P7I,P8I,PAI,true,true,(\w+),(\w+),')
    return {'attack': True, 'ranged': True, 'attackType': packet[1], 'damageType': packet[2]}


def mana_burn(combat, bodies, ability):
    body = bodies['QD4']
    multiplier = capture(body, r'GetHeroInt\(P8I,true\)\*\(([\d.]+)\+([\d.]+)\*SUI\)')
    capture(body, r'IMinBJ\(R2I\(r\),R2I\(GetUnitState\(P8I,UNIT_STATE_MANA\)\)\)')
    for level in ability['levels']:
        level['multiplierBasisPoints'] = integer(multiplier[1], 10000) + level['rank'] * integer(multiplier[2], 10000)
    beam = capture(body, r'AL1\("(\w+)",P7I,P8I,1,1,1,1,([\d.]+)\)')
    art = capture(body, r'AddSpecialEffectTarget\("([^"]+)",P8I,"([^"]+)"')
    text = capture(body, r'UYI\("-"\+I2S\(ZCO\),(\d+),P8I,([\d.]+),(\d+),(\d+),(\d+),(\d+)\)')
    period = capture(bodies['AL1'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1]
    if f'GetTriggerEvalCount(t))*{period}>M5I' not in bodies['AY1']:
        raise ValueError('Unrecognized MBUR lifetime')
    ability.update({
        'nativeDamageProfile': damage_profile(bodies, capture(body, r'P6I\(P7I,P8I,(\d+),ZCO\)')[1]),
        'effect': original_effect(combat, art[1], art[2]),
        'lightning': lightning_data(combat, beam[1]),
        'lightningLifetimeMs': integer(beam[2], 1000), 'lightningPeriodMs': integer(period, 1000),
        'floatingText': {
            'fontSizeMillionths': integer(text[2], 1000000), 'colorRgba': [integer(text[i]) for i in range(3, 7)],
            'height': integer(capture(bodies['UYI'], r'SetTextTagPosUnit\(tt,UXI,(\d+)\)')[1]),
            'velocityMillionths': [0, integer(capture(bodies['UYI'], r'SetTextTagVelocity\(tt,0,([\d.]+)\)')[1], 1000000)],
            'lifetimeMs': integer(text[1], 1000),
            'fadeMs': integer(capture(bodies['UYI'], r'SetTextTagFadepoint\(tt,([\d.]+)\)')[1], 1000),
            'visibility': 'target-visible-to-local-or-observer',
        },
    })


def spiked_carapace(combat, bodies, ability, stun):
    effect, trigger = bodies['QV4'], bodies['QZ4']
    duration = integer(capture(effect, r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000)
    factor = integer(capture(trigger, r'DD1\(P7I,P8I,([\d.]+)\*SUI\)')[1], 1000)
    for level in ability['levels']:
        requested = level['rank'] * factor
        rank, actual = stun_rank(bodies, stun['nativeFields'], requested)
        level.update({'requestedStunMs': requested, 'stunRank': rank, 'stunMs': actual})
    marker = rawcode(capture(effect, r'IA1\(P7I,(\d+)\)')[1])
    mounts = combat.ability_func[marker]
    effects = mounts['Targetart'].split(',')
    if len(effects) != integer(mounts['Targetattachcount']):
        raise ValueError('Unexpected number of carapace attachments')
    limits = capture(bodies['RSI'], r'(\d+)<d and d<(\d+)')
    capture(trigger, r'T2I\(GetOwningPlayer\(GetEventDamageSource\(\)\)\)and RSI\(GetEventDamage\(\)\)')
    capture(trigger, r'K1\[GetPlayerId\(GetOwningPlayer\(P8I\)\)\]')
    ability.update({
        'durationMs': duration, 'marker': marker, 'stunBuff': stun['buff']['id'],
        'attachments': [original_effect(combat, path, mounts['Targetattach' + (str(index) if index else '')]) for index, path in enumerate(effects)],
        'minimumExclusive': integer(limits[1], 100), 'maximumExclusive': integer(limits[2], 100),
        'minimumLife': integer(capture(bodies['QGI'], r'GetUnitState\(SWI,UNIT_STATE_LIFE\)>(\d+)')[1], 100),
        'refundDelayMs': integer(capture(bodies['QFI'], r'TimerStart\(t,([\d.]+),false,function QEI\)')[1], 1000),
        'proxyId': rawcode(capture(trigger, r'GetUnitAbilityLevel\(P8I,(\d+)\)')[1]),
        'nativeDamageProfile': damage_profile(bodies, capture(trigger, r'P6I\(P7I,P8I,(\d+),GetEventDamage\(\)\)')[1]),
    })


def build_nyx_assassin(parent):
    combat = copy(parent)
    combat.resources = set()
    combat.ability_func = dict(parent.ability_func)
    for family in ['Common', 'Item']:
        for ident, row in string_sections(combat.read('Units\\' + family + 'AbilityFunc.txt')).items():
            combat.ability_func.setdefault(ident, row)
    names = 'WF1 TO1 T21 T41 QB4 QC4 QD4 QE4 QV4 QW4 QZ4 QGI QFI QEI DD1 DB1 DS1 DW1 DV1 DG1 DE1 CA1 CI1 RKI RNI NNI NKI NYI NXI A21 QNI TI1 P6I IC1 IA1 T2I RSI UYI AL1 AY1'.split()
    bodies = {name: combat.function(name) for name in names}
    registration = re.findall(r'ExecuteFunc\("(TO1|T21|T41)"\)', bodies['WF1'])
    skills = [rawcode(capture(bodies[name], r'GetSpellAbilityId\(\)==(\d+)')[1]) for name in ['QC4', 'QE4', 'QW4']]
    ident, = [key for key, value in combat.tables['UnitAbilities'].items() if set(skills) <= set(value.get('heroAbilList', '').split(','))]
    slots = [key for key in combat.tables['UnitAbilities'][ident]['heroAbilList'].split(',') if key != 'Aamk']
    slots.sort(key=lambda key: integer(combat.ability_func[key]['Buttonpos'].split(',')[0]))
    tavern, = [key for key, row in combat.func.items() if ident in row.get('Sellunits', '').split(',')]
    specification = {'id': ident, 'key': 'nyxAssassin', 'abilities': slots, 'tavern': tavern, 'button': list(map(int, combat.func[ident]['Buttonpos'].split(',')))}
    hero = build_hero(combat, specification)
    abilities = {key: combat.ability(key) for key in slots}
    for definition, target in zip(abilities.values(), ['point', 'unit', 'none', 'none'], strict=True):
        profile = combat.ability_func[definition['id']]
        definition.update({
            'kind': 'active', 'target': target, 'animation': profile.get('Animnames', 'spell'),
            'targetTypes': definition['nativeFields']['targs1'].split(','), 'nativeFunctions': profile,
            'nativeRuntimeObserved': False,
        })
    impale, burn, shell, vendetta = abilities.values()
    build_impale(combat, bodies, impale, 'QB4', 'QC4')
    mana_burn(combat, bodies, burn)
    spiked_carapace(combat, bodies, shell, impale['stun'])
    wind = vendetta['nativeFields']
    vendetta['buff'] = buff_data(combat, wind['BuffID1'])
    for level in vendetta['levels']:
        suffix = str(level['rank'])
        level.update({
            'fadeMs': integer(wind.get('DataA' + suffix, 0), 1000),
            'moveBasisPoints': integer(wind['DataB' + suffix], 10000),
            'backstabDamage': integer(wind['DataC' + suffix]),
            'backstabEnabled': bool(integer(wind['DataD' + suffix])),
        })
    sound = combat.tables['UnitUI'][ident]['unitSound']
    banks = {'nyxAssassin' + key: label_sound(combat, sound + suffix) for key, suffix in [('Select', 'What'), ('Move', 'Yes'), ('Attack', 'YesAttack'), ('Ready', 'Ready')]}
    banks['nyxAssassinWindWalk'] = ability_sound(combat, vendetta['nativeFunctions']['Effectsound'], False)
    pending = [path for path in combat.resources if path.endswith('.mdx')]
    models = set()
    while pending:
        path = pending.pop()
        if path in models:
            continue
        models.add(path)
        for dependency in model_dependencies(combat.read(path)):
            child = combat.resource(dependency)
            if child and child.endswith('.mdx'):
                pending.append(child)
    sounds = model_audio(combat, models)
    parent.resources.update(combat.resources)
    return {
        'heroSpec': specification, 'abilities': abilities, 'registrationOrder': registration,
        'explicitSounds': banks, 'resources': sorted(combat.resources),
        'appearance': {'sequences': original_effect(combat, hero['model'])['nativeSequences']},
        'sourceFunctions': {name: hashlib.sha256(value.encode('latin1')).hexdigest() for name, value in bodies.items()},
        'modelSoundEvents': sounds, 'nativeRuntimeObserved': False,
        'pendingNativeChecks': impale['pendingNativeChecks'] + [
            'ANcl spell admission and exact MBUR endpoint motion at 25ms intervals',
            'GetHeroInt and UnitDamageTarget behavior below zero intelligence, simulation caps negative burns at zero',
            'AEfk zero-area native action, QFI zero-delay settlement, reflected magic immunity and simultaneous damage',
            'Four Asph attachment transforms and animation transition on A2KP removal',
            'AOwk missing fade fields, attack windup, miss and backstab stacking with other weapon bonuses',
        ],
    }
