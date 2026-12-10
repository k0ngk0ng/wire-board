import contextlib
import hashlib
import io
import json
import re
import runpy
import struct
import sys
from decimal import Decimal
from pathlib import Path


def slk(data):
    rows = {}
    row = column = 0
    for line in data.splitlines():
        cell = re.fullmatch(r'C(?:;X(\d+))?(?:;Y(\d+))?;K(.*)', line)
        if cell:
            x, y, value = cell.groups()
            column = int(x) if x else column
            row = int(y) if y else row
            rows.setdefault(row, {})[column] = value.strip('"')
    header = rows.pop(1)
    return {values[1]: {header[x]: value for x, value in values.items()} for values in rows.values() if 1 in values}


def sections(data):
    result = {}
    for group in re.split(r'(?m)^\[', data)[1:]:
        name, body = group.split(']', 1)
        result[name] = {}
        for line in body.splitlines():
            if '=' in line:
                key, value = line.split('=', 1)
                result[name][key] = value.strip('"')
    return result


def number(pattern, data):
    values = set(re.findall(pattern, data))
    if len(values) != 1:
        raise ValueError(f"Expected one distinct match for {pattern}, found {values}")
    return values.pop()


def ms(value):
    return int(Decimal(value) * 1000)


def rawcode(name):
    return int.from_bytes(name.encode("ascii"), "big")


def verify_ability_overrides(data, ids):
    position = 0

    def take(size):
        nonlocal position
        value = data[position:position + size]
        position += size
        return value

    def integer():
        return struct.unpack("<I", take(4))[0]

    if integer() != 2:
        raise ValueError("Unexpected ability object format")
    for _ in range(2):
        for _ in range(integer()):
            original, custom = take(4), take(4)
            if original in ids or custom in ids:
                raise ValueError("Selected ability has additional object overrides")
            for _ in range(integer()):
                take(4)
                value_type = integer()
                take(8)
                if value_type in (0, 1, 2):
                    take(4)
                elif value_type == 3:
                    take(data.index(0, position) - position + 1)
                else:
                    raise ValueError("Unsupported ability field type")
                take(4)
    if position != len(data):
        raise ValueError("Unexpected trailing ability data")


if len(sys.argv) != 2:
    raise SystemExit("Pass the classic DotA v6.83d.w3x sample path")
with contextlib.redirect_stdout(io.StringIO()):
    probe = runpy.run_path(str(Path(__file__).with_name("probe_map.py")))

source_members = {}


def read(name):
    data = probe["contents"].get(name)
    if data is None:
        data = probe["member"](name)
    source_members[name] = {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}
    return data


def text_member(name):
    return "\n".join(read(name).decode("latin1").splitlines())


def units(name):
    return slk(text_member("Units\\" + name + ".slk"))


jass = text_member(r"scripts\war3map.j")
balance = units("UnitBalance")
weapons = units("UnitWeapons")
hero_spells = units("UnitAbilities")
ability = units("AbilityData")
items = units("ItemData")
misc = sections(text_member("war3mapMisc.txt"))["Misc"]
strings = {}
for race in ["Campaign", "NightElf", "Undead"]:
    strings.update(sections(text_member("Units\\" + race + "UnitStrings.txt")))
ability_names = sections(text_member(r"Units\CampaignAbilityStrings.txt"))
hero_func = sections(text_member(r"Units\CampaignUnitFunc.txt"))
spell_func = sections(text_member(r"Units\CampaignAbilityFunc.txt"))
item_names = sections(text_member(r"Units\ItemStrings.txt"))
verify_ability_overrides(read("war3map.w3a"), {b"A04P", b"A190", b"AIms"})


