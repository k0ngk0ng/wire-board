import hashlib
import re
import struct

from economy_data import clean, integer, rawcode
from extract import string_sections


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Phantom Assassin original script changed: ' + pattern)
    return match


def original_effect(combat, path, attachment='origin'):
    model = combat.resource(path.replace('\\\\', '\\'))
    data = combat.read(model)
    offset = 4
    sequences = {}
    while offset < len(data):
        kind, size = struct.unpack_from('<4sI', data, offset)
        if kind == b'SEQS':
            if size % 132:
                raise ValueError('Phantom Assassin original effect sequences are malformed')
            for cursor in range(offset + 8, offset + 8 + size, 132):
                name = data[cursor:cursor + 80].partition(b'\0')[0].decode('ascii').lower()
                begin, end = struct.unpack_from('<II', data, cursor + 80)
                sequences[name] = {'beginMs': begin, 'endMs': end, 'durationMs': end - begin}
        offset += 8 + size
    if not sequences:
        raise ValueError('Phantom Assassin original effect has no sequence')
    sequence = 'birth' if 'birth' in sequences else 'stand' if 'stand' in sequences else next(iter(sequences))
    return {'model': model, 'attachment': attachment, 'sequence': sequence, 'modelDurationMs': sequences[sequence]['durationMs'], 'nativeSequences': sequences, 'nativeLifetimeObserved': False}


def buff_data(combat, ident):
    row = combat.ability_func.get(ident, {})
    result = {'id': ident, 'nativeFields': row}
    if row.get('Buffart'):
        result['icon'] = combat.resource(row['Buffart'])
    if row.get('Targetart'):
        result.update(original_effect(combat, row['Targetart'], row.get('Targetattach', 'origin')))
    return result


def proxy_data(combat, ident):
    balance = combat.tables['UnitBalance'][ident]
    return {'id': ident, 'hp': integer(balance['HP']), 'sight': {'day': integer(balance.get('sight', 0)), 'night': integer(balance.get('nsight', 0))}, 'nativeAbilityIds': combat.tables['UnitAbilities'][ident]['abilList'].split(','), 'unitTypes': [], 'targetTypes': combat.tables['UnitData'][ident]['targType'].split(','), 'movementType': combat.tables['UnitData'][ident]['movetp'], 'nativeData': combat.tables['UnitData'][ident], 'nativeBalance': balance, 'nativeModel': combat.tables['UnitUI'][ident]['file']}


