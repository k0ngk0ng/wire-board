def overlay_sample(ev):
    sample = ev('''(()=>{
      const f=document.querySelector('iframe[title="DotA 战场"]'),frame=f.getBoundingClientRect(),d=f.contentDocument;
      const rect=(node,x=0,y=0)=>{
        const b=node.getBoundingClientRect();
        return [x+b.left,y+b.top,x+b.right,y+b.bottom].map(n=>Math.round(n*64));
      };
      const chat=document.querySelector("[data-room-fullscreen] .chat-toggle"),exit=document.querySelector("[data-room-fullscreen] [data-fullscreen-toggle]");
      const nodes=[".dota-commands",".dota-inventory",".dota-minimap",".dota-portrait-focus",".dota-hero-icon",".dota-score",'[data-resource="gold"]','[data-resource="minutes"]','[data-resource="seconds"]','[data-resource="version"]'];
      const hud=Object.fromEntries(nodes.flatMap(name=>{
        const element=d.querySelector(name);
        return element&&element.getClientRects().length?[[name,rect(element,frame.left,frame.top)]]:[];
      }));
      const hits=[...d.querySelectorAll(".dota-commands button,.dota-inventory button,.dota-score button,.dota-minimap,.dota-portrait-focus,.dota-hero-icon")].filter(n=>n.getClientRects().length).map(node=>{
        const b=node.getBoundingClientRect(),x=frame.left+b.x+b.width/2,y=frame.top+b.y+b.height/2;
        return document.elementFromPoint(x,y)===f;
      });
      return {chat:rect(chat),exit:rect(exit),hud,hits,viewport:[innerWidth,innerHeight],sequence:f.contentWindow.dota.inspect().input.sequence,opened:chat.getAttribute("aria-expanded")==="true"};
    })()''')
    for key in ['chat', 'exit']:
        left, top, right, bottom = sample[key]
        assert 0 <= left < right <= sample['viewport'][0] * 64 and 0 <= top < bottom <= sample['viewport'][1] * 64, sample
        for name, (x1, y1, x2, y2) in sample['hud'].items():
            assert right <= x1 or x2 <= left or bottom <= y1 or y2 <= top, (key, name, sample)
    assert len(sample['hits']) >= 8 and all(sample['hits']) and not sample['opened'], sample
    return sample


def verify_overlays(ev, wait, drag, click, press):
    before = overlay_sample(ev)
    x1, y1, x2, y2 = before['chat']
    start = [(x1 + x2) // 128, (y1 + y2) // 128]
    x1, y1, x2, y2 = before['hud']['.dota-commands']
    end = [(x1 + 7 * x2) // 512, (y1 + 5 * y2) // 384]
    ev('''(()=>{
      const toggle=document.querySelector("[data-room-fullscreen] .chat-toggle");
      const controller=new AbortController();
      window.dotaChatGesture=[];
      for(const name of ["pointerdown","pointermove","pointerup","pointercancel"])toggle.addEventListener(name,e=>{
        window.dotaChatGesture.push([name,e.pointerType,e.isTrusted]);
        if(name==="pointerup"||name==="pointercancel")controller.abort();
      },{capture:true,signal:controller.signal});
      return true;
    })()''')
    drag(start, end)
    gestures = ev('window.dotaChatGesture')
    assert all(event[2] for event in gestures) and {'pointerdown', 'pointermove', 'pointerup'}.issubset({event[0] for event in gestures}), gestures
    assert [event[0] for event in gestures if event[0] != 'pointermove'] == ['pointerdown', 'pointerup'], gestures
    after = overlay_sample(ev)
    assert before['sequence'] == after['sequence'], (before, after)
    click('.chat-toggle')
    wait('!!document.querySelector("[data-room-fullscreen] .chat-panel")')
    click('.chat-panel [aria-label="收起聊天"]')
    wait('!document.querySelector("[data-room-fullscreen] .chat-panel")')
    press('.dota-score button')
    wait('document.querySelector("iframe[title=\'DotA 战场\']").contentDocument.querySelector(".dota-score button")?.getAttribute("aria-expanded")==="true"')
    press('.dota-score button')
    wait('document.querySelector("iframe[title=\'DotA 战场\']").contentDocument.querySelector(".dota-score button")?.getAttribute("aria-expanded")==="false"')
    closed = overlay_sample(ev)
    assert before['sequence'] == closed['sequence'], closed
    return {'before': before, 'after': after, 'gestures': gestures, 'closed': closed}
