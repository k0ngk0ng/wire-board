import argparse
import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
NATIVE = ROOT / ".local/dota/validation/native"
SOURCE = ROOT / ".local/dota/research/DotA v6.83d.w3x"
EXPECTED = "326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495"
MEMBER = "0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347"


def check_build():
    record = json.loads((NATIVE / "build.json").read_text())
    assert hashlib.sha256(SOURCE.read_bytes()).hexdigest() == record["source"] == EXPECTED
    assert hashlib.sha256((NATIVE / "DotALaneProbe.w3x").read_bytes()).hexdigest() == record["instrumented"]
    assert record["original_script"] == MEMBER
    assert record["unchanged_members"] == 1297
    assert record["archive_blocks"] == 1298
    assert record["verified_script"] == record["inserted_script"]
    assert record["restored_original_script"] == MEMBER


def read_trace(path):
    data = path.read_bytes().replace(b"\0", b"").decode("latin1")
    records = []
    for text in re.findall(r'WBTRACE\|[^"\r\n]*', data):
        parts = text.split("|")
        records.append({"tick": int(parts[1]), "event": parts[2], "values": parts[3:]})
    return records


def check_trace(path):
    records = read_trace(path)
    by_name = {}
    for record in records:
        by_name.setdefault(record["event"], []).append(record)
    events = set(by_name)
    assert {"boot", "setup", "finish"} <= events, "Incomplete native game trace"
    def integers(event):
        return [[int(value) for value in entry["values"]] for entry in by_name.get(event, [])]
    def contains(event, values):
        return any(row[:len(values)] == values for row in integers(event))
    def event_between(name, first, last, values):
        return any(first <= entry["tick"] < last and list(map(int, entry["values"]))[:len(values)] == values for entry in by_name.get(name, []))
    attack = contains("attack_order", [1]) and contains("death", [1, 3])
    deny = contains("deny_order", [1]) and contains("death", [1, 4])
    ability = int.from_bytes(b"A04P", "big")
    canceled = contains("interrupt_cast", [1]) and contains("stop_order", [1]) and event_between("spell_channel", 70, 105, [2, ability]) and event_between("spell_endcast", 70, 105, [2, ability]) and not event_between("spell_effect", 70, 105, [2, ability])
    completed = contains("complete_cast", [1]) and event_between("spell_effect", 105, 200, [2, ability]) and event_between("damage", 105, 200, [2, 1])
    before = integers("shop_before")
    after = integers("shop_after")
    bought = bool(before and after and contains("purchase_order", [1]) and before[0][0] - after[0][0] == 450 and before[0][1] == 0 and after[0][1] == 1)
    return {"source": str(path.name), "records": len(records), "observed": {"melee_last_hit": attack, "allied_deny": deny, "assassinate_interrupted": canceled, "assassinate_landed": completed, "boots_transaction": bought}, "events": records}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--trace", type=Path)
    args = parser.parse_args()
    check_build()
    if args.trace:
        report = check_trace(args.trace)
        print(json.dumps(report, indent=2))
        raise SystemExit(0 if all(report["observed"].values()) else 1)
    print("native fixture structure verified")
