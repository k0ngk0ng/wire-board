import hashlib
import struct


def build_bounty_table(combat):
    engine = (combat.store.root / '.local/dota/source/Game.dll').read_bytes()
    if hashlib.sha256(engine).hexdigest() != '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c':
        raise ValueError('Unknown Warcraft III 1.26.0.6401 bounty generator')
    pe = struct.unpack_from('<I', engine, 60)[0]
    base = struct.unpack_from('<I', engine, pe + 52)[0]
    first = pe + 24 + struct.unpack_from('<H', engine, pe + 20)[0]
    sections = struct.unpack_from('<H', engine, pe + 6)[0]
    references = {struct.unpack_from('<I', engine, site)[0] for site in (0x113de, 0x113f1, 0x11407, 0x1141c)}
    if len(references) != 1:
        raise ValueError('Inconsistent original random table references')
    address = references.pop() - base
    for index in range(sections):
        start, size, offset = struct.unpack_from('<III', engine, first + 40 * index + 12)
        if start <= address and address + 256 <= start + size:
            pos = offset + address - start
            table = engine[pos:pos + 256]
            if len(set(table)) == 256 and hashlib.sha256(table).hexdigest() == 'ab809fa11d38d2f59a23157edec2c1cea21e74e2ae53b2f1fc0b76c9aaba129f':
                return list(table)
    raise ValueError('Missing or invalid original random table')
