import hashlib
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/client-controls'
BASE = OUT / 'source-cache'
CACHE = ROOT / '.local/dota/cache/mpq'
(BASE / '.local/dota/cache/mpq').mkdir(parents=True, exist_ok=True)
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / 'games/dota/build'))

from archive import Archive, AssetStore, normalize
from extract import string_sections


class CachedArchive(Archive):
    def read_range(self, offset, length):
        name = self.sha256 + '-' + str(offset) + '-' + str(length)
        cached = CACHE / (name + '.bin')
        metadata = cached.with_suffix('.json')
        if cached.is_file() and metadata.is_file():
            data = cached.read_bytes()
            record = json.loads(metadata.read_bytes())
            if len(data) == length and hashlib.sha256(data).hexdigest() == record['sha256']:
                self.evidence[name] = record['evidence_id']
                return data
        return super().read_range(offset, length)


store = AssetStore.__new__(AssetStore)
store.root = ROOT
store.sources = {}
paths = [ROOT / '.local/dota/research/DotA v6.83d.w3x', *(ROOT / '.local/dota/source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
store.archives = [CachedArchive(path, BASE) for path in paths if path.is_file()]
assert store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
result = {'nativeRuntimeObserved': False, 'scope': 'Authenticated original command profiles, console FDF and cursor model; interaction behavior follows the current explicit user requirements', 'members': {}}
for name in [r'Units\CommandFunc.txt', r'Units\CommandStrings.txt', r'UI\war3skins.txt', r'UI\FrameDef\UI\ConsoleUI.fdf', r'UI\FrameDef\UI\SimpleInfoPanel.fdf', r'UI\Cursor\NightElfCursor.mdx', r'UI\Cursor\NightElfCursor.blp']:
    raw = store.read(name)
    item = {'archive': store.sources[normalize(name)], 'sha256': hashlib.sha256(raw).hexdigest(), 'bytes': len(raw)}
    if name.lower().endswith(('.txt', '.fdf')):
        text = raw.decode('latin1')
        item['relevantLines'] = [line for line in text.splitlines() if re.search(r'CmdSelectSkill|CommandNewSkill|CommandButtonNumberOverlay|HeroSkill|Portrait|SimpleInfoPanel|ConsoleUI|Width|Height', line)]
        if name.startswith('Units'):
            item['commands'] = {key: value for key, value in string_sections(raw).items() if key in ['CmdMove', 'CmdAttack', 'CmdSelectSkill', 'CmdHoldPos', 'CmdStop']}
    result['members'][name] = item
commands = result['members'][r'Units\CommandFunc.txt']['commands']
assert commands['CmdSelectSkill']['Art'] == 'CommandNewSkill'
assert commands['CmdSelectSkill'].get('Buttonpos', commands['CmdSelectSkill'].get('ButtonPos')) == '3,1'
scene = json.loads((ROOT / '.local/dota/assets/scene.json').read_text())
assert scene['commands']['CmdSelectSkill']['button'] == [3, 1]
assert scene['commands']['CmdSelectSkill']['icon'] == r'replaceabletextures\commandbuttons\btnskillz.blp'
result['cursorSource'] = scene['cursorSource']
result['cursorSequences'] = scene['cursors']
result['archiveRanges'] = {archive.path.name: archive.evidence for archive in store.archives}
(OUT / 'source.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
print(json.dumps({'passed': True, 'nativeRuntimeObserved': False, 'members': len(result['members']), 'skillButton': scene['commands']['CmdSelectSkill']}, ensure_ascii=False))
