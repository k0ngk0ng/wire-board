import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {bristlebackKit,bristlebackSector} from "../shared/hero-kits/bristleback.mjs";

const out=new URL("../../../.local/dota/validation/bristleback/",import.meta.url);
await mkdir(out,{recursive:true});
const report={passed:false,nativeRuntimeObserved:false,cases:[]};
try{
 const data=JSON.parse(await readFile(new URL("data.json",out)));
 const [goo,spray,back,war]=data.hero.abilities.map(id=>data.abilities[id]);
 for(const [difference,expected] of [[0,"rear"],[69999999,"rear"],[70000000,"rear"],[70000001,"side"],[109999999,"side"],[110000000,"side"],[110000001,"front"],[180000000,"front"],[289999999,"side"],[290000000,"rear"],[360000000,"rear"]]){
  assert.equal(bristlebackSector(0,difference,back.angles),expected);
  assert.equal(bristlebackSector(difference,0,back.angles),expected);
 }
 report.cases.push("wrapped-source-to-victim-degree-integer-millionths-at-both-inclusive-boundaries-and-each-adjacent-unit");
 const hero={id:1,key:"bristleback",kind:"hero",x:0,y:0,facing:0,hp:40000,maxHp:100000,skills:[0,0,1,0],team:0,skillState:{}};
 const source={id:2,key:"fixture",kind:"hero",x:-256,y:0,team:1,hp:100000};
 const match={data:{heroes:{bristleback:data.hero},abilities:data.abilities},players:[hero],units:new Map([[1,hero],[2,source]]),frame:0,blueprint:unit=>unit===hero?data.hero:{},emit(){}};
 const hit=amount=>bristlebackKit.onBeforeLifeDamage(match,source,hero,amount,"pure",{hpBefore:hero.hp,maxHp:hero.maxHp});
 hit(10000);assert.equal(hero.hp,40000);
 hero.illusion=true;bristlebackKit.onLearn(match,hero,2);hit(10000);assert.equal(hero.hp,40000);
 hero.illusion=false;bristlebackKit.onLearn(match,hero,2);hit(500);assert.equal(hero.hp,40000);
 hit(501);assert.equal(hero.hp,40080);
 hero.hp=100;hit(10000);assert.equal(hero.hp,100);
 hero.hp=101;hit(10000);assert.equal(hero.hp,1701);
 hero.skillState.buffs=["BNdo"];hit(10000);assert.equal(hero.hp,1701);
 hero.skillState.buffs=[];source.kind="structure";hit(10000);assert.equal(hero.hp,1701);source.kind="hero";
 source.x=0;source.y=-256;const before=hero.skillState.bristleback.rearAccumulationBits;hit(10000);assert.equal(hero.hp,2501);assert.equal(hero.skillState.bristleback.rearAccumulationBits,before);
 source.x=256;source.y=0;hit(10000);assert.equal(hero.hp,2501);
 hero.hp=hero.maxHp;source.x=-256;hit(10000);assert.equal(hero.hp,hero.maxHp);
 assert.deepEqual([0,1,2,3].map(slot=>bristlebackKit.target(slot)),["unit","none","passive","passive"]);
 assert.equal(goo.acid.buff.attachment,"chest");assert.equal(war.aura.buff.attachment,"chest");assert.equal(spray.radius,650);
 report.cases.push("exact-current-LIFE-and-event-floor-nonillusion-learn-Doom-structure-exclusions-side-no-accumulation-front-and-capped-preheal");
 report.passed=true;
}finally{await writeFile(new URL("hooks.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
