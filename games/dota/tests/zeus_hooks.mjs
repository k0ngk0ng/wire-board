import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {worldPoint}from "../shared/simulation-units.mjs";

const base=new URL("../../../.local/dota/validation/zeus/",import.meta.url);
await mkdir(base,{recursive:true});
const report={passed:false,scope:"Source-derived Zeus callbacks with explicit pending AOcl, cast and detection profiles; no native runtime claim",cases:[]};
await writeFile(new URL("hooks.json",base),JSON.stringify(report));
try{
 const {zeusKit:kit}=await import("../shared/hero-kits/zeus.mjs");
 const prepared=JSON.parse(await readFile(new URL("data.json",base))),data={...prepared,heroes:{zeus:prepared.heroSpec}};
 function unit(id,team,kind="hero",x=100){return {id,key:id===1?"zeus":"fixture",team,kind,...worldPoint(x,0),hp:20000000,maxHp:20000000,mana:100000,maxMana:100000,skills:id===1?[1,1,1,1]:[0,0,0,0],cooldowns:[0,0,0,0],skillState:{},inventory:[],stunUntil:0,definition:{id:id===1?"Hmbr":"fixture",unitTypes:[],targetTypes:["ground"],weaponVisual:{launchZ:60,impactZ:60},sight:{day:1800,night:800}}};}
 function fixture(snapshot){
  const hero=unit(1,0,"hero",0),target=unit(2,1),match={data,frame:100,seed:1,players:[hero,target],units:new Map([[1,hero],[2,target]]),events:[],effects:[],reveals:[]};
  Object.assign(match,{
   blueprint(value){return value.definition;},isInvisible(value){return Boolean(value.invisible||value.invisibleUntil>this.frame);},
   detectedTo(team,value){return value.team===team||this.reveals.some(reveal=>reveal.team===team&&reveal.until>this.frame&&(value.x-reveal.x)**2+(value.y-reveal.y)**2<=(reveal.trueSightRadius*256)**2);},
   visibleTo(team,value){return value.team===team||!value.hidden&&(!this.isInvisible(value)||this.detectedTo(team,value));},
   emit(kind,fields){this.events.push({kind,...fields,frame:this.frame});},clearOrder(value){value.windup=null;value.order=null;},
   rank(value,slot){const rank=data.abilities[data.heroes[value.key].abilities[slot]].levels[value.skills[slot]-1];return kit.modifyRank?.(this,value,slot,rank)??rank;},
   canCast(value,slot,target){return value.hp>0&&value.skills[slot]>0&&kit.target(slot)!=="passive"&&value.stunUntil<=this.frame&&value.cooldowns[slot]<=this.frame&&value.mana>=this.rank(value,slot).mana*100&&kit.canCast(this,value,slot,target);},
   damage(source,target,raw,type){if(!target||target.hp<=0||target.invulnerable)return 0;const amount=type==="magic"&&target.kind==="hero"?Math.floor(raw*75/100):raw;target.hp=Math.max(0,target.hp-amount);this.emit("damage",{source:source.id,target:target.id,amount,type});return amount;},
   advance(count=1){for(let i=0;i<count;i++){this.frame++;kit.onTick(this,this.players[0]);}},
   snapshot(){return JSON.stringify({frame:this.frame,seed:this.seed,players:this.players.map(value=>value.id),units:[...this.units.values()],events:this.events,effects:this.effects,reveals:this.reveals});},
  });
  if(snapshot){const saved=JSON.parse(snapshot);Object.assign(match,{frame:saved.frame,seed:saved.seed,units:new Map(saved.units.map(value=>[value.id,value])),events:saved.events,effects:saved.effects,reveals:saved.reveals});match.players=saved.players.map(id=>match.units.get(id));}
  return {match,hero:match.players[0],target:match.players[1]};
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[rank,0,0,0];const count=data.abilities.A020.levels[rank-1].targets;
  for(let i=3;i<=count+2;i++)match.units.set(i,unit(i,1,"creep",(i-1)*100));
  kit.onCast(match,hero,{arg:0,target:target.id},match.rank(hero,0));assert.equal(match.events.filter(event=>event.kind==="damage").length,0);const replay=fixture(match.snapshot()).match;
  match.advance(300);replay.advance(300);assert.equal(match.snapshot(),replay.snapshot());const hits=match.events.filter(event=>event.kind==="damage");assert.equal(hits.length,count);assert.equal(hits[0].amount,data.abilities.A020.levels[rank-1].damage*75);assert(hits.slice(1).every(hit=>hit.amount===data.abilities.A020.levels[rank-1].damage*100));
  assert.equal(hero.skillState.zeus.arcs.length,0);
 }
 report.cases.push("four-rank-real-a1fm-chain-count-radius-no-loss-and-explicit-speed-profile-replay");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,rank,0,0];target.windup={type:"attack",at:1000};target.order={type:"cast"};const hp=target.hp;
  kit.onCast(match,hero,{arg:1,target:target.id},match.rank(hero,1));assert.equal(target.stunUntil,101);assert.equal(target.windup,null);assert.equal(target.order,null);assert.equal(target.hp,hp);
  assert.equal(match.reveals.length,1);assert.equal(match.reveals[0].radius,750);assert.equal(match.reveals[0].trueSightRadius,750);assert.equal(match.reveals[0].until,190);
  const center=match.reveals[0].x;target.x+=25600;const replay=fixture(match.snapshot()).match;
  match.advance(4);replay.advance(4);assert.equal(target.hp,hp);match.advance();replay.advance();assert.equal(hp-target.hp,data.abilities.A2WQ.levels[rank-1].damage*75);assert.equal(match.reveals[0].x,center);assert.equal(match.snapshot(),replay.snapshot());
  const line=kit.visuals(match,hero).find(value=>value.kind==="lightning");assert(line&&line.type==="CLPB"&&line.settings.texture===data.lightning.CLPB.texture&&line.settings.width===50);
 }
 report.cases.push("four-rank-unit-bolt10ms-stun250ms-captured-damage-and-fixed4500ms-reveal");
 {
  const {match,hero,target}=fixture();hero.skills=[0,1,0,0];target.x=1000*256;
  const edge=unit(3,1,"hero",350),outside=unit(4,1,"hero",350),creep=unit(5,1,"creep",10),immune=unit(6,1,"hero",5);outside.x++;edge.invisible=true;edge.hidden=true;immune.magicImmune=true;
  for(const value of [edge,outside,creep,immune])match.units.set(value.id,value);
  kit.onCast(match,hero,{type:"groundCast",arg:1,x:0,y:0},match.rank(hero,1));assert.equal(edge.stunUntil,101);assert.equal(outside.stunUntil,0);assert.equal(creep.stunUntil,0);assert.equal(immune.stunUntil,0);assert.equal(match.reveals[0].x,edge.x);assert(match.detectedTo(0,edge));match.advance(5);assert.equal(edge.maxHp-edge.hp,7500);
  report.cases.push("source350-ground-selection-hidden-invisible-hero-and-rki-nonhero-boundaries");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[1,0,rank,0];target.hp=10000;
  const edge=unit(3,1,"creep",1225),outside=unit(4,1,"creep",1225),friend=unit(5,0,"creep",10),building=unit(6,1,"structure",10),marker=unit(7,1,"creep",10),ancient=unit(8,1,"creep",20);outside.x++;marker.abilities=["A04R"];edge.invisible=true;edge.hidden=true;ancient.definition.unitTypes=["ancient","mechanical"];
  for(const value of [edge,outside,friend,building,marker,ancient])match.units.set(value.id,value);
  kit.onCast(match,hero,{arg:0,target:target.id},match.rank(hero,0));const percent=[500,700,900,1100][rank-1];assert.equal(10000-target.hp,Math.floor(Math.floor(10000*percent/10000)*75/100));assert.equal(edge.maxHp-edge.hp,Math.floor(edge.maxHp*percent/10000));assert.equal(ancient.maxHp-ancient.hp,Math.floor(ancient.maxHp*percent/10000));for(const value of [outside,friend,building,marker])assert.equal(value.hp,value.maxHp);
  assert(match.events.some(value=>value.kind==="skillEffect"&&value.target===edge.id&&value.attachment==="overhead"));
 }
 report.cases.push("four-rank-current-hp-static-field1225-cx4-enumeration-before-active-chain");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,0,rank];target.hidden=true;target.x=5000*256;
  const invisible=unit(3,1,"hero",3000),immune=unit(4,1,"hero",4000),dead=unit(5,1,"hero",4500),excluded=unit(6,1,"hero",4600),friend=unit(7,0,"hero",4700);invisible.invisible=true;invisible.hidden=true;immune.magicImmune=true;dead.hp=0;excluded.definition.id="H00J";
  for(const value of [invisible,immune,dead,excluded,friend])match.units.set(value.id,value);
  kit.onCast(match,hero,{arg:3},match.rank(hero,3));assert.equal(target.maxHp-target.hp,[225,350,475][rank-1]*75);assert.equal(invisible.hp,invisible.maxHp);assert.equal(immune.hp,immune.maxHp);assert.equal(match.reveals.length,4);assert(match.detectedTo(0,invisible));assert(!match.reveals.some(value=>value.x===excluded.x));
  hero.hp=0;const replay=fixture(match.snapshot()).match;match.advance(60);replay.advance(60);assert.equal(match.snapshot(),replay.snapshot());assert.equal(match.reveals.length,0);
 }
 report.cases.push("three-rank-global-fog-heroes-pending-invisibility-profile-and-independent-reveal-expiry");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,3];hero.inventory=[{id:"I0AY"}];const baseRank=JSON.stringify(data.abilities.A29G.levels[2]);assert.equal(match.rank(hero,3).damage,640);assert.equal(JSON.stringify(data.abilities.A29G.levels[2]),baseRank);
  kit.onCast(match,hero,{arg:3},match.rank(hero,3));assert.equal(target.maxHp-target.hp,48000);
  assert.equal(kit.target(1),"unit-or-point");assert.equal(match.canCast(hero,2,target),false);
  report.cases.push("source-scepter-effective-wrath-rank-and-immutable-data-passive-admission");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,1,0,0];target.x=5000*256;kit.onCast(match,hero,{type:"groundCast",arg:1,x:10,y:20},match.rank(hero,1));assert.equal(match.reveals[0].x,10*256);assert.equal(match.reveals[0].y,20*256);assert.equal(match.events.filter(value=>value.kind==="damage").length,0);assert(kit.visuals(match,hero).some(value=>value.kind==="lightning"&&value.target===0));
  const before=match.snapshot();kit.visuals(match,hero);assert.equal(match.snapshot(),before);
  report.cases.push("empty-ground-bolt-original-lightning-and-pure-persistent-query");
 }
 report.passed=true;
}finally{await writeFile(new URL("hooks.json",base),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
