import assert from "node:assert/strict";

export async function verifyResponsiveSwap(harness, device, move, delayMs, reject) {
  const { cdp, socket, evaluate, waitFor, current, centerPair, check, idle, screen } = harness;
  const before = (await current()).game.data;
  const [start, end] = await centerPair(move.a, move.b);
  const firstId = before.board[move.a].id;
  const secondId = before.board[move.b].id;
  const name = `${device.name}-${reject ? "rejected" : "accepted"}-${delayMs}ms`;
  let held;
  let accept;
  const intercepted = new Promise(resolve => { accept = resolve; });
  const listener = event => {
    const message = JSON.parse(String(event.data));
    if (message.method !== "Fetch.requestPaused") return;
    let body;
    try { body = JSON.parse(message.params.request.postData ?? "{}"); } catch {}
    if (!held && message.params.request.method === "POST" && body?.type === "action" && body.action?.type === "swap") {
      held = message.params.requestId;
      accept(body.action);
    } else void cdp("Fetch.continueRequest", { requestId: message.params.requestId });
  };
  socket.addEventListener("message", listener);
  await evaluate(`(() => {const probe={calls:[],frames:[],pointerAt:0,running:true,restore:Element.prototype.animate};window.runeSwapProbe=probe;Element.prototype.animate=function(frames,options){if(this.matches('.rm-stone'))probe.calls.push({id:Number(this.dataset.runeId),at:Math.round(performance.now()),duration:options.duration});return probe.restore.call(this,frames,options)};const pointer=event=>{if(event.isTrusted&&event.target.closest?.('.rm-grid'))probe.pointerAt=Math.round(performance.now())};document.addEventListener('pointermove',pointer,true);probe.pointer=pointer;const frame=()=>{if(!probe.running)return;const stone=document.querySelector('[data-rune-id="${firstId}"]');if(stone){const r=stone.getBoundingClientRect();probe.frames.push({at:Math.round(performance.now()),x:Math.round(r.x*1000),y:Math.round(r.y*1000)})}requestAnimationFrame(frame)};requestAnimationFrame(frame)})()`);
  await cdp("Fetch.enable", { patterns: [{ urlPattern: "*/api/rooms/*", requestStage: "Request" }] });
  try {
    if (device.touch) {
      await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ id: 1, ...start }] });
      await cdp("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ id: 1, ...end }] });
    } else {
      await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...start });
      await cdp("Input.dispatchMouseEvent", { type: "mousePressed", ...start, button: "left", clickCount: 1 });
      await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...end, button: "left", buttons: 1 });
    }
    const sent = await Promise.race([intercepted, new Promise((resolve, rejectTimeout) => setTimeout(() => rejectTimeout(Error("drag did not submit before pointer release")), 5000))]);
    check(`${name}-drag-submitted-before-release`, sent.a === move.a && sent.b === move.b, sent);
    await waitFor("!!document.querySelector('[data-runemaster-predicting=\"true\"]')");
    await evaluate(`new Promise(resolve=>setTimeout(resolve,${delayMs}))`);
    const preview = await evaluate(`(() => {const probe=window.runeSwapProbe;const stone=document.querySelector('[data-rune-id="${firstId}"]');const r=stone.getBoundingClientRect();const calls=probe.calls.filter(call=>call.id===${firstId}||call.id===${secondId});return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),calls,pointerAt:probe.pointerAt,frames:probe.frames}})()`);
    check(`${name}-immediate-local-motion`, preview.calls.length === 2 && preview.calls.every(call => call.duration === 160 && call.at - preview.pointerAt >= 0 && call.at - preview.pointerAt <= 64), { calls: preview.calls, pointerAt: preview.pointerAt });
    check(`${name}-settled-before-acknowledgement`, Math.abs(preview.x - end.x) <= 1 && Math.abs(preview.y - end.y) <= 1 && (await current()).game.data.moves === before.moves, { position: { x: preview.x, y: preview.y }, destination: end, frames: preview.frames });
    await screen(name + "-pending");
    if (device.touch) await cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    else await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", ...end, button: "left", clickCount: 1 });
    if (reject) await cdp("Fetch.fulfillRequest", { requestId: held, responseCode: 409, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify({ error: "本次交换被验收服务器拒绝" })).toString("base64") });
    else await cdp("Fetch.continueRequest", { requestId: held });
    held = null;
    await cdp("Fetch.disable");
    if (!reject) await waitFor(`fetch('/api/state').then(r=>r.json()).then(s=>s.room.game.data.moves===${before.moves + 1})`);
    await idle();
    const after = (await current()).game.data;
    const result = await evaluate(`(() => {const r=document.querySelector('[data-rune-id="${firstId}"]').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),calls:window.runeSwapProbe.calls.filter(call=>call.id===${firstId}||call.id===${secondId}),predicting:document.querySelector('[data-runemaster-phase]').dataset.runemasterPredicting}})()`);
    if (reject) {
      check(`${name}-smooth-authoritative-rollback`, after.moves === before.moves && after.spirit === before.spirit && JSON.stringify(after.board) === JSON.stringify(before.board) && result.calls.length === 4 && Math.abs(result.x - start.x) <= 1 && Math.abs(result.y - start.y) <= 1, result);
      await screen(name + "-rollback");
    } else check(`${name}-acknowledgement-never-replays-swap`, after.moves === before.moves + 1 && result.calls.length === 2 && result.predicting === "false", result);
    return { name, delayMs, rejected: reject, calls: result.calls, frames: preview.frames };
  } finally {
    if (held) try { await cdp("Fetch.continueRequest", { requestId: held }); } catch {}
    try { await cdp("Fetch.disable"); } catch {}
    socket.removeEventListener("message", listener);
    await evaluate("(() => {const probe=window.runeSwapProbe;if(!probe)return;probe.running=false;Element.prototype.animate=probe.restore;document.removeEventListener('pointermove',probe.pointer,true)})()");
  }
}