def build_phantom_assassin(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['UL4', 'UN4', 'US4', 'LZ1', 'IJ1', 'ID1', 'UR4', 'UT4', 'UP4', 'LV1', 'UQ4', 'UU4', 'II5', 'I15', 'LH1', 'CB1', 'CI1', 'GT1', 'GU1', 'GQ1', 'H01', 'F01', 'UYI', 'P6I', 'NNI', 'EF1', 'main', 'FV1', 'NKI', 'NXI', 'IA1', 'IC1']
    bodies = {name: combat.function(name) for name in names}
    skills = ['A0YM', 'A0PL', 'A03P', 'A03Q']
    abilities = {ident: combat.ability(ident) for ident in skills}
    for ident, ability in abilities.items():
        ability['targetTypes'] = [value for value in combat.tables['AbilityData'][ident]['targs1'].split(',') if value and value != '_']
        ability['nativeFunctions'] = combat.ability_func[ident]
        ability['nativeRuntimeObserved'] = False
    dagger = abilities['A0YM']
    projectile_call = require_match(bodies['UN4'], r'IJ1\(SFI,P8I,(\d+),"UL4",(\d+),(true|false)\)')
    projectile_id = rawcode(projectile_call[1])
    projectile = combat.unit(projectile_id)
    period = integer(require_match(bodies['IJ1'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000)
    projectile.update({'height': integer(combat.tables['UnitData'][projectile_id]['moveHeight']), 'speed': integer(projectile_call[2]), 'periodMs': period, 'stepWorld': integer(projectile_call[2]) * period // 1000, 'deathMs': integer(combat.tables['UnitData'][projectile_id]['death'], 1000), 'disjointNativeInteger': integer(require_match(bodies['ID1'], r'GetHandleId\(\(P8I\)\)\),\(\((\d+)\)\)')[1]), 'disjointable': projectile_call[3] == 'true', 'moveBeforeArrivalTest': bodies['ID1'].index('call SetUnitX(IG1,IV1)') < bodies['ID1'].index('elseif UTI('), 'continuesAfterTargetDeath': False, 'effect': original_effect(combat, combat.tables['UnitUI'][projectile_id]['file'] + '.mdx')})
    slow_id = rawcode(require_match(bodies['UL4'], r'call IA1\(I01,(\d+)\)')[1])
    slow = combat.tables['AbilityData'][slow_id]
    formula = require_match(bodies['UL4'], r'local real PAI=(\d+)\+SUI\*(\d+)')
    for level in dagger['levels']:
        suffix = str(level['rank'])
        damage = integer(formula[1]) + integer(formula[2]) * level['rank']
        level.update({'damage': damage, 'heroDamage': damage // 2, 'moveSlowBasisPoints': integer(slow['DataA' + suffix], 10000), 'attackSlowBasisPoints': integer(slow.get('DataB' + suffix, 0), 10000), 'slowMs': integer(slow['HeroDur' + suffix], 1000)})
    critical = require_match(bodies['UL4'], r'GetRandomReal\((\d+),(\d+)\)<(\d+)')
    critical_multiplier = require_match(bodies['UL4'], r'set PAI=PAI\*\(([\d.]+)\+([\d.]+)\*UM4\)')
    text = require_match(bodies['UL4'], r'call UYI\((I2S\(R2I\(PAI\)\)\+"!"),([\d.]+),P8I,([\d.]+),(\d+),(\d+),(\d+),(\d+)\)')
    velocity = require_match(bodies['UYI'], r'SetTextTagVelocity\(tt,([-\d.]+),([-\d.]+)\)')
    floating_text = {'textExpression': text[1], 'anchor': 'target', 'height': integer(require_match(bodies['UYI'], r'SetTextTagPosUnit\(tt,UXI,(\d+)\)')[1]), 'fontSizeMillionths': integer(text[3], 1000000), 'velocityMillionths': [integer(velocity[index], 1000000) for index in [1, 2]], 'fadeMs': integer(require_match(bodies['UYI'], r'SetTextTagFadepoint\(tt,([\d.]+)\)')[1], 1000), 'lifetimeMs': integer(text[2], 1000), 'colorRgba': [integer(text[index]) for index in [4, 5, 6, 7]], 'visibility': 'target-visible-to-local-or-observer', 'permanent': False}
    dagger_checks = ['Native P6I3 hero/magic enhanced-pure matrix, ethereal amplification, spell immunity and damage source attribution', 'Native IJ1/ID1 float32 movement, collision, zero-distance angle,30ms phase and4422 disjoint flag relative to native blink', 'Native h010600 flying sight, dead-proxy fog flash, KillUnit corpse/model lifecycle and moving/hidden target homing', 'Native Aslo e00E cast-point, immunity, purge, stacking and B092 effect activation/release', 'Native independent GetRandomReal endpoints/scaling, impact-time Coup rank, float32 multiplication and UYI typography']
    dagger.update({'target': 'unit', 'kind': 'active', 'animation': combat.ability_func['A0YM']['Animnames'], 'nativeTooltip': combat.ability_strings['A0YM']['Ubertip'], 'damageProfile': {'attackType': 'ATTACK_TYPE_HERO', 'damageType': 'DAMAGE_TYPE_MAGIC', 'attack': True, 'ranged': True, 'p6iMode': 3}, 'projectile': projectile, 'slow': {'ability': slow_id, 'buff': buff_data(combat, slow['BuffID1']), 'nativeFields': slow, 'proxy': proxy_data(combat, rawcode(require_match(bodies['UL4'], r'CreateUnit\(GetOwningPlayer\(P7I\),(\d+),')[1]))}, 'critical': {'chanceBasisPoints': integer(critical[3], 100), 'comparison': 'strict-less-than', 'rankReadAt': 'impact', 'distribution': 'independent-uniform-jass-getrandomreal', 'doesNotUseAttackPrd': True, 'drawScale': 1000000000, 'minimum': integer(critical[1]), 'maximum': integer(critical[2]), 'baseMultiplierBasisPoints': integer(critical_multiplier[1], 10000), 'perRankMultiplierBasisPoints': integer(critical_multiplier[2], 10000)}, 'floatingText': floating_text, 'spellBlockBuffs': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['NNI'])], 'simulationProfile': {'damage': 'pure-with-native-p6i3-flags', 'immunity': 'no-direct-admission-no-impact-damage-or-slow', 'projectileStep': 'native30ms-timer-sampled-in50ms-frames-rounded-fixed256-after-step', 'vision': 'living-h010-flying-sight-only-native-death-flash-pending', 'nativeObserved': False}, 'scriptFunctions': ['UL4', 'UN4', 'US4', 'LZ1', 'IJ1', 'ID1', 'UYI', 'P6I', 'NNI'], 'pendingNativeChecks': dagger_checks})
    strike = abilities['A0PL']
    speed_id = rawcode(require_match(bodies['UR4'], r'call IA1\(P7I,(\d+)\)')[1])
    strike_fx = require_match(bodies['UR4'], r'AddSpecialEffect\("([^"]+)",GetUnitX\(P7I\),GetUnitY\(P7I\)\)')[1]
    strike_checks = ['Native ANcl friendly/enemy/magic-immune/invulnerable target admission and original no-NNI effect ordering', 'Native SetUnitX/Y exact co-location, order/pathing preservation and absence of automatic blink disjoint', 'Native A1CO attack-speed application/removal relative to fourth ATTACKED windup and pending attack interval', 'Native UT4 target switch/death/timer ordering, rank/recast overlap and original departure versus native special art']
    strike.update({'target': 'unit', 'kind': 'active', 'animation': combat.ability_func['A0PL']['Animnames'], 'speedAbility': speed_id, 'attackBasisPoints': integer(combat.tables['AbilityData'][speed_id]['DataA1'], 10000), 'durationMs': integer(require_match(bodies['UR4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)')[1], 1000), 'attackLimit': integer(require_match(bodies['UT4'], r'if NPI==(\d+) then')[1]), 'positioning': 'exact-target-setunitx-setunity', 'scriptSpellBlockCheck': False, 'scriptDisjoint': False, 'effect': original_effect(combat, strike_fx), 'nativeSpecialEffect': original_effect(combat, combat.ability_func['A0PL']['SpecialArt']), 'speedNativeFields': combat.tables['AbilityData'][speed_id], 'scriptFunctions': ['UR4', 'UT4', 'UP4', 'LV1'], 'pendingNativeChecks': strike_checks})
    blur = abilities['A03P']
    row = combat.tables['AbilityData']['A03P']
    for level in blur['levels']:
        level['evasionBasisPoints'] = integer(row['DataA' + str(level['rank'])], 10000)
    aura_id = rawcode(require_match(bodies['UQ4'], r'call IA1\(P7I,(\d+)\)')[1])
    aggregate_id = rawcode(require_match(bodies['GT1'], r'SetUnitAbilityLevel\(SFI,(\d+),SUI\)')[1])
    container_id = rawcode(require_match(bodies['GT1'], r'call IA1\(SFI,(\d+)\)')[1])
    aliases = {'HN0': 7500, 'WF0': 6500, 'XC0': 7500}
    item_rows = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        matched = set(re.findall(r'(?m)^set (\w+)=GO0$', block)) & set(aliases)
        if not matched:
            continue
        alias = next(iter(matched))
        ids = [rawcode(require_match(block, r'(?m)^set ' + key + r'\[GO0\]=(\d+)$')[1]) for key in ['FT0', 'FR0']]
        item_rows.append({'alias': alias, 'remainingBasisPoints': aliases[alias], 'inventoryIds': ids, 'nativeItems': {ident: combat.tables['ItemData'][ident] for ident in ids}})
    if len(item_rows) != 3:
        raise ValueError('Phantom Assassin original GT1 item identities changed')
    common_path = r'Scripts\Blizzard.j'
    common = combat.read(common_path).decode('latin1').replace('\r\n', '\n')
    helpers = {}
    for name in ['SetUnitVertexColorBJ', 'PercentTo255']:
        body = require_match(common, r'(?m)^function ' + name + r' [\s\S]*?^endfunction$')[0]
        helpers[name] = {'source': common_path, 'sha256': hashlib.sha256(body.encode('latin1')).hexdigest(), 'body': body}
    transparency = integer(require_match(bodies['UU4'], r'SetUnitVertexColorBJ\(P7I,100,100,100,(\d+)\)\nif IsPlayerEnemy')[1])
    blur_checks = ['Native AEev uniform seed/stream equivalence, multiple-ability enumeration, evasion/miss/critical/never-miss ordering and death lifecycle', 'Native GT1 float32 R2I quantization, item aliases/order, pickup/drop event phases, strongest AEev and stale aggregate learning', 'Native CB1 range collision, hidden/illusion/ancient hero detection and dead/ability-loss polling counter carryover', 'Native A13F/B0A2 aura activation, SetUnitVertexColorBJ alpha, Smoke alternate-icon interaction and observer minimap rendering']
    blur.update({'target': 'passive', 'kind': 'passive', 'periodMs': integer(require_match(bodies['II5'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000), 'radius': integer(require_match(bodies['UU4'], r'GetUnitY\(P7I\),(\d+),Condition')[1]), 'transitionEvaluations': integer(require_match(bodies['UU4'], r'NPI>(\d+)')[1]) + 1, 'registeredOnRealFirstLearnOnly': True, 'auraAbility': aura_id, 'buff': buff_data(combat, combat.tables['AbilityData'][aura_id]['BuffID1']), 'opacityByte': (100 - transparency) * 255 // 100, 'transparencyPercent': transparency, 'nativeInteger': integer(require_match(bodies['UU4'], r'\(\((\d+)\)\)\,\(2\)\)')[1]), 'smokeContainer': rawcode(require_match(bodies['UU4'], r'GetUnitAbilityLevel\(P7I,(\d+)\)==0')[1]), 'doesNotApplyInvisibility': True, 'excludedMarker': rawcode(require_match(bodies['CB1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)')[1]), 'allowedAncientTypes': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])], 'stacking': {'function': 'GT1', 'container': container_id, 'ability': aggregate_id, 'nativeFields': combat.tables['AbilityData'][aggregate_id], 'chanceBasisPoints': [rank * 500 for rank in range(1, 21)], 'quantumBasisPoints': 500, 'items': item_rows, 'otherAbility': rawcode(require_match(bodies['GT1'], r'set SUI=GetUnitAbilityLevel\(SFI,(\d+)\)')[1]), 'otherRemainingFormula': '1-(0.05+0.05*rank)', 'dropRefresh': 'GU1-zero-timer-GQ1', 'arithmetic': 'float32-each-operation-then-R2I-level', 'refreshOnRelevantInventoryOnly': True}, 'nativeHelpers': helpers, 'simulationProfile': {'opacity': 'native-bj-percent-to-byte', 'evasion': 'strongest-current-blur-installed-aggregate-and-native-item-chance', 'zeroTimer': 'next50ms-frame', 'nativeObserved': False}, 'scriptFunctions': ['UQ4', 'UU4', 'II5', 'I15', 'LH1', 'CB1', 'CI1', 'GT1', 'GU1', 'GQ1', 'H01', 'F01', 'FV1', 'main'], 'pendingNativeChecks': blur_checks})
    blur['stacking']['otherAbility'] = rawcode(require_match(bodies['GT1'], r'endif\nset SUI=GetUnitAbilityLevel\(SFI,(\d+)\)')[1])
    blur['evasionRandom'] = {'source': 'native-static-cabilityevasion-uniform', 'scope': 'game-channel-2', 'distribution': 'uniform-low23-mantissa-bits', 'drawScale': 8388608, 'comparison': 'strict-less-than', 'chanceArithmetic': 'float32-then-ceil23bit-integer-threshold', 'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'entryAddress': '0x6f08bd20', 'uniformAddress': '0x6f2853d0', 'drawAddress': '0x6f4b1390', 'staticVerified': True, 'nativeObserved': False}
    coup = abilities['A03Q']
    row = combat.tables['AbilityData']['A03Q']
    for level in coup['levels']:
        suffix = str(level['rank'])
        level.update({'chanceBasisPoints': integer(row['DataA' + suffix], 100), 'criticalBasisPoints': integer(row['DataB' + suffix], 10000), 'neverMiss': row.get('DataE' + suffix, '0') == '1'})
    if re.search(r'EE1==' + str(int.from_bytes(b'Ewar', 'big')) + r'\b', bodies['EF1']):
        raise ValueError('Phantom Assassin original Scepter support changed')
    coup_checks = ['Native AOcr counter reset/target-switch/illusion/attack-miss ordering and full native RNG seed agreement remain unobserved', 'Native critical damage rounding, stacking with other crits/orbs, attack animation, floating text and never-miss admission', 'Native EF1 absence of Ewar Scepter replacement versus later-version upgrades']
    coup.update({'target': 'passive', 'kind': 'passive', 'scepter': {'supported': False, 'source': 'EF1', 'hero': 'Ewar'}, 'simulationPrd': {'source': 'native-static-critical-coefficient-table', 'distribution': 'linear-failure-counter', 'targetRateBasisPoints': 1500, 'coefficientBasisPoints': 320, 'drawScale': 8388608, 'comparison': 'less-than-or-equal', 'engineSha256': '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'tableAddress': '0x6f1d21f0', 'rollAddress': '0x6f1b2ec0', 'counterOffset': '0x84', 'counterInitial': 1, 'counterResetOnSuccess': 1, 'channel': 3, 'staticVerified': True, 'nativeObserved': False}, 'scriptFunctions': ['EF1'], 'pendingNativeChecks': coup_checks})
    taverns = {unit['type'] for unit in combat.scene['units'] if 'Ewar' in combat.func.get(unit['type'], {}).get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Phantom Assassin original tavern changed')
    profile = combat.func['Ewar']
    return {'heroSpec': {'key': 'phantomAssassin', 'id': 'Ewar', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': list(map(int, profile['Buttonpos'].split(',')))}, 'abilities': abilities, 'appearance': {'animationProperties': profile.get('animProps', '').split(), 'properNames': [clean(value) for value in combat.strings['Ewar']['Propernames'].split(',')], 'nativeProfile': profile}, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': dagger_checks + strike_checks + blur_checks + coup_checks}
