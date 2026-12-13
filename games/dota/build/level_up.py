import hashlib
import struct

from archive import normalize
from economy_data import integer
from extract import model_dependencies, model_path, slk, string_sections


def require(condition, field):
    if not condition:
        raise ValueError('DotA 6.83d level-up mismatch: ' + field)


def animation(body, sequence, looping):
    require(body[:4] == b'MDLX', 'model header')
    chunks = {}
    offset = 4
    while offset < len(body):
        require(offset + 8 <= len(body), 'chunk header')
        kind, length = struct.unpack_from('<4sI', body, offset)
        end = offset + 8 + length
        require(end <= len(body) and kind not in chunks, 'chunk bounds')
        chunks[kind] = body[offset + 8:end]
        offset = end
    require(len(chunks.get(b'SEQS', b'')) == 132, 'single sequence')
    name, begin, finish, flags = struct.unpack_from('<80sII4xI', chunks[b'SEQS'])
    require(name.partition(b'\0')[0].decode('ascii') == sequence and flags == int(not looping) and finish > begin, sequence)
    return chunks, {'sequence': sequence, 'sequenceIndex': 0, 'beginMs': begin, 'endMs': finish,
                    'durationMs': finish - begin, 'nonLooping': bool(flags)}


def sound_binding(combat, data, model, events, sequence):
    require(len(events) >= 112, 'sound event node')
    size, name = struct.unpack_from('<I80s', events)
    require(size >= 96 and size + 16 == len(events) and name.partition(b'\0')[0] == b'SNDXAHER', 'single SNDXAHER')
    track, count, clock, frame = struct.unpack_from('<4sIiI', events, size)
    require((track, count, clock) == (b'KEVT', 1, -1) and sequence['beginMs'] <= frame < sequence['endMs'], 'sound event track')
    event = name[4:8].decode('ascii')
    key = 'model:' + event
    lookup_path, sounds_path = r'UI\SoundInfo\AnimLookups.slk', r'UI\SoundInfo\AnimSounds.slk'
    lookup = slk(combat.read(lookup_path)).get(event)
    require(lookup and lookup['SoundLabel'] == 'LevelUp', 'animation sound label')
    sound = slk(combat.read(sounds_path)).get(lookup['SoundLabel'])
    record = data['modelSounds'].get(event)
    require(sound and record and record.get('key') == key and record.get('lookup') == lookup
            and record.get('definition') == sound and record.get('source') == [lookup_path, sounds_path], 'sound table')
    require(record.get('available') and record.get('missingFiles') == [] and record['models'].count(model) == 1, 'sound model binding')
    filename = normalize(sound['DirectoryBase'].rstrip('\\') + '\\' + sound['FileNames'])
    require(data['sounds'].get(key) == [filename] and data['source']['sounds'].get(key, {}).get('file') == filename, 'sound file')
    return filename, {'soundEvent': event, 'soundKey': key, 'soundAtMs': frame - sequence['beginMs']}


