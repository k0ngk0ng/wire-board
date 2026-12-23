import re
import struct

OPCODE_FORMATS = (
    '2', '2', 's1', 's1', 's1s1', '1', '11', 'j',
    '211', '211', '2', '2', '', '211', '211', '2s1s1',
    '211', '211', '2', '211', '211', '21', 'e', '1',
    '2', 'v', '22', '', 'v', '', '1b', '1',
    '1', '', '1', '1', '1', '1', '', '',
    '1', '1', '', '1', '1', '', '', '',
    '', '1', '', '', '1', 'b', '', '2',
    '1', 'b', '2b', '22b', '22b', '11', '', 'b',
    '2', '1', '211', '', ''
)


class AudioScript:
    def __init__(self, script, image_scripts, sprite_images, max_states=65536):
        if not isinstance(script, bytes) or len(script) < 8 or not image_scripts or type(max_states) is not int or not 0 < max_states <= 262144:
            raise ValueError('Invalid audio script input or state budget')
        if any(type(value) is not int or not 0 <= value <= 65535 for value in image_scripts):
            raise ValueError('Invalid image script identity')
        if any(type(value) is not int or not 0 <= value < len(image_scripts) for value in sprite_images):
            raise ValueError('Invalid sprite image identity')
        self.script = script
        self.image_scripts = tuple(image_scripts)
        self.sprite_images = tuple(sprite_images)
        self.max_states = max_states
        self.headers = {}
        position = self.integer(0, 4)
        while True:
            script_id = self.integer(position, 2)
            header = self.integer(position + 2, 2)
            position += 4
            if script_id == 65535:
                break
            if script_id in self.headers or self.take(header, 4) != b'SCPE':
                raise ValueError('Invalid or duplicate audio script header')
            highest = self.integer(header + 4, 4)
            if highest > 27:
                raise ValueError('Unsupported audio animation count')
            count = (highest + 2) & ~1
            self.headers[script_id] = tuple(self.integer(header + 8 + index * 2, 2) for index in range(count))

    @classmethod
    def from_tables(cls, script, images, sprites):
        if len(images) < 9990 + 999 * 4 or len(sprites) < 517 * 2:
            raise ValueError('Truncated original image or sprite data')
        return cls(script, struct.unpack_from('<999I', images, 9990), struct.unpack_from('<517H', sprites))

    def take(self, position, size):
        if type(position) is not int or type(size) is not int or position < 0 or size < 0 or position + size > len(self.script):
            raise ValueError('Truncated or out-of-bounds audio script')
        return self.script[position:position + size]

    def integer(self, position, size, signed=False):
        return int.from_bytes(self.take(position, size), 'little', signed=signed)

    def start(self, image, animation):
        if type(image) is not int or not 0 <= image < len(self.image_scripts) or type(animation) is not int or animation < 0:
            raise ValueError('Invalid audio image or animation identity')
        script_id = self.image_scripts[image]
        if script_id not in self.headers:
            raise ValueError('Missing original audio script header: ' + str(script_id))
        entries = self.headers[script_id]
        return entries[animation] if animation < len(entries) else 0

    def decode(self, position):
        opcode = self.integer(position, 1)
        if opcode >= len(OPCODE_FORMATS):
            raise ValueError('Unsupported audio opcode: ' + str(opcode))
        cursor = position + 1
        arguments = []
        for token in re.findall(r's?[12]|[vjeb]', OPCODE_FORMATS[opcode]):
            if token == 'e':
                continue
            if token == 'v':
                count = self.integer(cursor, 1)
                if not count:
                    raise ValueError('Empty original random audio list')
                cursor += 1
                arguments.append(count)
                arguments.extend(self.integer(cursor + index * 2, 2) for index in range(count))
                cursor += count * 2
                continue
            width = 1 if token.endswith('1') else 2
            arguments.append(self.integer(cursor, width, token.startswith('s')))
            cursor += width
        if opcode == 26 and arguments[1] < arguments[0]:
            raise ValueError('Inverted original audio range')
        if opcode == 6 and arguments[1] < arguments[0]:
            raise ValueError('Inverted original wait range')
        return opcode, tuple(arguments), cursor

    def trace(self, image, animation, lifted=False):
        start = self.start(image, animation)
        queue = [(image, start, 0, bool(lifted), True, False)] if start else []
        visited = set()
        sounds = set()
        image_ids = set()
        sprite_ids = set()
        opcodes = set()
        conditionals = set()
        cycles = 0
        while queue:
            state = queue.pop()
            if state in visited:
                cycles += 1
                continue
            if len(visited) >= self.max_states:
                raise ValueError('Original audio graph exceeded state budget')
            visited.add(state)
            image_id, position, return_address, flying, main_image, detached = state
            if not position:
                raise ValueError('Null original audio branch')
            image_ids.add(image_id)
            opcode, arguments, following = self.decode(position)
            opcodes.add(opcode)
            if opcode == 24:
                sounds.add(arguments[0])
            elif opcode in [25, 28]:
                sounds.update(arguments[1:])
            elif opcode == 26:
                sounds.update(range(arguments[0], arguments[1] + 1))
            elif opcode in [8, 9, 10, 11, 13, 14, 61]:
                child = image_id + 1 if opcode == 61 else arguments[0]
                child_start = self.start(child, 0)
                if child_start:
                    queue.append((child, child_start, 0, flying, False, detached))
            elif opcode in [15, 16, 17, 19, 20, 21, 66]:
                if opcode == 66:
                    conditionals.add(opcode)
                sprite_id = arguments[0]
                if not 0 <= sprite_id < len(self.sprite_images):
                    raise ValueError('Invalid spawned audio sprite: ' + str(sprite_id))
                sprite_ids.add(sprite_id)
                child = self.sprite_images[sprite_id]
                child_start = self.start(child, 0)
                if child_start:
                    queue.append((child, child_start, 0, flying, True, True))
            elif opcode in [18, 56]:
                raise ValueError('Unresolved dynamic audio creation opcode: ' + str(opcode))
            if opcode in [22, 48]:
                continue
            if opcode in [7, 30, 53, 57, 58, 59, 60, 63]:
                destination = arguments[-1]
                if not 0 < destination < len(self.script):
                    raise ValueError('Invalid original audio branch address')
                if opcode == 7:
                    following = destination
                elif opcode == 53:
                    return_address, following = following, destination
                elif opcode == 63:
                    following = destination if flying else following
                elif opcode == 57:
                    following = destination if not main_image else following
                else:
                    conditionals.add(opcode)
                    if opcode == 30 and arguments[0] == 255:
                        following = destination
                    else:
                        queue.append((image_id, destination, return_address, flying, main_image, detached))
            elif opcode == 54:
                if not return_address:
                    continue
                following = return_address
            if detached and opcode in [5, 6]:
                flying = False
            queue.append((image_id, following, return_address, flying, main_image, detached))
        return {'ids': sorted(sounds - {0}), 'images': sorted(image_ids), 'sprites': sorted(sprite_ids), 'opcodes': sorted(opcodes), 'conditionals': sorted(conditionals), 'states': len(visited), 'cycles': cycles}

    def timeline(self, image, animation, lifted=False):
        cues = []
        fires = []
        signals = []
        steps = 0

        def walk(image_id, entry, flying, main_image, detached, origin, ancestors):
            nonlocal steps
            identity = (image_id, entry)
            if identity in ancestors or len(ancestors) >= 16:
                raise ValueError('Recursive original audio timing graph')
            ancestors = ancestors + (identity,)
            position = self.start(image_id, entry)
            return_address = 0
            at = origin
            visited = {}
            while position:
                state = (position, return_address, flying, main_image, detached)
                if state in visited:
                    previous = visited[state]
                    if previous != (len(cues), len(fires)):
                        raise ValueError('Repeating audible original timing graph')
                    break
                if steps >= self.max_states:
                    raise ValueError('Original audio timing exceeded state budget')
                visited[state] = (len(cues), len(fires))
                steps += 1
                opcode, arguments, following = self.decode(position)
                if opcode in [24, 25, 26, 28]:
                    values = [arguments[0]] if opcode == 24 else list(range(arguments[0], arguments[1] + 1)) if opcode == 26 else list(arguments[1:])
                    values = [sound for sound in values if sound]
                    if values:
                        cues.append({'at': at, 'ids': values, 'image': image_id, 'position': position})
                elif opcode in [5, 6]:
                    if not arguments[0] or opcode == 6 and arguments[0] != arguments[1]:
                        raise ValueError('Unresolved original wait timing')
                    at += arguments[0]
                    if detached:
                        flying = False
                elif opcode in [8, 9, 10, 11, 13, 14, 61]:
                    child = image_id + 1 if opcode == 61 else arguments[0]
                    walk(child, 0, flying, False, detached, at, ancestors)
                elif opcode in [15, 16, 17, 19, 20, 21]:
                    sprite = arguments[0]
                    if not 0 <= sprite < len(self.sprite_images):
                        raise ValueError('Invalid timing sprite identity')
                    walk(self.sprite_images[sprite], 0, flying, True, True, at, ancestors)
                elif opcode in [18, 48, 56, 58, 59, 60, 66]:
                    raise ValueError('Unresolved original timing condition: ' + str(opcode))
                elif opcode in [37, 38, 39, 40]:
                    fires.append(at)
                elif opcode == 36:
                    signals.append({'at': at, 'value': arguments[0]})
                    if arguments[0] & 2:
                        break
                if opcode == 22:
                    break
                if opcode in [7, 30, 53, 57, 63]:
                    destination = arguments[-1]
                    if not 0 < destination < len(self.script):
                        raise ValueError('Invalid original timing branch')
                    if opcode == 7:
                        following = destination
                    elif opcode == 53:
                        return_address, following = following, destination
                    elif opcode == 57:
                        following = destination if not main_image else following
                    elif opcode == 63:
                        following = destination if flying else following
                    elif arguments[0] == 255:
                        following = destination
                    else:
                        raise ValueError('Random original timing branch')
                elif opcode == 54:
                    if not return_address:
                        break
                    following = return_address
                position = following

        walk(image, animation, bool(lifted), True, False, 0, ())
        return {'cues': sorted(cues, key=lambda cue: cue['at']), 'fireAt': min(fires) if fires else None, 'signals': sorted(signals, key=lambda signal: signal['at']), 'states': steps}
