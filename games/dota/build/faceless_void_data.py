import hashlib
import json
import re
from pathlib import Path

from economy_data import integer, rawcode
from extract import slk, string_sections
from venomancer_data import buff_data, model_audio, original_effect, unit_data


def native_integer_bits(value):
    if type(value) is not int or value <= 0 or value >= 16777216:
        raise ValueError('Faceless Void native packet requires an exact positive integer real')
    exponent = value.bit_length() - 1
    return ((exponent + 127) << 23) | ((value << (23 - exponent)) & 0x7fffff)


def require_match(body, pattern):
    match = re.search(pattern, body)
    if match is None:
        raise ValueError('Faceless Void original source changed: ' + pattern)
    return match


def sphere_unit(combat, ident):
    original = combat.func[ident]
    icon = original.get('Art', '')
    if not icon or combat.store.contains(icon):
        return unit_data(combat, ident)
    if 'Aloc' not in combat.tables['UnitAbilities'][ident]['abilList'].split(','):
        raise ValueError('Selectable Faceless Void proxy has missing original icon')
    profile = dict(original)
    profile.pop('Art')
    combat.func[ident] = profile
    try:
        result = unit_data(combat, ident)
    finally:
        combat.func[ident] = original
    result['nativeFunctions'] = original
    result['missingUnusedIcon'] = {'path': icon, 'exists': False, 'scope': 'Original unselectable Aloc sphere proxy UI icon only; no replacement or published icon'}
    return result


def ability_sound(combat, label):
    path = r'UI\SoundInfo\AnimSounds.slk'
    row = slk(combat.read(path))[label]
    paths = [combat.resource(row['DirectoryBase'].rstrip('\\') + '\\' + name) for name in row['FileNames'].split(',')]
    for resource in paths:
        combat.read(resource)
    return {'paths': paths, 'source': {'label': label, 'source': path, 'nativeFields': row, 'is3d': 'WANT3D' in row['Flags'].split(','), 'looping': 'LOOPING' in row['Flags'].split(','), 'volume': integer(row['Volume'])}}


