from decimal import Decimal
import hashlib
import re
import subprocess


def require(body, pattern):
    result = re.search(pattern, body, re.M)
    if not result:
        raise ValueError('Missing 6.83d top panel reference ' + pattern)
    return result


def logical(value):
    return float(Decimal(value) * 2000)


def seconds_ms(value):
    return int(Decimal(value) * 1000)


def original_font(combat, path):
    body = combat.read(path)
    subset = subprocess.run(['hb-subset', '--unicodes=U+0020-007E', '--output-file=-', '-'], input=body, capture_output=True, check=True).stdout
    if subset[:4] != b'\0\1\0\0' or len(subset) >= len(body):
        raise ValueError('Invalid Warcraft III MasterFont subset')
    logical_path = r'fonts\dota-master.ttf'
    combat.generated_assets[logical_path] = subset
    return {
        'source': path, 'sha256': hashlib.sha256(body).hexdigest(), 'range': '0020-007E',
        'subsetSha256': hashlib.sha256(subset).hexdigest(), 'file': logical_path,
    }


def build_top_panel(combat):
    from extract import string_sections
    from economy_data import clean, rawcode

    def frame(path):
        return re.sub(r'//[^\n]*', '', combat.read(path).decode('latin1').replace('\r', ''))

    skin = string_sections(combat.read(r'UI\War3skins.txt'))['Default']
    custom = string_sections(combat.read('war3mapSkin.txt').removeprefix(b'\xef\xbb\xbf'))
    labels = custom['FrameDef']
    skin.update(custom['CustomSkin'])
    bar = frame(r'UI\FrameDef\UI\ResourceBar.fdf')
    board = frame(r'UI\FrameDef\UI\Multiboard.fdf')
    keys = 'main BW1 U51 IU2 VU2 W82 WE2 WF2 R02 P7O PXO NVI OPO UW1 UP1 UD1 R1I HM2 F12 U71 O72 O62 O52 UV1 UG1'.split()
    scripts = {name: combat.function(name) for name in keys}
    assist = {
        'durationMs': seconds_ms(require(combat.jass, r'^constant real ER0=([\d.]+)')[1]),
        'maxEntries': int(require(scripts['UG1'], r'NPI>(\d+)')[1]) + 1,
        'excluded': [rawcode(value) for value in re.findall(r'GetUnitTypeId\(GetTriggerUnit\(\)\)!=(\d+)', scripts['O72'].split('if TP0')[0])],
    }
    if 'UH1<ER0' not in scripts['UG1'] or 'call ExecuteFunc("UV1")' not in scripts['O52'] or 'set D[O91]=D[O91]+1' not in scripts['UW1']:
        raise ValueError('Hero assist rules changed')

    def resource(key):
        return combat.resource(skin[key])

    def object_name(pattern):
        for body in [scripts['PXO'], scripts['P7O']]:
            found = re.search(pattern, body)
            if found:
                return clean(combat.strings[rawcode(found[1])]['Name'])
        raise ValueError('Missing original multiboard label ' + pattern)

    for text in ['PLAYER_STATE_RESOURCE_LUMBER,BX1', 'PLAYER_STATE_RESOURCE_FOOD_USED,BY1']:
        if text not in scripts['BW1']:
            raise ValueError('Original top panel timing role changed')
    for text in ['local integer QHI=R2I(TimerGetElapsed(M)-N)', 'BX1=QHI/60-1/2', 'BY1=ModuloInteger(QHI,60)']:
        if text not in scripts['U51']:
            raise ValueError('Original resource time no longer matches the integer timer')
    for text in ['set CL=true', 'set N=TimerGetElapsed(M)', 'call TriggerExecute(ZG)']:
        if text not in scripts['IU2']:
            raise ValueError('Original elapsed clock start changed')
    clock = {
        'initialSeconds': int(require(scripts['U51'], r'R2I\((\d+)-TimerGetElapsed\(M\)\)')[1]),
        'initialPeriodMs': seconds_ms(require(scripts['main'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)\ncall TriggerAddAction\(t,function U51\)')[1]),
        'modeSeconds': int(require(scripts['main'], r'TriggerRegisterTimerEvent\(t,(\d+),false\)\ncall TriggerAddCondition\(t,Condition\(function R02\)')[1]),
        'lobbySeconds': int(require(combat.jass, r'^integer BL=(\d+)')[1]) + int(require(scripts['VU2'], r'TimerStart\(OL,BL\+(\d+),false,null\)')[1]),
        'lobbyPeriodMs': seconds_ms(require(scripts['VU2'], r'TriggerRegisterTimerEvent\(t,([\d.]+),true\)\ncall TriggerAddCondition\(t,Condition\(function IU2\)')[1]),
        'minuteSeconds': int(require(scripts['U51'], r'ModuloInteger\(QHI,(\d+)\)')[1]),
    }
    panel_width, panel_height = require(bar, r'"ResourceBarFrame"\s*\{\s*DecorateFileNames,\s*Width ([\d.]+),\s*Height ([\d.]+)').groups()
    size = require(bar, r'"ResourceBarIconTemplate"\s*\{\s*Width ([\d.]+),\s*Height \1,')[1]
    font, font_size = require(bar, r'"ResourceBarTextTemplate"\s*\{\s*Font "(\w+)",\s*([\d.]+)').groups()
    icon_rows = re.findall(r'Anchor TOPLEFT,\s*([\d.]+),\s*-([\d.]+),\s*File "(\w+)"', bar)
    if [row[2] for row in icon_rows] != ['GoldIcon', 'LumberIcon', 'SupplyIcon']:
        raise ValueError('Unexpected original resource icon order')
    icons = [{'path': resource(key), 'left': logical(Decimal('0.8') - Decimal(panel_width) + Decimal(x)), 'top': logical(y), 'size': logical(size)} for x, y, key in icon_rows]
    anchors = re.findall(r'Anchor TOPRIGHT,\s*-([\d.]+),\s*-([\d.]+)', bar)
    if len(anchors) != 4 or len({row[1] for row in anchors}) != 1:
        raise ValueError('Unexpected original resource anchor layout')
    bar_layout = {
        'height': logical(panel_height), 'right': [logical(x) for x, _ in anchors], 'top': logical(anchors[0][1]),
        'textHeight': logical(size), 'fontSize': logical(font_size),
        'versionWidth': logical(require(bar, r'"ResourceBarUpkeepText"[^}]*Width ([\d.]+)')[1]),
    }
    field_names = ['kills', 'deaths', 'assists', 'lastHits', 'denies', 'reliableGold']
    ids = re.findall(r'set P[YJKML]O=I2S\((\w+)\[id\]\)', scripts['PXO'])
    if ids != ['I', 'O', 'D', 'A', 'B'] or 'I2S(EL0[id])' not in scripts['PXO']:
        raise ValueError('Unexpected 6.83d multiboard title statistics')
    title = require(scripts['PXO'], r'set s2=" \|c00([a-fA-F0-9]{6})\([^\n]*\|r\|c00([a-fA-F0-9]{6})"\+I2S\(EL0\[id\]\)').groups()
    colors = {name: '#' + require(combat.jass, r'^string ' + symbol + r'="\|c00([a-fA-F0-9]{6})"')[1].lower() for name, symbol in zip(['kills', 'deaths', 'assists', 'allied', 'enemy'], ['SB0', 'SD0', 'SE0', 'SF0', 'SC0'])}
    colors.update({'title': '#' + title[0].lower(), 'reliable': '#' + title[1].lower()})
    players = re.findall(r'set C0\[GetPlayerId\([BC]O\[\d\]\)\]="\|c00([a-fA-F0-9]{6})"', combat.jass)
    if len(players) < 12 or 'call MultiboardMinimize(M0,true)' not in scripts['P7O']:
        raise ValueError('Missing original multiboard colors or collapsed state')
    divisor = Decimal(require(scripts['NVI'], r'MultiboardSetItemWidth\(N8I,NWI/(\d+)\)')[1])
    board_layout = {
        'columns': [logical(Decimal(width) / divisor) for width in re.findall(r'NVI\(M0,\d+,TGI,([\d.]+)\)', scripts['P7O'])[:7]],
        'fields': field_names, 'colors': colors, 'playerColors': ['#' + value.lower() for value in players[:12]],
        'teams': [object_name(r'N5I\(M0,1,' + row + r',GetObjectName\((\d+)\)') for row in ['2', r'3\+S90']],
        'headers': [require(scripts['P7O'], r'N5I\(M0,' + str(index) + r',1,[^\n]*?"(?:\|c00[a-fA-F0-9]{6})?([A-Z]+)(?:\|r)?"')[1] for index in range(2, 7)],
        'allied': object_name(r'PTO=SF0\+"\["\+GetObjectName\((\d+)\)'), 'enemy': object_name(r'PTO=SC0\+"\["\+GetObjectName\((\d+)\)'),
        'intervalMs': seconds_ms(require(scripts['main'], r'TriggerRegisterTimerEventPeriodic\(FH,([\d.]+)\)')[1]),
        'buttonSize': logical(require(board, r'Height\s+([\d.]+),\s*Width\s+\1,')[1]),
        'fontSize': logical(require(board, r'FrameFont "MasterFont",\s*([\d.]+)')[1]),
        'corner': logical(require(board, r'BackdropCornerSize\s+([\d.]+)')[1]),
        'inset': logical(require(board, r'BackdropBackgroundInsets\s+([\d.]+)f')[1]),
        'overlap': logical(require(board, r'SetPoint TOPRIGHT,\s*"MultiboardMinimizeButton", TOPLEFT,\s*([\d.]+)')[1]),
        'background': resource('MultiboardBackground'), 'border': resource('MultiboardBorder'),
        'up': resource('MultiboardMinimizeButtonEnabled'), 'down': resource('MultiboardMaximizeButtonEnabled'),
    }
    return {
        'assists': assist,
        'version': labels['UPKEEP_NONE'], 'units': [labels['RESOURCES_COLUMN0'], labels['COLON_LUMBER'], labels['COLON_FOOD']],
        'goldPool': int(require(scripts['WE2'], r'PLAYER_STATE_RESOURCE_GOLD,\((\d+)/ZB1\)')[1]),
        'clock': clock, 'icons': icons, 'bar': bar_layout, 'board': board_layout, 'font': original_font(combat, skin[font]),
        'sourceFunctions': {key: hashlib.sha256(body.encode('latin1')).hexdigest() for key, body in scripts.items()},
    }
