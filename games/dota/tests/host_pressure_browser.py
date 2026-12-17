import json
import subprocess


def percentile(rows, n):
    return sorted(rows)[(len(rows) * n - 1) // 100] if rows else None


def pressure(player, root, env, out, report, stage, authoritative):
    player.browser('select', '.room-settings select[aria-label="准备时间"]', '30')
    player.expect(lambda row: row['seconds'] == 30)
    for count in range(1, 10):
        player.wait('document.querySelector("[data-add-bot]")?.disabled===false')
        player.browser('click', '[data-add-bot]')
        player.expect(lambda row: sum(row['bots']) == count)
    player.wait('[...document.querySelectorAll(".waiting-actions button")].some(b=>b.textContent.includes("我准备好了")&&!b.disabled)')
    player.button('我准备好了')
    player.wait('document.querySelector(".waiting-actions .gold")?.disabled===false')
    player.button('开始游戏')
    player.ready()
    stage('ten-seats')
    player.tavern('sven', 'n01B')
    player.pick('sven')
    player.until('w.dota.inspect().match.wave>0', 40000)
    player.screenshot('first-wave')
    report['initial'] = player.status()
    stage('wave')
    for label, delay, loss in [('delay-0', 0, 0), ('delay-1000', 1000, 0), ('lost-frames', 0, 1600)]:
        before = player.status()
        points = player.game('''(()=>{
          const r=f.getBoundingClientRect(),canvas=w.document.querySelector(".dota-world"),points=[];
          for(const side of [1,-1])for(const k of [2,3,4,5]){
            const x=Math.round(w.innerWidth*(10+side*k)/20);
            for(const j of [8,7,6,9,5,10]){
              const y=Math.round(w.innerHeight*j/20);
              if(w.document.elementFromPoint(x,y)!==canvas||w.dota.inspectPick(x,y))continue;
              points.push([Math.round(x+r.x),Math.round(y+r.y)]);
              break;
            }
          }
          return points;
        })()''')
        assert len(points) >= 4
        player.game('''(()=>{
          const now=()=>Math.round(w.performance.now()*1000),delay=''' + str(delay) + ''',abort=new w.AbortController(),signal=abort.signal;
          const loss=''' + str(loss) + ''',send=w.dotaPlatform.send;
          const d=w.pressure={dropped:[],inputs:[],views:[],sends:[],errors:[],samples:[],rtt:[],times:[]};
          const sent=new Map(),original=w.postMessage,post=original.bind(w);
          if(loss)w.dotaPlatform.send=function(type,value){
            if(type==="operation"&&value?.type==="hostFrame"&&d.inputs.length>=10&&now()-d.inputs[9].at<loss*1000){
              d.dropped.push(value.frame);
              return;
            }
            send.call(this,type,value);
          };
          if(delay)w.postMessage=(message,...args)=>{
            if(message?.type==="view")window.setTimeout(()=>post(message,...args),delay);
            else post(message,...args);
          };
          window.addEventListener("message",e=>{
            const v=e.data?.value;
            if(e.source===w&&e.data?.type==="operation"&&v?.type==="hostFrame"){
              sent.set(v.frame,now());
              d.sends.push([v.frame,JSON.stringify(v).length]);
            }
          },{signal});
          w.addEventListener("message",e=>{
            const v=e.data?.value;
            if(e.data?.type==="transport"&&Number.isInteger(v.latency))d.rtt.push(v.latency);
            if(e.data?.type==="rejected")d.errors.push(v);
            if(e.source!==window||e.data?.type!=="view")return;
            if(sent.has(v.frame))d.views.push([v.frame,now()-sent.get(v.frame)]);
          },{capture:true,signal});
          w.addEventListener("pointerdown",e=>{
            if(e.button===2)d.inputs.push({at:now(),x:e.clientX,y:e.clientY,trusted:e.isTrusted});
          },{capture:true,signal});
          let last=0;
          const sample=()=>{
            const time=now(),click=d.inputs.at(-1);
            d.times.push(time);
            if(click&&!click.painted&&w.dota.inspectEffects().bursts.some(b=>b.painted&&b.path.includes("confirmation")&&Math.round(Math.hypot(b.screen[0]-click.x,b.screen[1]-click.y))<=15))click.painted=now()-click.at;
            if(time-last>=100000){
              last=time;
              const n=w.dota.inspect().network;
              d.samples.push([time,n.frame,n.confirmedFrame,n.pending,n.checkpoints]);
            }
            d.loop=w.requestAnimationFrame(sample);
          };
          w.stopPressure=()=>{w.cancelAnimationFrame(d.loop);abort.abort();w.dotaPlatform.send=send;if(delay)w.postMessage=original;return d;};
          sample();
          return true;
        })()''')
        driver = root / 'games/dota/tests/host_pressure_input.mjs'
        result = subprocess.check_output(['node', str(driver), player.browser('get', 'cdp-url'), player.browser('get', 'url'), json.dumps(points)], cwd=root, env=env, timeout=60, text=True)
        trace = player.game('w.stopPressure()')
        trace['acks'] = json.loads(result)
        after = player.status()
        server = authoritative()
        (out / (label + '.json')).write_text(json.dumps(trace, ensure_ascii=False) + '\n')
        player.screenshot(label)
        samples = trace['samples']
        intervals = [b - a for a, b in zip(trace['times'], trace['times'][1:])]
        elapsed = samples[-1][0] - samples[0][0]
        painted = [e['painted'] for e in trace['inputs'] if e.get('painted')]
        row = report['states'][label] = {
            'elapsedUs': elapsed, 'gameUs': (samples[-1][1] - samples[0][1]) * 50000,
            'clicks': sum(e['trusted'] for e in trace['inputs']), 'accepted': after['sequence'] - before['sequence'],
            'confirmed': server['sequences'][0] - before['sequence'], 'players': len(server['heroes']),
            'checksum': server['checksum'], 'maxPayloadBytes': after['maxBytes'], 'dropped': len(trace['dropped']), 'rejections': trace['errors'], 'errors': after['errors'],
            'rewinds': sum(b[1] < a[1] for a, b in zip(samples, samples[1:])),
            'checkpoints': after['checkpoints'] - before['checkpoints'], 'recoveries': after['recoveries'],
            'medianLead': percentile([s[1] - s[2] for s in samples], 50), 'frames': len(intervals), 'frameP95Us': percentile(intervals, 95), 'painted': len(painted),
            'feedbackP95Us': percentile(painted, 95), 'viewP95Us': percentile([v[1] for v in trace['views']], 95),
            'ackP95Us': percentile([ack['us'] for ack in trace['acks']], 95), 'roomRttMs': percentile(trace['rtt'], 50),
            'maxMessageBytes': max((v[1] for v in trace['sends']), default=0), 'messages': len(trace['sends'])
        }
        stage(label)
    assert report['states']['delay-1000']['medianLead'] >= 19
    for label, data in report['states'].items():
        assert data['clicks'] == data['accepted'] == data['confirmed'] == 80 and data['players'] == 10, data
        assert abs(data['gameUs'] - data['elapsedUs']) * 20 <= data['elapsedUs'], data
        assert data['painted'] and data['viewP95Us'] and 0 < data['maxPayloadBytes'] <= 20, data
        assert not (data['rewinds'] or data['checkpoints'] or data['errors']), data
        if label == 'lost-frames':
            assert data['dropped'] >= 5 and len(data['rejections']) == 1, data
            assert [row['reason'] for row in data['recoveries']] == ['rejected-input'], data
        else:
            assert not (data['recoveries'] or data['rejections']), data
    report['passed'] = True
    stage('complete')
