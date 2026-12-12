import bz2
import ctypes
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import struct
import subprocess
import sys
import zlib

MASK = 0xffffffff


def crypt_table():
    result = [0] * 1280
    state = 0x100001
    for column in range(256):
        for index in range(column, 1280, 256):
            state = (state * 125 + 3) % 0x2aaaab
            high = state & 0xffff
            state = (state * 125 + 3) % 0x2aaaab
            result[index] = high << 16 | state & 0xffff
    return result


CRYPT = crypt_table()


def normalize(name):
    value = name.replace('/', '\\').lower()
    if not value.isascii() or value.startswith('\\') or ':' in value or any(part in ('', '..', '.') for part in value.split('\\')):
        raise ValueError('Unsafe archive member path: ' + name)
    return value


def name_hash(name, kind):
    first, second = 0x7fed7fed, 0xeeeeeeee
    for value in name.upper().encode('ascii'):
        first = CRYPT[kind * 256 + value] ^ ((first + second) & MASK)
        second = (value + first + 33 * second + 3) & MASK
    return first


def decipher(data, key):
    result = bytearray(data)
    seed = 0xeeeeeeee
    for offset in range(0, len(data) - 3, 4):
        seed = (seed + CRYPT[1024 + (key & 255)]) & MASK
        value = struct.unpack_from('<I', result, offset)[0] ^ ((key + seed) & MASK)
        struct.pack_into('<I', result, offset, value)
        key = (((~key << 21) + 0x11111111) | (key >> 11)) & MASK
        seed = (value + 33 * seed + 3) & MASK
    return bytes(result)


def huffman_table(repeated):
    lengths = [value & 15 for value in repeated for _ in range((value >> 4) + 1)]
    counts = [lengths.count(i) for i in range(14)]
    symbols = [i for length in range(1, 14) for i, size in enumerate(lengths) if size == length]
    return counts, symbols


LITERAL_CODES = huffman_table([
    11, 124, 8, 7, 28, 7, 188, 13, 76, 4, 10, 8,
    12, 10, 12, 10, 8, 23, 8, 9, 7, 6, 7, 8,
    7, 6, 55, 8, 23, 24, 12, 11, 7, 9, 11, 12,
    6, 7, 22, 5, 7, 24, 6, 11, 9, 6, 7, 22,
    7, 11, 38, 7, 9, 8, 25, 11, 8, 11, 9, 12,
    8, 12, 5, 38, 5, 38, 5, 11, 7, 5, 6, 21,
    6, 10, 53, 8, 7, 24, 10, 27, 44, 253, 253, 253,
    252, 252, 252, 13, 12, 45, 12, 45, 12, 61, 12, 45,
    44, 173,
])
LENGTH_CODES = huffman_table([2, 35, 36, 53, 38, 23])
DISTANCE_CODES = huffman_table([2, 20, 53, 230, 247, 151, 248])
LENGTH_BASES = [3, 2, 4, 5, 6, 7, 8, 9, 10, 12, 16, 24, 40, 72, 136, 264]
LENGTH_EXTRAS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8]


def explode(data, size):
    position = 0
    bit_buffer = bit_count = 0

    def bits(count):
        nonlocal position, bit_buffer, bit_count
        while bit_count < count:
            if position >= len(data):
                raise ValueError('Truncated PKWARE stream')
            bit_buffer |= data[position] << bit_count
            bit_count += 8
            position += 1
        value = bit_buffer & ((1 << count) - 1)
        bit_buffer >>= count
        bit_count -= count
        return value

    def symbol(table):
        counts, symbols = table
        code = first = index = 0
        for length in range(1, 14):
            code |= bits(1) ^ 1
            count = counts[length]
            if code < first + count:
                return symbols[index + code - first]
            index += count
            first = (first + count) << 1
            code <<= 1
        raise ValueError('Invalid PKWARE Huffman code')

    coded, dictionary = bits(8), bits(8)
    if coded > 1 or dictionary not in (4, 5, 6):
        raise ValueError('Unsupported PKWARE header')
    result = bytearray()
    while True:
        if bits(1):
            code = symbol(LENGTH_CODES)
            length = LENGTH_BASES[code] + bits(LENGTH_EXTRAS[code])
            if length == 519:
                break
            count = 2 if length == 2 else dictionary
            distance = (symbol(DISTANCE_CODES) << count) + bits(count) + 1
            if distance > len(result) or len(result) + length > size:
                raise ValueError('Invalid PKWARE back-reference')
            for _ in range(length):
                result.append(result[-distance])
        else:
            result.append(symbol(LITERAL_CODES) if coded else bits(8))
            if len(result) > size:
                raise ValueError('PKWARE output exceeds expected size')
    if len(result) != size:
        raise ValueError('PKWARE output length mismatch')
    return bytes(result)