def hero(index, spell):
    ident = int(number(fr'(?m)^set DC0\[{index}\]=(\d+)$', jass)).to_bytes(4, "big").decode("ascii")
    unit, attack, skill = balance[ident], weapons[ident], ability[spell]
    if spell not in hero_spells[ident]["heroAbilList"].split(","):
        raise ValueError("Hero does not learn the expected spell")
    attributes = {key: int(unit[key]) for key in ("STR", "AGI", "INT")}
    primary = attributes[unit["Primary"]]
    base = int(attack["dmgplus1"]) + primary
    dice, sides = int(attack["dice1"]), int(attack["sides1"])
    return {
        "id": ident, "name": strings[ident]["Name"], "properName": strings[ident]["Propernames"].split(",")[0],
        "primary": unit["Primary"], "attributesLevel1": attributes,
        "attributeGainTenths": {key: int(Decimal(unit[key + "plus"]) * 10) for key in attributes},
        "attackDice": {"base": int(attack["dmgplus1"]), "count": dice, "sides": sides},
        "baseHp": int(unit["HP"]), "hpPerStrength": int(Decimal(misc["StrHitPointBonus"])),
        "baseManaField": unit.get("manaN"), "manaPerIntelligence": int(Decimal(misc["IntManaBonus"])),
        "hpLevel1Derived": int(unit["HP"]) + attributes["STR"] * int(Decimal(misc["StrHitPointBonus"])),
        "range": int(attack["rangeN1"]), "moveSpeed": int(unit["spd"]),
        "baseAttackTimeMs": ms(attack["cool1"]), "baseAttackPointMs": ms(attack["dmgpt1"]),
        "baseBackswingMs": ms(attack["backSw1"]), "castPointMs": ms(attack["castpt"]),
        "castBackswingMs": ms(attack["castbsw"]),
        "level1RawAttackRange": [base + dice, base + dice * sides],
        "attackProjectileSpeed": int(hero_func[ident].get("Missilespeed", "0")),
        "sight": {"day": int(unit["sight"]), "night": int(unit["nsight"])},
        "spell": {"id": spell, "name": ability_names[spell]["Name"], "minHeroLevel": int(skill["reqLevel"]),
                  "manaRank1": int(skill["Cost1"]), "rangeRank1": int(skill["Rng1"]), "cooldownMsRank1": ms(skill["Cool1"])},
    }


def mid_structure(handle, team, role):
    owner = "BO" if team == "sentinel" else "CO"
    ident, xvar, yvar = number(fr'set {handle}=CreateUnit\({owner}\[0\],(\d+),(\w+),(\w+),', jass)
    original = number(fr'set {xvar}=GetUnitX\((\w+)\)', jass)
    if original != number(fr'set {yvar}=GetUnitY\((\w+)\)', jass):
        raise ValueError("Mismatched position sources")
    x, y = number(fr'set {original}=CreateUnit\(p,\d+,(-?[\d.]+),(-?[\d.]+),', jass)
    code = int(ident).to_bytes(4, "big").decode("ascii")
    return {"team": team, "role": role, "id": code, "name": strings[code]["Name"],
            "xy": [int(Decimal(x)), int(Decimal(y))], "hp": int(balance[code]["HP"])}


def creep(code, team, kind, spawn):
    owner = "BO" if team == "sentinel" else "CO"
    count_var = number(fr'call CreateNUnitsAtLoc\((\w+),{rawcode(code)},{owner}\[0\],{spawn},bj_UNIT_FACING\)', jass)
    region = number(fr'set {spawn}=GetRectCenter\((\w+)\)', jass)
    rect = [Decimal(n) for n in number(fr'set {region}=Rect\(([^)]+)\)', jass).split(",")]
    unit, attack = balance[code], weapons[code]
    plus, dice, sides = (int(unit[key]) for key in ("bountyplus", "bountydice", "bountysides"))
    return {"team": team, "role": kind, "id": code, "name": strings[code]["Name"], "hp": int(unit["HP"]),
            "moveSpeed": int(unit["spd"]), "range": int(attack["rangeN1"]), "attackPointMs": ms(attack["dmgpt1"]),
            "bountyRange": [plus + dice, plus + dice * sides], "initialCount": int(number(fr'set {count_var}=(\d+)\b', jass)),
            "middleSpawn": [int((rect[0] + rect[2]) / 2), int((rect[1] + rect[3]) / 2)]}


