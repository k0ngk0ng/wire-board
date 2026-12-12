from collections import Counter
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import re
import struct
import sys

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'games/dota/build'))
out = root / '.local/dota/validation/opening-timeline'
out.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'scope': 'Supplied English 6.83d opening script, mode acceptance, hero stock, control, reveal, timers, creeps, runes and economy', 'nativeRuntimeObserved': False, 'cases': []}
try:
    from archive import Archive, AssetStore, normalize
    from economy_data import integer, rawcode
    from extract import slk, string_sections

    class LocalArchive(Archive):
        def read_range(self, offset, length):
            prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
            shared = root / '.local/dota/cache/mpq'
            cached, metadata = shared / (prefix + '.bin'), shared / (prefix + '.json')
            if cached.is_file() and metadata.is_file():
                data, record = cached.read_bytes(), json.loads(metadata.read_bytes())
                if len(data) == length and hashlib.sha256(data).hexdigest() == record['sha256']:
                    self.evidence[prefix] = record['evidence_id']
                    return data
            return super().read_range(offset, length)

    class LocalStore(AssetStore):
        def __init__(self):
            self.root = root
            paths = [root / '.local/dota/provided/DotA v6.83d.w3x', *(root / '.local/dota/source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
            self.archives = [LocalArchive(path, out / 'archive-workspace') for path in paths if path.is_file()]
            self.sources = {}

    store = LocalStore()
    archive = store.archives[0]
    assert archive.sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    report['map'] = {'path': str(archive.path.relative_to(root)), 'sha256': archive.sha256}
    report['members'] = {}
    report['functions'] = {}

    def read(path):
        body = store.read(path)
        report['members'][path] = {'archive': store.sources[normalize(path)], 'bytes': len(body), 'sha256': hashlib.sha256(body).hexdigest()}
        return body

    script = read(r'scripts\war3map.j')
    cache = root / '.local/dota/cache/war3map.j'
    assert script == cache.read_bytes()
    assert hashlib.sha256(script).hexdigest() == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert script.count(b'\r') == 97289 and b'\n' not in script
    report['script'] = {'cache': str(cache.relative_to(root)), 'sha256': hashlib.sha256(script).hexdigest(), 'delimiter': 'CR', 'separators': script.count(b'\r')}
    text = script.decode('latin1').replace('\r', '\n')
    bodies = {m[1]: m for m in re.finditer(r'(?m)^(?:constant )?function (\w+) [\s\S]*?^endfunction$', text)}
    globals_text = text[:text.index('endglobals')]

    def body(name):
        match = bodies[name]
        if name not in report['functions']:
            raw = script[match.start():match.end()]
            report['functions'][name] = {'line': text.count('\n', 0, match.start()) + 1, 'offset': match.start(), 'length': len(raw), 'rawSha256': hashlib.sha256(raw).hexdigest()}
        return match[0]

    def find(name, pattern):
        match = re.search(pattern, body(name), re.MULTILINE)
        if not match:
            raise AssertionError(name + ' original declaration changed ' + pattern)
        return match

    def ordered(name, *lines):
        content = body(name)
        position = 0
        for line in lines:
            position = content.index(line, position) + len(line)

    def delay(name, callback):
        return integer(find(name, r'TriggerRegisterTimerEvent\(t,([\d.]+),false\)\ncall TriggerAddCondition\(t,Condition\(function ' + callback + r'\)\)')[1], 1000)

    def owners(name):
        pattern = re.compile(r'\b' + name + r'\b')
        return sorted(key for key, match in bodies.items() if name != key and pattern.search(match[0]))

    def bounds(rectangle):
        return [integer(value) for value in find('main', r'^set ' + rectangle + r'=Rect\(([\d.,-]+)\)$')[1].split(',')]

    def center(rectangle):
        x1, y1, x2, y2 = bounds(rectangle)
        return [(x1 + x2) // 2, (y1 + y2) // 2]

    main = body('main')
    assert 'TriggerSleepAction(' not in main and 'PolledWait(' not in main
    assert len(re.findall(r'DefineStartLocation\(\d+,-6990.0,6840.0\)', body('config'))) == 10
    slots = list(map(int, re.findall(r'SetPlayerController\(Player\((\d+)\),MAP_CONTROL_USER\)', body('config'))))
    assert slots == [1, 2, 3, 4, 5, 7, 8, 9, 10, 11]
    ordered('main', 'call NOI()', 'set M=CreateTimer()', 'call TimerStart(M,99999.00,false,null)', 'set J2=true', 'call Z91()', 'call ZE1()')
    assert 'set MY=MY+SubString(' in body('NOI')
    report['cases'].append('Supplied map and CR-only cache agree byte for byte, script offsets and ten player starts verified')

    timer_limit = integer(find('main', r'call TimerStart\(M,([\d.]+),false,null\)')[1], 1000)
    preset_ms, close_ms, fallback_ms = [delay('main', key) for key in ['XY2', 'RI2', 'R02']]
    assert [preset_ms, close_ms, fallback_ms] == [10, 14000, 15000]
    ordered('main', 'call TriggerAddAction(t,function XX2)', 'call TriggerAddCondition(t,Condition(function WI2))', 'set PF0=t')
    ordered('XY2', 'if(MY)!=""and AL==false then', 'call W82("-"+(MY),2)', 'else', 'call TriggerRegisterPlayerChatEvent(PF0,WO,"-",false)')
    assert 'set B0=true' in body('RI2') and 'return not B0' in body('WI2')
    assert 'call W82(GetEventPlayerChatString(),1)' in body('XX2')
    ordered('R02', 'if J2 then', 'call TVI()', 'set AL=true', 'call VU2()', 'endif')
    ordered('W82', 'call DisableTrigger(PF0)', 'set J2=false', 'call PMI("WM2",AR)', 'call PMI("WS2",AP)', 'call PMI("XI2",SD)', 'call PMI("X42",EM)', 'set AL=true', 'call BW1(0,0,false)', 'if CN==false and BN==false then', 'call VU2()')
    assert 'call ExecuteFunc(PNI)' in body('PMI') and 'if PSI then' in body('PMI')
    assert owners('VU2') == ['KW2', 'R02', 'W82', 'YE2']
    assert owners('W82') == ['XX2', 'XY2']
    assert all('boolean ' + name + '=false' in globals_text for name in ['B0', 'CN', 'BN', 'AL', 'CL', 'K0', 'P0', 'R0', 'R70', 'O2I', 'O4I', 'O6I', 'O7I'])
    default = int(re.search(r'(?m)^integer BL=(\d+)$', globals_text)[1])
    setters = {name: int(m[1]) for name, function in bodies.items() if (m := re.search(r'(?m)^set BL=(\d+)$', function[0]))}
    assert default == 90 and setters == {'WS2': 150, 'YE2': 90, 'X02': 180, 'KW2': 90, 'XI2': 120, 'WP2': 180, 'WQ2': 180}
    assert 'set BL=' not in body('WM2') and 'set BL=' not in body('X42')
    mode_ids = {name: int(find('W82', r'set WB2\[(\d+)\]="' + name + '"')[1]) for name in ['ap', 'ar', 'sd', 'em']}
    assert mode_ids == {'ap': 1, 'ar': 2, 'sd': 29, 'em': 15}
    for key, index in mode_ids.items():
        assert 'set ' + key.upper() + '=WC2[' + str(index) + ']' in body('W82')
    report['dispatch'] = {'presetMs': preset_ms, 'hostCommandsCloseMs': close_ms, 'defaultMs': fallback_ms, 'defaultBL': default, 'allBLWrites': setters, 'handlers': mode_ids, 'registered': 'XY2 preset or WI2/XX2 chat → W82 → PMI → mode action → VU2; default R02 → TVI → VU2'}
    report['cases'].append('Main registration, host timeout, Normal fallback and all BL writers distinguished from VU2 callers')

    ordered('VU2', 'call TriggerRegisterTimerEvent(t,0.25,true)', 'call TriggerAddCondition(t,Condition(function IU2))', 'set OL=CreateTimer()', 'call TimerStart(OL,BL+1,false,null)')
    poll_ms = integer(find('VU2', r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000)
    offset_ms = integer(find('VU2', r'TimerStart\(OL,BL\+([\d.]+),false,null\)')[1], 1000)
    ordered('IU2', 'local real r=TimerGetRemaining(OL)', 'local integer QHI=R2I(BQO)', 'if r==0 then', 'set TN0=true', 'call FL1("GameStart",1)', 'call BW1(BX1,BY1,true)', 'set CL=true', 'set N=TimerGetElapsed(M)', 'call S0I(GetTriggeringTrigger())', 'call TriggerEvaluate(J20)', 'call TriggerRegisterTimerEvent(OH,60,true)', 'call TriggerRegisterTimerEventPeriodic(ZG,30.00)', 'call TriggerExecute(ZG)')
    assert 'call DisableTrigger(t)' in body('S0I') and owners('IU2') == ['VU2']
    assert 'call TriggerRegisterTimerEvent(t,.5,true)\ncall TriggerAddAction(t,function U51)' in main
    ordered('U51', 'R2I(TimerGetElapsed(M)-N)', 'if CL then', 'call BW1(BX1,BY1,false)', 'elseif AL==false then', 'R2I(16-TimerGetElapsed(M))')
    assert 'PLAYER_STATE_RESOURCE_LUMBER,BX1' in body('BW1') and 'PLAYER_STATE_RESOURCE_FOOD_USED,BY1' in body('BW1')
    assert 'elseif r==7 then' in body('IU2') and 'call TriggerAddCondition(t,Condition(function SNO))' in body('IU2')
    ordered('IU2', 'elseif r==7 then', 'call TriggerRegisterTimerEvent(t,30,true)', 'Condition(function SNO)', 'elseif BQO<12 and DL==false then', 'call PlaySoundBJ(OE)')
    assert 'call SXO(true)' in body('SNO') and 'call SXO(false)' in body('SPO')
    assert '"stand work alternate"' in body('SXO')
    assert not owners('Trig_Spawn_Conditions') and body('Trig_Spawn_Conditions').splitlines()[1] == 'return true'
    assert owners('O0') == ['RO2', 'Trig_Spawn_Conditions'] and owners('UO') == ['R32']
    assert 'set H3=true' in body('R52') and 'if(H3==true)then' in body('G82')
    assert 'TriggerRegisterTimerEventSingle(QH,120.00)' in main
    report['clocks'] = {'mapTimer': 'M', 'mapTimerStartMs': 0, 'mapTimerLimitMs': timer_limit, 'pregameTimer': 'OL', 'delayBeyondBLMs': offset_ms, 'pollMs': poll_ms, 'elapsedOriginAtFirstWave': 'N = TimerGetElapsed(M)', 'pregameDisplay': 'R2I(16-M) before mode, then R2I(remaining OL) with IU2 warning branch exceptions', 'elapsedDisplayMs': 500, 'displayStorage': ['lumber minutes', 'food used seconds'], 'unregisteredSpawnCondition': 'Trig_Spawn_Conditions', 'repickLockFromMapMs': 120000}
    report['cases'].append('Independent M, OL and N origins, display rounding, warning phase and trigger execution order')

    balance = slk(read(r'Units\UnitBalance.slk'))
    unit_data = slk(read(r'Units\UnitData.slk'))
    hero_ids = {int(index): rawcode(value) for index, value in re.findall(r'set DC0\[(\d+)\]=(\d+)', body('ZE1'))}
    assert set(hero_ids) == set(range(1, 113)) and len(set(hero_ids.values())) == 112
    assert all(int(unit_data[ident]['points']) == index for index, ident in hero_ids.items())
    assert all(balance[ident]['stockStart'] == '15' and balance[ident]['stockMax'] == '1' and balance[ident]['goldcost'] == '250' for ident in hero_ids.values())
    assert Counter(balance[ident]['stockRegen'] for ident in hero_ids.values()) == {'4': 9, '6': 103}
    assert [int(find('ZE1', r'set ' + name + r'=(\d+)')[1]) for name in ['DE0', 'DF0', 'DG0', 'DH0']] == [1, 59, 60, 112]
    assert 'set i=DG0' in body('TVI') and 'set i=DE0' in body('TVI')
    assert len(re.findall(r'call SetPlayerTechMaxAllowed\([BC]O\[\d\],DC0\[i\],0\)', body('TVI'))) == 10
    assert 'set K0=true' in body('WS2') and 'set Y0=true' in body('WM2')
    assert 'call TZI()' in body('WM2') and 'call TFI(BO[1])' in body('TZI')
    ar_ms = integer(find('WM2', r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)')[1], 1000)
    ordered('WM2', 'set t=CreateTrigger()', 'call TriggerRegisterTimerEvent(t,.5,true)', 'Condition(function LX2)', 'call SaveInteger(LY,(GetHandleId(t)),(55),(1))')
    ordered('LX2', 'if O91<6 then', 'set p=BO[O91]', 'elseif O91<11 then', 'set p=CO[O91-5]', 'if O91>10 then', 'call S0I(t)')
    assert body('LX2').count('call SaveInteger(LY,(S5I),(55),(O91+1))') == 2
    assert body('LX2').count('if T3I(p)then') == 2 and body('LX2').count('=CreateUnitAtLoc(p,DC0[TJI]') == 2
    assert 'set VO[TJI]=VO[ZO]' in body('TYI') and 'MAP_CONTROL_USER' in body('T3I')
    assert body('XI2').count('call PauseUnit(') == 12
    assert body('XI2').count('call AddUnitToStock(D30[GetPlayerId(p)],DC0[') == 6
    assert body('XI2').count(',1,1)') == 6 and 'TriggerRegisterTimerEvent' not in body('XI2')
    assert 'set R[R4O]=true' in body('LF2') and 'SetPlayerTechMaxAllowed(' in body('LC2')
    assert not owners('ModeSD_Chosen') and text.count('ModeSD_Chosen') == 1
    ordered('main', 'TriggerRegisterEnterRectSimple(t,bj_mapInitialPlayableArea)', 'Condition(function QX1)', 'TriggerAddAction(t,function QP1)', 'set DN=t')
    ordered('QX1', 'UNIT_TYPE_HERO', 'IsUnitIllusion(GetTriggerUnit())==false', 'HaveSavedBoolean', 'QW1(GetTriggerUnit())')
    assert not {rawcode(value) for value in re.findall(r'GetUnitTypeId\(u\)!=(\d+)', body('QW1'))}.intersection(hero_ids.values())
    ordered('QP1', 'call TriggerRegisterTimerEvent(t,7,false)', 'Condition(function QV1)', 'call PanCameraToTimedForPlayer(T4I,x,y,0)', 'call SelectUnitAddForPlayer(PKI,T4I)', 'call SetUnitX(PKI,x)', 'call SetUnitY(PKI,y)', 'set K1[GetPlayerId(T4I)]=PKI', 'call SaveBoolean(LY,(GetHandleId(PKI)),(85),(true))')
    assert all(word not in body('QP1') for word in ['PauseUnit(', 'TriggerSleepAction(', 'EnableUserControl(', 'TimerGetRemaining(OL)'])
    assert 'set EN=true' in body('QV1') and body('QV1').count('FOG_OF_WAR_MASKED') == 2
    assert 'if B0==false then' in body('G52') and 'if O3==false then' in body('G52')
    ordered('EK2', 'G52()', 'TriggerRegisterTimerEvent(t,6,false)', 'Condition(function G62)')
    assert 'set O3=false' in body('XI2') and 'set O3=false' in body('WM2')
    report['heroEntry'] = {'nativeStockInitialMs': 15000, 'nativeStockMax': 1, 'heroCount': len(hero_ids), 'factionIndices': [[1, 59], [60, 112]], 'initialCamera': [-6990, 6840], 'tavernTransferRect': bounds('RA'), 'spawnRects': [bounds('O4'), bounds('S3')], 'entryChain': ['main.enter playable area', 'QX1', 'QW1', 'QP1'], 'waitForOtherHeroes': False, 'postPickWaitInQP1Ms': 0, 'allTenConditionalMaskDelayMs': 7000, 'randomChatDelayMs': 6000, 'arStepMs': ar_ms, 'arSlots': [{'nativePlayer': slot, 'afterModeMs': (i + 1) * ar_ms} for i, slot in enumerate(slots)], 'arCleanupMs': ar_ms * 11, 'sd': {'tavernsPaused': 12, 'initialPersonalStockPerHero': 1, 'choices': 3, 'dormantFunction': 'ModeSD_Chosen'}}
    report['cases'].append('112 stock rows, faction gate, manual pick, timed AR slots, personal SD stock and immediate individual entry')

    ordered('Z91', 'set ZB1=TAI(OO)', 'set ZA1=TAI(AO)', 'PLAYER_STATE_RESOURCE_GOLD,(4375/ZB1)', 'PLAYER_STATE_RESOURCE_GOLD,(4375/ZA1)')
    assert 'PLAYER_SLOT_STATE_PLAYING' in body('T9I') and 'function T9I' in body('TAI')
    ordered('QP1', 'if(S0[GetPlayerId(T4I)]==false)then', 'if(J2)then', 'PLAYER_STATE_RESOURCE_GOLD,175+GetPlayerState')
    assert 'PLAYER_STATE_RESOURCE_GOLD' not in body('LX2')
    ordered('main', 'set EW0=CreateTrigger()', 'TriggerRegisterTimerEvent(EW0,0.6,true)', 'Condition(function U31)', 'call DisableTrigger(EW0)')
    ordered('SPO', 'if GetTriggerExecCount(ZG)==1 then', 'call EnableTrigger(EW0)')
    ordered('U31', 'local integer ROI=1', 'if R0 then', 'set ROI=2')
    assert body('U31').count('call SetPlayerState(') == 10 and 'set R0=true' in body('X42')
    assert body('X42').count('call SetPlayerHandicapXP(') == 10
    ordered('IU2', 'if K0==true and ModuloInteger(GetTriggerEvalCount(GetTriggeringTrigger()),4)==0 then', 'if r==85 then', 'elseif r==80 then', 'elseif r<75 and r>0 then', 'if r==74 then', 'PLAYER_STATE_RESOURCE_GOLD)-1)')
    assert 'PLAYER_STATE_RESOURCE_GOLD)-50)' in body('G62') and body('G62').count('PLAYER_STATE_RESOURCE_GOLD)-100)') == 3
    report['economy'] = {'teamBudget': 4375, 'divisor': 'TAI via T9I playing force members, excluding player 13/14', 'nativeHeroPrice': 250, 'normalManualRefund': 175, 'randomChatCost': 50, 'randomAttributeChatCost': 100, 'passive': {'registeredAtMapMs': 0, 'enabledByFirstWave': True, 'periodMs': 600, 'normalGold': 1, 'easyGold': 2, 'allTenSlots': True, 'resetOnEnableInScript': False}, 'apUnpickedPenalty': {'warningsRemainingSeconds': [85, 80, 74], 'firstRemainingSeconds': 74, 'lastRemainingSeconds': 1, 'perSecond': 1, 'maxTotal': 74}}
    report['cases'].append('Team budget, normal refund, AR direct creation, AP unpicked drain and pre-registered passive gold timer')

    common = read(r'Scripts\Common.j').decode('latin1')
    blizzard = read(r'Scripts\Blizzard.j').decode('latin1')
    assert re.search(r'ALLIANCE_SHARED_VISION\s*=\s*ConvertAllianceType\(\s*5\s*\)', common)
    assert re.search(r'function TriggerRegisterTimerEventPeriodic\b[\s\S]*?TriggerRegisterTimerEvent\([^\n]*true', blizzard)
    assert 'SetPlayerAlliance(BO[x],BO[y],ConvertAllianceType(5),true)' in body('Z91')
    assert 'SetPlayerAlliance(CO[x],CO[y],ConvertAllianceType(5),true)' in body('Z91')
    metadata = read('war3map.w3i')
    offset = 12
    for _ in range(4):
        offset = metadata.index(b'\0', offset) + 1
    flags = struct.unpack_from('<I', metadata, offset + 56)[0]
    assert flags & 16
    assert 'FogModifierStart(' not in main and 'FogEnable(' not in main and 'FogMaskEnable(' not in main
    assert bounds('MS') == [-7040, -7680, 7040, 7168]
    for side in ['BO', 'CO']:
        assert 'DestroyFogModifier(CreateFogModifierRect(' + side + '[0],FOG_OF_WAR_VISIBLE,MS,true,true))' in main
        circles = [[int(value) for value in line.split(',')] for line in re.findall(r'DestroyFogModifier\(CreateFogModifierRadius\(' + side + r'\[0\],FOG_OF_WAR_VISIBLE,([-\d,]+),true,true\)\)', main)]
        assert circles == [[-4550, 1250, 300], [3200, 1, 300], [-7292, 4186, 450], [7348, -4334, 450]]
    for key in ['Z91', 'WS2']:
        assert body(key).count('1848651843') == 2
    assert rawcode(1848651843) == 'n00C' and balance['n00C']['sight'] == balance['n00C']['nsight'] == '700'
    assert 'call ForGroup(Z51,function QJ1)' in body('QK1') and '1848651843' in body('QY1') and 'call RemoveUnit(GetEnumUnit())' in body('QJ1')
    assert 'call QK1(T4I)' in body('QP1')
    report['fog'] = {'mapFlags': flags, 'maskedAreasPartiallyVisible': True, 'sharedTeamSight': True, 'tavernMarkers': {'unitId': 'n00C', 'radius': 700, 'normalCenters': [center('N4'), center('S4')], 'apAddsOppositeMarker': True, 'removedOnHeroEntry': True}, 'declaredMs': 0, 'rectangle': bounds('MS'), 'circles': circles, 'destroyedWithoutStart': True, 'permanentRevealVerified': False}
    report['cases'].append('Initial partial mask, shared player sight, n00C, main fog declarations destroyed without an explicit start')

    base_misc = string_sections(read(r'Units\MiscData.txt'))['Misc']
    map_misc = string_sections(read('war3mapMisc.txt'))['Misc']
    length = integer(map_misc['DayLength'], 1000)
    assert length == 300000 and [integer(base_misc[key]) for key in ['DayHours', 'Dawn', 'Dusk']] == [24, 6, 18]
    cycles = []
    for key in ['main', 'IU2']:
        ordered(key, 'SetFloatGameState(GAME_STATE_TIME_OF_DAY,6.00)', 'SuspendTimeOfDay(false)', 'SetTimeOfDayScale(')
        scale = Decimal(find(key, r'SetTimeOfDayScale\(([\d.]+)\)')[1])
        cycles.append({'source': key, 'hour': 6, 'scaleMilli': integer(scale, 1000), 'cycleMs': int(Decimal(length) / scale), 'nightAfterMs': int(Decimal(length) / scale / 2)})
    assert [entry['cycleMs'] for entry in cycles] == [600000, 480000]
    report['solar'] = {'dayLengthMs': length, 'preWave': cycles[0], 'fromFirstWave': cycles[1]}
    report['cases'].append('Map day length and independent 06:00 initialization and first-wave reset')

    ordered('main', 'set NI=3', 'set SI=1', 'set ZG=CreateTrigger()', 'call TriggerAddAction(ZG,function SPO)')
    assert 'ModuloInteger(GetTriggerExecCount(ZG),7)==0' in body('SPO')
    assert all('set ' + flag + '=true' in main for flag in ['EI', 'FI', 'GI', 'HI', 'ZI', 'VI'])
    unlocks = re.findall(r'call BK1\((\w+),false\)', body('SPO').split('elseif GetTriggerExecCount(ZG)==1')[0])
    assert unlocks == ['I70', 'I80', 'I90', 'BU0', 'C00', 'CI0']
    assert main.count('call TriggerAddAction(ZG,function SPO)') == 1
    assert owners('Trig_Spawn_Conditions') == []
    assert 'if r==0 then' in body('IU2') and 'TriggerExecute(ZG)' in body('B82')
    assert 'TriggerEvaluate(OH)' in body('BX2') and 'TriggerEvaluate(J20)' in body('BW2')
    assert 'TriggerRegisterTimerEventSingle(IH,75.00)' in main and 'TriggerAddAction(IH,function R0O)' in main
    assert body('R0O').count('CreateUnitAtLoc(') == body('R0O').count('RemoveUnit(CreateUnitAtLoc(') > 0
    ordered('main', 'set BFO=GetRectCenter(P4)', 'set N0=CreateUnitAtLoc(Player(12),1848651852,BFO,bj_UNIT_FACING)', 'call SetUnitAcquireRange(N0,150)')
    assert 'Condition(function P3O)' in main and 'boolean O3I=true' in globals_text
    assert 'call TriggerEvaluate(OH)' in body('IQ2') and delay('IU2', 'IQ2') == 30000
    assert body('P3O').count('if P2O(g)then') == 12
    ordered('IU2', 'if P0==false then', 'TriggerRegisterTimerEvent(J20,120,true)', 'TriggerEvaluate(J20)', 'TriggerRegisterTimerEvent(OH,60,true)', 'TriggerRegisterTimerEventPeriodic(ZG,30.00)', 'TriggerExecute(ZG)', 'TriggerRegisterTimerEventPeriodic(UG,450.00)', 'TriggerRegisterTimerEvent(HS,30,true)', 'TriggerEvaluate(HS)')
    assert 'call TriggerAddCondition(t,Condition(function CBO))\nset J20=t' in main
    assert 'boolean J40=true' in globals_text
    ordered('CBO', 'if J40==false then', 'set CCO=CAO()', 'else', 'set J40=false', 'set VK=CreateItem(1227903555,x1,y1)', 'set VK=CreateItem(1227903555,x2,y2)')
    assert body('CBO').count('(835),(true)') == 2 and rawcode(1227903555) == 'I0RC'
    ordered('FUO', 'R2I((TimerGetElapsed(M))/60)', 'local integer XP=50+5*G0O', 'local integer ROI=50+2*G0O', '(835)', 'set XP=100', 'set ROI=100')
    assert body('GL1').count('call GK1(') == 10 and 'if TN0==false then' in body('GK1')
    report['wave'] = {'chain': ['VU2', 'IU2 r == 0', 'TriggerExecute(ZG)', 'SPO'], 'periodMs': 30000, 'laneCount': 3, 'meleePerLane': 3, 'rangedPerLane': 1, 'siegeFirstWave': 7, 'firstSiegeAfterMs': 180000, 'firstWaveUnprotects': unlocks, 'barracksWorkFirstAfterMs': 23000, 'upgradeEveryMs': 450000, 'extraMeleeAfterMs': [integer(time, 1000) for time in re.findall(r'TriggerRegisterTimerEventSingle\(HG,([\d.]+)\)', body('IU2'))], 'extraRangedAfterMs': [integer(time, 1000) for time in re.findall(r'TriggerRegisterTimerEventSingle\(GG,([\d.]+)\)', body('IU2'))]}
    report['neutral'] = {'roshan': {'mapMs': 0, 'unitId': rawcode(1848651852), 'center': center('P4')}, 'preloadOnlyMs': 75000, 'campCount': 12, 'firstAttemptAfterFirstWaveMs': 30000, 'subsequentAttemptAfterFirstWaveMs': [60000, 120000, 180000], 'occupancyCheck': 'P3O → P2O'}
    report['river'] = {'firstPairAfterFirstWaveMs': 0, 'beforeFirstWaveInSameCallback': True, 'periodMs': 120000, 'centers': [center('G4'), center('D4')], 'initial': ['I0RC', 'I0RC'], 'initialGold': 100, 'initialXp': 100, 'later': 'one power and one bounty, pickup minute floor(M/60)', 'laterGold': [50, 2], 'laterXp': [50, 5]}
    report['cases'].append('First actual wave, siege and upgrade clocks, Roshan, neutral pool checks and opening river pair')

    report['modes'] = {}
    for key, handler in [('normal', 'R02'), ('ap', 'WS2'), ('ar', 'WM2'), ('sd', 'XI2')]:
        value = setters.get(handler, default)
        duration = value * 1000 + offset_ms
        assert duration % poll_ms == 0 and (duration - poll_ms) // 1000 == value
        start = fallback_ms if key == 'normal' else preset_ms
        wave = start + duration
        report['modes'][key] = {
            'handler': handler, 'BL': value, 'confirmation': 'R02 at map 15s' if key == 'normal' else 'XY2 preset at map 10ms, otherwise accepted host command before 14s',
            'firstWaveFromConfirmationMs': duration, 'primaryPick': {'normal': 'faction tavern from stock', 'ap': 'all taverns from stock', 'ar': 'LX2 direct creation per native slot', 'sd': 'XI2 three personal stock entries on D30'}[key],
            'expectedStandardDebit': {'normal': 75, 'ap': 250, 'ar': 0, 'sd': 250}[key],
            'nominalExample': {'confirmationMs': start, 'firstDisplayedBLMs': start + poll_ms, 'warningBelow12sMs': wave - 12000 + poll_ms, 'firstWaveMs': wave, 'openingRiverMs': wave, 'firstPassiveTickStrictlyAfterWaveMs': (wave // 600 + 1) * 600, 'firstNeutralCheckMs': wave + 30000, 'secondNeutralCheckMs': wave + 60000, 'nextRiverMs': wave + 120000, 'firstDuskMs': wave + 240000}
        }
    assert [entry['firstWaveFromConfirmationMs'] for entry in report['modes'].values()] == [91000, 151000, 91000, 121000]
    assert [entry['nominalExample']['firstWaveMs'] for entry in report['modes'].values()] == [106000, 151010, 91010, 121010]
    assert len([r for i in range(1, 605) if i % 4 == 0 and 0 < (r := 151000 - i * poll_ms) < 75000]) == 74
    report['cases'].append('Four mode timelines with nominal integer game milliseconds, presentation offset and 74 AP penalty checks')
    report['pendingNativeChecks'] = [
        'Native timer precision and ordering when the OL expiry and periodic IU2 evaluation land on the same engine frame',
        'First EW0 callback phase while disabled and when its boundary coincides with ZG',
        'Exact client stock refresh and target selection latency after native unit creation or AddUnitToStock',
        'Visibility effect of immediate Create and Destroy without FogModifierStart and native minimap color blending'
    ]
    report['rangeEvidence'] = {entry.path.name: entry.evidence for entry in store.archives}
    report['passed'] = True
finally:
    (out / 'source.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({'passed': report['passed'], 'sourceCases': len(report['cases']), 'firstWaveFromModeMs': {key: data['firstWaveFromConfirmationMs'] for key, data in report['modes'].items()}}))
