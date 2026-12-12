import hashlib
import json
from pathlib import Path
import struct
import sys


ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'games/dota/build'))
OUT = ROOT / '.local/dota/validation/top-panel'
OUT.mkdir(parents=True, exist_ok=True)
report = {'passed': False, 'cases': [], 'references': {}, 'resources': {}}


def sha(data):
    return hashlib.sha256(data).hexdigest()


try:
    from archive import AssetStore
    from combat_data import CombatData
    from top_panel_data import build_top_panel

    combat = CombatData(AssetStore(ROOT))
    panel = build_top_panel(combat)
    assert combat.store.archives[0].sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    report['mapSha256'] = combat.store.archives[0].sha256
    report['jassSha256'] = sha(combat.read(r'scripts\war3map.j'))
    assert report['jassSha256'] == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    assert panel['version'] == 'v6.83d'
    assert panel['units'] == ['Gold', 'Minutes:', 'Seconds:']
    assert panel['goldPool'] == 4375
    assert panel['clock'] == {'initialSeconds': 16, 'initialPeriodMs': 500, 'modeSeconds': 15, 'lobbySeconds': 91, 'lobbyPeriodMs': 250, 'minuteSeconds': 60}
    report['cases'].append('map-override-BW1-U51-IU2-timers')
    icons = panel['icons']
    assert [row['left'] for row in icons] == [923.4375, 1095.3125, 1268.75]
    assert [row['path'].split('\\')[-1] for row in icons] == ['resourcegold.blp', 'bnet-tournament-clock.blp', 'locationbrush00.blp']
    assert all(row['size'] == 32.8125 and row['top'] == 6.25 for row in icons)
    assert panel['bar']['right'] == [529.6875, 356.25, 182.8125, 6.25]
    assert panel['bar']['versionWidth'] == 151.5625 and panel['bar']['fontSize'] == 20
    assert panel['bar']['height'] == 43.6
    assert [round((row['left'] + row['size'] / 2) * 1920 / 1600) for row in icons[:2]] == [1128, 1334]
    assert [round(1920 - right * 1920 / 1600) for right in panel['bar']['right'][:3]] == [1284, 1492, 1701]
    report['cases'].append('native-FDF-0.8x0.6-to-1600x1200-and-native-anchors')
    board = panel['board']
    assert board['fontSize'] == 22 and board['buttonSize'] == 48
    assert board['corner'] == 25 and board['inset'] == 10 and board['overlap'] == 11.4
    assert board['colors']['title'] == '#838b8b' and board['colors']['reliable'] == '#ffdc00'
    assert board['headers'] == ['CD', 'L', 'K', 'D', 'A']
    assert board['columns'] == [216, 40, 40, 26, 26, 26, 50]
    assert board['teams'] == ['The Sentinel', 'The Scourge']
    assert board['allied'] == 'Allied:' and board['enemy'] == 'Enemy:'
    assert len(board['playerColors']) == 12 and board['playerColors'][7] == '#e55bb0'
    assert board['fields'] == ['kills', 'deaths', 'assists', 'lastHits', 'denies', 'reliableGold']
    assert board['intervalMs'] == 1000
    assert set(panel['sourceFunctions']) >= set('BW1 U51 IU2 VU2 R02 P7O PXO OPO UW1 UP1 UD1 HM2 main'.split())
    for name, digest in panel['sourceFunctions'].items():
        assert sha(combat.function(name).encode('latin1')) == digest
    report['cases'].append('PXO-P7O-board-rows-score-order-color-and-respawn-markers')
    paths = [row['path'] for row in icons] + [board[key] for key in ['background', 'border', 'up', 'down']]
    assert len(set(paths)) == 7
    for path in paths:
        assert path in combat.resources
        body = combat.read(path)
        assert body[:4] == b'BLP1'
        report['resources'][path] = {'sha256': sha(body), 'bytes': len(body), 'size': list(struct.unpack_from('<II', body, 12))}
    assert report['resources'][icons[0]['path']]['sha256'] == 'a8e0f12d6a51f2bee6e0610f1e5755570d4512f6337c1fb5dfba6c4518cb0a44'
    assert report['resources'][icons[1]['path']]['sha256'] == 'b040ef1fa280eabc2275bdbfa5998ae6f5014977d993dbc55996298e89913429'
    assert report['resources'][board['border']]['size'] == [128, 16]
    report['cases'].append('seven-original-BLP-combat-resources')
    font = panel['font']
    assert font['source'].lower() == r'fonts\dfst-m3u.ttf'
    assert font['sha256'] == 'da03874db48b05256fe961f56783f388bd37617eaf1791981fcfb3bbcd73aafb'
    assert 'base64' not in font and font['file'].endswith('.ttf')
    subset = combat.generated_assets[font['file']]
    assert subset[:4] == b'\0\1\0\0' and sha(subset) == font['subsetSha256']
    assert len(subset) < 32000 and font['source'].lower() not in combat.resources
    report['font'] = {'original': font['sha256'], 'subset': sha(subset), 'bytes': len(subset)}
    report['cases'].append('patch-MasterFont-original-glyph-subset')
    for filename in ['original-map-first-hud.png', 'runtime-live-spawncreeps-open.png', 'runtime-i70-hud.png']:
        path = OUT.parent / 'native-session' / filename
        if path.is_file():
            body = path.read_bytes()
            assert struct.unpack_from('>II', body, 16) == (1920, 1080)
            report['references'][filename] = sha(body)
    report['functions'] = panel['sourceFunctions']
    (OUT / 'data.json').write_text(json.dumps(panel, indent=2) + '\n')
    report['passed'] = True
finally:
    (OUT / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({'passed': True, 'cases': len(report['cases']), 'resources': len(report['resources']), 'references': len(report['references'])}))