export async function verifyMenuActions(harness, device) {
  const { current, clickNamed, waitFor, evaluate, browser, check, idle, screen, cdp } = harness;
  const before = (await current()).game.data;
  check(`${device.name}-normal-room-save-retained`, await evaluate("!!document.querySelector('.saved-game-control')&&!document.querySelector('.saved-game-control').closest('[data-game-fullscreen-surface]')"), {});
  await clickNamed("^全屏$");
  await waitFor("!!document.querySelector('[data-room-fullscreen]')");
  check(`${device.name}-fullscreen-has-no-public-save`, await evaluate("!document.querySelector('[data-room-fullscreen] .game-fullscreen-toolbar .saved-game-control')"), {});
  await clickNamed("^游戏菜单$");
  await waitFor("!!document.querySelector('[role=dialog][aria-label=\"RuneMaster 游戏菜单\"]')");
  const originalAudio = await waitFor("(() => {const music=[...document.querySelectorAll('audio[data-platform-music]')].find(audio=>!audio.paused&&!audio.muted);if(!music)return false;const preferences=JSON.parse(localStorage.getItem('runemaster-audio-v1')||'null');return {volumeMilli:Math.round(music.volume*1000),time:Math.round(music.currentTime*1000),volumeBasisPoints:preferences?.musicVolumeBasisPoints??7000}})()");
  const expectedMusicVolume = Math.round(originalAudio.volumeMilli * 3500 / originalAudio.volumeBasisPoints);
  await clickNamed("^玩法速查$");
  await waitFor("!!document.querySelector('.rm-menu-rule-content')");
  const help = await evaluate("(() => {const region=document.querySelector('.rm-menu-rule-content');const text=getComputedStyle(region.querySelector('p'));const surface=getComputedStyle(region);const r=region.getBoundingClientRect();const title=document.querySelector('.rm-menu-dialog h2').getBoundingClientRect();const back=document.querySelector('.rm-menu-dialog button').getBoundingClientRect();return {text:text.color,background:surface.backgroundColor,fontMilli:Math.round(parseFloat(text.fontSize)*1000),layout:title.bottom<=r.top&&r.bottom<=back.top&&back.bottom<=innerHeight}})()");
  check(`${device.name}-live-rules-readable`, help.text === "rgb(35, 22, 13)" && help.background === "rgb(244, 229, 192)" && help.fontMilli >= 14000 && help.layout, help);
  await screen(device.name + "-rules");
  await clickNamed("^返回菜单$");
  await clickNamed("^重新开始本局$");
  check(`${device.name}-restart-confirmation-default-cancel`, await evaluate("document.activeElement?.textContent.trim()==='取消'"), {});
  await clickNamed("^取消$");
  check(`${device.name}-cancel-preserves-challenge`, (await current()).game.data.session === before.session && (await current()).game.data.moves === before.moves, {});
  await clickNamed("^声音设置$");
  for (const [label, value] of [["音乐音量", 35], ["音效音量", 25]]) {
    await browser("focus", `[aria-label='${label}']`);
    await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Home", code: "Home", windowsVirtualKeyCode: 36 });
    await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Home", code: "Home", windowsVirtualKeyCode: 36 });
    for (let index = 0; index < value; index++) {
      await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
      await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
    }
  }
  await clickNamed("^返回菜单$");
  await clickNamed("^继续游戏$");
  await idle();
  const volume = await waitFor(`(() => {const music=[...document.querySelectorAll('audio[data-platform-music]')].find(audio=>!audio.paused&&Math.round(audio.volume*1000)===${expectedMusicVolume});return music?{volumeMilli:Math.round(music.volume*1000),time:Math.round(music.currentTime*1000)}:false})()`);
  check(`${device.name}-menu-music-volume-effective`, volume.volumeMilli === expectedMusicVolume && volume.time >= originalAudio.time, { ...volume, previous: originalAudio, expectedMusicVolume });
  await clickNamed("^游戏菜单$");
  await clickNamed("^重新开始本局$");
  await clickNamed("^确认重新开始$");
  await waitFor(`fetch('/api/state').then(r=>r.json()).then(s=>s.room.game.data.session!==${JSON.stringify(before.session)})`);
  await idle();
  const restarted = (await current()).game.data;
  check(`${device.name}-menu-restart-keeps-goal-and-difficulty`, restarted.score === 0 && restarted.moves === 0 && restarted.spirit === restarted.initialSpirit && restarted.lives === restarted.continueLimit && restarted.target === before.target && restarted.difficulty === before.difficulty, { difficulty: restarted.difficulty, target: restarted.target, spirit: restarted.spirit, lives: restarted.lives });
  await clickNamed("^游戏菜单$");
  await screen(device.name + "-menu");
  await clickNamed("^保存并退出$");
  await waitFor("fetch('/api/state').then(r=>r.json()).then(s=>!s.room&&s.saves?.some(save=>save.kind==='runemaster'))");
  const saved = await evaluate("fetch('/api/state').then(r=>r.json()).then(s=>s.saves.find(save=>save.kind==='runemaster'))");
  assert.ok(saved?.id);
  const resume = await evaluate(`fetch('/api/saves/'+${JSON.stringify(saved.id)}+'/resume',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).then(r=>({ok:r.ok,status:r.status}))`);
  check(`${device.name}-menu-save-resume`, resume.ok, resume);
  await browser("reload");
  await idle();
  const resumed = (await current()).game.data;
  check(`${device.name}-menu-save-keeps-progress-and-options`, resumed.session === restarted.session && resumed.target === restarted.target && resumed.difficulty === restarted.difficulty && JSON.stringify(resumed.board) === JSON.stringify(restarted.board), { target: resumed.target, difficulty: resumed.difficulty });
}