AUDIO_DECODERS = {0x40: 'dota_decode_adpcm', 0x41: 'dota_decode', 0x81: 'dota_decode_stereo'}


@lru_cache(maxsize=len(AUDIO_DECODERS))
def audio_decoder(mode=0x41):
    root = Path(__file__).resolve().parents[3]
    directory = root / '.local/dota/tools/audio-codec'
    record_path = directory / 'build.json'
    if not record_path.is_file():
        raise ValueError('MPQ audio helper missing; run games/dota/build/prepare_codec.py')
    record = json.loads(record_path.read_bytes())
    suffix = '.dylib' if sys.platform == 'darwin' else '.so'
    library = directory / ('libdota_audio' + suffix)
    if record.get('sourceSha256') != 'aa5c353b752d9e940705787a71f141c8268f7c0a74b38982e09af1377965b5fc' or record.get('file') != library.name or hashlib.sha256(library.read_bytes()).hexdigest() != record.get('sha256'):
        raise ValueError('MPQ audio helper digest mismatch')
    if mode not in AUDIO_DECODERS or mode not in record.get('masks', []):
        raise ValueError('MPQ audio helper lacks compression mask; run games/dota/build/prepare_codec.py')
    decoder = getattr(ctypes.CDLL(str(library)), AUDIO_DECODERS[mode])
    decoder.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p, ctypes.c_int]
    decoder.restype = ctypes.c_int
    return decoder


def decompress(data, size):
    if not data:
        raise ValueError('Empty MPQ compressed sector')
    if len(data) == size:
        return data
    mode = data[0]
    payload = data[1:]
    if mode == 2:
        payload = zlib.decompress(payload)
    elif mode == 16:
        payload = bz2.decompress(payload)
    elif mode == 8:
        payload = explode(payload, size)
    elif mode in AUDIO_DECODERS:
        if size <= 0 or size > 1048576:
            raise ValueError('MPQ audio sector size exceeds limit')
        output = ctypes.create_string_buffer(size)
        expanded = audio_decoder(mode)(payload, len(payload), output, size)
        payload = output.raw[:expanded] if expanded > 0 else b''
    else:
        raise ValueError('Unsupported MPQ compression mask ' + hex(mode))
    if len(payload) != size:
        raise ValueError('Unexpected MPQ expanded sector size')
    return payload


