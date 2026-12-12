import hashlib
import json
import math
import os
from pathlib import Path
import re
import struct
import subprocess
import sys
import tempfile
import traceback

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
BASE = ROOT / '.local/dota'
OUT = BASE / 'validation/first-wave-browser'
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(ROOT / 'games/dota/build'))
from archive import Archive
from registered_hero_browser import HeroBrowser

LANES = ['top', 'middle', 'bottom']
SIDES = ['sentinel', 'scourge']


def digest(data):
    return hashlib.sha256(data).hexdigest()


class WaveArchive(Archive):
    def read_range(self, offset, length):
        name = self.sha256 + '-' + str(offset) + '-' + str(length)
        directory = BASE / 'cache/mpq'
        payload, meta = directory / (name + '.bin'), directory / (name + '.json')
        if payload.is_file() and meta.is_file():
            data, info = payload.read_bytes(), json.loads(meta.read_bytes())
            if len(data) == length and digest(data) == info['sha256']:
                self.evidence[name] = info['evidence_id']
                return data
        return super().read_range(offset, length)


def source():
    user = WaveArchive(BASE / 'provided/DotA v6.83d.w3x', OUT)
    scene = WaveArchive(BASE / 'assets/scene.w3x', OUT)
    assert user.sha256 == '326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495'
    script = user.read(r'scripts\war3map.j')
    assert digest(script) == '0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347'
    jass = script.decode('latin1').replace('\r\n', '\n').replace('\r', '\n')
    spo = re.search(r'(?ms)^function SPO .*?^endfunction$', jass)[0]
    corners = user.read('war3map.w3e')
    assert scene.read('war3map.w3e') == corners
    offset = 17 + 4 * struct.unpack_from('<I', corners, 13)[0]
    offset += 4 + 4 * struct.unpack_from('<I', corners, offset)[0]
    width, height, west, south = struct.unpack_from('<IIff', corners, offset)
    assert [width, height, west, south] == [129, 129, -8192, -8192]
    offset += 16

    def ground(x, y):
        column, row = int((x - west) // 128), int((y - south) // 128)
        tile = []
        for dx, dy in [(0, 0), (1, 0), (0, 1), (1, 1)]:
            at = offset + ((row + dy) * width + column + dx) * 7
            layer = corners[at + 6] & 15
            raw = struct.unpack_from('<h', corners, at)[0]
            tile.append([layer, (raw - 8192) / 4 + (layer - 2) * 128, bool(corners[at + 4] & 16)])
        return tile

    raw = (BASE / 'assets/combat.json').read_bytes()
    data = json.loads(raw)
    report = {'map': user.sha256, 'jass': digest(script), 'terrain': digest(corners), 'combatSha256': digest(raw), 'origins': {}}
    assert data['rules']['setupModes']['opening']['durationMs']['ap'] == 151000
    assert data['rules']['setupModes']['opening']['stockMs'] == 15000
    assert data['rules']['laneOpening']['workLeadMs'] == 7000
    assert 'set NI=3\n' in jass and 'set SI=1\n' in jass
    for team, side in enumerate(SIDES):
        owner = ['BO', 'CO'][team]
        report['origins'][side] = {}
        for lane_index, lane in enumerate(LANES):
            result = {}
            for role, count in [('melee', 'NI'), ('ranged', 'SI')]:
                unit = data['creeps'][side][role]
                code = str(int.from_bytes(unit['id'].encode(), 'big'))
                handles = re.findall(r'CreateNUnitsAtLoc\(' + count + ',' + code + ',' + owner + r'\[0\],(\w+),bj_UNIT_FACING\)', spo)
                assert len(handles) == 3, (side, role, handles)
                handle = handles[lane_index]
                region = re.search(r'set ' + handle + r'=GetRectCenter\((\w+)\)', jass)[1]
                rect = [int(float(s)) for s in re.search(r'set ' + region + r'=Rect\(([^)]+)\)', jass)[1].split(',')]
                xy = [(rect[0]+rect[2]) // 2, (rect[1]+rect[3]) // 2]
                tile = ground(*xy)
                assert tile == [[10, 1024, False]] * 4, (handle, xy, tile)
                assert xy == data['lanes'][lane][side]['spawn' if role == 'melee' else 'rangedSpawn']
                result[role] = {'xy': xy, 'rect': rect, 'handle': handle, 'region': region, 'w3e': tile, 'model': unit['model'].lower(), 'id': unit['id']}
            result['goal'] = data['lanes'][lane][side]['waypoints'][0]
            report['origins'][side][lane] = result
    report['evidence'] = {item.path.name: item.evidence for item in [scene, user]}
    (OUT / 'source.json').write_text(json.dumps(report, indent=2) + '\n')
    return report


class WaveBrowser(HeroBrowser):
    def __init__(self, original):
        super().__init__('first-wave-browser', 'sven', 'H001', original['combatSha256'])
        self.out = OUT
        self.runtime = Path(tempfile.mkdtemp(dir=OUT, prefix='session-'))
        self.original = original
        self.report.update({'combatSha256': self.digest, 'failures': [], 'clock': '50ms fixed frames, accelerated sequential local loopback, with real OperationStream clock packets'})
        self.mobile = False

    def start(self):
        for name in ['profile', 'tmp', 'config', 'cache', 'home', 's']:
            (self.runtime / name).mkdir(exist_ok=True)
        self.env = dict(os.environ, HOME=str(self.runtime / 'home'), TMPDIR=str(self.runtime / 'tmp'), XDG_CACHE_HOME=str(self.runtime / 'cache'), XDG_CONFIG_HOME=str(self.runtime / 'config'), AGENT_BROWSER_HOME=str(self.runtime / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(OUT))
        self.session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'firstwave'], cwd=self.runtime, env=self.env, text=True).strip()
        with (OUT / 'host.log').open('w') as log:
            self.host = subprocess.Popen(['node', str(ROOT / 'games/dota/tests/first_wave_host.mjs')], cwd=self.runtime, env=self.env, text=True, stdout=subprocess.PIPE, stderr=log)
            setup = json.loads(self.host.stdout.readline())
        self.origin = setup['origin']
        assert self.origin.startswith('http://127.0.0.1:') and setup['combatSha256'] == self.digest
        self.report['build'] = setup
        self.browser('set', 'viewport', 1280, 960)

    def wave(self, name, *args):
        return self.evaluate('window.firstWave.' + name + '(' + ','.join(map(json.dumps, args)) + ')')

    def advance(self, frame):
        event = self.wave('advanceTo', frame)
        assert event['frame'] == event['confirmed'] == frame
        if frame < 3020:
            assert event['wave'] == 0 and event['creeps'] == 0
        return event

    def check(self, condition, reason, item):
        if not condition:
            self.report['failures'].append({'side': self.row['device'], 'reason': reason, 'value': item})

    def show_lanes(self, stage):
        frames = {}
        for lane in LANES:
            original = self.original['origins'][self.row['device']][lane]
            frame = self.wave('laneFrame', lane, [original[role]['xy'] for role in ['melee', 'ranged']])
            frames[lane] = frame
            self.shot(lane + '-' + stage)
            assert [row[2] for row in frame['origins']] == [1024, 1024]
            if stage == 'before':
                assert frame['clock'] == [0, 1] and frame['frame'] == 3000
                assert not frame['models'] and not frame['present'] and frame['creeps'] == 0
                continue
            assert len(frame['present']) == len(set(frame['present'])) == 4
            assert sorted(unit['role'] for unit in frame['models']) == ['melee', 'melee', 'melee', 'ranged']
            for unit in frame['models']:
                role = unit['role']
                expected = original[role]
                self.check(unit['key'] == expected['id'] and unit['model'] == expected['model'] and unit['visible'], 'model', unit)
                self.check(unit['error'] <= 0.2 and abs(unit['height']-unit['rendered'][2]) < 1, 'model transform', unit)
                if stage == 'spawn':
                    x, y = unit['xy']
                    a, b, c, d = expected['rect']
                    self.check(a <= x <= c and b <= y <= d and unit['height'] == 1024, 'SPO / W3E high ground', unit)
                else:
                    previous = next(entry for entry in self.row['spawn'][lane]['models'] if entry['id'] == unit['id'])
                    progress = math.dist(previous['xy'], original['goal'])-math.dist(unit['xy'], original['goal'])
                    unit['progress'] = round(progress, 3)
                    self.check(progress > 0 and unit['action'] == 'walk' and 'walk' in unit['sequence'].lower() and 'alternate' not in unit['sequence'].lower(), 'walk direction', unit)
            for role, sample in frame['effects'].items():
                self.check(sample['pixels'] > 3 and sample['maximum'] > 12, 'rendered '+lane+' '+role, sample)
        self.row[stage] = frames
        self.save()

    def production(self, key, working, capture=False):
        buildings = []
        for lane in LANES:
            pair = self.wave('barracks', lane)
            buildings.extend(pair)
            if capture:
                self.shot(lane+'-'+key)
        assert len({entry['id'] for entry in buildings}) == 6
        for entry in buildings:
            expected = 'stand' + (' work' if working else '') + (' alternate' if entry['team'] == 0 else '')
            self.check(entry['visible'] and entry['sequence'].lower().strip() == expected, key+' '+entry['name'], entry)
        self.row[key] = buildings

    def run_side(self, team):
        side = SIDES[team]
        self.row = {'device': side, 'screenshots': {}, 'passed': False}
        self.report['cases'].append(self.row)
        self.browser('open', self.origin+'/?team='+str(team))
        self.browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
        assert not self.evaluate('document.querySelector("main").dataset.dotaError'), self.evaluate('document.querySelector(".dota-loading").textContent')
        self.tap(self.wave('tavern'))
        self.browser('wait', '[data-command="pick-sven"]', '--timeout', 6000)
        early = self.advance(100)
        assert early['stock']['disabled'] and early['stock']['painted'] and early['stock']['mask'] > 0
        self.shot('tavern-locked')
        assert self.advance(299)['stock']['disabled']
        active = self.advance(300)
        assert not active['stock']['disabled'] and active['clock'] == [2, 16]
        self.shot('tavern-ready')
        self.wave('queuePeer')
        self.button('pick-sven')
        selected = self.wave('observe')
        assert selected['heroes'] == ['sven', 'sniper'] and selected['frame'] == 301
        assert selected['phase'] == 'playing' and selected['hero']['team'] == team
        point = self.wave('movePoint')
        self.browser('mouse', 'move', *point)
        self.browser('mouse', 'down', 'right')
        self.browser('mouse', 'up', 'right')
        moved = self.advance(318)
        assert math.dist(selected['hero']['xy'], moved['hero']['xy']) > 20 and moved['creeps'] == 0
        self.row['movement'] = [selected, moved]
        self.shot('before-wave-movement')
        self.advance(3000)
        self.show_lanes('before')
        self.advance(3005)
        self.advance(3019)
        self.wave('rejoin')
        born = self.advance(3020)
        assert born['clock'] == [0, 0] and born['wave'] == 1 and born['creeps'] == 24
        self.show_lanes('spawn')
        self.wave('rejoin')
        self.advance(3090)
        self.show_lanes('march')
        self.advance(3319)
        self.row['beforeExpiry'] = self.wave('roster')
        self.advance(3320)
        self.row['afterExpiry'] = self.wave('roster')
        for unit in self.row['beforeExpiry']:
            speed = 325 if unit['lane'] == 'middle' else 244 if (unit['lane'] == 'top') == (unit['team'] == 0) else 406
            self.check(unit['speed'] == speed, 'side lane speed', unit)
        assert all(unit['speed'] == 325 for unit in self.row['afterExpiry'])
        self.advance(3479)
        self.production('idle', False)
        self.advance(3480)
        self.production('work', True, True)
        self.advance(3540)
        self.wave('rejoin')
        self.production('rejoined', True)
        self.advance(3619)
        self.production('last', True)
        self.advance(3620)
        self.production('next', False, True)
        trace = self.wave('traceWave')
        self.row['trace'] = trace
        assert trace['frames'] == 3620 and trace['replayed'] == 601
        assert [event['frame'] for event in trace['waves']] == [3020, 3620]
        assert len(trace['waves'][0]['units']) == 24
        assert len({u['id'] for u in trace['waves'][1]['units']}-{u['id'] for u in trace['waves'][0]['units']}) == 24
        assert len(trace['restores']) == 3 and all(r['before'] == r['after'] and r['ids'] == r['restoredIds'] and not r['events'] for r in trace['restores'])
        assert [(op['type'], op['actor'], op['bytes']) for op in trace['packets']] == [('pick', 1, 12), ('pick', 0, 12), ('move', 0, 20)]
        assert not trace['errors'] and not trace['lateAssetRequests'] and not trace['rejections']
        assert all(pointer['trusted'] and pointer['kind'] == 'mouse' for pointer in trace['pointers'])
        self.row['passed'] = not any(issue['side'] == side for issue in self.report['failures'])
        self.save()
        print(json.dumps({'team': side, 'passed': self.row['passed'], 'failures': len(self.report['failures'])}), flush=True)


def main():
    page = WaveBrowser(source())
    try:
        page.start()
        for side in [0, 1]:
            page.run_side(side)
        page.report['passed'] = not page.report['failures']
    except Exception:
        page.report['error'] = traceback.format_exc()
        if page.report['cases']:
            try:
                page.row['current'] = page.wave('observe')
                page.row['trace'] = page.wave('traceWave')
                page.shot('failure')
            except Exception:
                page.row['diagnostics'] = traceback.format_exc()
    finally:
        page.stop()
        page.save()
    print(json.dumps({'passed':page.report['passed'],'error':page.report.get('error'),'failures':page.report['failures'][:2]}))
    raise SystemExit(0 if page.report['passed'] else 1)


if __name__ == '__main__':
    main()
