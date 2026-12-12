import argparse
import base64
import hashlib
import json
import os
import shutil
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[3]
out = root / '.local/dota/validation/summon-items/browser'
for name in ['profile', 'cache', 'config', 'tmp', 's', 'home']:
    (out / name).mkdir(parents=True, exist_ok=True)
env = dict(os.environ, HOME=str(out / 'home'), TMPDIR=str(out / 'tmp'), XDG_CACHE_HOME=str(out / 'cache'), XDG_CONFIG_HOME=str(out / 'config'), AGENT_BROWSER_SOCKET_DIR='s', AGENT_BROWSER_NO_VERSION_CHECK='1', AGENT_BROWSER_HOME=str(out / 'home'), AGENT_BROWSER_SCREENSHOT_DIR=str(out))
session = subprocess.check_output(['agent-browser', 'session', 'id', '--scope', 'worktree', '--prefix', 'sumitem'], cwd=out, env=env, text=True).strip()
devices = {'pc': [1280, 960], 'phone': [844, 390], 'phone-portrait': [390, 844], 'pad': [1024, 768], 'pad-portrait': [768, 1024]}
parser = argparse.ArgumentParser()
parser.add_argument('--devices', nargs='+', choices=devices, default=list(devices))
args = parser.parse_args()


def browser(*parts):
    run = subprocess.run(['agent-browser', '--session', session, '--profile', str(out / 'profile'), *map(str, parts)], cwd=out, env=env, capture_output=True, text=True, timeout=150)
    if run.returncode:
        raise RuntimeError(run.stderr or run.stdout)
    return run.stdout.strip()


def evaluate(script):
    return json.loads(browser('eval', '-b', base64.b64encode(script.encode()).decode(), '--json'))['data']['result']


def probe(name, *values):
    return evaluate('window.registeredEffects.' + name + '(' + ','.join(map(json.dumps, values)) + ')')


def click(point, mobile, right=False):
    if mobile:
        subprocess.run(['node', str(root / 'games/dota/tests/touch_input.mjs'), endpoint, origin + '/', *map(str, point)], cwd=out, env=env, check=True, timeout=20)
    else:
        browser('mouse', 'move', *point)
        browser('mouse', 'down', 'right' if right else 'left')
        browser('mouse', 'up', 'right' if right else 'left')


def native_portraits(data, units, resources):
    codes = set()
    for key in ['I05J', 'I01D']:
        codes.update(data[key]['transforms'])
    assert len(codes) == 21
    for key in ['I09T', 'I09X', 'I09Y']:
        codes.update(data[key][role] for role in ['archer', 'warrior'])
    assert len(codes) == 27
    portraits = {}
    for code in sorted(codes):
        unit = units[code]
        expected = unit['model'] if code == 'n0LE' else unit['model'][:-4] + '_portrait.mdx'
        assert unit.get('portrait') == expected and expected in resources, (code, expected, unit.get('portrait'))
        portraits[code] = expected
    return portraits