export async function verifySpiritPalette(harness, manifest, device) {
  const { evaluate, current, check, screen } = harness;
  const state = (await current()).game.data;
  const textures = ["daguz", "laguz", "eiwaz", "kenaz", "nautiz"];
  const glyphs = ["yellow", "blue", "green", "red", "magenta"];
  const halos = ["y", "b", "g", "r", "m"];
  const entries = new Map(manifest.entries.map(entry => [entry.id, entry]));
  const expected = state.board.filter(stone => stone.spirit).map(stone => ({ id: stone.id, color: stone.color, body: entries.get(textures[stone.color]), glyph: entries.get(`${glyphs[stone.color]}_${String(stone.spiritLife).padStart(2, "0")}`), halo: entries.get(`effect_${halos[stone.color]}`) }));
  const observed = await evaluate("[...document.querySelectorAll('.rm-stone-spirit')].map(stone=>{const body=stone.querySelector('.rm-stone-art');const glyph=stone.querySelector('.rm-spirit-glyph');const halo=stone.querySelector('.rm-spirit-halo');const r=stone.getBoundingClientRect();const h=halo?.getBoundingClientRect();return {id:Number(stone.dataset.runeId),body:body?.currentSrc,glyph:glyph?.currentSrc,halo:halo?.currentSrc,blend:halo?getComputedStyle(halo).mixBlendMode:'',glyphBlend:glyph?getComputedStyle(glyph).mixBlendMode:'',haloWidth:h?Math.round(h.width/r.width*104):0,haloHeight:h?Math.round(h.height/r.height*106):0}})");
  const matches = (url, entry) => Boolean(url && entry && (new URL(url).pathname === entry.path || new URL(url).pathname.endsWith('/' + entry.key.split('/').at(-1))));
  check(`${device.name}-native-spirit-palette-and-additive-layers`, observed.length === expected.length && expected.every(item => { const actual = observed.find(stone => stone.id === item.id); return actual && matches(actual.body, item.body) && matches(actual.glyph, item.glyph) && matches(actual.halo, item.halo) && actual.blend === "plus-lighter" && actual.glyphBlend === "plus-lighter" && actual.haloWidth === 164 && actual.haloHeight === 166; }), { colors: expected.map(stone => stone.color), observed });
  if (expected.length) await screen(device.name + "-corrected-spirits");
  return expected.map(stone => stone.color);
}
