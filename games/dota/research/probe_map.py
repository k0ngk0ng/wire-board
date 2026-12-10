import hashlib
import json
from pathlib import Path
import re
import struct
import subprocess
import sys
import zlib

target = Path(sys.argv[1]).resolve(strict=True)
digest = "326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495"
evidence = {}
mask = 0xffffffff

def read_range(offset, length, artifact=target, expected_digest=digest):
    command = f"p8 {length} @ 0x{offset:x}"
    call = ["rea", "execute-rizin-command", str(artifact), command, "--format", "json"]
    record = json.loads(subprocess.check_output(call))
    result = record["normalized_result"]
    if result["artifact_sha256_after"] != expected_digest or result["artifact_changed"]:
        raise ValueError("Artifact differs from the research sample")
    if result["completion_status"] != "complete" or result["exit_code"] or result["output_truncated"]:
        raise ValueError(f"Incomplete REA byte range at {offset}")
    data = bytes.fromhex(result["stdout"])
    if len(data) != length:
        raise ValueError(f"Expected {length} bytes at {offset}")
    evidence.setdefault(artifact.name, {})[command] = record["evidence_id"]
    return data

def crypt_table():
    table = [0] * 1280
    state = 0x100001
    for column in range(256):
        for index in range(column, 1280, 256):
            state = (state * 125 + 3) % 0x2aaaab
            high = state & 0xffff
            state = (state * 125 + 3) % 0x2aaaab
            table[index] = (high << 16) | (state & 0xffff)
    return table

table = crypt_table()

def name_hash(name, kind):
    first, second = 0x7fed7fed, 0xeeeeeeee
    for value in name.upper().encode("ascii"):
        first = table[kind * 256 + value] ^ ((first + second) & mask)
        second = (value + first + 33 * second + 3) & mask
    return first

def decipher(data, key):
    data = bytearray(data)
    seed = 0xeeeeeeee
    for offset in range(0, len(data) - 3, 4):
        seed = (seed + table[1024 + (key & 255)]) & mask
        value = struct.unpack_from("<I", data, offset)[0] ^ ((key + seed) & mask)
        struct.pack_into("<I", data, offset, value)
        key = ((((~key << 21) + 0x11111111) | (key >> 11)) & mask)
        seed = (value + 33 * seed + 3) & mask
    return data

base = 512
outer = read_range(0, 64)
title_end = outer.index(0, 8)
if outer[:4] != b"HM3W":
    raise ValueError("Missing Warcraft III map header")
header = read_range(base, 32)
magic, header_size, size, version, shift, hash_pos, block_pos, hash_count, block_count = struct.unpack("<4sIIHHIIII", header)
if (magic, header_size, version, size + base) != (b"MPQ\x1a", 32, 0, target.stat().st_size):
    raise ValueError("Unexpected MPQ header")
hashes = list(struct.iter_unpack("<IIHHI", decipher(read_range(base + hash_pos, hash_count * 16), name_hash("(hash table)", 3))))
blocks = list(struct.iter_unpack("<IIII", decipher(read_range(base + block_pos, block_count * 16), name_hash("(block table)", 3))))
lookup = {(first, second): slot for first, second, locale, platform, slot in hashes if locale == 0 and platform == 0 and slot < len(blocks)}

def slot_for(name):
    return lookup.get((name_hash(name, 1), name_hash(name, 2)))

def member(name):
    slot = slot_for(name)
    if slot is None:
        raise ValueError(f"Missing expected member {name}")
    position, packed_size, length, flags = blocks[slot]
    if flags != 0x80010200 or length > (512 << shift):
        raise ValueError(f"Unsupported member layout for this targeted probe: {name}")
    payload = read_range(base + position, packed_size)
    key = name_hash(name.rsplit("\\", 1)[-1], 3)
    bounds = struct.unpack("<II", decipher(payload[:8], (key - 1) & mask))
    if bounds != (8, len(payload)):
        raise ValueError(name)
    section = decipher(payload[8:], key)
    if len(section) == length:
        plain = section
    elif section[0] == 2:
        plain = zlib.decompress(section[1:])
    else:
        raise ValueError(f"Unsupported sector compression for {name}")
    if len(plain) != length:
        raise ValueError(f"Length mismatch in {name}")
    return plain

def terrain_dimensions(data):
    if data[:4] != b"W3E!":
        raise ValueError("Invalid terrain header")
    offset = 13
    for _ in range(2):
        count = struct.unpack_from("<I", data, offset)[0]
        offset += 4 + count * 4
    width, height = struct.unpack_from("<II", data, offset)
    if offset + 16 + width * height * 7 != len(data):
        raise ValueError("Unexpected terrain length")
    return [width, height]

