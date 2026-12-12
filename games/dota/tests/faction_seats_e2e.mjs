import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const out=path.join(root,".local/dota/validation/platform-options");
const require=createRequire(path.join(root,"web/package.json"));
const {build}=require("esbuild");
const report={passed:false,scope:"Server-rendered DotA module and platform waiting room with a scoped game registry",cases:[]};
await mkdir(path.join(out,"js"),{recursive:true});
const entry=String.raw`
import React from "react";
import {renderToStaticMarkup}from "react-dom/server";
import {ModuleWaiting,ModulePlayers}from "../../../web/src/game-api/host";
import {AssetsContext}from "../../../web/src/ui/board-host";
import game from "../web/module";
export function exercise(room,settings={}){
 const commands=[],capture={};
 const registered=settings.fallback?{id:"fixture",name:"Default",description:"test",minPlayers:2,maxPlayers:10,supportsBots:true,WaitingSeatBadge:({seat})=><span data-badge={seat}/>}:{...game};
 if(!settings.fallback){
  if(typeof game.WaitingSeats!=="function")throw Error("DotA needs the custom WaitingSeats extension");
  registered.WaitingSeats=props=>{capture.props=props;return <game.WaitingSeats {...props}/>;};
 }
 globalThis.factionTestModule=registered;
 const command=(...args)=>commands.push(args);
 const html=renderToStaticMarkup(<AssetsContext.Provider value="fixture-assets"><ModuleWaiting room={room} host={room.you===0&&!room.spectating} busy={!!settings.busy} command={command}/></AssetsContext.Provider>);
 const controls=[];
 function walk(node){
  if(!node?.props)return;
  if(node.type==="button"&&node.props["data-join-faction"]!==undefined)controls.push(node.props);
  React.Children.forEach(node.props.children,walk);
 }
 if(capture.props)walk(game.WaitingSeats(capture.props));
 const groups=renderToStaticMarkup(<ModulePlayers room={{...room,status:"playing",game:{actors:[],attention:[],data:{}}}}/>);
 const options=capture.props?.options;
 return {html,commands,controls,capture:capture.props,groups,declared:game.playerLayout?.groups?.(room),blocked:game.startBlockReason?.(room,options),options,game};
}
`;
try{
 const bundle=path.join(out,"js/faction-seats.cjs");
 await build({
  stdin:{contents:entry,resolveDir:path.join(root,"games/dota/tests"),loader:"tsx",sourcefile:"faction-seats.tsx"},
  outfile:bundle,bundle:true,jsx:"automatic",platform:"node",format:"cjs",
  nodePaths:[path.join(root,"web/node_modules")],loader:{".css":"empty"},
  plugins:[{name:"faction-registry",setup(builder){
   builder.onResolve({filter:/\.html\?raw$/},arg=>({path:path.resolve(arg.resolveDir,arg.path.slice(0,-4)),namespace:"html"}));
   builder.onLoad({filter:/.*/,namespace:"html"},async arg=>({contents:await readFile(arg.path,"utf8"),loader:"text"}));
   builder.onResolve({filter:/(?:^|\/)registry$/},arg=>path.resolve(arg.resolveDir,arg.path)===path.join(root,"web/src/game-api/registry")?{path:"registry",namespace:"fixture"}:undefined);
   builder.onLoad({filter:/.*/,namespace:"fixture"},()=>({contents:'export const gameModule=()=>globalThis.factionTestModule;export const gameName=()=>"DotA";'}));
  }}],
 });
 const {exercise}=require(bundle);
 function create(count,factions,extra={}){
  return {id:"test",kind:"dota",name:"DotA",host:"u0",capacity:10,status:"waiting",version:3,you:0,
   options:{selection:"sd",easy:true,...(factions?{factions}: {})},
   seats:Array.from({length:count},(_,index)=>({id:"u"+index,name:"成员"+index,ready:true,bot:false})),...extra};
 }
 const count=(text,pattern)=>(text.match(pattern)??[]).length;
 const controls=(view,team)=>view.controls.filter(control=>control["data-join-faction"]===team&&!control.disabled);
 const disabledStart=view=>/<button[^>]*class="primary gold"[^>]*disabled/.test(view.html);
 function verifyRoom(room,distribution){
  const view=exercise(room);
  assert.equal(view.capture?.room,room);
  assert.equal(view.capture.options,room.options);
  assert.equal(view.capture.host,room.you===0);
  assert.equal(view.capture.assets,"fixture-assets");
  assert.equal(typeof view.capture.renderSeat,"function");
  assert.equal(count(view.html,/class="seats-grid"/g),0);
  assert.equal(count(view.html,/data-dota-faction="/g),2);
  assert.equal(count(view.html,/class="waiting-seat filled"/g),room.seats.length);
  assert.equal(count(view.html,/data-dota-vacancy="/g),room.capacity-room.seats.length);
  assert.equal(count(view.html,/aria-label="选人模式"/g),1);
  assert.equal(count(view.html,/type="checkbox"/g),1);
  assert(view.html.includes('value="sd" selected')&&view.html.includes("checked="));
  assert(view.html.includes("近卫")&&view.html.includes("天灾"));
  assert.deepEqual(view.declared.map(group=>group.seats),distribution);
  assert(disabledStart(view)===Boolean(distribution.some(rows=>!rows.length)));
  if(distribution.every(rows=>rows.length)){
   assert(view.groups.includes('data-player-grouped="true"'));
   assert.equal(count(view.groups,/data-player-group="/g),2);
   assert(view.groups.includes("近卫")&&view.groups.includes("天灾"));
  }
  assert(!view.groups.includes("data-join-faction"));
  for(const item of room.seats)assert(view.html.includes(item.name));
  return view;
 }
 const fallback=exercise(create(3,undefined,{kind:"fixture"}),{fallback:true});
 assert.equal(count(fallback.html,/class="seats-grid"/g),1);
 assert.equal(count(fallback.html,/class="waiting-seat[ "]/g),10);
 assert.equal(count(fallback.html,/data-badge="/g),3);
 assert.equal(count(fallback.html,/data-add-bot/g),1);
 report.cases.push("Optional extension leaves the standard platform grid, badges and actions intact");
 for(const team of [0,1]){
  const room=create(1,[team]);
  const view=verifyRoom(room,team? [[],[0]]:[[0],[]]);
  assert(view.blocked&&view.html.includes(view.blocked));
  assert.equal(controls(view,team).length,0);
  const offers=controls(view,1-team);
  assert.equal(offers.length,5);
  assert.equal(count(view.html,/data-add-bot/g),1);
  offers.at(-1).onClick();
  assert.deepEqual(view.commands,[["prepare",{action:{type:"faction",team:1-team}}]]);
 }
 report.cases.push("Solo host switches either way, an empty faction blocks start and reports a reason");
 const defaults=create(5);
 verifyRoom(defaults,[[0,2,4],[1,3]]);
 const explicit=create(5,[1,1,0,0,1]);
 explicit.seats[2].bot=true;
 const host=verifyRoom(explicit,[[2,3],[0,1,4]]);
 assert(host.html.includes('aria-label="移除成员2"'));
 assert(host.html.includes("player-name")&&host.html.includes("bot-badge"));
 assert(!host.blocked&&!disabledStart(host));
 const guest=exercise({...explicit,you:3});
 assert(!guest.html.includes("bot-remove")&&!guest.html.includes("data-add-bot"));
 const before=JSON.stringify(explicit);
 controls(guest,1)[0].onClick();
 assert.deepEqual(guest.commands,[["prepare",{action:{type:"faction",team:1}}]]);
 assert.equal(JSON.stringify(explicit),before);
 report.cases.push("Alternating defaults, real actor indices, shared player controls and identity-free guest request");
 for(const patch of [{you:-1},{spectating:true},{status:"playing"},{you:2}]){
  const blocked=exercise({...explicit,...patch});
  assert(!blocked.controls.some(control=>!control.disabled));
 }
 const pending=exercise(explicit,{busy:true});
 assert(!pending.controls.some(control=>!control.disabled));
 const left=create(2,[0,1]);left.seats[0].left=true;
 assert(!exercise(left).controls.some(control=>!control.disabled));
 report.cases.push("Busy, spectator, departed, nonparticipant, computer and gameplay states cannot change teams");
 const all=create(10,[0,0,0,0,0,1,1,1,1,1]);
 const full=verifyRoom(all,[[0,1,2,3,4],[5,6,7,8,9]]);
 assert.equal(controls(full,1).length,0);
 all.seats[7].bot=true;
 const human=verifyRoom(all,[[0,1,2,3,4],[5,6,7,8,9]]);
 const alternate=controls(human,1);
 assert(alternate.length>0);
 alternate[0].onClick();
 assert.deepEqual(human.commands,[["prepare",{action:{type:"faction",team:1}}]]);
 assert(human.html.includes('aria-label="移除成员7"'));
 report.cases.push("Five humans close a side while a computer still allows a human to change sides");
 const small=verifyRoom(create(2,[0,1],{capacity:2}),[[0],[1]]);
 assert.equal(count(small.html,/data-dota-vacancy="/g),0);
 assert(controls(small,1).length);
 const oneSide=verifyRoom(create(2,[1,1],{capacity:4}),[[],[0,1]]);
 assert(oneSide.blocked&&disabledStart(oneSide));
 report.cases.push("Reduced room capacity, no duplicated seats and no start with a single occupied side");
 report.passed=true;
}catch(error){
 report.error=error.stack;
 throw error;
}finally{
 await writeFile(path.join(out,"faction-seats.json"),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
