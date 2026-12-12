import hashlib
import json
from pathlib import Path
import struct
import sys

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/command-tips/frame'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
sys.dont_write_bytecode = True

from archive import Archive, AssetStore


def sha(data):
    return hashlib.sha256(data).hexdigest()


class ScopedArchive(Archive):
    def read_range(self, offset, length):
        prefix = self.sha256 + '-' + str(offset) + '-' + str(length)
        binary = ROOT / '.local/dota/cache/mpq' / (prefix + '.bin')
        metadata = binary.with_suffix('.json')
        if binary.is_file() and metadata.is_file():
            body = binary.read_bytes()
            record = json.loads(metadata.read_bytes())
            if len(body) == length and sha(body) == record['sha256']:
                self.evidence[prefix] = record['evidence_id']
                return body
        return super().read_range(offset, length)


def original_store():
    store = AssetStore.__new__(AssetStore)
    store.root = ROOT
    store.sources = {}
    paths = [ROOT / '.local/dota/provided/DotA v6.83d.w3x', *(ROOT / '.local/dota/source' / name for name in ['War3Patch.mpq', 'War3xLocal.mpq', 'War3x.mpq', 'war3.mpq'])]
    store.archives = [ScopedArchive(path, OUT) for path in paths]
    return store


report = {'passed': False, 'cases': [], 'resources': {}, 'nativeRuntimeObserved': False}
try:
    from combat_data import CombatData
    from top_panel_data import build_top_panel
    from tooltip_frame import build_tooltip_frame

    combat = CombatData(original_store())
    report['mapSha256'] = combat.store.archives[0].sha256
    assert report['mapSha256'] == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    engine = (ROOT / '.local/dota/source/Game.dll').read_bytes()
    report['engineSha256'] = sha(engine)
    assert report['engineSha256'] == '6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c'
    data = {'topPanel': build_top_panel(combat)}
    before = set(combat.resources)
    generated = set(combat.generated_assets)
    profile = build_tooltip_frame(combat, data)
    assert data['tooltipFrame'] == profile
    assert profile['engineSha256'] == report['engineSha256'] and not profile['nativeRuntimeObserved']
    assert profile['layout'] == {
        'right': 0, 'bottom': 325, 'textWidth': 420, 'minWidth': 440, 'padding': 10,
        'edgeSize': 20, 'inset': 3.8, 'iconSize': 18.75, 'iconTop': 8, 'iconTextGap': 6.25,
        'costGap': 12.5, 'costHeight': 26.75, 'paragraphGap': 10,
    }
    layout = profile['layout']
    assert round(layout['textWidth'] + layout['padding'] * 2) == layout['minWidth']
    assert int(layout['costHeight'] * 100) == int(layout['iconTop'] * 100) + int(layout['iconSize'] * 100)
    assert [round((1200 - layout['bottom']) * h / 1200) for h in [1200, 1080, 720]] == [875, 788, 525]
    assert engine[0x2f48b7:0x2f48bc] == bytes.fromhex('6a08526a08')
    assert engine[0x3663e6:0x3663ec] == bytes.fromhex('dc1508f7936f')
    report['cases'].append('Bottom-right console anchor, title-width floor, body measure, inset, cost line and paragraph gaps')
    assert profile['delayMs'] == profile['hideDelayMs'] == 0
    assert struct.unpack_from('<II', engine, 0x93ec20) == (0x6f34f740, 0x6f337320)
    assert engine[0x60b4c8:0x60b4cd] == bytes.fromhex('8b5060ffd2')
    assert engine[0x60b4d9:0x60b4de] == bytes.fromhex('8b425cffd0')
    assert 0x34f759 + struct.unpack_from('<i', engine, 0x34f755)[0] == 0x34f430
    report['cases'].append('Native focus exit and enter directly dispatch command visibility, no added wait')
    paths = [profile['background'], profile['border'], *profile['icons'].values()]
    assert list(profile['icons']) == ['mana', 'gold', 'lumber', 'supply']
    assert [path.split('\\')[-1] for path in paths] == ['human-tooltip-background.blp', 'human-tooltip-border.blp', 'tooltipmanaicon.blp', 'tooltipgoldicon.blp', 'tooltiplumbericon.blp', 'tooltipsupplyicon.blp']
    assert len(set(paths)) == 6
    assert set(paths) <= combat.resources and combat.resources - before == set(paths) - before
    sizes = [(64, 64), (128, 16), *[(32, 32)] * 4]
    digests = [
        '05180192b0c6871ee11840669755a599c668c0184fc86f64a99574629b44367e',
        'ed9b3e1a4b73eb10bfe202c4860e1c3977c5b9503203fd3c0381bc80d06f97f9',
        'f20654528da40126cdc650018d0368250f801b09ed2b5b2e16351a9d3062443b',
        '4b5afaaceaf0e9960b8befcc488bc93aa56447c7e021d28599563bc26540cb69',
        '68a99c78afff4dba2e682ecab570e6e84117f96a368144bc53a2b94e5df4271f',
        '19946da3cbb2e88da5cdb2598a1d727fc5c40961cae2cbe9cfedf37de2c61d36',
    ]
    for path, size, digest in zip(paths, sizes, digests, strict=True):
        texture = combat.read(path)
        assert texture.startswith(b'BLP1') and struct.unpack_from('<II', texture, 12) == size
        assert sha(texture) == digest
        assert combat.members[path]['archive'] == 'war3.mpq'
        report['resources'][path] = {**combat.members[path], 'size': size}
        if path in [profile['background'], profile['border']]:
            start = struct.unpack_from('<I', texture, 28)[0]
            length = size[0] * size[1]
            alpha = texture[start + length:start + 2 * length]
            assert len(alpha) == length
            if path == profile['background']:
                assert set(alpha) == {195}
            else:
                assert min(alpha) == 0 and max(alpha) == 255 and size[0] == 8 * size[1]
            report['resources'][path]['alphaRange'] = [min(alpha), max(alpha)]
    report['cases'].append('Six exact original BLPs, eight-piece border strip and native icon table, no unused stones icon')
    master = data['topPanel']['font']
    assert profile['font'] == {'file': master['file'], 'name': 22, 'desc': 22, 'cost': 22}
    assert master['source'].lower() == r'fonts\dfst-m3u.ttf'
    assert sha(combat.read(master['source'])) == master['sha256'] == 'da03874db48b05256fe961f56783f388bd37617eaf1791981fcfb3bbcd73aafb'
    assert sha(combat.generated_assets[master['file']]) == master['subsetSha256']
    assert set(combat.generated_assets) == generated and master['source'].lower() not in combat.resources
    assert profile['colors'] == {'name': '#ffffff', 'desc': '#919090', 'cost': '#fed312', 'uber': '#ffffff'}
    report['font'] = master
    report['cases'].append('Patch MasterFont subset reused, native name, cost, requirement and enhanced description styles')
    labels = profile['labels']
    assert labels['requires'] == '|Cffffff00需要：' and labels['requiredLevel'] == '英雄等级：'
    assert labels['levelFormat'] == '\n - %s %d' and labels['level'] == '等级'
    assert labels['itemNameHotkey'] == '%s (|cfffed312小键盘%u|r)'
    assert labels['itemUse'] == '|CFFFED312点击左键来使用|R' and labels['itemPawn'] == '|cff808080将物品扔在商店上以卖出|R'
    assert labels['cooldownStock'] == '即将到来' and labels['outOfStock'] == '没有库存了'
    assert profile['errors'] == {'gold': '黄金不够。', 'mana': '魔法值不够。', 'lumber': 'You do not need a recipe for this item. Buy the components listed in the recipe instead.'}
    report['cases'].append('Localized tooltip and order errors, map override for no-recipe message')
    report['sources'] = {key: combat.members[key] for key in [r'UI\MiscUI.txt', r'UI\War3skins.txt', r'UI\FrameDef\GlobalStrings.fdf', r'Units\CommandStrings.txt', 'war3mapSkin.txt']}
    report['ranges'] = {archive.path.name: archive.evidence for archive in combat.store.archives}
    (OUT / 'data.json').write_text(json.dumps(profile, indent=2, ensure_ascii=False) + '\n')
    report['passed'] = True
finally:
    (OUT / 'source.json').write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n')
print(json.dumps(report['cases']))