def quick_metrics(combat):
    raw = (combat.store.root / '.local/dota/source/Game.dll').read_bytes()
    require(hashlib.sha256(raw).hexdigest() == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c', 'Warcraft III 1.26.0.6401')
    pe = struct.unpack_from('<I', raw, 60)[0]
    base = struct.unpack_from('<I', raw, pe + 52)[0]
    first = pe + 24 + struct.unpack_from('<H', raw, pe + 20)[0]
    sections = [struct.unpack_from('<III', raw, first + 40 * index + 12) for index in range(struct.unpack_from('<H', raw, pe + 6)[0])]

    def scalar(site):
        require(raw[site:site + 2] == b'\xd9\x05', 'number position instruction')
        address = struct.unpack_from('<I', raw, site + 2)[0] - base
        for start, size, position in sections:
            if start <= address and address + 4 <= start + size:
                return integer(struct.unpack_from('<f', raw, position + address - start)[0], 1000000)
        raise ValueError('Invalid Warcraft III number position')

    button = scalar(0x35e5b9)
    require(button == scalar(0x35e5ca), 'hero button dimensions')
    overlay = scalar(0x337505)
    require(overlay == scalar(0x33751a) and raw[0x3374ee] == raw[0x3374f1] and raw[0x33763a] == raw[0x33763d], 'number anchors')
    fields = string_sections(combat.read(r'UI\MiscUI.txt').removeprefix(b'\xef\xbb\xbf'))
    number_height = fields['FontHeights'].get('CommandButtonNumber')
    require(number_height, 'CommandButtonNumber')
    return {'buttonXMillionths': scalar(0x2ff63e), 'buttonYMillionths': scalar(0x2ff62d), 'buttonSizeMillionths': button,
            'numberHeightMillionths': integer(number_height.split()[0], 1000000), 'overlaySizeMillionths': overlay,
            'overlayAnchor': raw[0x3374ee], 'numberAnchor': raw[0x33763a], 'numberOffsetYMillionths': scalar(0x33761d)}


def quick_button(combat):
    skin = string_sections(combat.read(r'UI\War3skins.txt'))['Default']
    skin.update(string_sections(combat.read('war3mapSkin.txt').removeprefix(b'\xef\xbb\xbf')).get('CustomSkin', {}))
    require('HeroBarPointModel' in skin and 'CommandButtonNumberOverlay' in skin, 'quick button skin')
    model = normalize(model_path(skin['HeroBarPointModel']))
    overlay = normalize(skin['CommandButtonNumberOverlay'])
    require(model == r'ui\buttons\herolevel\herolevel.mdx' and overlay == r'ui\widgets\console\human\commandbutton\human-button-lvls-overlay.blp', 'quick button model')
    body = combat.read(model)
    chunks, sequence = animation(body, 'Cast', True)
    require(b'EVTS' not in chunks and len(chunks.get(b'GLBS', b'')) == 4, 'quick animation clock')
    period, = struct.unpack('<I', chunks[b'GLBS'])
    require(sequence['durationMs'] == period and len(chunks.get(b'TEXS', b'')) == 536, 'quick textures and period')
    textures = [normalize(path) for path in model_dependencies(body)]
    require(textures == [r'textures\herolevel-particle.blp', r'ui\buttons\herolevel\herolevel-border.blp'], 'quick texture paths')
    material = chunks.get(b'MTLS', b'')
    require(len(material) >= 36 and struct.unpack_from('<4sI12xI', material, 12) == (b'LAYS', 1, 1), 'quick border material')
    particles = chunks.get(b'PRE2', b'')
    cursor = count = 0
    while cursor < len(particles):
        require(cursor + 8 <= len(particles), 'particle header')
        length, node = struct.unpack_from('<II', particles, cursor)
        require(node >= 96 and length >= node + 175 and cursor + length <= len(particles), 'particle bounds')
        require(struct.unpack_from('<I', particles, cursor + 4 + node + 155)[0] == 0, 'particle texture')
        cursor += length
        count += 1
    require(count == 4, 'particle emitters')
    metrics = quick_metrics(combat)
    for path, size in [(textures[0], 16), (textures[1], 64), (overlay, 32)]:
        texture = combat.read(path)
        require(len(texture) >= 20 and struct.unpack_from('<4s8xII', texture) == (b'BLP1', size, size), path)
    for path in [model, *textures, overlay]:
        require(combat.resource(path) == path, path)
    return {'model': model, **sequence, 'globalSequenceMs': period, 'particle': textures[0], 'border': textures[1],
            'numberOverlay': overlay, **metrics}


def build_level_up(combat, data):
    ability = combat.tables['AbilityData'].get('AHer', {})
    require(ability.get('alias') == ability.get('code') == 'AHer', 'hero ability')
    fields = string_sections(combat.read(r'Units\CommonAbilityFunc.txt')).get('AHer', {})
    attachment = fields.get('Casterattach', 'origin')
    require('Casterart' in fields and attachment == 'origin', 'caster effect')
    model = normalize(model_path(fields['Casterart']))
    require(model == r'abilities\spells\other\levelup\levelupcaster.mdx', 'caster model')
    body = combat.read(model)
    chunks, sequence = animation(body, 'Stand', False)
    filename, sound = sound_binding(combat, data, model, chunks.get(b'EVTS', b''), sequence)
    reused = {model, filename, *(normalize(path) for path in model_dependencies(body))}
    prepared = set(data['resources']) if reused.isdisjoint(combat.resources) else combat.resources
    require(reused <= prepared and all(combat.store.contains(path) for path in reused), 'preloaded caster assets')
    return {'schema': 1, 'ability': ability['alias'], 'model': model, 'attachment': attachment, **sequence, **sound,
            'quick': quick_button(combat), 'nativeRuntimeObserved': False}
