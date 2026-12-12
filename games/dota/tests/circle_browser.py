import argparse
import hashlib
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import traceback

sys.dont_write_bytecode = True
from registered_hero_browser import HeroBrowser, DEVICES

ROOT = Path(__file__).resolve().parents[3]
BASE = ROOT / '.local/dota'
ASSETS = BASE / 'assets'
OUT = BASE / 'validation/circle'
OUT.mkdir(parents=True, exist_ok=True)


def sha(body):
    return hashlib.sha256(body).hexdigest()


def save(name, result):
    (OUT / name).write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')


def native_slots(tiles):
    decoded = []
    for data in tiles:
        assert struct.unpack_from('<II', data, 4) == (1, 8)
        width, height = struct.unpack_from('<II', data, 12)
        start = struct.unpack_from('<I', data, 28)[0]
        assert start + 2 * width * height <= len(data)
        decoded.append((width, height, start, data))

    def black(x, y):
        width, height, start, data = decoded[x // 512]
        offset = (y - 1200 + height) * width + x % 512
        palette = 156 + data[start + offset] * 4
        opacity = data[start + width * height + offset]
        return opacity * max(data[palette:palette + 3]) < 128

    def spans(values, check):
        result = []
        left = None
        for pixel in values:
            if check(pixel):
                if left is None:
                    left = pixel
            elif left is not None:
                if pixel - left > 30:
                    result.append([left, pixel])
                left = None
        return result

    columns = spans(range(1200, 1600), lambda x: black(x, 955))
    rows = spans(range(900, 1200), lambda y: black(1270, y))
    assert len(columns) == 4 and len(rows) == 3
    return {'columns': columns, 'rows': rows}


def source():
    reports = {name: json.loads((BASE / 'validation' / name / 'source.json').read_bytes()) for name in ['buyback', 'fortify']}
    combat_raw = (ASSETS / 'combat.json').read_bytes()
    manifest_raw = (ASSETS / 'manifest.json').read_bytes()
    scene_raw = (ASSETS / 'scene.json').read_bytes()
    rules = json.loads(combat_raw)['rules']
    manifest = json.loads(manifest_raw)['assets']
    scene = json.loads(scene_raw)
    digest = sha((BASE / 'provided/DotA v6.83d.w3x').read_bytes())
    assert digest == reports['buyback']['map'] == reports['fortify']['mapSha256']
    assert reports['buyback']['jass'] == reports['fortify']['scriptSha256']
    for name, verification in reports.items():
        assert verification['passed']
        assert rules[name] == json.loads((BASE / 'validation' / name / 'data.json').read_bytes()), name
    circles = [item for item in scene['units'] if item['type'] == 'ncop']
    sellers = rules['buyback']['sellers']
    assert len(sellers) == len(circles) == 10
    assert [seller['seat'] for seller in sellers] == [1, 2, 3, 4, 5, 7, 8, 9, 10, 11]
    for seller in sellers:
        item = next(item for item in circles if item['team'] == seller['seat'])
        assert [item[field] for field in ['x', 'y', 'facing']] == [seller[field] for field in ['x', 'y', 'facing']]
        assert item['model'].lower() == seller['model'] and seller['modelScale'] == item['scale']
        assert seller['selectionScale'] == float(item['fields']['scale']) == 3.5
    buyer = rules['buyback']
    assert buyer['hotkey'] == 'R' and buyer['button'] == [0, 0]
    assert all(value['hotkey'] == 'F' and value['button'] == [3, 0] for value in rules['fortify']['teams'])
    paths = {sellers[0]['model'], sellers[0]['icon'], scene['selection']['commandButtonCooldown']}
    paths.update(profile['effect']['model'] for profile in rules['fortify']['teams'])
    for profile in [buyer, *rules['fortify']['teams']]:
        paths.update([profile['icon'], profile['disabledIcon']])
    tiles = ['ui\\console\\nightelf\\nightelfuitile0' + str(i) + '.blp' for i in range(1, 5)]
    paths.update(tiles)
    files = {}
    for path in sorted(paths):
        obj = manifest[path]
        body = (ASSETS / obj['file']).read_bytes()
        assert sha(body) == obj['sha256'], path
        for report in reports.values():
            expected = report['resources'].get(path)
            if expected:
                assert obj['sha256'] == (expected['sha256'] if isinstance(expected, dict) else expected), path
        files[path] = {'sha256': obj['sha256']}
        if path.endswith('.blp'):
            assert body[:4] == b'BLP1'
            size = list(struct.unpack_from('<II', body, 12))
            if path in tiles:
                assert size == [64 if path == tiles[-1] else 512, 512]
            else:
                assert size == [64, 64]
            files[path]['size'] = size
    record = {'passed': True, 'mapSha256': digest, 'jassSha256': reports['buyback']['jass'], 'combatSha256': sha(combat_raw), 'manifestSha256': sha(manifest_raw), 'sceneSha256': sha(scene_raw), 'sellers': sellers, 'texturesAndModels': files, 'tiles': tiles, 'nativeRuntimeObserved': False}
    record['openings'] = native_slots([(ASSETS / manifest[path]['file']).read_bytes() for path in tiles])
    save('source.json', record)
    return record


class CircleBrowser(HeroBrowser):
    def __init__(self, original):
        super().__init__('circle', 'sven', 'H001', original['combatSha256'])
        self.out = OUT
        self.runtime = Path(tempfile.mkdtemp(dir=OUT, prefix='session-'))
        self.report.update({'original': original, 'scope': 'Production client and registered hero DotaMatch loopback. Prepared teams, camera, death and funds. Trusted command inputs.'})

    def start(self, first):
        for name in ['profile', 'tmp', 'config', 'cache', 'home', 's']:
            (self.runtime / name).mkdir(exist_ok=True)
        self.env = dict(os.environ, HOME=str(self.runtime / 'home'), TMPDIR=str(self.runtime / 'tmp'), XDG_CACHE_HOME=str(self.runtime / 'cache'), XDG_CONFIG_HOME=str(self.runtime / 'config'), AGENT_BROWSER_HOME=str(self.runtime / 'home'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_SCREENSHOT_DIR=str(OUT))
        self.session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'circle'], cwd=self.runtime, env=self.env, text=True).strip()
        with (OUT / 'host.log').open('w') as log:
            self.host = subprocess.Popen(['node', str(ROOT / 'games/dota/tests/circle_browser_host.mjs')], cwd=self.runtime, env=self.env, text=True, stdout=subprocess.PIPE, stderr=log)
            setup = json.loads(self.host.stdout.readline())
        self.origin = setup['origin']
        assert self.origin.startswith('http://127.0.0.1:')
        for field in ['combatSha256', 'manifestSha256', 'sceneSha256']:
            assert setup[field] == self.report['original'][field], field
        self.report['clientSha256'] = setup['clientSha256']
        self.browser('set', 'viewport', *DEVICES[first])
        self.browser('open', self.origin)
        self.browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
        assert not self.evaluate('document.querySelector("main").dataset.dotaError'), self.evaluate('document.querySelector(".dota-loading").textContent')
        self.endpoint = self.browser('get', 'cdp-url')
        self.wait('!!window.circleProbe&&!!window.dota')
        slots = self.circle('openings', self.report['original']['tiles'])
        assert slots['shown'] == self.report['original']['openings'] and slots['hudMatchesOriginal'], slots
        self.report['originalOpenings'] = slots

    def circle(self, method, *args):
        return self.evaluate('window.circleProbe.' + method + '(' + ','.join(map(json.dumps, args)) + ')')

    def wait(self, expression):
        self.browser('wait', '--fn', expression, '--timeout', 10000)

    def capture(self, label):
        self.shot(label)
        path = OUT / self.row['screenshots'][label]['file']
        body = path.read_bytes()
        assert len(body) > 1000 and body[:8] == b'\x89PNG\r\n\x1a\n'
        assert list(struct.unpack_from('>II', body, 16)) == self.row['viewport']

    def select_circle(self, seat, own):
        target = self.circle('aim', seat)
        assert target['pickedSeat'] == seat, target
        self.tap(target['point'])
        self.wait('window.circleProbe.selected()===' + str(seat))
        target['commands'] = self.circle('commands')
        active = [item['action'] for item in target['commands'] if not item['disabled']]
        if not own:
            assert not active, target
        self.row['targets'].append(target)
        return target

    def panel(self, name, enabled):
        buttons = self.circle('commands')
        slots = self.report['originalOpenings']
        assert [entry['action'] for entry in buttons] == ['buyback', 'fortify'], buttons
        for index, item in enumerate(buttons):
            col, row = [[0, 0], [3, 0]][index]
            assert item['area'] == [row + 1, col + 1] and item['slot'] == index
            assert item['disabled'] == (not enabled[index]), item
            assert item['hittable'] and not item['digits'] and not item['text'], item
            assert item['pixels'] > 0 and item['mismatchedChannels'] == 0, item
            assert item['textureSize'] == [64, 64] and item['path'] in self.report['original']['texturesAndModels']
            assert '(' + ['R', 'F'][index] + ')' in item['label']
            assert item['label'] in item['title'] and item['descriptionMatches']
            left, right = slots['columns'][col]
            top, bottom = slots['rows'][row]
            x, y, width, height = item['logical']
            drift = [abs(x + width / 2 - (left + right) / 2), abs(y + height / 2 - (top + bottom) / 2)]
            assert max(drift) <= 1.1 and max(abs(width - (right - left)), abs(height - (bottom - top))) <= 2.1, item
            item['centerDriftTexels'] = drift
        self.row['panels'][name] = buttons
        return buttons

    def mask(self, index, event):
        check = 'window.dota.inspectCooldown("circle",' + str(index) + ')'
        self.wait(check + '.maskPixels>0&&' + check + '.painted')
        mask = self.evaluate(check)
        assert mask['model'] == r'ui\feedback\cooldown\ui-cooldown-indicator.mdx'
        assert mask['phase'] == 'stand' and mask['known'] and mask['gpuPaints'] > 0 and not mask['errors']
        assert mask['beginFrame'] == event['frame'] and mask['untilFrame'] == event['cooldownUntil'], mask
        assert mask['durationMs'] == [360000, 300000][index] and mask['remainingFrames'] > 0
        self.row['masks'].append(mask)
        return mask

    def run_circle(self, device, team):
        self.mobile = device != 'pc'
        keyboard = not self.mobile and team == 0
        width, height = DEVICES[device]
        label = device + ('-sentinel' if team == 0 else '-scourge')
        self.row = {'passed': False, 'device': label, 'viewport': [width, height], 'team': team, 'input': 'touch' if self.mobile else 'keyboard' if keyboard else 'mouse', 'targets': [], 'screenshots': {}, 'panels': {}, 'masks': []}
        self.report['cases'].append(self.row)
        self.browser('set', 'viewport', width, height)
        self.wait('window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"')
        layout = self.evaluate('window.dota.inspectLayout()')
        self.row['layout'] = layout
        assert layout['logical'] == [1600, 1200] and layout['cameraAspectMillionths'] == 1333333
        left, top, w, h = layout['display']
        assert abs(3 * w - 4 * h) <= 0.1 and abs(2 * left + w - width) <= 0.1 and abs(2 * top + h - height) <= 0.1
        start = self.circle('reset', team)
        self.tap(start['tavern'])
        self.button('pick-sven')
        self.wait('window.circleProbe.ready()')
        info = self.circle('prepare')
        seat = 7 if team else 1
        assert info['seat'] == seat and info['team'] == team and info['hp'] > 0
        assert info['operations'] == 1 and info['cost'] == 300, info
        models = self.circle('models')
        assert len(models) == 10 and all(entry['alpha'] == (255 if entry['seat'] == seat else 25) for entry in models)
        self.row['models'] = models
        for entry, seller in zip(models, self.report['original']['sellers']):
            assert all(entry[field] == seller[field] for field in ['seat', 'team', 'x', 'y', 'model', 'modelScale', 'facing', 'selectionScale']), entry
        self.row['hits'] = self.circle('scan')
        if device == 'pc':
            save(label + '-hits.json', self.row['hits'])
        mistakes = []
        for hit in self.row['hits']:
            if hit['center'] != hit['id'] or hit['correct'] != hit['total'] or hit['outside'] or hit['excluded'] or hit['hidden']:
                mistakes.append([hit['id'], hit['centerType'], hit['correct'], hit['total'], hit['outside'], hit['excluded'], hit['hidden']])
            opaque = [layer for layer in hit['materials'] if layer['mode'] == 0]
            if not opaque or any(layer['transparent'] != (hit['seat'] != seat) or abs(layer['opacity'] * 255 - hit['expectedAlpha']) > 0.1 or hit['seat'] != seat and layer['depthWrite'] for layer in opaque):
                mistakes.append([hit['id'], 'alpha', hit['expectedAlpha'], opaque])
        assert not mistakes, mistakes
        for other in [1 if team else 7, seat + 1]:
            self.select_circle(other, False)
            if not self.mobile:
                self.browser('press', 'f')
                self.browser('press', 'r')
            assert self.circle('state')['operations'] == 1
        self.select_circle(seat, True)
        self.panel('alive', [False, True])
        sample = self.circle('measure', seat)
        assert sample['pixels'] >= 12 and sample['maximum'] > 12 and sample['roots'] == 1, sample
        self.row['modelPixels'] = sample
        dead = self.circle('kill')
        assert dead['hp'] == 0 and dead['reason'] == 'gold' and dead['operations'] == 1
        self.panel('deadWithoutGold', [False, True])
        if keyboard:
            self.browser('press', 'r')
        else:
            self.tap(self.row['panels']['deadWithoutGold'][0]['center'])
        assert self.circle('state')['operations'] == 1
        ready = self.circle('fund')
        assert ready['hp'] == 0 and ready['available'] and ready['cost'] == 300
        self.panel('ready', [True, True])
        self.capture('ready')
        if keyboard:
            self.browser('press', 'f')
        else:
            self.button('fortify')
        self.wait('window.circleProbe.state().fortify!==null')
        activated = self.circle('state')
        fortify = activated['fortify']
        assert activated['hp'] == 0 and activated['gold'] == ready['gold']
        assert activated['protected'] > 0 and not activated['enemyProtected']
        assert fortify['sellerSeat'] == seat and activated['allyUntil'] == fortify['cooldownUntil'] and activated['enemyUntil'] == 0
        self.panel('fortify', [True, False])
        self.mask(1, fortify)
        self.capture('fortify')
        glyph = self.circle('glyph')
        self.row['glyph'] = glyph
        assert glyph['path'] in self.report['original']['texturesAndModels']
        assert glyph['target'] in [role['attachedTo'] for role in glyph['roles']]
        assert glyph['pixels'] >= 4 and glyph['maximum'] > 12 and not glyph['hostile'], glyph
        self.capture('protected-tower')
        if keyboard:
            self.browser('press', 'r')
        else:
            self.button('buyback')
        self.wait('window.circleProbe.state().buyback!==null')
        revived = self.circle('state')
        event = revived['buyback']
        assert revived['hp'] == revived['maxHp'] and revived['mana'] == revived['maxMana']
        assert revived['gold'] == ready['gold'] - ready['cost'] and event['sellerSeat'] == seat
        assert revived['xy'] == [[-6864, -6784], [6400, 6096]][team]
        assert revived['allyBuybackUntil'] == 0 and revived['enemyBuybackUntil'] == 0
        self.row['events'] = [fortify, event]
        self.select_circle(seat, True)
        cooling = self.panel('cooldown', [False, False])
        masks = [self.mask(0, event), self.mask(1, fortify)]
        self.capture('cooldown')
        if keyboard:
            self.browser('press', 'r')
            self.browser('press', 'f')
        else:
            for item in cooling:
                self.tap(item['center'])
        assert self.circle('state')['operations'] == 3
        after = self.circle('advance', 160)
        assert not after['protected'] and not after['enemyProtected']
        for index, original in enumerate([event, fortify]):
            assert self.mask(index, original)['progressPermille'] > masks[index]['progressPermille']
        replay = self.probe('replay', 0)
        assert replay['before'] == replay['restored'] and replay['expected'] == replay['actual']
        assert replay['originalSha256'] == replay['restoredSha256']
        self.row['replay'] = replay['originalSha256']
        self.select_circle(seat, True)
        self.panel('restored', [False, False])
        for index, original in enumerate([event, fortify]):
            assert self.mask(index, original)['identity'] == masks[index]['identity']
        trace = self.probe('trace')
        self.row['trace'] = trace
        assert not trace['errors'] and trace['lateAssetRequests'] == 0, trace
        assert [entry['type'] for entry in trace['operations']] == ['pick', 'fortify', 'buyback'], trace
        assert all(entry['bytes'] == 12 and entry['actor'] == 0 for entry in trace['operations'])
        assert trace['pointers'] and all(p['trusted'] and p['kind'] == ('touch' if self.mobile else 'mouse') for p in trace['pointers'])
        if keyboard:
            assert {'r', 'f'} <= {entry['key'] for entry in trace['keys'] if entry['trusted']}
        self.row['passed'] = True
        self.save()
        print(json.dumps({'device': label, 'passed': True}), flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source-only', action='store_true')
    parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
    args = parser.parse_args()
    original = source()
    if args.source_only:
        print(json.dumps({'source': True, 'browser': False, 'combatSha256': original['combatSha256'], 'sellers': len(original['sellers'])}))
        return
    page = CircleBrowser(original)
    try:
        page.start(args.devices[0])
        for device in args.devices:
            for team in ([0, 1] if device == 'pc' else [int(device.endswith('portrait'))]):
                page.run_circle(device, team)
        page.report['passed'] = True
    except Exception:
        page.report['error'] = traceback.format_exc()
        if page.report['cases']:
            try:
                page.row['trace'] = page.probe('trace')
                page.row['current'] = page.circle('state')
                page.row['panel'] = page.circle('commands')
                page.capture('failure')
            except Exception:
                page.row['diagnosticError'] = traceback.format_exc()
    finally:
        page.stop()
        page.save()
    print(json.dumps({'passed': page.report['passed'], 'error': page.report.get('error')}))
    raise SystemExit(0 if page.report['passed'] else 1)


if __name__ == '__main__':
    main()
