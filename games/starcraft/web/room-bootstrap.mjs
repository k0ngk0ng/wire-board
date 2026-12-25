import {HostedSession} from "./hosted-session.mjs";
import {installRuntime,suspendAudio,recoverAudio} from "./runtime.mjs";
import {beginResidentResources,sealResidentResources,releaseResidentResources} from "../../../web/src/game-api/resident-assets.ts";
import "./style.css";
import {protectGameControls} from "../../../web/src/ui/game-control-guard.ts";

const controls=document.querySelector(".sc-shell");controls.dataset.gameControls="";const releaseControls=protectGameControls(controls);window.addEventListener("pagehide",releaseControls,{once:true});

const channel=document.body.dataset.scChannel,origin=document.body.dataset.scParentOrigin,requests=new Map();let next=0,session,connected=false,enabled=true,fullscreen=false,configuration;
function post(type,value,id){parent.postMessage({starcraft:channel,type,value,id},origin);}
function request(type,value){const id=++next;return new Promise((resolve,reject)=>{requests.set(id,{resolve,reject});post(type,value,id);});}
function publishLayout(){
 const controls=[...document.querySelectorAll(".sc-resources,.sc-menu,.sc-tools,.sc-console")].map(element=>{const rect=element.getBoundingClientRect(),height=element.matches(".sc-console")?Math.max(rect.height,...[...element.querySelectorAll(".sc-minimap-panel,.sc-portrait-panel,.sc-commands")].map(part=>parseFloat(getComputedStyle(part,"::before").height)||0)):rect.height;return [rect.left,Math.max(0,rect.bottom-height),rect.width,height].map(value=>Math.round(value*64));});post("layout",controls);
}
window.addEventListener("message",event=>{
 if(event.source!==parent||event.origin!==origin||event.data?.starcraft!==channel)return;
 const {type,value,id,error}=event.data;
 if(type==="reply"){const pending=requests.get(id);if(pending){requests.delete(id);if(error)pending.reject(Error(error));else pending.resolve(value);}return;}
 if(type==="view")session?.receive(value);
 if(type==="transport"){if(connected&&!value.connected||enabled&&!value.enabled)suspendAudio();connected=Boolean(value.connected);enabled=Boolean(value.enabled);fullscreen=Boolean(value.fullscreen);session?.transport(connected);}
});
try{
 configuration=await request("config");const actor=configuration.actor,worker=navigator.serviceWorker.controller,lease=crypto.randomUUID(),abort=new AbortController();if(!worker)throw Error("战场没有连接本地资源服务");const build=new URL(worker.scriptURL).searchParams.get("build");if(!build)throw Error("战场资源版本缺失");const records=[...Object.values(configuration.assets),...Object.values(configuration.runtime)],resources=records.map(record=>({url:record.url,bytes:record.bytes}));await beginResidentResources(worker.scriptURL,lease,build,resources,[origin,...new Set(records.map(record=>new URL(record.url).origin))],abort.signal);await sealResidentResources(lease,abort.signal);window.addEventListener("pagehide",event=>{if(!event.persisted){abort.abort();void releaseResidentResources(lease);}},{once:true});
 const platform={hosted:true,actor,fullscreen:false,get enabled(){return enabled;},assetURL(path){const entry=configuration.assets[path];if(!entry)throw Error("资源未登记 "+path);return entry.url;},audio:{prepare:values=>request("audio",{method:"prepare",args:[values]}),transient:(...args)=>request("audio",{method:"transient",args}),effect:(...args)=>request("audio",{method:"effect",args}),stop:()=>post("audio",{method:"stop",args:[]})},progress(loaded){post("progress",{loaded,total:configuration.assetBytes});},async open(map){session=new HostedSession({map,actor,snapshot:()=>request("sync"),send:value=>request("operation",value),onRecovered:recoverAudio,onStatus:text=>{const target=document.querySelector(".sc-status");if(target)target.textContent=text;},onRejected:()=>{const target=document.querySelector(".sc-status");if(target)target.textContent="指令未能执行";}});const game=await session.load();session.transport(connected);return game;},tick(time){return session?.tick(time);},display(){return session?.display();},confirmed(){return session?.confirmed;},order(value){return session?.order(JSON.parse(JSON.stringify(value)))??false;},inspect(){return session?.inspect();},automate(){post("command",{type:"autoplay",enabled:!session?.view.automated[actor]});},exitFullscreen(){post("escape");},ready(){post("ready");}};
 platform.error=value=>post("error",String(value));Object.defineProperty(platform,"fullscreen",{get:()=>fullscreen});installRuntime(platform);const menu=document.querySelector('[data-sc-action="help"]');menu.setAttribute("aria-label","游戏菜单");menu.setAttribute("aria-keyshortcuts","F10");document.querySelector(".sc-help h1").textContent="游戏菜单";for(const element of document.querySelectorAll('.sc-help p,.sc-race-options,[data-sc-action="automation"]'))element.hidden=true;if(actor<0)document.querySelector('[data-sc-action="surrender"]').hidden=true;document.body.dataset.scHosted="true";
 window.addEventListener("pagehide",()=>{session?.dispose();platform.audio.stop();});
 await import("./board.mjs");
 const layout=new ResizeObserver(publishLayout);for(const element of document.querySelectorAll(".sc-shell,.sc-resources,.sc-menu,.sc-tools,.sc-console"))layout.observe(element);publishLayout();window.addEventListener("pagehide",()=>layout.disconnect(),{once:true});
}catch(error){post("error",error instanceof Error?error.message:String(error));}