def build_faceless_void(combat):
    before = set(combat.resources)
    for suffix, destination in [('Func', combat.ability_func), ('Strings', combat.ability_strings)]:
        for kind in ['Common', 'Item']:
            for ident, row in string_sections(combat.read('Units\\' + kind + 'Ability' + suffix + '.txt')).items():
                destination.setdefault(ident, row)
    names = ['VP4', 'VQ4', 'VU4', 'W04', 'W14', 'WI4', 'WO4', 'Chronosphere_RawCode', 'W24', 'W44', 'W54', 'W64', 'W74', 'W84', 'W94', 'WA4', 'WB4', 'WC4', 'WD4', 'WF4', 'WH4', 'WV4', 'WW4', 'WX4', 'WY4', 'WZ4', 'ZZO', 'AX1', 'AW1', 'AZ1', 'RKI', 'CA1', 'CI1', 'IC1', 'H61', 'P1I', 'PTI', 'PUI', 'QNI', 'QLI', 'UEI', 'IA1', 'NSI', 'NTI', 'S0I', 'EF1', 'ED1', 'EH1', 'F9O', 'P6I', 'main']
    bodies = {name: combat.function(name) for name in names}
    raw_skills = combat.tables['UnitAbilities']['EC45']['heroAbilList'].split(',')
    skills = sorted([ident for ident in raw_skills if ident != 'Aamk'], key=lambda ident: integer(combat.ability_func[ident]['Buttonpos'].split(',')[0]))
    if skills != ['A0LK', 'A0CZ', 'A081', 'A0J1']:
        raise ValueError('Faceless Void original four skill slots changed')
    upgraded_id = rawcode(require_match(bodies['W74'], r'or GetSpellAbilityId\(\)==(\d+)')[1])
    abilities = {ident: combat.ability(ident) for ident in [*skills, upgraded_id]}
    for ident, definition in abilities.items():
        definition.update({'nativeFunctions': combat.ability_func[ident], 'targetTypes': definition['nativeFields']['targs1'].split(','), 'nativeRuntimeObserved': False})
    walk, backtrack, lock, sphere = (abilities[ident] for ident in skills)
    slow_book_ids = [rawcode(value) for value in re.findall(r'set HFI=(\d+)', bodies['VQ4'])]
    slow_ids = [combat.tables['AbilityData'][ident]['DataA1'] for ident in slow_book_ids]
    slow_rows = [combat.tables['AbilityData'][ident] for ident in slow_ids]
    for level, row in zip(walk['levels'], slow_rows):
        level['moveSlowBasisPoints'] = -integer(row['DataA1'], 10000)
    bounds = require_match(bodies['main'], r'SetCameraBounds\(([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_LEFT\),([-\d.]+)\+GetCameraMargin\(CAMERA_MARGIN_BOTTOM\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_RIGHT\),([-\d.]+)-GetCameraMargin\(CAMERA_MARGIN_TOP\)')
    margin = integer(require_match(bodies['PTI'], r'GetRectMinX\(bj_mapInitialPlayableArea\)\+(\d+)')[1])
    library_path = r'Scripts\Blizzard.j'
    library = combat.read(library_path).decode('latin1').replace('\r\n', '\n')
    rect_body = require_match(library, r'(?m)^function InitMapRects [\s\S]*?^endfunction$')[0]
    if 'GetCameraBoundMinX()-GetCameraMargin(CAMERA_MARGIN_LEFT)' not in rect_body:
        raise ValueError('Faceless Void original playable rectangle changed')
    walk_proxy = unit_data(combat, rawcode(require_match(bodies['VU4'], r'CreateUnit\(GetOwningPlayer\(SFI\),(\d+)')[1]))
    proxy_ability = rawcode(require_match(bodies['VU4'], r'call IA1\(I01,(\d+)\)')[1])
    shield = require_match(bodies['VP4'], r'AddSpecialEffectTarget\("([^"]+)",GetEnumUnit\(\),"([^"]+)"')
    walk_checks = ['Native AUcs omitted damage fields typed fallback and native effect/order versus the scripted Time Walk', 'Native VQ4 GetTriggerEvalCount first value,25ms versus50ms rule scheduling, f32 angle/positions and SetUnitPosition pathing', 'Native Aspb/Aasl self aura application/refresh/linger and AX1 death/removal retry after exact3s; fixed basispoint candidate profile', 'Original4261 order guard, point-or-unit targeting, pathing/invulnerability restoration and E02X alternate color after death/removal', 'Original model/audio rendering and native animation properties during Time Walk']
    walk.update({'kind': 'active', 'target': 'unit-or-point', 'animation': '', 'acceptsNativeUnitTarget': True, 'periodUs': integer(require_match(bodies['VU4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'stepFixed': integer(require_match(bodies['VQ4'], r'II3\+(\d+)\*Cos')[1], 256), 'arrivalFixed': integer(require_match(combat.jass, r'constant real HDI=([\d.]+)')[1], 256), 'maximumEvaluations': integer(require_match(bodies['VQ4'], r'NPI>(\d+)')[1]) + 1, 'enumRadius': integer(require_match(bodies['VQ4'], r'GroupEnumUnitsInRange\(g,x,y,(\d+)')[1]), 'liveSlowRank': True, 'slowBookIds': slow_book_ids, 'slowAbilityIds': slow_ids, 'slowNativeFields': {ident: combat.tables['AbilityData'][ident] for ident in [*slow_book_ids, *slow_ids]}, 'slowDurationUs': integer(require_match(bodies['VP4'], r'AX1\(GetEnumUnit\(\),HFI,1,([\d.]+),')[1], 1000000), 'slowBuff': buff_data(combat, slow_rows[0]['BuffID1']), 'effect': original_effect(combat, shield[1], shield[2]), 'proxy': walk_proxy, 'proxyAbility': {'id': proxy_ability, 'nativeFields': combat.tables['AbilityData'][proxy_ability], 'nativeFunctions': combat.ability_func[proxy_ability], 'order': 'thunderclap'}, 'excludedMarker': rawcode(require_match(bodies['CA1'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0')[1]), 'ancientExceptions': [rawcode(value) for value in re.findall(r'C11==(\d+)', bodies['CI1'])], 'blockedAbilityIds': [rawcode(value) for value in re.findall(r'GetUnitAbilityLevel\(u,(\d+)\)', bodies['RKI'])], 'blockedIntegerKey': integer(require_match(bodies['RKI'], r'\(\((\d+)\)\)\)\)==1')[1]), 'mapBounds': [integer(bounds[1]) + margin, integer(bounds[2]) + margin, integer(bounds[3]) - margin, integer(bounds[4]) - margin], 'orderGuardKey': 4261, 'endColorRgba': [0, 255, 150, 255], 'alternateColorType': rawcode(require_match(bodies['VQ4'], r'GetUnitTypeId\(SFI\)==(\d+)')[1]), 'enumeratesBeforeSetPosition': bodies['VQ4'].index('GroupEnumUnitsInRange') < bodies['VQ4'].index('SetUnitPosition'), 'simulationProfile': {'timing': 'integer-us25ms-logical-callbacks-dispatched-on-next50ms-frame', 'control': 'shared-pause-token-candidate-for-original4261-order-guard-with-absolute-cooldowns', 'position': 'fixed256-nearest-direction-step-and-original-playable-margin', 'slow': 'source-live-rank-once-per-walk-explicit-three-second-ability-removal-aura-linger-pending', 'nativeRuntimeObserved': False}, 'pendingNativeChecks': walk_checks})
    for level in backtrack['levels']:
        level['chancePercent'] = 5 + 5 * level['rank']
    art = require_match(bodies['W14'], r'AddSpecialEffectTarget\("([^"]+)",PKI,"([^"]+)"')
    backtrack_checks = ['Original W14 is a damaged action; native TriggerAddAction scheduling/life-setter phase must be verified separately from Bash condition phase', 'Exact native event binary32 to life setter path, max-life clamp, HP rounding/carry and lethal/overkill behavior', 'Native GetRandomInt1..100 inclusive distribution and registration lifecycle after rank1 removal/relearn; no evasion or direct damage cancellation substitute']
    backtrack.update({'kind': 'passive', 'target': 'passive', 'registration': 'first-real-learn-rank1-damaged-action', 'random': {'minimum': 1, 'maximum': 100, 'comparison': 'inclusive'}, 'excludedBuff': rawcode(require_match(bodies['W14'], r'GetUnitAbilityLevel\(PKI,(\d+)\)==0')[1]), 'minimumLifeExclusiveHundredths': integer(require_match(bodies['W14'], r'UNIT_STATE_LIFE\)>(\d+)')[1], 100), 'lifeWrite': 'SetUnitState(LIFE, current LIFE + GetEventDamage())', 'effect': original_effect(combat, art[1], art[2]), 'simulationProfile': {'phase': 'native-damaged-action-after-conditions-before-subtraction', 'value': 'shared-hundredths-original-life-clamp-native-precision-unverified', 'nativeRuntimeObserved': False}, 'pendingNativeChecks': backtrack_checks})
    for level in lock['levels']:
        suffix = str(level['rank'])
        row = lock['nativeFields']
        level.update({'chanceBasisPoints': integer(row['DataA' + suffix], 100), 'nativeDamageHundredths': integer(row['DataC' + suffix], 100), 'nativeDamageBits': native_integer_bits(integer(row['DataC' + suffix])), 'heroStunMs': integer(row['HeroDur' + suffix], 1000), 'unitStunMs': integer(row['Dur' + suffix], 1000)})
    proof_path = Path(__file__).resolve().parents[3] / '.local/dota/validation/native-bash/result.json'
    proof = json.loads(proof_path.read_bytes())
    if hashlib.sha256(proof_path.read_bytes()).hexdigest() != '839d144b70266b15c5b595f4c95f2e8fb8def0de36ef17f4857e3d86e7f418ed' or proof['facts']['nativeCode'] != lock['nativeFields']['code'] or proof['facts']['abilityClass'] != 'CAbilityBash':
        raise ValueError('Faceless Void original AHbh shared static proof changed')
    life_path = Path(__file__).resolve().parents[3] / '.local/dota/validation/native-life-precision/result.json'
    life_raw = life_path.read_bytes()
    if hashlib.sha256(life_raw).hexdigest() != '90cfc25cf4085999fa46bee5e37a5bbd7b154fe53230ee48bb7365e7a2c0d98a' or json.loads(life_raw)['rounding']['nearestEven'] is not False:
        raise ValueError('Faceless Void requires the sealed original LIFE software-real proof')
    lock_art = require_match(bodies['WH4'], r'AddSpecialEffectTarget\("([^"]+)",P7I,"([^"]+)"')
    supplement = require_match(bodies['WZ4'], r'P6I\(HZI,P7I,1,(\d+)\+(\d+)\*GetUnitAbilityLevel')
    lock_checks = ['Shared AHbh native producer integration for A081/B0C2 exact rank40/50/60/70 FORCE17 Spells0 flags0; full hit/immunity/source-bit and instance-counter lifecycle still pending', 'Native WW4 scan100ms callback ordering,450group geometry, shared B0C2 ownership and global4280 contention among multiple Voids', 'Original WH4 time-scale writes versus Chronosphere pause/time-scale and buff/death cleanup; original magical P6I1 resistance/event matrix']
    lock.update({'kind': 'passive', 'target': 'passive', 'buff': buff_data(combat, lock['nativeFields']['BuffID1']), 'nativeProducer': {'staticConsumerVerified': True, 'runtimeIntegrated': True, 'nativeRuntimeObserved': False, 'proofPath': str(proof_path.relative_to(Path(__file__).resolve().parents[3])), 'proofSha256': hashlib.sha256(proof_path.read_bytes()).hexdigest(), 'coefficientNumerators': proof['facts']['random']['coefficientNumerators'], 'coefficientDenominator': proof['facts']['random']['coefficientDenominator'], 'coefficientBits': [0x3c70d845, 0x3d03126f, 0x3d600d1c, 0x3da7bb30], 'lifeProofPath': str(life_path.relative_to(Path(__file__).resolve().parents[3])), 'lifeProofSha256': hashlib.sha256(life_raw).hexdigest(), 'softRealDomain': {'counterMinimum': 1, 'counterMaximum': 69, 'hostNearestEven': False}, 'sourceUnitFlags': {'nativeUnitOffset': 0x5c, 'suppressPacketMask': 0x40000000, 'semanticNameProven': False}, 'channel': 3, 'randomProfile': 'match-seed-low23-bits-original-AHbh-counter-and-coefficient', 'defenseProfile': 'shared-spell-resistance-and-independent-soft-real-marker', 'packet': {'attackTypeIndex': 0, 'damageTypeIndex': 17, 'damageMask': 0x20000, 'nativeDamageFlags': 0}, 'fieldVariant': 'A081 actual DataC40/50/60/70 and B0C2; no A0JJ0.01 observer'}, 'scanPeriodUs': integer(require_match(bodies['WX4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'effectPeriodUs': integer(require_match(bodies['WZ4'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'scanRadius': integer(require_match(bodies['WW4'], r'GetUnitY\(P7I\),(\d+),Condition')[1]), 'activeFlag': 4280, 'sphereFlag': 4306, 'supplementBaseHundredths': integer(supplement[1], 100), 'supplementPerRankHundredths': integer(supplement[2], 100), 'supplementProfile': {'p6iMode': 1, 'attackType': 'ATTACK_TYPE_NORMAL', 'damageType': 'DAMAGE_TYPE_FIRE', 'attack': True, 'ranged': True}, 'effect': original_effect(combat, lock_art[1], lock_art[2]), 'simulationProfile': {'native': 'admitted-primary-melee-shared-native-bash-runtime', 'clock': 'integer100ms-source-script-scan-and-effect-watch-dispatched-on50ms-frame', 'nativeRuntimeObserved': False}, 'pendingNativeChecks': lock_checks})
    upgraded = abilities[upgraded_id]
    period_us = integer(require_match(bodies['WF4'], r'TimerStart\(t,([\d.]+),true,function WD4\)')[1], 1000000)
    counts = re.findall(r'(?:local integer DC1|set DC1)=(\d+)\+SUI\*(\d+)', bodies['WD4'])
    for definition, coefficients in [(sphere, counts[0]), (upgraded, counts[1])]:
        for level in definition['levels']:
            limit = integer(coefficients[0]) + level['rank'] * integer(coefficients[1])
            level.update({'durationMs': limit * period_us // 1000, 'cleanupCount': limit + 1})
    book_id = rawcode(require_match(bodies['EF1'], r'EE1==' + str(int.from_bytes(b'EC45', 'big')) + r' then\nreturn (\d+)')[1])
    upgrade_book = combat.tables['AbilityData'][book_id]
    replacement = combat.tables['AbilityData'][upgrade_book['DataA1']]
    if replacement['DataC1'] != 'A0J1,' + upgraded_id:
        raise ValueError('Faceless Void original Scepter replacement changed')
    aliases = set(re.findall(r'E81==(\w+)', bodies['EH1']))
    native_item_alias = require_match(bodies['ED1'], r'EE1==' + str(int.from_bytes(b'EC45', 'big')) + r' then\nreturn (\w+)')[1]
    items = []
    native_items = []
    for block in bodies['main'].split('set GO0=GO0+1\n')[1:]:
        registered = set(re.findall(r'(?m)^set (\w+)=GO0$', block))
        item = re.search(r'(?m)^set FR0\[GO0\]=(\d+)$', block)
        if registered & aliases and item:
            ident = rawcode(item[1])
            if combat.tables['ItemData'][ident]['class'] == 'Permanent':
                items.append(ident)
        if native_item_alias in registered and item:
            native_items.append(rawcode(item[1]))
    if len(native_items) != 1 or 'set FDO=ED1(B71)' not in bodies['F9O'] or 'set EJ1=UnitAddItemById(B71,FR0[FDO])' not in bodies['F9O']:
        raise ValueError('Faceless Void original Scepter inventory conversion changed')
    sphere_proxy = sphere_unit(combat, rawcode(require_match(bodies['WF4'], r'CreateUnit\(GetOwningPlayer\(SFI\),\((\d+)\)')[1]))
    sphere_proxy['nativeAbilityDefinitions'] = {ident: combat.tables['AbilityData'][ident] for ident in sphere_proxy['nativeAbilityIds'] if ident in combat.tables['AbilityData']}
    detector = sphere_proxy['nativeAbilityDefinitions']['A21K']
    if detector['code'] != 'Adet' or detector['DataA1'] != '3':
        raise ValueError('Chronosphere detector profile changed')
    sphere_proxy['trueSightRadius'] = integer(detector['Rng1'])
    sphere_checks = ['Native ANcs omitted damage/interval fields and animation/native effect versus scripted sphere; no fabricated native damage', 'Original100ms TimerStart first/last callback and WC4-unpause-before-WB4-repause ordering, Q2-game-end cleanup and overlap with other pauses', 'Native same-owner versus actor mapping, all-EC45 exception, own summons/illusions and W94/A04R target selection including dead/hidden/invulnerable units', 'Original5ms W44/H61 movement phase, GetUnitMoveSpeed cap,0.05strict threshold, P1I4400..4415 exclusion and order-preserving SetUnitX/Y require shared substep callback', 'Native u00L A0J2/A21K sight/detection and birth model/audio, animation time-scale rendering and world-entry registration/removal callbacks', 'Live A1D7 presence during existing sphere versus captured rank, upgraded spell replacement and original cast point']
    sphere.update({'kind': 'active', 'target': 'point', 'animation': 'spell', 'proxy': sphere_proxy, 'scriptRadius': integer(require_match(bodies['WD4'], r'GroupEnumUnitsInRange\(H03,QJI,QKI,(\d+)')[1]), 'periodUs': period_us, 'capturesRank': True, 'liveScepterDurationBranch': True, 'sameOwnerExcluded': True, 'unpausedUnitType': rawcode(require_match(bodies['WB4'], r'GetUnitTypeId\(GetEnumUnit\(\)\)!=(\d+)')[1]), 'excludedMarker': rawcode(require_match(bodies['WA4'], r'GetUnitAbilityLevel\(GetFilterUnit\(\),(\d+)\)==0')[1]), 'markerExceptions': [rawcode(value) for value in re.findall(r'ID==(\d+)', bodies['W94'])], 'sleepBuffsRemoved': [rawcode(value) for value in re.findall(r'UnitRemoveAbility\(GetEnumUnit\(\),(\d+)\)', bodies['WB4'])], 'scepter': {'ability': upgraded_id, 'bookAbility': book_id, 'replacementFields': replacement, 'itemIds': sorted(set(items)), 'nativeInventoryItemId': native_items[0], 'inventoryConversion': 'any-EH1-Permanent-Scepter-through-F9O-ED1', 'levels': upgraded['levels']}, 'follower': {'periodUs': integer(require_match(bodies['W44'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000000), 'radiusExclusive': integer(require_match(bodies['W24'], r'QLI\(P7I,W34\)<(\d+)')[1]), 'desiredSpeed': integer(require_match(bodies['W24'], r'H61\(P7I,H71,H81,(\d+)\.\)')[1]), 'minimumMovementSquared': {'numeratorFixedSquared': 4096, 'denominator': 25}, 'blockedIntegerKeys': [integer(value) for value in re.findall(r'\(\((\d+)\)\)', bodies['P1I'])]}, 'soundKey': 'facelessVoidSphere', 'simulationProfile': {'targets': 'original-owner-identity-not-team-all-EC45-raw-types-exempt-no-extra-hp-visibility-or-immunity-filter', 'pause': 'shared-source-tokens-preserve-unrelated-pauses-native-boolean-overlap-order-still-pending', 'duration': 'first100ms-scan-and-QX2-increment-stop-count-strictly-greater-than-live-variant-limit', 'follower': '5ms-fixed256-interpolation-of-admitted-movement-with-original-H61-steps', 'nativeRuntimeObserved': False}, 'pendingNativeChecks': sphere_checks})
    contracts = {'damagedAction': {'required': True, 'runtimeIntegrated': True, 'callback': 'onNativeDamagedAction(match,target,{phase:native-damaged-action,eventDamageHundredths,atUs})', 'precision': 'shared-hundredths-native-real-action-bits-unverified'}, 'nativeBash': lock['nativeProducer'], 'movementSubstep': {'required': True, 'runtimeIntegrated': True, 'callback': 'onNativeMovementStep(match,owner,target,atUs) at original5ms base movement phase', 'noSyntheticSpeedStat': True}, 'unitOrPointTarget': {'required': True, 'runtimeIntegrated': True}, 'proxyNativeVision': {'required': True, 'runtimeIntegrated': True, 'unit': sphere_proxy['id'], 'abilities': sphere_proxy['nativeAbilityIds']}}
    sphere['facelessVoidNativeContracts'] = contracts
    upgraded.update({'kind': 'active', 'target': 'point', 'animation': sphere['animation']})
    hero = combat.unit('EC45')
    portrait = hero['model'][:-4] + '_portrait.mdx'
    if combat.store.contains(portrait):
        combat.resource(portrait)
    taverns = {ident for ident, row in combat.func.items() if 'EC45' in row.get('Sellunits', '').split(',')}
    if len(taverns) != 1:
        raise ValueError('Faceless Void original tavern membership changed')
    sounds = {sphere['soundKey']: ability_sound(combat, sphere['nativeFunctions']['Effectsound'])}
    sound_events = model_audio(combat, {path for path in combat.resources - before if path.endswith('.mdx')})
    return {'heroSpec': {'key': 'facelessVoid', 'id': 'EC45', 'abilities': skills, 'tavern': next(iter(taverns)), 'button': [integer(value) for value in combat.func['EC45']['Buttonpos'].split(',')]}, 'abilities': abilities, 'summonedUnits': {walk_proxy['id']: walk_proxy, sphere_proxy['id']: sphere_proxy}, 'appearance': {'properNames': combat.strings['EC45']['Propernames'].split(','), 'rawHeroAbilityOrder': raw_skills, 'nativeProfile': combat.func['EC45'], 'nativeGraphics': combat.tables['UnitUI']['EC45'], 'nativeSequences': original_effect(combat, hero['model'])['nativeSequences']}, 'nativeContracts': contracts, 'sourceFunctions': {name: hashlib.sha256(body.encode('latin1')).hexdigest() for name, body in bodies.items()}, 'explicitSounds': sounds, 'modelSoundEvents': sound_events, 'resources': sorted(combat.resources - before), 'nativeRuntimeObserved': False, 'pendingNativeChecks': walk_checks + backtrack_checks + lock_checks + sphere_checks}
