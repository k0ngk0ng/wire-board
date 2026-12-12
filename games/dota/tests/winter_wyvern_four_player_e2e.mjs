import {mkdir,readFile,writeFile} from "node:fs/promises";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";
const base=new URL("../../../.local/dota/",import.meta.url),shared=new URL("../shared/",import.meta.url);
const out=new URL("validation/winter-wyvern/",base), isolated=process.argv.includes("--isolated");
await mkdir(out,{recursive:true});
const registry=new URL("hero-kits/registry.mjs",shared);
const keys=[["ancientApparition","ancient-apparition"],["winterWyvern","winter-wyvern"],["disruptor","disruptor"]];
if(isolated) registerHooks({load(url,context,next){
  const loaded=next(url,context);
  if(url!==registry.href)return loaded;
  let source=Buffer.from(loaded.source).toString();
  for(const [key,name] of keys) {
    if(new RegExp(key+":\\s*"+key+"Kit").test(source))continue;
    source='import {'+key+'Kit} from "./'+name+'.mjs";\n'+source.replace("export const heroKeys=","kits."+key+"="+key+"Kit;\nexport const heroKeys=");
  }
  return {...loaded,source};
}});
const {DotaMatch,ruleVersion}=await import(new URL("match.mjs",shared));
const {encodeOperation,decodeOperation}=await import(new URL("movement.mjs",shared));
const {heroes,worldPoint}=await import(new URL("combat-rules.mjs",shared));
const data=JSON.parse(await readFile(new URL("assets/combat.json",base)));
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
if(isolated) for(const [key,name] of keys) {
  const kit=JSON.parse(await readFile(new URL("validation/"+name+"/data.json",base)));
  data.heroes[key]=kit.hero;
  Object.assign(data.abilities,kit.abilities);
  Object.assign(data.explicitSounds,kit.explicitSounds);
  data.heroKits[key]={resources:kit.resources};
}
const report={ruleVersion,passed:false,isolated,nativeRuntimeObserved:false,frames:0,framesVerified:[],operations:[],cases:[]};
function send(match,actor,type,arg=0,target=0,x=0,y=0){
  const op={actor,type,arg,target,x,y,sequence:match.sequences[actor]+1,frame:match.frame+1};
  const bytes=encodeOperation(op);
  report.operations.push({op,length:bytes.byteLength});
  assert(bytes.byteLength<=20);
  assert(match.apply(decodeOperation(bytes)));
}
function replay(match,count){
  const peer=new DotaMatch(grid,data,"duel");
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  for(let i=0;i<count;i++){
    match.advance();
    peer.advance();
    assert.equal(peer.checksum(),match.checksum());
    report.frames++;
    report.framesVerified.push([match.frame,match.checksum()]);
  }
}
function fixture(){
  const m=new DotaMatch(grid,data,"duel",{playerTeams:[0,1,1,0]});
  for(const [actor,key] of ["ancientApparition","winterWyvern","sniper","disruptor"].entries()) {
    send(m,actor,"pick",heroes.indexOf(key));
    m.advance();
  }
  for(const unit of m.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const unit of m.players){
    Object.assign(unit,worldPoint([-960,-600,-680,-1040][unit.actor],832),{idleAggro:false,order:{type:"hold"},skills:[1,1,1,1],level:16,points:0,stunUntil:0});
    m.updateVitals(unit);
    unit.hp=unit.maxHp=2000000;
    unit.mana=unit.maxMana=100000;
  }
  m.unitBodies.invalidate();
  m.vision.update(m,true);
  return m;
}
function stop(m,h){
  m.clearOrder(h);
  h.idleAggro=false;
  h.order={type:"hold"};
}
try {
  {
    const m=fixture(),[aa,ww,sniper]=m.players;
    sniper.hp=800000;
    send(m,0,"groundCast",3,0,-670,832);
    replay(m,4);
    send(m,0,"cast",5);
    replay(m,2);
    stop(m,aa);
    replay(m,10);
    assert(sniper.skillState.buffs.includes("B0CD"));
    let start=sniper.hp;
    send(m,1,"cast",2,sniper.id);
    replay(m,7);
    stop(m,ww);
    assert(sniper.skillState.buffs.includes("A2LD"));
    assert.equal(m.damage(aa,sniper,2000,"physical"),0);
    assert.equal(m.damage(aa,sniper,2000,"magic"),1500);
    const health=[];
    for(let i=0;i<4;i++) {
      replay(m,17);
      health.push(sniper.hp);
    }
    const floor=start-1500;
    assert.deepEqual(health,[floor,floor+6200,floor,floor+6200]);
    assert.equal(aa.skillState.ancientApparition.frosts.find(e=>e.target===sniper.id).hp,floor);
    assert(m.events.some(e=>e.kind==="coldEmbraceHeal"&&e.amount>0));
    assert(m.events.some(e=>e.kind==="iceBlastPulse"&&e.damage>0));
    replay(m,15);
    assert(!sniper.skillState.buffs.includes("A2LD"));
    assert(sniper.hp<start);
    report.cases.push({name:"Ice Blast health clamp with Cold Embrace healing",start,health,after:sniper.hp});
  }
  {
    const m=fixture(),[aa,ww,sniper,disruptor]=m.players;
    send(m,0,"groundCast",1,0,-680,832);
    replay(m,4);
    stop(m,aa);
    send(m,3,"cast",0,sniper.id);
    replay(m,3);
    stop(m,disruptor);
    const event=m.events.find(e=>e.kind==="thunderStrike");
    assert.equal(event.primary,3450);
    assert.equal(ww.maxHp-ww.hp,3450);
    report.cases.push({name:"Vortex amplifies allied Thunder Strike direct and collateral",event});
  }
  {
    const m=fixture(),[aa,ww,sniper,disruptor]=m.players;
    aa.hp=1;
    send(m,1,"cast",3,aa.id);
    replay(m,7);
    stop(m,ww);
    replay(m,18);
    assert(m.events.some(e=>e.kind==="miss"&&e.source===disruptor.id&&e.reason==="high-ground"));
    assert(m.forcePosition(disruptor,-890*256,832*256));
    replay(m,32);
    assert.equal(aa.hp,0);
    const event=m.events.find(e=>e.kind==="death"&&e.target===aa.id);
    assert.equal(event.source,disruptor.id);
    assert.equal(event.creditHero,ww.id);
    assert.equal(ww.kills,1);
    assert.equal(disruptor.denies,0);
    report.cases.push({name:"Forced uphill miss, relocation, then Auroth receives credit for Disruptor killing Kaldr",event});
  }
  report.passed=true;
} finally {
  await writeFile(new URL(isolated?"cross-hero-isolated.json":"cross-hero-registered.json",out),JSON.stringify(report,null,2));
}
console.log(JSON.stringify({passed:report.passed,frames:report.frames,cases:report.cases}));
