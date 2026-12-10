import json
import math
import sys
from pathlib import Path

from verify_native import read_trace


def measure(path):
    events = read_trace(path)
    def rows(event):
        return [(row["tick"], *map(int, row["values"])) for row in events if row["event"] == event]
    def one(event):
        found = rows(event)
        if len(found) != 1:
            raise ValueError(f"Expected one {event}")
        return found[0]
    def last_hit(role):
        before = [entry for entry in rows("creep_pre_hit") if entry[2] == role][-1]
        death = [entry for entry in rows("death") if entry[1:3] == (1, role)][0]
        after = one("enemy_gold_after" if role == 3 else "ally_gold_after")
        return {"damage_tick": before[0], "death_tick": death[0], "gold_before_damage": before[3], "gold_at_death": death[3], "gold_after": after[1], "gold_difference_at_death": death[3] - before[3]}
    def cast(first, last):
        sampled = [row for row in rows("cast_timing") if first <= row[0] < last]
        channel = next((row for row in sampled if row[1] == 1), None)
        effect = next((row for row in sampled if row[1] == 2), None)
        end = next((row for row in sampled if row[1] == 3), None)
        if not channel or not end:
            raise ValueError(f"Missing cast channel/endcast in {first}..{last}")
        hits = [row for row in rows("hit_timing") if first <= row[0] < last and row[1] == 2 and row[2] == 1 and row[3] > 0]
        hit = next((entry for entry in hits if effect and entry[4] >= effect[2] and entry[0] <= end[0]), None)
        return {"channel_ms": channel[2], "effect_ms": effect[2] if effect else None, "endcast_ms": end[2], "damage_ms": hit[4] if hit else None, "damage_hp_x100": hit[3] if hit else None, "channel_positions": list(channel[3:7]), "distance_at_channel": math.isqrt((channel[3] - channel[5]) ** 2 + (channel[4] - channel[6]) ** 2), "effect_positions": list(effect[3:7]) if effect else None, "damage_positions": list(hit[5:9]) if hit else None, "mana_x100_at_channel": channel[7], "mana_x100_at_effect": effect[7] if effect else None, "mana_x100_at_endcast": end[7]}
    buy = one("shop_after")
    before = one("shop_before")
    alive = one("shop_conditions")
    move_before = one("move_before")
    move_after = one("move_after")
    positions_a = one("cliff_a_positions")
    positions_b = one("cliff_b_positions")
    a = one("cliff_a_visible")
    b = one("cliff_b_visible")
    assert one("finish")
    result = {"tick_ms_nominal": 100, "classic_sha256": "326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495", "last_hit": last_hit(3), "deny": last_hit(4), "interrupted": cast(70, 105), "cast_near": cast(105, 165), "cast_far": cast(350, 420), "move_xy": [list(move_before[1:]), list(move_after[1:])], "boots": {"sven_hp_x100": alive[1], "buyer_slot": alive[2], "inventory_capacity": alive[3], "shop_distance": alive[4], "gold_before": before[1], "gold_after": buy[1], "in_inventory_before": before[2], "in_inventory_after": buy[2]}, "cliff": {"positions_a": list(positions_a[1:]), "positions_b": list(positions_b[1:]), "visible_a": list(a[1:]), "visible_b": list(b[1:]), "alive_a": list(one("cliff_a_alive")[1:]), "alive_b": list(one("cliff_b_alive")[1:])}}
    return result


if __name__ == "__main__":
    result = measure(Path(sys.argv[1]))
    print(json.dumps(result, indent=2))
    assert result["interrupted"]["effect_ms"] is None
    assert result["boots"]["sven_hp_x100"] > 40 and result["boots"]["buyer_slot"] == 1 and result["boots"]["inventory_capacity"] > 1
    assert result["boots"]["in_inventory_after"] == 1 and result["boots"]["gold_before"]-result["boots"]["gold_after"] == 450
    for name in ("cast_near","cast_far"):
        assert result[name]["effect_ms"] is not None and result[name]["damage_ms"] is not None
        assert result[name]["distance_at_channel"] > 550
    assert result["cast_far"]["distance_at_channel"] - result["cast_near"]["distance_at_channel"] > 250
    assert all(hp > 40 for key in ("alive_a","alive_b") for hp in result["cliff"][key])
