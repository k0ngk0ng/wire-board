import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import traceback

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.local/dota/validation/equipment'
DEVICES = {'pc': [1280, 960], 'phone-landscape': [844, 390], 'phone-portrait': [390, 844], 'pad-landscape': [1024, 768], 'pad-portrait': [768, 1024]}
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=DEVICES, default=list(DEVICES))
args = parser.parse_args()
OUT.mkdir(parents=True, exist_ok=True)
assets = ROOT / '.local/dota/assets'
combat_raw = (assets / 'combat.json').read_bytes()
manifest_raw = (assets / 'manifest.json').read_bytes()
manifest, combat = json.loads(manifest_raw), json.loads(combat_raw)
report = {'passed': False, 'scope': 'Real Sven inventory and client HUD. Equipment, positions and level prepared after real tavern pick. Trusted input with encoded operations in a stepped local DotaMatch loopback.', 'nativeRuntimeObserved': False, 'physicalTouchObserved': False, 'combatSha256': hashlib.sha256(combat_raw).hexdigest(), 'manifestSha256': hashlib.sha256(manifest_raw).hexdigest(), 'cases': []}


def browser(*parts):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(directory / 'profile'), *map(str, parts)], cwd=directory, env=env, capture_output=True, text=True, timeout=160)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def evaluate(source):
    return json.loads(browser('eval', '-b', base64.b64encode(source.encode()).decode(), '--json'))['data']['result']


catalog = combat['itemCatalog']
loadout = ['I02T', 'I0HI', 'I08Z', 'I0FZ', 'I0AJ', 'I0LL']


def call(method, *values):
    probe = 'equipmentProbe' if method in ['inventoryState', 'equip', 'inspectSlots', 'invalidPoint', 'sampleEffect'] else 'registeredEffects'
    return evaluate('window.' + probe + '.' + method + '(' + ','.join(map(json.dumps, values)) + ')')