names = [r"scripts\war3map.j", "war3map.w3e", "war3map.wpm", "war3map.w3i", "war3map.w3a", "war3map.doo", r"Units\UnitUI.slk", r"Units\AbilityData.slk", r"Units\ItemData.slk", r"Units\UnitBalance.slk", r"Units\UnitWeapons.slk"]
model_sample = r"units\orc\hellscream\hellscream.mdx"
names.append(model_sample)
contents = {name: member(name) for name in names}
terrain = contents["war3map.w3e"]
pathing = contents["war3map.wpm"]
pwidth, pheight = struct.unpack_from("<II", pathing, 8)
if pathing[:4] != b"MP3W" or len(pathing) != 16 + pwidth * pheight:
    raise ValueError("Invalid pathing payload")
jass = "\n".join(contents[names[0]].decode("latin1").splitlines())
markers = ["CreateUnit", "UnitDamageTarget", "TriggerRegisterPlayerUnitEvent", "TimerStart", "IssuePointOrderById", "GetLocalPlayer", "AddSpecialEffectTarget", "GetUnitAbilityLevel"]
unit_ui = contents[r"Units\UnitUI.slk"].decode("latin1")
model_paths = set()
for line in unit_ui.splitlines():
    match = re.fullmatch(r'C;X3;(?:Y[0-9]+;)?K"([^"]+)"', line)
    if match:
        path = match.group(1).strip().lower().replace("/", "\\")
        if "\\" in path and path.isascii():
            model_paths.add(re.sub(r"\.(mdl|mdx)$", "", path) + ".mdx")
map_models = [name for name in model_paths if slot_for(name) is not None]
model = contents[model_sample]
chunks = {}
cursor = 4
if model[:4] != b"MDLX":
    raise ValueError("Unexpected model format")
while cursor < len(model):
    chunk, length = struct.unpack_from("<4sI", model, cursor)
    cursor += 8
    chunks[chunk] = model[cursor:cursor + length]
    cursor += length
if cursor != len(model) or len(chunks[b"TEXS"]) % 268:
    raise ValueError("Invalid MDX chunks")
textures = []
replaceable = []
for kind, raw, flags in struct.iter_unpack("<I260sI", chunks[b"TEXS"]):
    texture = raw.partition(b"\x00")[0].decode("ascii")
    if texture:
        textures.append(texture)
    elif kind:
        replaceable.append(kind)
examples = [model_sample, r"units\demon\chaoshellscream\chaoshellscream.mdx"]
summary = {
    "sha256": digest,
    "file_bytes": target.stat().st_size,
    "title": outer[8:title_end].decode("ascii"),
    "map_header_slots": struct.unpack_from("<I", outer, title_end + 5)[0],
    "mpq": {"offset": base, "block_slots": block_count, "hash_slots": hash_count, "named_listfile_lookup": slot_for("(listfile)")},
    "members": {name: {"packed": blocks[slot_for(name)][1], "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()} for name, data in contents.items()},
    "terrain": {"vertices": terrain_dimensions(terrain)},
    "pathing": {"cells": [pwidth, pheight]},
    "jass": {"definitions": len(re.findall(r"(?m)^function\s+\w+\s+takes\b", jass)), "tokens": {word: len(re.findall(r"\b" + word + r"\b", jass)) for word in markers}},
    "unit_ui_models": {"path_rows_column": "file", "unique_mdx_paths": len(model_paths), "found_in_map": len(map_models), "samples": {path: {"in_unit_ui": path in model_paths, "in_map": slot_for(path) is not None} for path in examples}},
    "model": {"path": model_sample, "version": struct.unpack("<I", chunks[b"VERS"])[0], "named_textures": textures, "replaceable_texture_ids": replaceable},
    "rea_ranges": evidence,
}
if len(sys.argv) > 2:
    index_sample = Path(sys.argv[2]).resolve(strict=True)
    index_digest = "e68f404fab8935165276a4646ad5a6f50b52ef6204e64e575be288992b4044e4"
    stock_header = read_range(0, 32, index_sample, index_digest)
    _, _, _, _, _, hash_pos, block_pos, nh, nb = struct.unpack("<4sIIHHIIII", stock_header)
    raw_index = read_range(32, (nh + nb) * 16, index_sample, index_digest)
    stock_hashes = struct.iter_unpack("<IIHHI", decipher(raw_index[:nh * 16], name_hash("(hash table)", 3)))
    stock_blocks = list(struct.iter_unpack("<IIII", decipher(raw_index[nh * 16:], name_hash("(block table)", 3))))
    stock_lookup = {(a, b): n for a, b, lang, plat, n in stock_hashes if n < nb and lang == 0 and plat == 0}
    samples = {}
    for name in examples:
        slot = stock_lookup[(name_hash(name, 1), name_hash(name, 2))]
        offset, packed, length, flags = stock_blocks[slot]
        samples[name] = {"offset": offset, "packed": packed, "bytes": length}
    summary["base_archive_index"] = {
        "source_sha256": "87b6265b4ca1ea85786a8786902d4f55bddda3258f34de73419892862356a76c",
        "source_ranges": [[0, 32], [hash_pos, nh * 16], [block_pos, nb * 16]],
        "slice_sha256": index_digest,
        "models": samples,
    }
print(json.dumps(summary, indent=2))
