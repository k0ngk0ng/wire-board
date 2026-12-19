import argparse
import importlib.util
import time
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / '.local/racing/fullscreen-check'
SPEC = importlib.util.spec_from_file_location('racing_browser', ROOT / 'scripts/racing/check-nfs.py')
browser = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(browser)


def measure(job):
    return job.js("""(()=>{
      const root=document.querySelector('[data-game-fullscreen-surface]');
      const canvas=root.querySelector('.racing-chase');
      const box=el=>{
        const r=el.getBoundingClientRect();
        return [r.left,r.top,r.right,r.bottom].map(x=>Math.round(x*1000));
      };
      const viewport=[0,0,innerWidth*1000,innerHeight*1000];
      const layers=['.game-fullscreen-surface','.game-fullscreen-board','.racing-board','.racing-stage','.racing-chase-wrap','.racing-chase'];
      const boxes=Object.fromEntries(layers.map(name=>[name,box(document.querySelector(name))]));
      const exit=root.querySelector('[data-fullscreen-toggle]');
      return {mode:root.dataset.roomFullscreen||'',viewport,boxes,exit:exit&&box(exit),
        native:document.fullscreenElement===root,same:window.racingOriginal===canvas,
        buffer:[canvas.width,canvas.height],scale:canvas.dataset.viewScale,pan:getComputedStyle(canvas).touchAction};
    })()""")


def key(job, label, value):
    job.native(label, [{'key': value, 'down': True}, {'wait': 110}, {'key': value, 'down': False}, {'wait': 160}])


def check_full(job, label, mode, expected=None):
    job.wait(lambda: measure(job)['mode'] == mode, 10, label)
    job.js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))))')
    state = measure(job)
    job.record(label, state)
    job.screenshot(label)
    viewport = expected or state['viewport']
    browser.require(state['same'] and state['native'] == (mode == 'native'), 'unexpected fullscreen target', state)
    for name, box in state['boxes'].items():
        area = state['viewport'] if name == '.racing-chase' else viewport
        browser.require(box == area, 'uncovered viewport '+name, state)
    browser.require([n*1000 for n in state['buffer']] == state['viewport'][2:], 'drawing buffer size', state)
    browser.require(state['scale'] == '1' and state['pan'] == 'none', 'fullscreen scaling or panning', state)
    left, top, right, bottom = state['exit']
    browser.require(viewport[0] <= left < right <= viewport[2] and viewport[1] <= top < bottom <= viewport[3], 'exit clipped', state)
    job.check(label, geometry=state)


def enter(job):
    job.browser('scrollintoview', '[data-fullscreen-enter]')
    job.browser('click', '[data-fullscreen-enter]')
    job.wait(lambda: job.js("!!document.querySelector('[data-room-fullscreen]')"))


def leave(job, escape):
    if escape:
        job.browser('press', 'Escape')
    else:
        job.browser('click', 'button[aria-label="退出全屏"]')
    job.wait(lambda: not measure(job)['mode'], 8, 'fullscreen exit')


def touch_exit(job,width,height):
    job.native('touch-exit-'+str(width), [
        {'wait':350},
        {'touch':'touchStart','points':[{'selector':'button[aria-label="退出全屏"]','id':1}]},
        {'wait':90},{'touch':'touchEnd','points':[]},{'wait':240}
    ],width=width,height=height,touch=True)
    job.wait(lambda: not measure(job)['mode'], 8, 'touch fullscreen exit')
    browser.require(measure(job)['same'], 'touch exit replaced canvas')
    job.check('touch exit')


def check_mobile_chrome(job):
    job.browser('set','viewport','1172','852')
    job.wait(lambda: measure(job)['viewport'] == [0,0,1172000,852000])
    job.js("""(()=>{
      const old=[];
      function replace(rules){
        for (const rule of rules){
          if(rule.cssRules) replace(rule.cssRules);
          if(!rule.style)continue;
          for (const property of ['height','--racing-view-height']){
            if(rule.style.getPropertyValue(property).trim()!=='100dvh')continue;
            old.push([rule.style,property]);
            rule.style.setProperty(property,'736px');
          }
        }
      }
      for(const sheet of document.styleSheets)replace(sheet.cssRules);
      window.restoreRacingUnits=()=>old.forEach(([style,property])=>style.setProperty(property,'100dvh'));
      return old.length;
    })()""")
    enter(job)
    check_full(job, 'stale-browser-height', 'page', [0,0,1172000,852000])
    for top, height in [(0,736),(116,736),(0,852)]:
        job.js(f"""(()=>{{
          const viewport=window.visualViewport;
          Object.defineProperties(viewport,{{offsetTop:{{value:{top},configurable:true}},height:{{value:{height},configurable:true}}}});
          viewport.dispatchEvent(new Event('resize'));
          viewport.dispatchEvent(new Event('scroll'));
          return true;
        }})()""")
        check_full(job, f'visible-{top}-{height}', 'page', [0,top*1000,1172000,(height+top)*1000])
    job.browser('set', 'viewport', '879', '639')
    for top in (0,87):
        job.js(f'''(()=>{{
          Object.defineProperties(visualViewport,{{offsetTop:{{value:{top},configurable:true}},height:{{value:552,configurable:true}}}});
          visualViewport.dispatchEvent(new Event('resize'));
          return true;
        }})()''')
        result = job.native('phone-offset-'+str(top), [
            {'wait':350},{'read':'visible'},{'shot':'visible'}
        ], width=879, height=639, touch=True)
        state = next(row['data'] for row in result['samples'] if row['name']=='visible')
        rect = state['canvas']['rect']
        browser.require([round(rect[key]*1000) for key in ['left','top','right','bottom']]==[0,0,879000,639000],'phone window',rect)
        browser.require(state['pointer']['coarse'],'touch pointer required')
        job.check('phone browser offset', top=top, canvas=rect)
    job.js("delete visualViewport.offsetTop;delete visualViewport.height;window.restoreRacingUnits();visualViewport.dispatchEvent(new Event('resize'));true")
    touch_exit(job,879,639)


