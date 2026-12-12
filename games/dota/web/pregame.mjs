import {preparationChoices}from "../shared/preparation.mjs";
import {sessionId,sessionOptions,validSessionId}from "../shared/session-options.mjs";

const methods={ap:"全阵营选择 · AP",normal:"阵营选择",ar:"全随机 · AR",sd:"三选一 · SD"};
const teams=["近卫","天灾"];

function invitation(mode,form){
 const nonce=Array.from(crypto.getRandomValues(new Uint8Array(12)),n=>n.toString(16).padStart(2,"0")).join("");
 const url=new URL(location.pathname,location.href);
 const seconds=Number(form.elements.preparationSeconds.value);
 url.searchParams.set(mode==="solo"?"practice":"room",sessionId(form.elements.selection.value,form.elements.easy.checked,nonce,seconds));
 return url;
}

function listenForSeats(room,status,assigned,closed){
 const endpoint=new URL("/play",location.href);
 endpoint.protocol=location.protocol==="https:"?"wss:":"ws:";
 endpoint.searchParams.set("room",room);
 endpoint.searchParams.set("lobby","1");
 const peer=new WebSocket(endpoint);
 peer.onmessage=event=>{
  const message=JSON.parse(event.data);
  if(Array.isArray(message.available))status(message.available);
  if(message.token&&[0,1].includes(message.actor)){
   sessionStorage.setItem("dota-match-seat:"+room,message.token);
   assigned();
  }
 };
 peer.onclose=closed;
 return peer;
}

export function prepareSession(){
 const body=document.body;
 if(window.dotaPlatform||!body?.hasAttribute?.("data-dota-standalone"))return;
 const url=new URL(location.href),room=url.searchParams.get("room");
 if(url.searchParams.has("practice")||url.searchParams.get("watch")==="1")return;
 if(room&&(!validSessionId(room)||sessionStorage.getItem("dota-match-seat:"+room)))return;
 return new Promise(resolve=>{
  const view=document.createElement("div");
  view.className="dota-pregame";
  view.innerHTML='<img alt="DotA 6.83d"><form aria-label="对局设置"><div class="dota-setup-options"><select name="selection" aria-label="选人模式"></select><label><input type="checkbox" name="easy">简单模式 · EM</label><label class="dota-setup-time">准备时间<select name="preparationSeconds" aria-label="准备时间" title="准备时间"></select></label></div><div class="dota-setup-actions"><button type="submit" data-start="solo">单人练习</button><button type="button" data-start="duel">双人对战</button></div><div class="dota-setup-link" hidden><input readonly aria-label="邀请链接"><button type="button" data-start="copy">复制邀请链接</button></div><div class="dota-setup-teams" hidden><span role="status"></span><button type="button" data-faction="0">近卫</button><button type="button" data-faction="1">天灾</button><button type="button" data-start="back">返回</button></div></form>';
  const form=view.querySelector("form"),link=form.querySelector(".dota-setup-link"),field=link.querySelector("input");
  const choices=form.querySelector(".dota-setup-teams"),hint=choices.querySelector("span"),buttons=choices.querySelectorAll("[data-faction]");
  const options=form.querySelector(".dota-setup-options"),actions=form.querySelector(".dota-setup-actions");
  for(const [code,label]of Object.entries(methods))form.elements.selection.add(new Option(label,code));
  for(const [seconds,label]of preparationChoices)form.elements.preparationSeconds.add(new Option(label,String(seconds),seconds===60,seconds===60));
  view.querySelector("img").src=body.dataset.dotaStandalone||"/loading-screen.jpg";
  let peer=null,next=null;
  const disconnect=()=>{
   if(!peer)return;
   peer.onmessage=peer.onclose=null;
   peer.close();
   peer=null;
  };
  const enter=()=>{
   disconnect();
   history.replaceState(null,"",next);
   body.classList.remove("dota-choosing");
   view.remove();
   resolve();
  };
  function showTeams(destination){
   next=destination;
   const id=next.searchParams.get("room");
   const {selection,easy,preparationSeconds=60}=sessionOptions(id??next.searchParams.get("practice"));
   const duration=preparationChoices.find(([seconds])=>seconds===preparationSeconds)[1];
   const selected=methods[selection]+(easy?" + EM":"")+" · 准备时间 "+duration;
   options.hidden=actions.hidden=true;
   choices.hidden=false;
   link.hidden=!id||Boolean(room);
   field.value=id?next.href:"";
   const status=availability=>{
    hint.textContent=availability.includes(true)?selected:selected+" · 双方已入座";
    buttons.forEach((button,index)=>{
     button.disabled=!availability[index];
     button.textContent=teams[index]+(availability[index]?"":" · 已入座");
    });
   };
   if(!id){status([true,true]);return;}
   buttons.forEach(button=>{button.disabled=true;});
   hint.textContent=selected+" · 正在读取席位";
   peer=listenForSeats(id,status,enter,()=>{
    hint.textContent=selected+" · 房间连接中断，请重新进入";
    buttons.forEach(button=>{button.disabled=true;});
   });
  }
  buttons.forEach((button,index)=>{
   button.onclick=()=>{
    if(peer){
     if(peer.readyState!==WebSocket.OPEN)return;
     buttons.forEach(value=>{value.disabled=true;});
     peer.send(index===0?"sentinel":"scourge");
    }else{
     next.searchParams.set("side",String(index));
     enter();
    }
   };
  });
  form.onsubmit=event=>{event.preventDefault();if(!actions.hidden)showTeams(invitation("solo",form));};
  form.querySelector('[data-start="duel"]').onclick=()=>showTeams(invitation("duel",form));
  const copy=link.querySelector('[data-start="copy"]');
  copy.onclick=async()=>{
   try{await navigator.clipboard.writeText(field.value);}
   catch{
    field.focus();field.select();
    if(!document.execCommand("copy")){copy.textContent="请手动复制链接";return;}
   }
   copy.textContent="已复制";
  };
  choices.querySelector('[data-start="back"]').onclick=()=>{
   disconnect();
   if(room){location.assign(location.pathname);return;}
   link.hidden=choices.hidden=true;
   options.hidden=actions.hidden=false;
   field.value="";
   copy.textContent="复制邀请链接";
  };
  body.classList.add("dota-choosing");
  body.append(view);
  if(room)showTeams(url);
 });
}