def run_device(device, record):
    width, height = devices[device]
    mobile = device != 'pc'
    browser('set', 'viewport', width, height)
    browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="' + str(width) + ',' + str(height) + '"')

    def snapshot(name):
        state = probe('summonSummary')
        record['states'][name] = state
        return state

    def tap(selector):
        browser('wait', selector, '--timeout', 4500)
        point = evaluate('(()=>{const r=document.querySelector(' + json.dumps(selector) + ').getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()')
        click(point, mobile)

    def button(name):
        tap('[data-command="' + name + '"]:not([disabled])')

    def item(slot):
        tap('[data-item="' + str(slot) + '"]')

    def command(slot, hotkey):
        if mobile:
            button('unit-cast-' + str(slot))
        else:
            browser('press', hotkey)

    def move(x, y):
        button('move')
        click(probe('groundPoint', x, y), mobile)
        probe('step', 18)

    def select(unit):
        click(probe('summonPoint', unit), mobile)
        assert evaluate('window.dota.inspect().selection?.battleId') == unit

    def sample_unit(name, unit):
        stats = probe('unitPixels', unit)
        record['pixels'][name] = stats
        assert stats['owner'] == 0 and stats['pixels'] >= 4 and stats['maximum'] > 12, stats

    def face(name, summary):
        shot = probe('selectedPortrait')
        record.setdefault('portraits', {})[name] = shot
        expected = combat['summonedUnits'][summary['code']]
        assert shot['selected'] == summary['id'] and shot['model'] == expected['model'], shot
        assert shot['portrait'] == expected['portrait'] and shot['uuid'] != shot['body'], shot
        assert shot['changed'] > 20 and shot['visible'] and shot['cameras'] > 0, shot
        return shot

    def check_name(shot, summary):
        expected = combat['summonedUnits'][summary['code']]
        assert shot['type'] == expected['id']
        assert shot['displayName'] == shot['name'] == shot['hud'] == expected['name'], shot

    def sample_effect(name, path):
        stats = probe('measure', path)
        record['pixels'][name] = dict(stats, model=path)
        assert stats['pixels'] >= 4 and stats['maximum'] > 12, stats

    def cooldown(slot, duration):
        browser('wait', '--fn', 'window.dota.inspectCooldown("owned",' + str(slot) + ').maskPixels>0', '--timeout', 3500)
        stats = evaluate('window.dota.inspectCooldown("owned",' + str(slot) + ')')
        assert stats['painted'] and stats['durationMs'] == duration and not stats['errors'], stats
        record['cooldowns'][stats['abilityId']] = stats

    def screenshot(name):
        image = out / (device + '-' + name + '.png')
        browser('screenshot', image)
        record['screenshots'][image.name] = hashlib.sha256(image.read_bytes()).hexdigest()

    def pickup(code):
        drop = probe('dropByCourier', courier, code)
        if not mobile:
            browser('mouse', 'move', *drop['screen'])
            name = json.dumps(combat['itemCatalog'][code]['name'])
            tip = '(()=>{const tip=document.querySelector(".dota-unit-tip");return !tip.hidden&&tip.textContent===' + name + '})()'
            browser('wait', '--fn', tip, '--timeout', 3000)
        click(drop['screen'], mobile, True)
        probe('step', 1)
        if not mobile:
            browser('wait', '--fn', '!' + tip, '--timeout', 3000)
            record.setdefault('clearedHover', []).append(code)

    def target(invalid, valid):
        browser('wait', '--fn', 'window.dota.inspect().targeting.intent==="owned"', '--timeout', 3200)
        before = probe('summonSummary')['operations']
        click(probe('summonPoint', invalid), mobile)
        assert evaluate('window.dota.inspect().targeting.intent') == 'owned'
        assert probe('summonSummary')['operations'] == before
        click(probe('summonPoint', valid), mobile)
        assert probe('summonSummary')['operations'] == before + 1

    tavern = probe('reset', 'sven')
    assert tavern['type'] == combat['heroes']['sven']['tavern']
    click(tavern['tavern'], mobile)
    button('pick-sven')
    assert probe('arrange')['hero'] == 'sven'
    initial = probe('prepareSummons')
    owner, enemy = initial['owner']['id'], initial['enemy']['id']
    assert initial['selected'] == owner
    item(0)
    hired = snapshot('hired')
    courier = hired['courier']['id']
    assert hired['courier']['hp'] == 7500 and hired['courier']['speed'] == 350 and not hired['owner']['inventory'][0]
    move(-820, 960)
    button('hold')
    select(courier)
    sample_unit('animal', courier)
    pickup('I045')
    cargo = snapshot('cargo')
    assert cargo['courier']['inventory'][0] == 'I045' and 'attack' not in cargo['commands']
    animal_face = face('animal', cargo['courier'])
    check_name(animal_face, cargo['courier'])
    screenshot('cargo')
    item(0)
    target(enemy, owner)
    delivery = probe('untilEvent', 'courierDelivered', courier, cargo['frame'])
    record['delivery'] = delivery
    delivered = snapshot('delivered')
    assert delivery['target'] == owner and delivered['owner']['inventory'][0] == 'I045'
    assert not any(delivered['courier']['inventory'])
    pickup('I05F')
    command(2, 'g')
    probe('step', 4)
    changed = snapshot('modelChange')
    assert changed['courier']['code'] != hired['courier']['code'] and changed['courier']['inventory'][0] == 'I05F'
    sample_unit('changed', courier)
    changed_face = face('changed', changed['courier'])
    screenshot('changed')
    pickup('I08A')
    probe('step', 4)
    upgraded = snapshot('upgraded')
    flying = upgraded['courier']
    assert upgraded['selected'] == courier and flying['id'] == courier and flying['move'] == 'fly'
    assert flying['hp'] == 15000 and flying['speed'] == 430 and flying['flyHeight'] == 240
    assert [entry for entry in flying['inventory'] if entry] == ['I05F']
    sample_unit('flying', courier)
    flying_face = face('flying', flying)
    assert len({shot['uuid'] for shot in [animal_face, changed_face, flying_face]}) == 3
    assert flying['code'] == 'e01H' and flying_face['bodyAlternate'] and flying_face['alternate'], flying_face
    assert flying_face['sequence'] == 'Portrait Alternate AlternateEx', flying_face
    check_name(changed_face, changed['courier'])
    check_name(flying_face, flying)
    command(4, 'r')
    probe('step', 3)
    accelerated = snapshot('accelerated')
    assert accelerated['courier']['speed'] == 650
    cooldown(4, 90000)
    screenshot('burst')
    command(1, 'd')
    dropped = snapshot('drop')
    assert not any(dropped['courier']['inventory']) and dropped['drops'].count('I05F') == 1
    command(3, 'f')
    assert snapshot('secretShop')['courier']['order']['x'] == -4533
    command(0, 'e')
    assert snapshot('returnHome')['courier']['order']['x'] == -6864
    tap('.dota-hero-icon')
    assert evaluate('window.dota.inspect().selection.battleId') == owner
    hero_face = probe('selectedPortrait')
    assert hero_face['portrait'] == combat['heroes']['sven']['portrait'] and not hero_face['alternate']
    assert hero_face['changed'] > 20 and hero_face['hud'] == hero_face['name']
    record['portraits']['hero'] = hero_face
    item(1)
    probe('step', 2)
    move(-1000, 960)
    units = snapshot('book')
    warrior, archer = units['warrior']['id'], units['archer']['id']
    assert units['warrior']['code'] == 'n006' and units['warrior']['sight'] == 1000
    assert units['archer']['code'] == 'n00K' and warrior != archer
    sample_unit('warrior', warrior)
    sample_unit('archer', archer)
    sample_effect('trueSight', combat['summonedUnits']['n006']['trueSightEffect']['model'])
    select(warrior)
    check_name(face('warrior', units['warrior']), units['warrior'])
    click(probe('summonPoint', enemy), mobile, True)
    proc = probe('untilEvent', 'necronomiconFeedback', warrior, probe('summonSummary')['frame'] - 1)
    record['feedback'] = proc
    assert proc['target'] == enemy and proc['mana'] == 7500 and proc['bonusHundredths'] == 4500
    screenshot('feedback')
    select(archer)
    check_name(face('archer', units['archer']), units['archer'])
    prior = snapshot('archer')
    command(0, 'r')
    target(owner, enemy)
    burn = probe('untilEvent', 'necronomiconManaBurn', archer, prior['frame'])
    record['burn'] = burn
    assert burn['target'] == enemy and burn['mana'] == 22500
    burned = snapshot('burn')
    assert any(link['type'] == 'MBUR' and link['source'] == archer and link['target'] == enemy and link['finite'] and link['painted'] and link['segments'] > 0 for link in burned['lightning']), burned
    sample_effect('manaBurn', combat['itemCatalog']['I09Y']['active']['burn']['art']['model'])
    cooldown(0, 20000)
    screenshot('burn')
    replay = probe('replay', 3)
    record['replay'] = replay
    assert replay['before'] == replay['restored'] and replay['expected'] == replay['actual']
    assert replay['originalSha256'] == replay['restoredSha256']
    poses = probe('rootedPoses')
    assert len(poses) == 20 and all(entry['alternate'] and 'alternate' in entry['sequence'].lower() for entry in poses)
    record['rootedPoses'] = poses
    trace = probe('trace')
    record['trace'] = trace
    assert [op['type'] for op in trace['operations']] == ['pick', 'use', 'move', 'hold', 'unitPickup', 'unitAbilityTarget', 'unitPickup', 'unitAbilityOrder', 'unitPickup', 'unitAbilityOrder', 'unitAbilityOrder', 'unitAbilityOrder', 'unitAbilityOrder', 'use', 'move', 'unitAttack', 'unitAbilityTarget'], trace
    assert all(op['bytes'] <= 20 for op in trace['operations'])
    assert all(entry['trusted'] and entry['kind'] == ('touch' if mobile else 'mouse') for entry in trace['pointers'])
    assert trace['pointers'] and not trace['errors'] and trace['lateAssetRequests'] == 0
    if not mobile:
        assert [entry['key'] for entry in trace['keys'] if entry['trusted']] == list('grdfer')
    record['passed'] = True


