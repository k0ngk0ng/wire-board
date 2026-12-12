from pathlib import Path
import hashlib
import json
import re
import struct
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
BASE = ROOT / '.local/dota'
OUT = BASE / 'validation/camera-bounds'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import Archive
from extract import string_sections


def digest(data):
    return hashlib.sha256(data).hexdigest()


class CameraArchive(Archive):
    def read_range(self, offset, length):
        key = self.sha256 + '-' + str(offset) + '-' + str(length)
        cache = BASE / 'cache/mpq'
        body = cache / (key + '.bin')
        record = cache / (key + '.json')
        if body.is_file() and record.is_file():
            data = body.read_bytes()
            metadata = json.loads(record.read_bytes())
            if len(data) == length and digest(data) == metadata['sha256']:
                self.evidence[key] = metadata['evidence_id']
                return data
        self.cache = OUT / 'cache/mpq'
        self.cache.mkdir(parents=True, exist_ok=True)
        return super().read_range(offset, length)


report = {'passed': False, 'nativeRuntimeObserved': False}
try:
    user = CameraArchive(BASE / 'provided/DotA v6.83d.w3x', OUT)
    scene = CameraArchive(BASE / 'assets/scene.w3x', OUT)
    stores = [user, *(CameraArchive(BASE / 'source' / name, OUT) for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
    report['mapSha256'] = user.sha256
    report['sceneSha256'] = scene.sha256
    assert user.sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    script = user.read(r'scripts\war3map.j')
    report['scriptSha256'] = digest(script)
    assert report['scriptSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    info, ground = user.read('war3map.w3i'), user.read('war3map.w3e')
    assert info == scene.read('war3map.w3i') and ground == scene.read('war3map.w3e')
    report['w3i'] = digest(info)
    report['w3e'] = digest(ground)
    assert struct.unpack_from('<I', info)[0] == 25
    offset = 12
    for i in range(4):
        offset = info.index(0, offset) + 1
    corners = list(struct.unpack_from('<8f', info, offset))
    padding = list(struct.unpack_from('<4i', info, offset + 32))
    playable = list(struct.unpack_from('<2i', info, offset + 48))
    assert corners == [-7040, -7680, 7040, 7168, -7040, 7168, 7040, -7680]
    assert padding == [5, 5, 2, 6] and playable == [118, 120]
    offset = 17 + 4 * struct.unpack_from('<I', ground, 13)[0]
    offset += 4 + 4 * struct.unpack_from('<I', ground, offset)[0]
    width, height, left, bottom = struct.unpack_from('<IIff', ground, offset)
    right, top = left + (width - 1) * 128, bottom + (height - 1) * 128
    assert [left, bottom, right, top] == [-8192, -8192, 8192, 8192]
    assert [width - 1 - padding[0] - padding[1], height - 1 - padding[2] - padding[3]] == playable
    args = re.findall(r'call SetCameraBounds\(([^\r\n]+)\)', script.decode('latin1'))
    assert len(args) == 1
    expressions = args[0].replace(' ', '').split(',')
    ui_archive = next(archive for archive in stores if archive.contains(r'UI\MiscData.txt'))
    ui = string_sections(ui_archive.read(r'UI\MiscData.txt'))
    camera = ui['Camera']
    margins = {name: int(value) for name, value in ui['CameraMargins'].items()}
    assert margins == {'left': 4, 'right': 4, 'top': 2, 'bottom': 2}
    initial = [left + padding[0] * 128, bottom + padding[2] * 128, right - padding[1] * 128, top - padding[3] * 128]
    for i, expression in enumerate(expressions):
        base, sign, side = re.fullmatch(r'([-\d.]+)([+-])GetCameraMargin\(CAMERA_MARGIN_([A-Z]+)\)', expression).groups()
        assert float(base) == initial[[0, 1, 2, 3, 0, 3, 2, 1][i]]
        assert float(base) + (1 if sign == '+' else -1) * 128 * margins[side.lower()] == corners[i]
    assert 360 - int(camera['AOA'].split(',')[0]) == 56
    assert int(camera['Distance'].split(',')[0]) == 1650
    report.update(terrain=[left, bottom, right, top], bounds=corners[:4], margins=margins, padding=padding, initialArea=initial, cameraArguments=expressions, sourceCamera=camera)
    report['evidence'] = {archive.path.name: archive.evidence for archive in [scene, *stores]}
    report['passed'] = True
finally:
    (OUT / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({key: report[key] for key in ['passed', 'bounds', 'terrain', 'initialArea']}))
