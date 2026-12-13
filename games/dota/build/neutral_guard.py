import re

from economy_data import integer
from extract import string_sections


def attach_neutral_guard(combat, data):
    base = string_sections(combat.read(r'Units\MiscGame.txt'))['Misc']
    fields = ('GuardDistance', 'MaxGuardDistance', 'GuardReturnTime', 'CreepCallForHelp')
    fixed = [integer(combat.misc.get(key, base[key]), 1000) for key in fields]
    if fixed != [600000, 600000, 3000, 600000]:
        raise ValueError('Unexpected DotA neutral guard profile')
    values = [fixed[0] // 1000, fixed[1] // 1000, fixed[2], fixed[3] // 1000]
    boss = data['roshan']
    if [boss[key] for key in ['guardDistance', 'maxGuardDistance', 'guardReturnMs']] != values[:3]:
        raise ValueError('Guard profiles differ between Roshan and creeps')
    if boss['acquireRange'] != 150 or re.findall(r'call SetUnitAcquireRange\(([^)]+)\)', combat.jass) != ['N0,150'] * 3:
        raise ValueError('Unexpected neutral acquisition override')
    if 'SetUnitCreepGuard(' in combat.jass or 'RemoveGuardPosition(' in combat.jass:
        raise ValueError('Native guard status is overridden by map triggers')
    camps = data['neutralCamps']
    radii = {key: int(combat.tables['UnitWeapons'][key]['acquire']) for key in camps['units']}
    if len(radii) != 36 or set(radii.values()) != {300}:
        raise ValueError('Unexpected original camp acquisition ranges')
    for key, radius in radii.items():
        camps['units'][key]['acquireRange'] = radius
    camps['guard'] = dict(zip(('guardDistance', 'maxGuardDistance', 'guardReturnMs', 'helpRadius'), values))
