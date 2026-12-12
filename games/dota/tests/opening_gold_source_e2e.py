import collections
import hashlib
import json
from pathlib import Path
import re
import struct
import sys
import zlib

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
LOCAL = ROOT / '.local/dota'
OUT = LOCAL / 'validation/opening-gold'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import Archive
from extract import slk, string_sections


def digest(data):
    return hashlib.sha256(data).hexdigest()


def save(name, value):
    (OUT / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')


class MapArchive(Archive):
    def read_range(self, offset, length):
        with self.path.open('rb') as source:
            source.seek(offset)
            data = source.read(length)
        assert len(data) == length
        key = f'{self.sha256}-{offset}-{length}'
        path = LOCAL / 'cache/mpq' / (key + '.json')
        if path.is_file():
            record = json.loads(path.read_bytes())
            assert digest(data) == record['sha256']
            self.evidence[key] = record['evidence_id']
        return data


def rawcode(value):
    return int(value).to_bytes(4, 'big').decode('ascii')


def header_rows(data):
    assert data[:8] == b'\x89PNG\r\n\x1a\n'
    assert struct.unpack('>IIBBBBB', data[16:29]) == (960, 464, 8, 6, 0, 0, 0)
    offset = 8
    packed = bytearray()
    while offset + 12 <= len(data):
        length, kind = struct.unpack_from('>I4s', data, offset)
        if kind == b'IDAT':
            packed.extend(data[offset + 8:offset + 8 + length])
        offset += 12 + length
    raw = zlib.decompress(packed)
    previous = bytearray(3840)
    result = []
    for row in range(18):
        start = row * 3841
        mode = raw[start]
        assert 0 <= mode <= 4
        current = bytearray(raw[start + 1:start + 3841])
        for index in range(3840):
            left = current[index - 4] if index >= 4 else 0
            up = previous[index]
            corner = previous[index - 4] if index >= 4 else 0
            prediction = left + up - corner
            distances = [abs(prediction - value) for value in (left, up, corner)]
            nearest = (left, up, corner)[distances.index(min(distances))]
            delta = (0, left, up, (left + up) // 2, nearest)[mode]
            current[index] = (current[index] + delta) & 255
        previous = current
        result.append(bytes(current[545 * 4:870 * 4]))
    return result


def write_headers(rows):
    def chunk(name, payload):
        return struct.pack('>I', len(payload)) + name + payload + struct.pack('>I', zlib.crc32(name + payload))

    scaled = bytearray()
    for row in rows:
        pixels = b''.join(row[i:i + 4] * 4 for i in range(0, len(row), 4))
        scaled.extend((b'\0' + pixels) * 4)
    header = struct.pack('>IIBBBBB', 1300, len(rows) * 4, 8, 6, 0, 0, 0)
    image = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', header) + chunk(b'IDAT', zlib.compress(scaled)) + chunk(b'IEND', b'')
    (OUT / 'native-gold-and-clock.png').write_bytes(image)
    return digest(image)


report = {'passed': False, 'cases': [], 'runtimeLaunched': False, 'apAfterPickDirectlyObserved': False}
try:
    archive = MapArchive(LOCAL / 'provided/DotA v6.83d.w3x', OUT)
    original = (LOCAL / 'cache/war3map.j').read_bytes()
    assert archive.sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    assert digest(original) == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert archive.read(r'scripts\war3map.j') == original
    assert not archive.contains('war3map.w3u') and not archive.contains('war3map.w3q')
    report.update(mapSha256=archive.sha256, scriptSha256=digest(original), originalCR=original.count(b'\r'), originalLF=original.count(b'\n'))
    text = original.decode('latin1').replace('\r\n', '\n').replace('\r', '\n')
    lines = text.split('\n')
    groups = {}
    scope = ''
    gold_writes = []
    for number, line in enumerate(lines, 1):
        declaration = re.match(r'^(?:constant )?function (\w+) ', line)
        if declaration:
            scope = declaration[1]
            groups[scope] = {'first': number}
        if re.match(r'^call (?:AdjustPlayerStateBJ|SetPlayerState(?:BJ)?)\(', line) and 'PLAYER_STATE_RESOURCE_GOLD' in line:
            gold_writes.append({'function': scope, 'line': number, 'statement': line})
        if line == 'endfunction':
            groups[scope]['last'] = number
            scope = ''
    assert len(groups) == 4676 and len(gold_writes) == 169
    save('all-gold-writes.json', gold_writes)
    report['cases'].append('cached CR script and map member are identical, 4676 functions and 169 direct gold writes')
    sources = {}

    def body(name):
        row = groups[name]
        result = '\n'.join(lines[row['first'] - 1:row['last']])
        sources[name] = {**row, 'sha256': digest(result.encode('latin1'))}
        return result

    def require(name, *parts):
        content = body(name)
        for part in parts:
            assert part in content, (name, part)

    members = {}

    def resource(name):
        value = archive.read(name)
        members[name] = {'bytes': len(value), 'sha256': digest(value)}
        return value

    balance = slk(resource(r'Units\UnitBalance.slk'))
    point_data = slk(resource(r'Units\UnitData.slk'))
    abilities = slk(resource(r'Units\UnitAbilities.slk'))
    tavern_profiles = string_sections(resource(r'Units\NeutralUnitFunc.txt'))
    labels = string_sections(resource(r'Units\CampaignUnitStrings.txt'))
    heroes = {rawcode(value): int(index) for index, value in re.findall(r'set DC0\[(\d+)\]=(\d+)', body('ZE1'))}
    taverns = {}
    for match in re.finditer(r'(?m)^set (E[I1O23456789A]0)=CreateUnit\(T4I,(\d+),', body('main')):
        key = rawcode(match[2])
        sold = tavern_profiles[key]['Sellunits'].split(',')
        assert 'Asud' in abilities[key]['abilList'].split(',')
        taverns[key] = {'variable': match[1], 'members': sold, 'sellerAbilities': abilities[key]['abilList']}
    flattened = [ident for tavern in taverns.values() for ident in tavern['members']]
    assert len(taverns) == 12 and len(flattened) == len(heroes) == 112 and set(flattened) == set(heroes)
    assert taverns['n01B']['members'][7] == 'H001'
    assert all(int(point_data[key]['points']) == hero_index for key, hero_index in heroes.items())
    costs = {int(balance[key]['goldcost']) for key in heroes}
    assert costs == {250}
    price = costs.pop()
    assert all(balance[key]['stockStart'] == '15' and balance[key]['stockMax'] == '1' for key in heroes)
    require('main', 'set T4I=Player(15)', 'set E70=CreateUnit(T4I,1848652098,')
    save('taverns.json', {'taverns': taverns, 'heroes': {key: {'pointValue': point, 'goldCost': int(balance[key]['goldcost']), 'stockStart': int(balance[key]['stockStart'])} for key, point in heroes.items()}})
    report['cases'].append('twelve instantiated native sellers list all 112 original hero ids, each costs 250')
    require('config', 'call SetPlayers(10)')
    assert set(map(int, re.findall(r'SetPlayerController\(Player\((\d+)\),MAP_CONTROL_USER\)', body('config')))) == {1, 2, 3, 4, 5, 7, 8, 9, 10, 11}
    require('main', 'call Z91()', 'set S0[i]=false', 'set J2=true')
    require('Z91', 'set ZB1=TAI(OO)', 'set ZA1=TAI(AO)', 'PLAYER_STATE_RESOURCE_GOLD,(4375/ZB1)', 'PLAYER_STATE_RESOURCE_GOLD,(4375/ZA1)')
    require('TAI', 'call ForForce(f,function T9I)')
    require('T9I', 'PLAYER_SLOT_STATE_PLAYING', 'GetEnumPlayer()!=Player(13)and GetEnumPlayer()!=Player(14)')
    require('T3I', 'GetPlayerController(T4I)==MAP_CONTROL_USER')
    assert not re.search(r'HERO_TOKENS|MeleeStartingHero|MeleeGrantHero|MeleeStartingResources|MeleeStartingUnits|ConvertPlayerState\(', text)
    report['cases'].append('independent gold pools, ten player slots and no melee starter or hero-token assignment')
    require('main', 'call TriggerRegisterEnterRectSimple(t,bj_mapInitialPlayableArea)\ncall TriggerAddCondition(t,Condition(function QX1))\ncall TriggerAddAction(t,function QP1)',
            'call UMI(t,EVENT_PLAYER_UNIT_SELL)\ncall TriggerAddAction(t,function UO1)\ncall TriggerAddCondition(t,Condition(function U11))',
            'call UMI(t,EVENT_PLAYER_UNIT_SELL)\ncall TriggerAddCondition(t,Condition(function UD1))',
            'call UMI(t,EVENT_PLAYER_UNIT_SELL)\ncall TriggerAddCondition(t,Condition(function ENO))')
    require('QX1', 'UNIT_TYPE_HERO', 'IsUnitIllusion(GetTriggerUnit())==false', 'HaveSavedBoolean(LY,GetHandleId(GetTriggerUnit()),85)==false', 'QW1(GetTriggerUnit())')
    assert not set(heroes).intersection(rawcode(i) for i in re.findall(r'!=(\d{10})', body('QW1')))
    require('QP1', 'call SaveBoolean(LY,(GetHandleId(PKI)),(85),(true))', 'set K1[GetPlayerId(T4I)]=PKI')
    require('U11', 'IsUnitType(GetSoldUnit(),UNIT_TYPE_HERO)==true')
    require('UO1', 'local unit SFI=GetSoldUnit()', 'call TFI(T4I)')
    require('TFI', 'call SetPlayerTechMaxAllowed(T4I,DC0[TGI],0)')
    require('ENO', 'if GetUnitPointValue(GetSoldUnit())>=200 then\ncall EMO()', 'call D7O()')
    require('D7O', 'elseif GZ1(GetUnitTypeId(GetSoldUnit()))then', 'call ReviveHero(')
    require('GZ1', 'if EE1==ZS[i]then')
    excluded = [rawcode(i) for i in re.findall(r'set ZS\[\d+\]=(\d+)', body('main'))]
    assert len(excluded) == 60 and not set(heroes).intersection(excluded)
    assert not set(heroes).intersection(rawcode(i) for i in re.findall(r'GetUnitTypeId\(GetSoldUnit\(\)\)==(\d{10})', body('D7O')))
    require('UD1', 'if UC1<EL0[id]then')
    require('UB1', 'if JS[id]<(TimerGetElapsed(M))then')
    assert {name for name in groups if re.search(r'(?m)^set JS\[', body(name))} == {'WD1'}
    assert not any(record['function'] in {'UO1', 'U11', 'TFI', 'UD1', 'QK1', 'QT1', 'QJ1', 'QS1', 'LX2', 'XI2', 'WS2', 'WM2'} for record in gold_writes)
    report['cases'].append('single hero entry, sale disablement, shop proxies and buyback accounting are distinct')
    require('main', 'call TriggerAddAction(t,function XX2)', 'call TriggerAddCondition(t,Condition(function XY2))', 'call TriggerRegisterTimerEvent(t,15,false)\ncall TriggerAddCondition(t,Condition(function R02))')
    require('WI2', 'return not B0')
    require('XX2', 'call W82(GetEventPlayerChatString(),1)')
    require('XY2', 'call TriggerRegisterPlayerChatEvent(PF0,WO,"-",false)')
    require('W82', 'set J2=false', 'call PMI("WS2",AP)', 'call PMI("WM2",AR)', 'call PMI("XI2",SD)', 'call PMI("WV2",SH)', 'call PMI("WR2",RV)', 'call PMI("X42",EM)')
    require('PMI', 'if PSI then\ncall ExecuteFunc(PNI)')
    require('WS2', 'set K0=true', 'set BL=150', 'call CreateUnitAtLoc(BO[x],1848651843', 'call CreateUnitAtLoc(CO[x],1848651843')
    assert rawcode(1848651843) == 'n00C' and labels['n00C']['Name'].strip('"') == 'Zone Indicator'
    require('R02', 'if J2 then\ncall TVI()', 'GetObjectName(1848656717)')
    require('TVI', 'call SetPlayerTechMaxAllowed(BO[1],DC0[i],0)', 'call SetPlayerTechMaxAllowed(CO[1],DC0[i],0)')
    require('QP1', 'if(S0[GetPlayerId(T4I)]==false)then\nif(J2)then\ncall SetPlayerState(T4I,PLAYER_STATE_RESOURCE_GOLD,175+GetPlayerState')
    require('WR2', 'set B3=true')
    require('WV2', 'call TriggerAddAction(t,function NK2)')
    require('NK2', 'if S0[GetPlayerId(WO)]==false and Y0==false and J0==false then')
    positive = [entry for entry in gold_writes if re.search(r'\+(?:175|250)\)|,(?:175|250)\+|AdjustPlayerStateBJ\((?:175|250),', entry['statement'])]
    assert [entry['line'] for entry in positive] == [11718, 11755, 39034]
    assert body('QP1').index('if B3 then\nif TimerGetElapsed(M)>60 then') < body('QP1').index('+250)\n')
    assert len(re.findall(r'(?m)^set B3=true$', text)) == 1 and text.count('function NK2)') == 1
    assert not re.search(r'call (?:R1I|OL1|AA1|C0O)\([^\n]*(?:,175|,250)[,)]', text)
    report['literalRefunds'] = positive
    report['cases'].append('normal manual +175 once, RV and SH +250 handlers not active in standalone AP')
    require('G82', 'PLAYER_STATE_RESOURCE_GOLD)<350 and K0 or J2 then', 'GetObjectName(1848653141)')
    require('GA2', 'if K0 or J2 then\nset T0=100', 'call AdjustPlayerStateBJ(-1*T0,T4I,PLAYER_STATE_RESOURCE_GOLD)')
    assert 350 - 100 == price
    assert labels['n05U']['Name'].strip('"') == 'Not enough gold to repick and buy a new hero'
    assert '175 gold refunded' in labels['n0CM']['Name']
    report['cases'].append('AP repick guard leaves 250 to pay for the newly offered hero')
    require('XI2', 'set IAI=true', 'set O3=false', 'call PauseUnit(EI0,true)', 'GetObjectName(1848657206)')
    assert body('XI2').count('call AddUnitToStock(D30[GetPlayerId(p)],DC0[') == 6
    assert len(re.findall(r'(?m)^set D30\[\d+\]=\w+$', body('main'))) == 10
    assert text.count('ModeSD_Chosen') == 1
    require('ModeSD_Chosen', 'GetPlayerState(p,PLAYER_STATE_RESOURCE_GOLD)-250)')
    require('WM2', 'set Y0=true', 'set O3=false', 'call TriggerAddCondition(t,Condition(function LX2))')
    assert body('LX2').count('CreateUnitAtLoc(p,DC0[TJI]') == 2
    report['cases'].append('SD uses personal stocks, no registered duplicate debit, AR uses direct creation')
    require('main', 'call TriggerAddAction(t,function DB2)')
    require('DB2', 'DC2=="-random"', 'call PMI("EK2",R4O)')
    require('G52', 'if O3==false then', 'if K1[GetPlayerId(L2)]!=null and B3==false then')
    require('EK2', 'call TriggerRegisterTimerEvent(t,6,false)', 'call TriggerAddCondition(t,Condition(function G62))')
    require('G62', 'set S0[GetPlayerId(p)]=true', 'PLAYER_STATE_RESOURCE_GOLD)-50)\ncall RGI(p)')
    assert body('G62').count('PLAYER_STATE_RESOURCE_GOLD)-100)') == 3
    for function in ['RGI', 'RAI', 'REI', 'RFI']:
        require(function, 'set S0[GetPlayerId(T4I)]=true', 'call CreateUnitAtLoc(T4I,DC0[TJI]')
    report['cases'].append('chat random costs 50 or 100, separate from AR and not eligible for normal mode credit')
    require('VU2', 'call TriggerRegisterTimerEvent(t,0.25,true)\ncall TriggerAddCondition(t,Condition(function IU2))', 'call TimerStart(OL,BL+1,false,null)')
    require('IU2', 'if K0==true and ModuloInteger(GetTriggerEvalCount(GetTriggeringTrigger()),4)==0 then', 'elseif r<75 and r>0 then', 'set N=TimerGetElapsed(M)', 'call TriggerExecute(ZG)')
    assert body('IU2').count('PLAYER_STATE_RESOURCE_GOLD)-1)') == 2
    assert 'lose 1 gold per second' in labels['n0NL']['Name']
    require('main', 'call TriggerRegisterTimerEvent(EW0,0.6,true)', 'call DisableTrigger(EW0)', 'call TriggerAddAction(ZG,function SPO)', 'call TriggerRegisterTimerEvent(t,.5,true)\ncall TriggerAddAction(t,function U51)')
    require('SPO', 'if GetTriggerExecCount(ZG)==1 then\ncall EnableTrigger(EW0)')
    require('U31', 'local integer ROI=1', 'if R0 then\nset ROI=2')
    require('U51', 'R2I(TimerGetElapsed(M)-N)', 'ModuloInteger(QHI,60)', 'if CL then\ncall BW1(BX1,BY1,false)')
    require('BW1', 'PLAYER_STATE_RESOURCE_LUMBER,BX1', 'PLAYER_STATE_RESOURCE_FOOD_USED,BY1')
    report['cases'].append('AP late pick penalty is independent of post-wave 600 ms income and 500 ms clock display')
    validation = json.loads((ROOT / 'games/dota/research/validation.json').read_bytes())['wine_original']
    folder = LOCAL / 'validation/native/original'
    identity = json.loads((folder / 'identity.json').read_bytes())
    assert identity['opened_map_matches'] and identity['Maps/Download/DotA v6.83d.w3x'] == archive.sha256
    assert identity['Game.dll'] == validation['Game.dll']
    readings = [('in-game.png', 4375, 15, identity['ingame_screenshot_sha256']),
                ('strength-tavern.png', 4410, 20, '9dad068e99f86d105107dde4112039d97542b775f9136158ad69a899bf55826a'),
                ('sven-selected.png', 4394, 56, validation['tavern_pick']['screenshot_sha256'])]
    rows = []
    captures = []
    for name, gold, seconds, expected in readings:
        image = (folder / name).read_bytes()
        assert digest(image) == expected
        rows.extend(header_rows(image))
        captures.append({'source': str((folder / name).relative_to(ROOT)), 'sha256': expected, 'gold': gold, 'clockSeconds': seconds,
                         'phase': 'pre-mode countdown' if name == 'in-game.png' else 'inferred elapsed clock', 'reading': 'manual transcript locked to source SHA-256'})
    report['screenshots'] = captures
    report['headerStripSha256'] = write_headers(rows)
    baseline, before, after = [value[1] for value in readings]
    minimum = (readings[2][2] - readings[1][2]) * 1000 - 1500
    maximum = minimum + 3000
    minimum_ticks = minimum // 600
    maximum_ticks = (maximum + 599) // 600
    plausible = set(range(before - after + minimum_ticks, before - after + maximum_ticks + 1))
    assert price - 175 in plausible and not {0, 50, 100, price, price * 2}.intersection(plausible)
    assert before - baseline == 35 and after - baseline + price - 175 == 94
    report['screenshotInference'] = {'clockDifferenceSeconds': 36, 'passiveTickBounds': [minimum_ticks, maximum_ticks],
                                     'netDebitBounds': [min(plausible), max(plausible)], 'normalNetDebit': price - 175,
                                     'passiveTicksFittingObservedGold': [35, 94],
                                     'assumptions': ['Both later screenshots use the post-wave clock', 'No unrelated spending, awards or test commands', 'Ordinary 1 gold per 600 ms'],
                                     'limitation': 'No screenshot labels an AP purchase. This supports the ordinary tavern debit, not a separate native AP balance reading.'}
    report['cases'].append('three archived native screenshots support one 250 payment with the normal 175 refund')
    deductions = {'apManual': price, 'normalManual': price - 175, 'sdStock': price, 'arAutomatic': 0, 'randomCommand': 50, 'attributeRandom': 100}
    report['balances'] = {str(seats): {key: 4375 // seats - value for key, value in deductions.items()} for seats in range(1, 6)}
    report['excludes'] = ['Late AP countdown penalties', 'Passive income and other awards', 'Repicks and swaps', 'Custom combinations that change J2, B3 or SH']
    report['labels'] = {key: labels[key]['Name'].strip('"') for key in ['n0CM', 'n05U', 'n0NL', 'n0E6', 'n06V', 'n071', 'n07G']}
    report['goldWriteCounts'] = dict(collections.Counter(entry['function'] for entry in gold_writes))
    report['sourceFunctions'] = {name: sources[name] for name in ['main', 'config', 'Z91', 'TAI', 'T9I', 'T3I', 'W82', 'R02', 'WS2', 'U11', 'UO1', 'UD1', 'QX1', 'QW1', 'QP1', 'WR2', 'WV2', 'NK2', 'XI2', 'ModeSD_Chosen', 'WM2', 'LX2', 'EK2', 'G62', 'RGI', 'G82', 'GA2', 'VU2', 'IU2', 'SPO', 'U31', 'U51', 'BW1']}
    save('source-members.json', members)
    save('source-ranges.json', archive.evidence)
    report['passed'] = True
finally:
    save('result.json', report)
print(json.dumps({'passed': report['passed'], 'cases': len(report['cases']), 'balances5v5': report['balances']['5'], 'observedRange': report['screenshotInference']['netDebitBounds']}))
