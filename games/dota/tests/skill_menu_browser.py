import argparse
import hashlib
import json
from pathlib import Path
import traceback

from level_up_browser import DEVICES, LevelBrowser


directory = Path(__file__).resolve().parents[3] / '.local/dota/validation/camera-61/skills'
parser = argparse.ArgumentParser()
parser.add_argument('--label', choices=['red', 'check', 'final'], default='final')
parser.add_argument('--devices', choices=DEVICES, nargs='+', default=list(DEVICES))
args = parser.parse_args()
page = LevelBrowser(args.label, directory)
reference = directory.parents[1] / 'native/original/sven-selected.png'
page.report['reference'] = hashlib.sha256(reference.read_bytes()).hexdigest()


def view(name, points, learning=False, stage=''):
    result = page.record(name, 'skillMenuState', stage)
    page.check(result['points'] == points and result['quick'] == (str(points) if points else None), name+'-points')
    page.check(result['back'] == learning and bool(result['learning']) == learning and not any(row['count'] for row in result['learning']), name+'-page')
    button, overlay, number = result['rects']
    if learning:
        page.check(not button and not overlay and not number, name+'-no-count-over-skill')
        return result
    page.check(result['button'] == '2 / 4' and result['source']['different'] == 0, name+'-red-plus')
    if points:
        page.check(result['count'] == str(points) and result['overlay'] and result['overlay']['width'] == result['overlay']['height'] == 32 and
                   result['overlay']['pixels'] and result['overlay']['different'] == 0, name+'-art')
        page.check(result.get('style') and result['style'][0].startswith('"DotA Master"') and result['style'][1:] ==
                   ['18px', 'rgb(255, 255, 255)', 'rgba(0, 0, 0, 0)', 'none'], name+'-master-font')
        page.check(overlay and number and [round(v*4) for v in overlay[2:]] == [125, 125] and
                   [round((overlay[i]+overlay[i+2]-button[i]-button[i+2])*4) for i in range(2)] == [0, 0] and
                   [round((number[i]-overlay[i])*4) for i in range(2)] == [0, 5] and number[2:] == overlay[2:], name+'-geometry')
    else:
        page.check(overlay is None and number is None, name+'-empty')
    return result


def pick(key):
    page.tap(page.probe('reset', key)['tavern'])
    page.button('pick-'+key)


def assert_trace(order):
    trace = page.probe('trace')
    page.row.setdefault('traces', []).append(trace)
    actual = [(op['type'], op['arg']) for op in trace['operations'] if op['type'] != 'pick']
    assert actual == [('learn', slot) for slot in order], actual
    assert not trace['errors'] and not trace['lateAssetRequests']
    assert all(0 < op['bytes'] <= 20 for op in trace['operations'])
    assert all(p['trusted'] and p['kind'] == ('touch' if page.mobile else 'mouse') for p in trace['pointers'])


def exercise(device):
    page.mobile = device != 'pc'
    width, height = DEVICES[device]
    page.row = {'device': device, 'case': 'learning', 'screenshots': {}, 'viewport': [width, height], 'checks': {}}
    page.report['cases'].append(page.row)
    page.browser('set', 'viewport', width, height)
    page.browser('wait', '--fn', 'window.dota.inspectLayout().viewport.join(",")==="'+str(width)+','+str(height)+'"')
    pick('sven')
    view('first', 1)
    page.shot('one')
    page.probe('panelEvent', 'xp', 500)
    count = view('three', 3)
    page.tap(count['point']) if count['point'] else page.button('skills')
    view('entered', 3, True)
    page.command('learn-0', 't')
    after = view('kept', 2, True)
    page.shot('kept')
    if not after['back']:
        return
    page.button('back')
    view('returned', 2)
    page.command('skills', 'o')
    page.command('learn-0', 't')
    next_row = view('level-limit', 1, True)
    assert not next_row['learning'][0]['available'] and next_row['learning'][4]['available']
    if not page.mobile:
        page.browser('press', 't')
        view('rejected', 1, True)
    page.command('learn-4', 'u')
    spent = view('spent', 0)
    assert spent['skills'] == [2, 0, 0, 0] and spent['attributes'] == 1
    page.button('skills')
    locked = view('inspect', 0, True)
    assert not any(option['available'] for option in locked['learning'])
    page.command('back', 'Escape')
    view('closed', 0)
    assert_trace([0, 0, 4])
    pick('sven')
    view('limited', 2, stage='last')
    page.button('skills')
    page.button('learn-0')
    view('no-choice', 1)
    assert_trace([0])
    pick('invoker')
    page.probe('arrange')
    view('multiple', 25)
    page.shot('multiple')
    page.button('skills')
    page.button('learn-0')
    left = view('no-attributes', 24, True)
    assert len(left['learning']) == 4
    page.button('back')
    view('remaining', 24)
    assert_trace([0])
    page.row['passed'] = all(page.row['checks'].values())
    page.save()


try:
    page.start(args.devices[0])
    for device in args.devices:
        exercise(device)
    page.report['passed'] = not page.report['failures'] and all(r.get('passed') for r in page.report['cases'])
except Exception:
    page.report['error'] = traceback.format_exc()
    if page.report['cases']:
        page.shot('failure')
finally:
    page.stop()
    page.save()
print(json.dumps({key: page.report.get(key) for key in ['passed', 'failures', 'error']}))
assert page.report['passed']