sven = hero(6, "A190")
sniper = hero(26, "A04P")
bolt_check = number(r'function SQ3 takes ([\s\S]*?)endfunction', jass)
bolt_impact = number(r'function SP3 takes ([\s\S]*?)endfunction', jass)
bolt_motion = number(r'function SU3 takes ([\s\S]*?)endfunction', jass)
factor, extra = number(r'E2I\*(\d+)\+(\d+)', bolt_impact)
sven["spell"].update({
    "objectRadius": int(ability["A190"]["Area1"]),
    "scriptRadius": int(number(r'GetUnitY\(P8I\),(\d+),Condition\(function CA1\)', bolt_check)),
    "rawDamageRank1": int(factor) + int(extra),
    "stunMs": ms(number(r'DD1\(EOI,GetEnumUnit\(\),(\d+)\)', bolt_impact)),
    "projectileSpeed": int(number(r'local real IH1=(\d+)\*0\.035', bolt_motion)),
})
aim_start = number(r'function S13 takes ([\s\S]*?)endfunction', jass)
aim_end = number(r'function SI3 takes ([\s\S]*?)endfunction', jass)
if "UnitShareVision(P8I,p,true)" not in aim_start or "UnitShareVision(P8I,p,false)" not in aim_end:
    raise ValueError("Assassinate target vision lifecycle changed")
sniper["spell"].update({
    "targetVisionTimeoutMs": ms(number(r'TriggerRegisterTimerEvent\(t,(\d+),false\)', aim_start)),
    "targetVisionEndEvent": number(r'TriggerRegisterUnitEvent\(t,SFI,(EVENT_[A-Z_]+)\)', aim_start),
    "castFieldMs": ms(ability["A04P"]["Cast1"]), "rawDamageRank1": int(ability["A04P"]["DataA1"]),
    "projectileSpeed": int(spell_func["A04P"]["Missilespeed"]),
})
shop = "h011"
inventory_raw, price = number(fr'set FR0\[GO0\]=(\d+)\nset FP0\[GO0\]={rawcode(shop)}\n[^\n]+\n[^\n]+\n[^\n]+\nset FU0\[GO0\]=(\d+)', jass)
inventory = int(inventory_raw).to_bytes(4, "big").decode("ascii")
item = items[inventory]
if not int(price) == int(balance[shop]["goldcost"]) == int(item["goldcost"]):
    raise ValueError("Shop and inventory prices disagree")
terrain = read("war3map.w3e")
pathing = read("war3map.wpm")
offset = 13
for _ in range(2):
    count = struct.unpack_from("<I", terrain, offset)[0]
    offset += 4 + count * 4
width, height, origin_x, origin_y = struct.unpack_from("<IIff", terrain, offset)
path_width, path_height = struct.unpack_from("<II", pathing, 8)
mid_river = []
for x, y in [(-256, -896), (256, -384)]:
    dx, dy = x - int(origin_x), y - int(origin_y)
    cell = offset + 16 + 7 * (dy // 128 * width + dx // 128)
    mask = pathing[16 + dy // 32 * path_width + dx // 32]
    mid_river.append({"xy": [x, y], "cliffLayer": terrain[cell + 6] & 15, "pathingMask": mask})

result = {
    "midRiverSamples": mid_river,
    "source": {"mapSha256": probe["digest"], "members": source_members, "evidence": "Static shipped map values and JASS cross-references"},
    "heroes": {"sven": sven, "sniper": sniper},
    "item": {"id": inventory, "shopUnitId": shop, "name": item_names[inventory]["Name"], "cost": int(price),
             "moveSpeedBonus": int(ability[item["abilList"]]["DataA1"]), "speedBonusesStack": bool(int(misc["MoveSpeedBonusesStack"]))},
    "creeps": [creep("esen","sentinel","melee","O1"), creep("edry","sentinel","ranged","C1"),
               creep("ugho","scourge","melee","TI"), creep("unec","scourge","ranged","QI")],
    "structures": [mid_structure("I60","sentinel","ancient"), mid_structure("I80","sentinel","midTower1"),
                   mid_structure("C00","scourge","midTower1"), mid_structure("BQ0","scourge","ancient")],
    "wavePeriodMs": ms(number(r'TriggerRegisterTimerEventPeriodic\(ZG,([\d.]+)\)', jass)),
    "agilityAttackSpeedBasisPoints": int(Decimal(misc["AgiAttackSpeedBonus"]) * 10000),
}
print(json.dumps(result, indent=2))
