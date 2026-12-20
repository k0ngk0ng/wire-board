import argparse
import importlib.util
import json
import os
import time
import uuid
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / '.local/racing/imports'
spec = importlib.util.spec_from_file_location('racing_browser', ROOT / 'scripts/racing/check-nfs.py')
browser = importlib.util.module_from_spec(spec)
spec.loader.exec_module(browser)


def verify(job, night, vehicle):
    job.start_fixture()
    job.api('/admin/games/racing', {'enabled': True})
    job.browser('reload')
    job.browser('wait', '.lobby-create:not([disabled])')
    job.browser('click', '.lobby-create')
    job.browser('fill', 'input[aria-label="搜索可选游戏"]', '极品飞车')
    job.browser('click', '.choose-games button')
    job.browser('wait', 'select[aria-label="车型"]')
    if night:
        job.browser('select', 'select[aria-label="时段"]', 'night')
        job.wait(lambda: job.room()['options']['timeOfDay'] == 'night')
    job.command('add_bot')
    job.browser("open", job.base, name="peer")
    job.session("peer")["opened"] = True
    job.api('/register', {'name':'车友'+job.run[-4:], 'password':'racing-browser-test-only', 'invite':'racing-browser'}, name='peer')
    room = job.room()
    job.api('/rooms/'+room['id'], {'type':'join', 'version':room['version'], 'nonce':uuid.uuid4().hex}, name='peer')
    job.browser('reload', name='peer')
    job.browser('wait', '.waiting-layout', name='peer')
    names = {'tesla':'Model S Plaid', 'mustang':'Mustang Dark Horse', 'veyron':'Veyron Super Sport'}
    imported = {'evo10':'Lancer Evolution X', 'spyderrs':'718 Spyder RS', 'octavia':'Octavia Combi', 'model3':'Model 3', 'ae86':'AE86'}
    resources = json.loads((ROOT / 'assets/resources.json').read_bytes())['files']
    origin = os.getenv('CDN_ORIGIN', '').rstrip('/')
    names.update(imported)
    for ident in [k for k in names if k != vehicle] + [vehicle]:
        job.browser('select', 'select[aria-label="车型"]', ident)
        job.wait(lambda: job.room()['options']['vehicles'][0] == ident)
        for session, selector in [('main', '[data-racing-preview=vehicle]'), ('peer', f'[data-racing-seat-vehicle={ident}] img')]:
            job.wait(lambda: job.js(f"""(()=>{{const i=document.querySelector('{selector}');return i?.complete&&i.naturalWidth>=300&&i.alt.includes('{names[ident]}')}})()""",session),description=ident+' preview '+session)
            if ident in imported and origin:
                key = resources[f'games/racing/assets/public/racing/v3/previews/cars/{ident}.webp']['key']
                url = job.js(f"document.querySelector('{selector}').currentSrc", session)
                browser.require(url == origin + '/' + key, 'unexpected preview URL for ' + ident)
        job.check('preview and peer badge', vehicle=ident)
    job.screenshot('peer','peer')
    job.command('leave', name='peer')
    for width in (320, 1280):
        job.browser('set', 'viewport', str(width), '900')
        job.browser('scrollintoview', '.racing-preparation')
        job.wait(lambda: job.js("document.documentElement.scrollWidth<=innerWidth"))
        job.screenshot('selection-' + str(width))
    browser.require(not job.js("performance.getEntriesByType('resource').some(r=>r.name.includes('.glb')||['tesla','mustang','veyron'].some(id=>r.name.includes(id+'.webp')))"), 'unexpected car downloads')
    job.check('room previews', vehicle=vehicle, widths=[320, 1280])
    job.js('performance.clearResourceTimings();true')
    job.command('ready')
    job.command('start')
    job.wait(lambda: job.js(f"!!document.querySelector('canvas[data-vehicle={vehicle}][data-classic]') && !document.querySelector('[data-game-loading]')"), 90, 'first car frame')
    job.wait(lambda: job.room()['game']['data']['phase'] == 'racing')
    if vehicle in imported:
        requested = job.js("performance.getEntriesByType('resource').map(r=>r.name).filter(u=>u.includes('/cars/')&&u.endsWith('.glb'))")
        browser.require(any('/cars/'+vehicle+'.glb' in url for url in requested), 'missing selected model', requested)
        browser.require(not any('/cars/'+other+'.glb' in url for other in imported if other!=vehicle for url in requested), 'unselected car loaded', requested)
        job.check('selected imported car', vehicle=vehicle, requests=requested)
    job.js('performance.clearResourceTimings();true')
    job.browser('scrollintoview', '.racing-chase')
    launch = job.native('keyboard', [
        {'scrollTo':'.racing-chase'}, {'wait':250}, {'nativeClick':'.racing-chase'},
        {'key':'w','down':True}, {'wait':1750}, {'read':'driving'}, {'shot':'chase'},
        {'key':'w','down':False}, {'wait':140}, {'read':'coast'}
    ])
    car = next(row['data']['room']['game']['data']['cars'][0] for row in launch['samples'] if row['name']=='driving')
    browser.require(car['vehicle']==vehicle and round(car['speed']) > 60, 'keyboard launch',car)
    for mode in (1, 2, 3, 0):
        job.native('switch-'+str(mode), [{'key':'c', 'down':True}, {'wait':70}, {'key':'c','down':False}, {'wait':200}])
        job.wait(lambda: job.js(f'Number(document.querySelector(".racing-chase").dataset.cameraMode)==={mode}'), 5, 'camera')
        if mode == 3:
            browser.require(job.js('JSON.parse(document.querySelector(".racing-chase").dataset.cockpitDynamics).some(p=>p.kind==="steering")'), 'steering missing')
        if mode:
            job.screenshot('camera-' + str(mode))
    if vehicle in imported:
        driving = next(row['data'] for row in launch['samples'] if row['name']=='driving')
        voices = [v['key'] for channel in driving['continuous'] for v in channel['voices']]
        browser.require('racing-engine-'+vehicle+'-0' in voices, 'missing synthesized engine', voices)
        job.check('engine channel', vehicle=vehicle, voices=voices)
    job.check('driving and four cameras', car=job.room()['game']['data']['cars'][0])
    for width, height in [(320, 844), (1024, 768)]:
        result = job.native('touch-' + str(width), [
            {'wait': 300}, {'scrollTo': '.racing-chase'}, {'wait': 300},
            {'touch': 'touchStart', 'points': [{'selector': '.racing-throttle', 'id': 1}, {'selector': 'button[aria-label="向右转向"]', 'id': 2}]},
            {'wait': 400}, {'read': 'pressed'}, {'shot': 'drive'},
            {'touch': 'touchCancel', 'points': []}, {'wait': 250}, {'read': 'released'},
        ], width=width, height=height, touch=True)
        states = {row['name']:row['data'] for row in result['samples']}
        browser.require(all(states[phase]['controls'][key] == value for key in ('steer', 'throttle') for phase, value in [('pressed', '1'), ('released', '0')]), 'pedal state', states)
        browser.require(result['ackMetrics']['count'] > 0 and all(int(code) < 400 for code in result['ackMetrics']['statuses']), 'control acknowledgement', result['ackMetrics'])
        job.check('multitouch and cancellation', width=width, acknowledgements=result['ackMetrics'])
    requests = job.js("performance.getEntriesByType('resource').filter(r=>r.name.includes('/racing/v3/')&&r.transferSize>0).map(r=>r.name)")
    browser.require(not requests, 'additional racing downloads', requests)
    job.check('no driving asset downloads', requests=requests)
    job.report['passed'] = True


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--vehicle', choices=['tesla','mustang','veyron','evo10','spyderrs','octavia','model3','ae86'],default='tesla')
    parser.add_argument('--night', action='store_true')
    parser.add_argument('--dist', default='.local/racing/imports/dist')
    args = parser.parse_args()
    OUTPUT.mkdir(parents=True, exist_ok=True)
    out = OUTPUT / args.vehicle / ('night' if args.night else 'day') / str(time.time_ns())
    job = browser.Acceptance(SimpleNamespace(base=None, out=str(out), dist=args.dist, phase=args.vehicle, build_identity=None))
    print(out.relative_to(ROOT), flush=True)
    try:
        verify(job, args.night, args.vehicle)
    finally:
        job.finish()


if __name__ == '__main__':
    main()
