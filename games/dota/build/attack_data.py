from decimal import Decimal
import re

from extract import string_sections


def scaled(value, scale):
    return int(Decimal(str(value)) * scale)


def critical_text(ui, misc_ui):
    fields = next(row for row in ui.values() if 'CriticalStrikeTextColor' in row)
    height = next(row['CriticalStrikeTextHeight'] for row in misc_ui.values() if 'CriticalStrikeTextHeight' in row)
    alpha, red, green, blue = map(int, fields['CriticalStrikeTextColor'].split(','))
    x, y, offset = fields['CriticalStrikeTextVelocity'].split(',')
    return {'textFormat': '%d!', 'colorRgba': [red, green, blue, alpha], 'height': int(offset),
            'velocityMillionths': [scaled(x, 1000000), scaled(y, 1000000)], 'fontSizeMillionths': scaled(height, 1000000),
            'lifetimeMs': scaled(fields['CriticalStrikeTextLifetime'], 1000), 'fadeMs': scaled(fields['CriticalStrikeTextFadeStart'], 1000),
            'visibility': 'source-visible-to-local-or-observer'}


def build_attack_rules(combat):
    native = string_sections(combat.read(r'Units\MiscData.txt'))['Misc']
    effective = {**native, **combat.misc}
    ui = string_sections(combat.read(r'UI\MiscData.txt'))
    text = next(row for row in ui.values() if 'MissTextColor' in row)
    misc_ui = string_sections(combat.read(r'UI\MiscUI.txt').removeprefix(b'\xef\xbb\xbf'))
    height = next(row['MissTextHeight'] for row in misc_ui.values() if 'MissTextHeight' in row)
    strings_path = r'UI\FrameDef\GlobalStrings.fdf'
    raw = combat.read(strings_path)
    try:
        strings = raw.decode('utf-8')
    except UnicodeDecodeError:
        strings = raw.decode('latin1')
    label = re.search(r'(?m)^\s*MISS\s+"([^"\r\n]+)"', strings)
    if label is None:
        raise ValueError('Missing native miss label')
    velocity = text['MissTextVelocity'].split(',')
    return {'schema': 1, 'rollScale': 10000, 'highGroundMissBasisPoints': scaled(effective['ChanceToMiss'], 10000), 'rangedWeaponTypes': ['missile', 'msplash', 'mbounce', 'mline', 'aline', 'artillery', 'instant'], 'groundedUnitsOnly': True, 'rollAt': 'projectile-release', 'heightSource': 'war3map.w3e:cliff-layer', 'criticalText': critical_text(ui, misc_ui), 'text': {'label': label[1], 'source': strings_path, 'color': list(map(int, text['MissTextColor'].split(','))), 'heightThousandths': scaled(height, 1000), 'velocityThousandths': [scaled(velocity[0], 1000), scaled(velocity[1], 1000)], 'heightOffset': int(velocity[2]), 'lifetimeMs': scaled(text['MissTextLifetime'], 1000), 'fadeStartMs': scaled(text['MissTextFadeStart'], 1000)}, 'nativeFields': {'ChanceToMiss': effective['ChanceToMiss'], 'MissDamageReduction': effective['MissDamageReduction']}, 'source': [r'Units\MiscData.txt', 'war3mapMisc.txt', r'UI\MiscData.txt', r'UI\MiscUI.txt', strings_path], 'nativeFlightCalibrationObserved': False}