report = {'passed': False, 'scope': 'Production client, controlled initial equipment, positions, drops and clock in DotaMatch. Trusted mouse and keyboard or CDP touch. No Warcraft runtime or hardware touch measured.', 'nativeRuntimeObserved': False, 'cases': []}
host = None
try:
    data = (root / '.local/dota/assets/combat.json').read_bytes()
    report['combatSha256'] = hashlib.sha256(data).hexdigest()
    combat = json.loads(data)
    report['originalPortraits'] = native_portraits({key: item.get('active') for key, item in combat['itemCatalog'].items()}, combat['summonedUnits'], combat['resources'])
    host = subprocess.Popen(['node', 'games/dota/tests/summon_items_browser_host.mjs'], cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    origin = host.stdout.readline().strip()
    if not origin:
        raise RuntimeError(host.stderr.read())
    browser('set', 'viewport', *devices[args.devices[0]])
    browser('open', origin)
    browser('wait', '[data-dota-ready="true"],[data-dota-error="true"]', '--timeout', 110000)
    report['loadError'] = evaluate('document.querySelector("main").dataset.dotaError ? document.querySelector(".dota-loading").textContent : ""')
    assert not report['loadError'], report['loadError']
    report['snapshot'] = browser('snapshot', '-i')
    endpoint = browser('get', 'cdp-url')
    for device in args.devices:
        case = {'device': device, 'viewport': devices[device], 'passed': False, 'states': {}, 'pixels': {}, 'cooldowns': {}, 'screenshots': {}}
        report['cases'].append(case)
        run_device(device, case)
        (out / 'result.json').write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n')
    report['passed'] = True
finally:
    if host and report['cases'] and not report['passed']:
        try:
            report['lastState'] = probe('summonSummary')
            report['lastTrace'] = probe('trace')
            browser('screenshot', out / 'failure.png')
        except (RuntimeError, ValueError, KeyError):
            pass
    (out / 'result.json').write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n')
    if host:
        try:
            browser('close')
            profile = out / 'profile'
            if profile.is_dir() and not profile.is_symlink() and not (profile / 'SingletonLock').is_symlink() and profile.resolve().is_relative_to(root):
                shutil.rmtree(profile)
        finally:
            host.terminate()
            host.wait(timeout=12)
print(json.dumps({'passed': report['passed'], 'devices': len(report['cases'])}))