class Archive:
    def __init__(self, path, root=None):
        self.path = Path(path).resolve(strict=True)
        self.root = Path(root or Path(__file__).resolve().parents[3])
        self.cache = self.root / '.local/dota/cache/mpq'
        self.cache.mkdir(parents=True, exist_ok=True)
        with self.path.open('rb') as source:
            self.sha256 = hashlib.file_digest(source, 'sha256').hexdigest()
        self.evidence = {}
        data = self.read_range(0, min(4096, self.path.stat().st_size))
        offsets = [i for i in range(0, len(data) - 31, 512) if data[i:i + 4] == b'MPQ\x1a']
        if len(offsets) != 1:
            raise ValueError('Expected one MPQ header in first 4096 bytes')
        self.base = offsets[0]
        magic, header_size, archive_bytes, version, shift, hash_pos, block_pos, hashes, blocks = struct.unpack_from('<4sIIHHIIII', data, self.base)
        if magic != b'MPQ\x1a' or header_size != 32 or version != 0 or self.base + archive_bytes > self.path.stat().st_size or hashes > 131072 or blocks > 131072:
            raise ValueError('Unsupported MPQ header')
        self.sector_size = 512 << shift
        hash_data = decipher(self.read_range(self.base + hash_pos, hashes * 16), name_hash('(hash table)', 3))
        block_data = decipher(self.read_range(self.base + block_pos, blocks * 16), name_hash('(block table)', 3))
        self.blocks = list(struct.iter_unpack('<IIII', block_data))
        self.lookup = {}
        for first, second, locale, platform, index in struct.iter_unpack('<IIHHI', hash_data):
            if index < blocks and platform == 0:
                pair = first, second
                if pair not in self.lookup or locale == 0:
                    self.lookup[pair] = index

    def read_range(self, offset, length):
        if offset < 0 or length < 0 or offset + length > self.path.stat().st_size:
            raise ValueError('MPQ read exceeds file boundaries')
        prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
        cached = self.cache / (prefix + '.bin')
        record_path = self.cache / (prefix + '.json')
        if cached.is_file() and record_path.is_file():
            data = cached.read_bytes()
            record = json.loads(record_path.read_bytes())
            if len(data) == length and hashlib.sha256(data).hexdigest() == record['sha256']:
                self.evidence[prefix] = record['evidence_id']
                return data
        command = f'p8 {length} @ 0x{offset:x}'
        raw = subprocess.check_output(['rea', 'execute-rizin-command', str(self.path), command, '--format', 'json'])
        record = json.loads(raw)
        result = record['normalized_result']
        if result['completion_status'] != 'complete' or result['exit_code'] != 0 or result['output_truncated'] or result['artifact_changed'] or result['artifact_sha256_after'] != self.sha256:
            raise ValueError('REA could not authenticate a complete MPQ range')
        data = bytes.fromhex(result['stdout'])
        if len(data) != length:
            raise ValueError('REA byte range length mismatch')
        digest = hashlib.sha256(data).hexdigest()
        cached.write_bytes(data)
        record_path.write_text(json.dumps({'evidence_id': record['evidence_id'], 'sha256': digest}) + '\n')
        self.evidence[prefix] = record['evidence_id']
        return data

    def contains(self, name):
        value = normalize(name)
        return (name_hash(value, 1), name_hash(value, 2)) in self.lookup

    def read(self, name):
        value = normalize(name)
        index = self.lookup.get((name_hash(value, 1), name_hash(value, 2)))
        if index is None:
            raise KeyError(value)
        position, stored_size, size, flags = self.blocks[index]
        if not flags & 0x80000000 or flags & 0x02000000 or flags & 0x100:
            raise ValueError('Unsupported MPQ flags ' + hex(flags))
        data = self.read_range(self.base + position, stored_size)
        key = name_hash(value.rsplit('\\', 1)[-1], 3)
        if flags & 0x20000:
            key = ((key + position) ^ size) & MASK
        encrypted = flags & 0x10000
        if flags & 0x1000000:
            block = decipher(data, key) if encrypted else data
            plain = decompress(block, size) if flags & 0x200 else block
        else:
            count = (size + self.sector_size - 1) // self.sector_size
            if flags & 0x200:
                table_size = (count + 1 + bool(flags & 0x4000000)) * 4
                offsets = decipher(data[:table_size], (key - 1) & MASK) if encrypted else data[:table_size]
                bounds = struct.unpack('<' + str(table_size // 4) + 'I', offsets)
                if bounds[0] != table_size or any(a > b for a, b in zip(bounds, bounds[1:])) or bounds[-1] != len(data):
                    raise ValueError('Invalid MPQ sector table')
            else:
                bounds = [i * self.sector_size for i in range(count)] + [size]
            chunks = []
            for number in range(count):
                chunk = data[bounds[number]:bounds[number + 1]]
                if encrypted:
                    chunk = decipher(chunk, (key + number) & MASK)
                expected = min(self.sector_size, size - number * self.sector_size)
                chunks.append(decompress(chunk, expected) if flags & 0x200 else chunk)
            plain = b''.join(chunks)
        if len(plain) != size:
            raise ValueError('MPQ member length mismatch')
        return plain


class AssetStore:
    def __init__(self, root=None):
        self.root = Path(root or Path(__file__).resolve().parents[3])
        source = self.root / '.local/dota/source'
        supplied = self.root / '.local/dota/provided/DotA v6.83d.w3x'
        classic = supplied if supplied.exists() else self.root / '.local/dota/research/DotA v6.83d.w3x'
        paths = [classic, *(source / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
        self.archives = [Archive(path, self.root) for path in paths if path.is_file()]
        if not self.archives or self.archives[0].sha256 != '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495':
            raise ValueError('Classic DotA map is absent or differs')
        self.sources = {}

    def read(self, name):
        value = normalize(name)
        for archive in self.archives:
            if archive.contains(value):
                data = archive.read(value)
                self.sources[value] = archive.path.name
                return data
        raise KeyError(value)

    def contains(self, name):
        return any(archive.contains(name) for archive in self.archives)
