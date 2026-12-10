import contextlib
import hashlib
import io
import json
import runpy
import struct
import sys
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
SOURCE = ROOT / ".local/dota/research/DotA v6.83d.w3x"
OUT = ROOT / ".local/dota/validation/native"
TARGET = OUT / "DotALaneProbe.w3x"
GLOBALS = """timer WBClock=null
unit WBSven=null
unit WBSniper=null
unit WBEnemy=null
unit WBAlly=null
unit WBShop=null
integer WBTicks=0
integer WBCount=0
string array WBEvents"""


def sha(data):
    return hashlib.sha256(data).hexdigest()


def instrument(source):
    main = b"function main takes nothing returns nothing"
    marker = b"call SetCameraBounds("
    globals_end = b"endglobals"
    linebreak = b"\r\n" if b"\r\n" in source else b"\n" if b"\n" in source else b"\r"
    if source.count(main) != 1 or source.count(globals_end) != 1 or b"WBInstall" in source:
        raise ValueError("Unexpected original JASS layout")
    globals_text = linebreak.join(GLOBALS.encode().splitlines()) + linebreak
    functions = linebreak.join((HERE / "observer.j").read_bytes().splitlines()) + linebreak
    boot = b"call WBInstall()" + linebreak
    begin = source.index(main)
    first_call = source.index(marker, begin)
    declaration = source.index(globals_end)
    if not declaration < begin < first_call:
        raise ValueError("Invalid observer insertion locations")
    offsets = [(declaration, globals_text), (begin, functions), (first_call, boot)]
    result = source
    for where, add in reversed(offsets):
        result = result[:where] + add + result[where:]
    restored = result
    for where, add in offsets:
        if restored[where:where + len(add)] != add:
            raise ValueError("Observer layout mismatch")
        restored = restored[:where] + restored[where + len(add):]
    if restored != source:
        raise ValueError("Original JASS was changed")
    return result, sha(restored)


def encrypt(data, key, table):
    result = bytearray(data)
    mask = 0xffffffff
    seed = 0xeeeeeeee
    for offset in range(0, len(data) - 3, 4):
        seed = (seed + table[1024 + (key & 255)]) & mask
        clear = struct.unpack_from("<I", data, offset)[0]
        struct.pack_into("<I", result, offset, clear ^ ((key + seed) & mask))
        key = (((~key << 21) + 0x11111111) | (key >> 11)) & mask
        seed = (clear + 33 * seed + 3) & mask
    return bytes(result)


def build():
    OUT.mkdir(parents=True, exist_ok=True)
    sys.argv = [str(HERE.parent / "probe_map.py"), str(SOURCE)]
    with contextlib.redirect_stdout(io.StringIO()):
        image = runpy.run_path(sys.argv[0])
    key_for = image["name_hash"]
    table = image["table"]
    original = image["contents"][r"scripts\war3map.j"]
    script, restored_digest = instrument(original)
    block_no = image["slot_for"](r"scripts\war3map.j")
    blocks = image["blocks"]
    archive_offset = image["base"]
    old_pos, old_size, _, flags = blocks[block_no]
    if flags != 0x80010200 or len(script) > 512 << image["shift"]:
        raise ValueError("Unexpected archive layout for JASS")
    data = b"\x02" + zlib.compress(script, 9)
    key = key_for("war3map.j", 3)
    sizes = struct.pack("<II", 8, len(data) + 8)
    packed = encrypt(sizes, (key - 1) & 0xffffffff, table) + encrypt(data, key, table)
    original_map = SOURCE.read_bytes()
    new_map = bytearray(original_map[:archive_offset + old_pos] + packed + original_map[archive_offset + old_pos + old_size:])
    delta = len(packed) - old_size
    hash_pos = image["hash_pos"]
    block_pos = image["block_pos"]
    if not old_pos + old_size <= hash_pos < block_pos:
        raise ValueError("Unrecognized archive index ordering")
    new_blocks = []
    unchanged = 0
    for index, (pos, stored, raw, attributes) in enumerate(blocks):
        if index == block_no:
            new_blocks.append((pos, len(packed), len(script), attributes))
            continue
        if pos + stored <= old_pos:
            new_pos = pos
        elif pos >= old_pos + old_size and attributes & 0x00020000 == 0:
            new_pos = pos + delta
        else:
            raise ValueError(f"Unsupported overlapping or offset-keyed member {index}")
        old_data = original_map[archive_offset + pos:archive_offset + pos + stored]
        new_data = new_map[archive_offset + new_pos:archive_offset + new_pos + stored]
        if len(old_data) != stored or new_data != old_data:
            raise ValueError(f"Archive data changed for member {index}")
        unchanged += 1
        new_blocks.append((new_pos, stored, raw, attributes))
    raw_blocks = b"".join(struct.pack("<IIII", *entry) for entry in new_blocks)
    encrypted_blocks = encrypt(raw_blocks, key_for("(block table)", 3), table)
    table_start = archive_offset + block_pos + delta
    new_map[table_start:table_start + len(encrypted_blocks)] = encrypted_blocks
    struct.pack_into("<I", new_map, archive_offset + 8, len(new_map) - archive_offset)
    struct.pack_into("<II", new_map, archive_offset + 16, hash_pos + delta, block_pos + delta)
    if len(new_map) >= 8 * 1024 * 1024:
        raise ValueError("Classic map size cap exceeded")
    TARGET.write_bytes(new_map)
    output_digest = sha(new_map)
    read = image["read_range"]
    decrypt = image["decipher"]
    actual_header = read(archive_offset, 32, TARGET, output_digest)
    actual_positions = struct.unpack_from("<II", actual_header, 16)
    if actual_positions != (hash_pos + delta, block_pos + delta):
        raise ValueError("Round-trip archive header failed")
    original_hash = read(archive_offset + hash_pos, image["hash_count"] * 16)
    final_hash = read(archive_offset + actual_positions[0], len(original_hash), TARGET, output_digest)
    if original_hash != final_hash:
        raise ValueError("Hash index changed")
    actual_blocks = decrypt(read(table_start, len(raw_blocks), TARGET, output_digest), key_for("(block table)", 3))
    if actual_blocks != raw_blocks:
        raise ValueError("Round-trip archive index failed")
    pos, stored, raw, _ = struct.unpack_from("<IIII", actual_blocks, 16 * block_no)
    actual = read(archive_offset + pos, stored, TARGET, output_digest)
    start, end = struct.unpack("<II", decrypt(actual[:8], (key - 1) & 0xffffffff))
    if (start, end) != (8, stored):
        raise ValueError("Round-trip sector table failed")
    section = decrypt(actual[start:end], key)
    if section[0] != 2:
        raise ValueError("Invalid script compression")
    check = zlib.decompress(section[1:])
    if len(check) != raw or check != script:
        raise ValueError("Round-trip current script failed")
    record = {"source": sha(original_map), "instrumented": output_digest, "bytes": len(new_map), "archive_blocks": len(blocks), "unchanged_members": unchanged, "original_script": sha(original), "restored_original_script": restored_digest, "inserted_script": sha(script), "verified_script": sha(check), "version": 2, "rea_ranges": image["evidence"].get(TARGET.name, {})}
    (OUT / "build.json").write_text(json.dumps(record, indent=2) + "\n")
    print(json.dumps(record, indent=2))


if __name__ == "__main__":
    build()
