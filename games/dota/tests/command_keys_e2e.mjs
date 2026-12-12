import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {DotaInput}from "../web/input.mjs";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {spellCommands}from "../shared/ability-commands.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/command-keys/",base);
await mkdir(out,{recursive:true});
const layout=JSON.parse(await readFile(new URL("../controls.json",import.meta.url)));
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const raw=JSON.parse(await readFile(new URL("assets/combat.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const result={passed:false,defaults:0,heroes:0,scenarios:[]};
try{
 const {mappedAction,boundKeys,skillActions,keySuffix}=await import("../web/command-keys.mjs");
 const defaults=Object.fromEntries(layout.actions.map(entry=>[entry.id,entry.keys?.[0]??""]));
 const profile={keyboard:{...defaults,item1:"KeyJ",item4:"",skill1:"KeyU",skill4:"KeyR"},keyboardAlt:{item1:["KeyK"],skill1:["KeyI"]}};
 for(const [index,digit]of ["7","8","4","5","1","2"].entries()){
  const action="item"+(index+1);
  assert.equal(defaults[action],"Numpad"+digit);
  assert.deepEqual(boundKeys(undefined,action),[defaults[action]]);
  assert.equal(mappedAction(undefined,"Numpad"+digit),action);
  assert.equal(mappedAction(profile,"Digit"+digit),null);
  assert.deepEqual(boundKeys(undefined,"skill"+(index+1)),[]);
  result.defaults++;
 }
 assert.equal(mappedAction(profile,"Numpad7"),null);
 assert.equal(mappedAction(profile,"Numpad5"),null);
 assert.equal(mappedAction(profile,"KeyK"),"item1");
 assert.equal(mappedAction(profile,"KeyI"),"skill1");
 assert.equal(mappedAction(undefined,"KeyQ"),null);
 assert.equal(keySuffix(undefined,"skill1","T")," (T)");
 assert.equal(keySuffix(profile,"skill1","T")," (U / I)");
 assert.equal(keySuffix(profile,"item4"),"");
 result.scenarios.push("defaults-alternates-clear-original");
 for(const [index,name]of heroes.entries()){
  const match=new DotaMatch(grid,raw,"duel");
  assert(match.pick(0,index));
  const hero=match.hero(0);
  hero.level=25;
  hero.skills=raw.heroes[name].abilities.map(id=>raw.abilities[id].levels.length);
  const commands=spellCommands(match,hero),slots=skillActions(match,hero,commands);
  assert.deepEqual(slots.slice(0,4).map(slot=>commands.find(d=>d.command===slot).rankSlot),[0,1,2,3],name);
  for(const [i,slot]of slots.slice(0,4).entries()){
   if(slot!==i){
    const replacement=raw.abilities[commands.find(d=>d.command===slot).abilityId];
    assert.deepEqual(replacement.button,raw.abilities[raw.heroes[name].abilities[i]].button,name);
   }
  }
  assert(slots.length<=6);
  assert.equal(new Set(slots).size,slots.length);
  for(const slot of slots.slice(4))assert(slot>=5&&commands.some(d=>d.command===slot));
  result.heroes++;
 }
 assert.equal(result.heroes,112);
 result.scenarios.push("registered-heroes");
 const actions=[],others=[],blocked={value:false},keyboard=Object.create(DotaInput.prototype);
 globalThis.window={dotaPlatform:{bindings:profile,inputBlocked:()=>blocked.value}};
 Object.assign(keyboard,{handlers:{controllerAction:action=>actions.push(action),shortcut:(_,event)=>others.push(event.code)},keys:new Set(),world:{resetCamera(){throw Error("unexpected camera reset");}}});
 const press=(code,key,options={})=>keyboard.keydown({target:{closest:()=>false},preventDefault(){},code,key,...options});
 press("KeyJ","j");
 press("KeyJ","j",{repeat:true});
 press("Numpad8","ArrowUp");
 press("KeyK","k");
 press("KeyU","u");
 press("KeyI","i");
 press("Digit7","7",{ctrlKey:true});
 press("KeyJ","j",{target:{closest:()=>true}});
 press("KeyJ","j",{isComposing:true});
 blocked.value=true;
 press("KeyJ","j");
 press("KeyS","s");
 assert.deepEqual(actions,["item1","item2","item1","skill1","skill1"]);
 assert.deepEqual(others,["Digit7"]);
 assert(!keyboard.keys.has("ArrowUp"));
 result.scenarios.push("input-dispatch-and-lifecycle");
 result.passed=true;
}catch(error){result.error=error.stack;}
await writeFile(new URL("result.json",out),JSON.stringify(result,null,2)+"\n");
console.log(JSON.stringify(result));
assert(result.passed);