def run_case(record):
    mobile = record['device'] != 'pc'
    record.update({'slots': [], 'targets': [], 'actions': [], 'masks': [], 'screenshotsSha256': {}})

    def click(point):
        if mobile:
            subprocess.run(['node', str(ROOT / 'games/dota/tests/touch_input.mjs'), endpoint, origin + '/', *map(str, point)], cwd=directory, env=env, check=True, timeout=30)
        else:
            browser('mouse', 'move', *point)
            browser('mouse', 'down', 'left')
            browser('mouse', 'up', 'left')

    def command(name):
        selector = '[data-command="' + name + '"]:not([disabled])'
        browser('wait', selector, '--timeout', 8000)
        click(evaluate('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()'))

    def wait(expression):
        browser('wait', '--fn', expression, '--timeout', 8000)

    def capture(label):
        name = OUT / (record['device'] + '-' + label + '.png')
        browser('screenshot', name)
        content = name.read_bytes()
        assert content[:8] == b'\x89PNG\r\n\x1a\n' and len(content) > 1000
        assert [int.from_bytes(content[i:i + 4], 'big') for i in [16, 20]] == record['viewport']
        record['screenshots'].append(name.name)
        record['screenshotsSha256'][name.name] = hashlib.sha256(content).hexdigest()

    def inspect():
        return call('inventoryState')

    def slots(expected):
        wait('document.querySelectorAll(".dota-inventory [data-item] canvas").length===6')
        titles = [catalog[key]['name'] + ' (Numpad' + digit + ')' for key, digit in zip(expected, '784512')]
        wait('Array.from(document.querySelectorAll(".dota-inventory [data-item]")).map(n=>n.getAttribute("aria-label")).join("|")===' + json.dumps('|'.join(titles)))
        rows = call('inspectSlots')
        assert [row['id'] for row in rows] == expected
        assert len(set(tuple(row['center']) for row in rows)) == len(rows) == 6
        for slot, row in enumerate(rows):
            item = catalog[row['id']]
            assert row['icon'] == item['icon'] and row['icon'] in manifest['assets']
            assert not row['nativeTitle'] and row['title'] == row['label'] == titles[slot], row
            assert row['pixels'] > 0 and row['channels'] == 0 and not row['text'] and row['hittable'], row
            assert row['quarter'] == [4130 + slot % 2 * 320, 3905 + slot // 2 * 305, 250, 250], row
        record['slots'].append(rows)
        return rows

    def mask(slot, raw, current, event):
        expr = 'window.dota.inspectCooldown("item",' + str(slot) + ')'
        wait(expr + '.maskPixels>0&&' + expr + '.painted')
        value = evaluate(expr)
        assert value['item'] == current and value['group'] == catalog[raw]['cooldownGroup']
        assert value['model'] == r'ui\feedback\cooldown\ui-cooldown-indicator.mdx'
        assert value['phase'] == 'stand' and value['known'] and value['remainingMs'] > 0
        assert value['beginMs'] == event['atMs'] and value['durationMs'] == catalog[raw]['active']['cooldownMs']
        assert value['gpuPaints'] > 0 and value['painted'] and not value['errors']
        record['masks'].append(value)
        return value

    def cast(slot, target=False, invalid=False):
        before = inspect()
        ident = before['ids'][slot]
        click(anchors[slot])
        if target:
            wait('window.dota.inspect().targeting.intent==="item"')
            assert inspect()['operations'] == before['operations']
            if invalid:
                point = call('invalidPoint')
                click(point)
                failed = inspect()
                assert failed['targeting']['intent'] == 'item' and failed['operations'] == before['operations']
                assert failed['mana'] == before['mana']
                record['invalid'] = {'point': point, 'targeting': failed['targeting']}
            point = call('aim', 'unit')
            if not mobile:
                browser('mouse', 'move', *point)
                wait('window.dota.inspect().targeting.mode==="target"&&window.dota.inspect().targeting.area')
            record['targets'].append({'point': point, 'item': ident, 'aim': inspect()['targeting']})
            click(point)
        wait('window.equipmentProbe.inventoryState().operations>' + str(before['operations']))
        after = inspect()
        assert after['operations'] == before['operations'] + 1
        assert after['targeting']['intent'] is None
        op = after['lastOperation']
        assert op['type'] == ('useTarget' if target else 'use') and op['arg'] == slot and op['bytes'] <= 20
        assert not target or op['target'] == after['enemy']
        event = after['item']
        assert event and event['itemId'] == ident and event['source'] == after['hero'] and event['frame'] == after['frame']
        assert event['target'] == (after['enemy'] if target else after['hero'])
        assert not event['paths'] and event['effect']['abilityId'] == catalog[ident]['active']['abilityId']
        record['actions'].append(after)
        return after

    def gpu(ident, path=None):
        model = path or catalog[ident]['active']['effects'][0]
        result = call('sampleEffect', model)
        result.update({'itemId': ident, 'model': model, 'sha256': manifest['assets'][model]['sha256']})
        record['effects'].append(result)
        assert result['roots'] > 0 and result['pixels'] >= 4 and result['maximum'] > 12, result
        return result

    chosen = call('reset', 'sven')
    assert chosen['type'] == hero['tavern']
    click(chosen['tavern'])
    command('pick-sven')
    selection = call('arrange')
    assert selection['hero'] == 'sven'
    record['initial'] = start = call('equip', loadout)
    assert start['ids'] == loadout and start['hero'] == selection['source']
    anchors = [row['center'] for row in slots(loadout)]
    assert all(value['maskPixels'] == 0 for value in evaluate('Array.from({length:6},(_,i)=>window.dota.inspectCooldown("item",i))'))
    command('skills')
    command('learn-2')
    command('back')
    command('cast-2')
    record['warcry'] = call('awaitEvent', 'cast', 2)
    wait('window.dota.inspectCooldown("ability",2).maskPixels>0')
    capture('initial')
    expected = loadout.copy()
    for index, ident in enumerate(['I05Y', 'I05Z', 'I02T']):
        expected[0] = ident
        current = cast(0)
        assert current['ids'] == expected and current['stats'] == [start['stats'][0] + (8 if index == 0 else 0), start['stats'][1] + (0 if index == 2 else -8), start['stats'][2] + (8 if index == 1 else 0)]
        assert evaluate('window.dota.inspectCooldown("item",0).maskPixels') == 0
        slots(expected)
        capture(['strength', 'intelligence', 'agility'][index])
    staff = cast(1, True, True)
    assert staff['mana'] == current['mana'] - 2500
    force_mask = mask(1, 'I0HI', 'I0HI', staff['item'])
    call('step', 4)
    halfway = inspect()
    assert abs(halfway['enemyX'] - start['enemyX'] + 300 * 256) <= 1
    gpu('I0HI', catalog['I0HI']['active']['trail']['model'])
    capture('force')
    call('step', 5)
    pushed = inspect()
    assert abs(pushed['enemyX'] - start['enemyX'] + 600 * 256) <= 1
    record['displacement'] = [start['enemyX'], halfway['enemyX'], pushed['enemyX']]
    eul = cast(2, True)
    assert eul['paused'] and eul['invulnerable'] and eul['mana'] == pushed['mana'] - 7500
    birth_ms = catalog['I08Z']['active']['art']['wind']['nativeSequences']['birth']['durationMs']
    call('step', (birth_ms + 49) // 50 + 2)
    assert inspect()['height'] > 0
    eul_mask = mask(2, 'I08Z', 'I08Z', eul['item'])
    assert mask(1, 'I0HI', 'I0HI', staff['item'])['progressPermille'] > force_mask['progressPermille']
    gpu('I08Z')
    capture('cyclone')
    replay = call('replay', 2)
    assert replay['expected'] == replay['actual'] and replay['originalSha256'] == replay['restoredSha256']
    assert replay['before'] == replay['restored']
    assert replay['visibleBefore'] and replay['visibleBefore'] == replay['visibleRestored']
    record['replay'] = replay
    assert mask(2, 'I08Z', 'I08Z', eul['item'])['identity'] == eul_mask['identity']
    assert inspect()['paused'] and inspect()['height'] > 0
    first = cast(3)
    expected[3] = 'I0G0'
    assert first['ids'] == expected and first['immune']
    slots(expected)
    call('step', 6)
    assert inspect()['scale'] > 10000
    mask(3, 'I0FZ', 'I0G0', first['item'])
    gpu('I0FZ')
    capture('avatar')
    before_mana = inspect()['mana']
    refresh = cast(4)
    assert refresh['mana'] == before_mana - 37500
    before = mask(4, 'I0AJ', 'I0AJ', refresh['item'])
    wait('[1,2,3].every(i=>window.dota.inspectCooldown("item",i).maskPixels===0)&&window.dota.inspectCooldown("ability",2).maskPixels===0')
    assert all(refresh['itemCooldowns'].get(catalog[expected[i]]['cooldownGroup'], 0) == 0 for i in [1, 2, 3])
    assert refresh['warcryUntil'] == 0
    gpu('I0AJ')
    capture('refresher')
    again = cast(3)
    expected[3] = 'I0FY'
    assert again['ids'] == expected and again['immune']
    slots(expected)
    mask(3, 'I0G0', 'I0FY', again['item'])
    click(anchors[3])
    assert inspect()['operations'] == again['operations']
    soul = cast(5)
    assert soul['hp'] == again['hp'] - 15000
    assert soul['mana'] == min(again['mana'] + 15000, again['maxMana'])
    mask(5, 'I0LL', 'I0LL', soul['item'])
    call('step', 8)
    gpu('I0LL')
    capture('soul-ring')
    call('step', eul['frame'] + 53 - inspect()['frame'])
    record['landing'] = landing = inspect()
    assert not landing['paused'] and not landing['invulnerable'] and landing['enemyHp'] < start['enemyHp']
    assert landing['height'] == start['height']
    later = mask(4, 'I0AJ', 'I0AJ', refresh['item'])
    assert later['identity'] == before['identity'] and later['progressPermille'] > before['progressPermille']
    capture('landed')
    trace = record['trace'] = call('trace')
    assert [op['type'] for op in trace['operations']] == ['pick', 'learn', 'cast', 'use', 'use', 'use', 'useTarget', 'useTarget', 'use', 'use', 'use', 'use']
    assert all(op['bytes'] <= 20 for op in trace['operations'])
    assert trace['pointers'] and all(event['trusted'] and event['kind'] == ('touch' if mobile else 'mouse') for event in trace['pointers'])
    assert not trace['errors'] and trace['lateAssetRequests'] == 0
    assert not any(kind == 'rejected' for kind, _ in trace['events'])
    record['passed'] = True


with tempfile.TemporaryDirectory(dir=OUT, prefix='session-') as temporary:
    directory = Path(temporary)
    for name in ['profile', 'tmp', 'cache', 'config', 'home', 's']:
        (directory / name).mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, HOME=str(directory / 'home'), TMPDIR=str(directory / 'tmp'), AGENT_BROWSER_HOME=str(directory / 'home'), XDG_CACHE_HOME=str(directory / 'cache'), XDG_CONFIG_HOME=str(directory / 'config'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_SCREENSHOT_DIR=str(OUT), AGENT_BROWSER_NO_VERSION_CHECK='1')
    host = None
    opened = False
    try:
        hero = combat['heroes']['sven']
        for ident in loadout:
            item = catalog[ident]
            assert item['active']['family'] in ['protection', 'mobility', 'disable']
            assert all(path in manifest['assets'] for path in [item['icon'], *item['active']['effects']])
        session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'equipment'], cwd=directory, env=env, text=True).strip()
        with (OUT / 'host.log').open('w') as log:
            host = subprocess.Popen(['node', str(ROOT / 'games/dota/tests/equipment_browser_host.mjs')], cwd=directory, env=env, stdout=subprocess.PIPE, stderr=log, text=True)
            host_info = json.loads(host.stdout.readline())
            origin = host_info['origin']
            assert host_info['combatSha256'] == report['combatSha256'] and host_info['manifestSha256'] == report['manifestSha256']
            report['clientSha256'] = host_info['clientSha256']
        assert origin.startswith('http://127.0.0.1:')
        browser('set', 'viewport', *DEVICES[args.devices[0]])
        opened = True
        browser('open', origin)
        browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
        assert not evaluate('document.querySelector("main").dataset.dotaError'), evaluate('document.querySelector(".dota-loading")?.textContent ?? document.querySelector("main").dataset.dotaError')
        endpoint = browser('get', 'cdp-url')
        for device in args.devices:
            width, height = DEVICES[device]
            browser('set', 'viewport', width, height)
            browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"', '--timeout', 8000)
            record = {'passed': False, 'device': device, 'viewport': [width, height], 'effects': [], 'screenshots': []}
            report['cases'].append(record)
            try:
                run_case(record)
            except Exception:
                record['error'] = traceback.format_exc()
                record['diagnostics'] = call('trace')
                record['diagnosticState'] = call('inventoryState')
                browser('screenshot', OUT / (device + '-failure.png'))
                raise
            finally:
                (OUT / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
            print(json.dumps({'device': device, 'passed': True}), flush=True)
        report['passed'] = True
    except Exception:
        report['error'] = traceback.format_exc()
    finally:
        if opened:
            try:
                browser('close')
            except Exception:
                report['closeError'] = traceback.format_exc()
        if host:
            host.terminate()
            host.wait(timeout=20)
        (OUT / 'result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps({key: report.get(key) for key in ['passed', 'combatSha256', 'error']}))
raise SystemExit(0 if report['passed'] else 1)