def verify(job):
    job.start_fixture()
    job.api('/admin/games/racing', {'enabled': True})
    job.browser('reload')
    job.browser('wait', '.lobby-create:not([disabled])')
    job.browser('click', '.lobby-create')
    job.browser('fill', 'input[aria-label="搜索可选游戏"]', '极品飞车')
    job.browser('click', '.choose-games button')
    job.browser('wait', 'select[aria-label="车型"]')
    job.browser('select', 'select[aria-label="车型"]', 'tesla')
    job.wait(lambda: job.room()['options']['vehicles'][0] == 'tesla')
    job.command('add_bot')
    job.command('ready')
    job.command('start')
    job.wait(lambda: job.js("!!document.querySelector('canvas[data-vehicle=tesla]') && !document.querySelector('[data-game-loading]')"), 90, 'first frame')
    job.wait(lambda: job.room()['game']['data']['phase'] == 'racing')
    job.js("window.racingOriginal=document.querySelector('.racing-chase');true")
    job.browser('set', 'viewport', '1680', '945')
    for mode in ('native','page'):
        if mode == 'page':
            job.js("""(()=>{const root=document.querySelector('[data-game-fullscreen-surface]');
                Object.defineProperty(root,'requestFullscreen',{value:()=>Promise.reject(new Error('fullscreen unavailable'))});
                return true})()""")
            check_mobile_chrome(job)
            job.browser('set', 'viewport', '1680', '945')
        for index, scale in enumerate(['1','0.82','0.65']):
            label = mode+'-'+scale
            job.browser('focus', '.racing-chase')
            if index:
                key(job, label+'-shrink', 'F11')
            job.wait(lambda: measure(job)['scale'] == scale, 6, 'window size '+label)
            before = measure(job)
            enter(job)
            check_full(job, label, mode)
            if index == 0:
                drive=job.native(label+'-drive',[
                    {'key':'w','down':True},{'wait':300},{'read':'drive'},
                    {'key':'w','down':False},{'wait':200},{'read':'release'}])
                levels={row['name']:row['data']['controls']['throttle'] for row in drive['samples']}
                browser.require(levels['drive']=='1' and levels['release']=='0' and drive['ackMetrics']['count']>0,'keyboard drive',levels)
            if index == 1:
                key(job, label+'-smaller', 'F11')
                check_full(job, label+'-key', mode)
                key(job, label+'-larger', 'F12')
            leave(job, index != 1)
            job.wait(lambda: measure(job)['boxes']['.racing-chase'] == before['boxes']['.racing-chase'], 6, 'restore '+label)
            browser.require(measure(job)['same'], 'canvas replaced')
            browser.require(measure(job)['pan']=='pan-y', 'window scrolling was not restored')
            job.check('restore '+label, scale=scale)
        job.browser('focus', '.racing-chase')
        for i in range(2):
            key(job, mode+'-grow-'+str(i), 'F12')
    enter(job)
    for width,height in [(320,740),(844,390),(820,1080),(1180,744)]:
        job.browser('set','viewport',str(width),str(height))
        label = 'page-'+str(width)
        job.wait(lambda: measure(job)['viewport'][2:] == [width*1000,height*1000])
        check_full(job, label, 'page')
        result = job.native(label+'-touch', [
            {'wait':300},
            {'touch':'touchStart','points':[{'selector':'.racing-throttle','id':1},{'selector':'button[aria-label="向右转向"]','id':2}]},
            {'wait':270},{'read':'drive'},{'shot':'held'},{'touch':'touchCancel','points':[]},{'wait':200},{'read':'release'}
        ], width=width, height=height, touch=True)
        states={row['name']:row['data'] for row in result['samples']}
        for phase, value in [('drive','1'),('release','0')]:
            state=states[phase]
            browser.require(all(state['controls'][key] == value for key in ['steer','throttle']), 'touch input', state['controls'])
            rect=state['canvas']['rect']
            browser.require([round(rect[key]*1000) for key in ['left','top','right','bottom']]==[0,0,width*1000,height*1000], 'touch coverage',rect)
        job.check(label+' multitouch')
    touch_exit(job,1180,744)
    job.report['passed'] = True


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--dist', default='.local/racing/fullscreen-check/dist')
    args=parser.parse_args()
    OUTPUT.mkdir(parents=True,exist_ok=True)
    out=OUTPUT/'browser'/str(time.time_ns())
    job=browser.Acceptance(SimpleNamespace(base=None,out=str(out),dist=args.dist,phase='fullscreen',build_identity=None))
    print(out.relative_to(ROOT),flush=True)
    try:
        verify(job)
    finally:
        job.finish()


if __name__ == '__main__':
    main()
