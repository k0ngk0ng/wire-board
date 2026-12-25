import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {BroodWarMatch} from "../shared/match.mjs";
import {catalog,ruleVersion,fixedScale,tileSize} from "../shared/catalog.mjs";

const root=new URL("../../../",import.meta.url),out=new URL(".local/starcraft/validation/",root),map=JSON.parse(await readFile(new URL(".local/starcraft/assets/map.json",root)));
await mkdir(out,{recursive:true});
const report={passed:false,ruleVersion,cases:[],errors:[]},origin={x:50*tileSize,y:40*tileSize};
function issue(game,actor,type,fields){return game.command({actor,type,sequence:game.sequences[actor]+1,...fields});}
function target(game,kind,actor,x,y,extra={}){return game.add(kind,actor,x,y,{order:{type:"hold"},cooldown:10000,...extra});}
function hits(game,unit){return game.events.filter(event=>event.type==="hit"&&event.source===unit.id);}
function once(game,unit,victim){
 game.updateVisibility();assert(issue(game,unit.actor,"attack",{units:[unit.id],target:victim.id}));game.advance(1,false);unit.cooldown=10000;
}
function damage(game,unit,victim){return hits(game,unit).filter(event=>event.target===victim.id).reduce((sum,event)=>sum+event.hpDamage+event.shieldDamage,0);}
async function scenario(name,run){
 const row={name};try{await run(row);row.passed=true;}catch(error){row.passed=false;report.errors.push({name,error:error.stack});console.error(error.stack);}report.cases.push(row);console.log(JSON.stringify(row));
}
function retaliationScene(orderType="stop"){
 const game=new BroodWarMatch(map,{automated:[false,false]}),defender=game.add("marine",0,origin.x,origin.y,{cooldown:10000}),bystander=target(game,"marine",1,origin.x+tileSize,origin.y),attacker=target(game,"marine",1,origin.x+3*tileSize,origin.y);
 game.updateVisibility();
 if(orderType!=="stop")assert(issue(game,0,orderType,{units:[defender.id],x:origin.x-3*tileSize,y:origin.y,target:orderType==="attack"?bystander.id:undefined}));
 assert(issue(game,1,"attack",{units:[attacker.id],target:defender.id}));attacker.cooldown=0;
 for(let frame=0;frame<30&&!hits(game,attacker).some(hit=>hit.target===defender.id);frame++)game.advance(1,false);
 assert(hits(game,attacker).some(hit=>hit.target===defender.id));attacker.cooldown=10000;return {game,defender,bystander,attacker};
}
await scenario("free-attack-retaliates-against-actual-aggressor",row=>{
 for(const order of ["stop","hold","attack-move","patrol"]){
  const {game,defender,attacker}=retaliationScene(order),before=structuredClone(defender.order);
  if(order==="attack-move")assert(issue(game,0,"move",{units:[defender.id],x:origin.x-5*tileSize,y:origin.y,queue:true}));
  const orders=structuredClone(defender.orders),saved=game.checkpoint(),restored=BroodWarMatch.restore(map,saved);defender.cooldown=0;restored.get(defender.id).cooldown=0;
  game.advance(20,false);restored.advance(20,false);const shot=game.events.find(event=>event.type==="shot"&&event.source===defender.id);
  assert.equal(shot?.target,attacker.id,"未还击实际攻击者 "+order);assert.deepEqual(defender.order,before);assert.deepEqual(defender.orders,orders);assert.equal(game.checksum(),restored.checksum());
 }
 row.orders=["stop","hold","attack-move","patrol"];row.replay=true;
});
await scenario("explicit-attack-and-move-preserve-player-intent",row=>{
 for(const order of ["attack","move"]){const {game,defender,bystander}=retaliationScene(order),before=structuredClone(defender.order);defender.cooldown=0;game.advance(20,false);const shots=game.events.filter(event=>event.type==="shot"&&event.source===defender.id);assert.deepEqual(defender.order,before);if(order==="attack")assert.equal(shots[0]?.target,bystander.id);else assert.equal(shots.length,0);}
 row.orders=["attack","move"];
});
await scenario("retaliation-rejects-hidden-dead-allied-and-unarmed-sources",row=>{
 for(const variation of ["hidden","dead","allied","unarmed"]){const {game,defender,attacker,bystander}=retaliationScene();if(variation==="hidden"){attacker.cloaked=true;attacker.kind="ghost";}if(variation==="dead")game.destroy(attacker);if(variation==="allied")attacker.actor=0;if(variation==="unarmed"){attacker.kind="wraith";defender.kind="firebat";}game.updateVisibility();defender.cooldown=0;game.advance(20,false);const shot=game.events.find(event=>event.type==="shot"&&event.source===defender.id);assert.equal(shot?.target,bystander.id,variation);}
 row.variations=["hidden","dead","allied","unarmed"];
});
await scenario("hold-position-does-not-chase-attacker-out-of-range",row=>{
 const {game,defender,attacker}=retaliationScene("hold");attacker.x+=8*tileSize;game.updateVisibility();const before={x:defender.x,y:defender.y};defender.cooldown=0;game.advance(20,false);assert.deepEqual({x:defender.x,y:defender.y},before);assert(!game.events.some(event=>event.type==="shot"&&event.source===defender.id&&event.target===attacker.id));row.stationary=true;
});
await scenario("native-bounds-projectile-motion-and-flame-pattern",async row=>{
 assert.deepEqual(catalog.marine.bounds,{left:8*fixedScale,top:9*fixedScale,right:8*fixedScale,bottom:10*fixedScale});
 assert.equal(catalog.dragoon.groundWeapon.projectile.speed,17067);assert.equal(catalog.dragoon.groundWeapon.projectile.acceleration,850);
 assert.equal(catalog.mutalisk.groundWeapon.behavior,7);
 assert.deepEqual(catalog.firebat.groundPattern,[{delay:1,forward:24*fixedScale},{delay:2,forward:52*fixedScale},{delay:3,forward:80*fixedScale}]);
 const effects=JSON.parse(await readFile(new URL(".local/starcraft/assets/effects.json",root)));
 for(const weapon of [4,8,15,16,25,27,48,66])assert(effects[weapon]?.frames.length>0,"Missing original effect "+weapon);
 assert.equal(effects[25].blend,"ofire");assert.equal(effects[27].blend,"ofire");
 const palette=JSON.parse(await readFile(new URL(".local/starcraft/assets/effect-palette.json",root)));assert.equal(palette.colors.length,256);assert.equal(palette.remaps.ofire.length,63*256);assert.deepEqual(palette.remaps.ofire.slice(0,3),[0,232,233]);
 row.effects=Object.keys(effects).length;
});
await scenario("tank-splash-integer-ring-boundaries",row=>{
 let checks=0;
 for(const [radius,insideDivisor,outsideDivisor]of [[10,1,2],[25,2,4],[40,4,0]])for(const delta of [-1,0,1]){
  const game=new BroodWarMatch(map),tank=game.add("siege-tank-deployed",0,origin.x-5*tileSize,origin.y),main=target(game,"siege-tank",1,origin.x,origin.y),bounds=catalog.marine.bounds;
  assert(bounds,"Missing original hitbox");const nearby=target(game,"marine",1,origin.x,origin.y+bounds.top+radius*fixedScale+delta);
  once(game,tank,main);game.advance(5,false);const divisor=delta<=0?insideDivisor:outsideDivisor;
  assert.equal(damage(game,tank,nearby),divisor?70*fixedScale/divisor/2:0,"Splash ring "+radius+" delta "+delta);checks++;
 }
 row.boundaries=checks;
});
await scenario("radial-friendly-fire-and-protected-objects",row=>{
 const game=new BroodWarMatch(map),tank=game.add("siege-tank-deployed",0,origin.x-5*tileSize,origin.y),main=target(game,"siege-tank",1,origin.x,origin.y),ally=target(game,"marine",0,origin.x,origin.y),air=target(game,"wraith",1,origin.x,origin.y),dead=target(game,"marine",1,origin.x,origin.y,{hp:0}),carrier=game.add("dropship",1,origin.x,origin.y),passenger=target(game,"marine",1,origin.x,origin.y,{transporter:carrier.id}),resource=game.add("mineral",-1,origin.x,origin.y,{amount:1500});
 const protectedHp=[air,dead,passenger,resource].map(unit=>unit.hp);once(game,tank,main);game.advance(5,false);
 assert.equal(damage(game,tank,ally),35*fixedScale);assert.deepEqual([air,dead,passenger,resource].map(unit=>unit.hp),protectedHp);assert.equal(damage(game,tank,tank),0);row.friendlyDamage=35;
});
await scenario("splash-divisor-before-shields-armor-and-size",row=>{
 const game=new BroodWarMatch(map),tank=game.add("siege-tank-deployed",0,origin.x-5*tileSize,origin.y),main=target(game,"siege-tank",1,origin.x,origin.y),probe=target(game,"probe",1,origin.x,origin.y+catalog.probe.bounds.top+20*fixedScale,{shields:10*fixedScale-7});
 game.players[0].upgrades["vehicle-weapons"]=1;game.players[1].upgrades["plasma-shields"]=1;once(game,tank,main);
 const hit=hits(game,tank).find(event=>event.target===probe.id);assert(hit);assert.equal(hit.shieldDamage,10*fixedScale);assert.equal(hit.hpDamage,Math.floor((75*fixedScale/2-fixedScale-10*fixedScale)/2));row.shieldDamage=hit.shieldDamage;row.hpDamage=hit.hpDamage;
});
await scenario("sub-one-shield-and-half-point-minimum",row=>{
 for(const shield of [255,256,257]){
  const game=new BroodWarMatch(map),marine=game.add("marine",0,origin.x-tileSize,origin.y),probe=target(game,"probe",1,origin.x,origin.y,{shields:shield-7});game.players[1].upgrades["plasma-shields"]=3;once(game,marine,probe);
  const hit=hits(game,marine).find(event=>event.target===probe.id);assert(hit);assert.equal(hit.shieldDamage,shield<256?0:shield);assert.equal(hit.hpDamage,shield<256?6*fixedScale:3*fixedScale-shield);
 }
 const game=new BroodWarMatch(map),marine=game.add("marine",0,origin.x-tileSize,origin.y),victim=target(game,"siege-tank",1,origin.x,origin.y);game.players[1].upgrades["vehicle-armor"]=100;once(game,marine,victim);assert.equal(damage(game,marine,victim),128);row.shieldBoundaries=[255,256,257];row.minimum=128;
});
await scenario("firebat-native-forward-impacts-and-no-allied-splash",row=>{
 const game=new BroodWarMatch(map),firebat=game.add("firebat",0,origin.x,origin.y),main=target(game,"marine",1,origin.x+52*fixedScale,origin.y),front=target(game,"marine",1,origin.x+80*fixedScale,origin.y),behind=target(game,"marine",1,origin.x-52*fixedScale,origin.y),ally=target(game,"marine",0,front.x,front.y);
 once(game,firebat,main);assert.equal(damage(game,firebat,main),0,"Flame fired before its native wait");game.advance(8,false);
 assert.equal(damage(game,firebat,main),16*fixedScale);assert.equal(damage(game,firebat,front),12*fixedScale);assert.equal(damage(game,firebat,behind),0);assert.equal(damage(game,firebat,ally),0);row.forwardDamage=[16,12];
});
await scenario("mutalisk-three-distinct-hits-and-mixed-air-ground",row=>{
 const game=new BroodWarMatch(map),muta=game.add("mutalisk",0,origin.x-3*tileSize,origin.y),main=target(game,"marine",1,origin.x,origin.y),second=target(game,"wraith",1,origin.x+64*fixedScale,origin.y),third=target(game,"marine",1,origin.x+64*fixedScale,origin.y+64*fixedScale),ally=target(game,"marine",0,origin.x+32*fixedScale,origin.y),fourth=target(game,"marine",1,origin.x+64*fixedScale,origin.y+80*fixedScale);
 once(game,muta,main);assert.equal(damage(game,muta,main),0);game.advance(100,false);
 assert.equal(damage(game,muta,main),9*fixedScale);assert.equal(damage(game,muta,second),3*fixedScale);assert.equal(damage(game,muta,third),fixedScale);assert.equal(damage(game,muta,ally),0);assert.equal(damage(game,muta,fourth),0);assert.equal(game.projectiles.length,0);row.chain=[9,3,1];
});
await scenario("mutalisk-bounce-range-and-stable-ties",row=>{
 for(const delta of [-1,0,1]){
  const game=new BroodWarMatch(map),muta=game.add("mutalisk",0,origin.x-3*tileSize,origin.y),main=target(game,"marine",1,origin.x,origin.y),next=target(game,"marine",1,origin.x+96*fixedScale+delta,origin.y);once(game,muta,main);game.advance(100,false);assert.equal(damage(game,muta,next)>0,delta<=0);
 }
 const game=new BroodWarMatch(map),muta=game.add("mutalisk",0,origin.x-3*tileSize,origin.y),main=target(game,"marine",1,origin.x,origin.y),first=target(game,"marine",1,origin.x,origin.y-64*fixedScale),second=target(game,"marine",1,origin.x,origin.y+64*fixedScale);once(game,muta,main);game.advance(100,false);assert.equal(damage(game,muta,first),3*fixedScale);assert.equal(damage(game,muta,second),0);row.boundaries=[-1,0,1];row.tie="lowest-id";
});
await scenario("projectile-travel-and-homing-reacquire-position",row=>{
 const game=new BroodWarMatch(map),dragoon=game.add("dragoon",0,origin.x-4*tileSize,origin.y),victim=target(game,"marine",1,origin.x,origin.y);once(game,dragoon,victim);assert.equal(victim.hp,catalog.marine.hp*fixedScale);assert.equal(game.projectiles.length,1);
 const first=game.projectiles[0],start={x:first.x,y:first.y};victim.y+=2*tileSize;game.updateVisibility();game.advance(1,false);assert(first.x!==start.x||first.y!==start.y);assert.equal(first.goalY,victim.y);game.advance(100,false);assert.equal(damage(game,dragoon,victim),10*fixedScale);assert.equal(game.projectiles.length,0);row.tracked=true;
});
await scenario("source-death-target-death-and-hidden-passenger",row=>{
 for(const action of ["source-death","target-death","embark"]){
  const game=new BroodWarMatch(map),wraith=game.add("wraith",0,origin.x-4*tileSize,origin.y),victim=target(game,"marine",1,origin.x,origin.y);once(game,wraith,victim);assert.equal(game.projectiles.length,1);
  if(action==="source-death")game.destroy(wraith);
  if(action==="target-death")game.destroy(victim);
  if(action==="embark"){const carrier=game.add("dropship",1,victim.x,victim.y);victim.transporter=carrier.id;}
  game.advance(100,false);assert.equal(damage(game,wraith,victim),action==="source-death"?8*fixedScale:0);assert.equal(game.projectiles.length,0);
 }
 row.actions=["source-death","target-death","embark"];
});
await scenario("in-flight-upgrade-and-expiring-projectile",row=>{
 const game=new BroodWarMatch(map),wraith=game.add("wraith",0,origin.x-4*tileSize,origin.y),victim=target(game,"marine",1,origin.x,origin.y);once(game,wraith,victim);game.players[0].upgrades["ship-weapons"]=1;game.advance(100,false);assert.equal(damage(game,wraith,victim),9*fixedScale);
 const expired=new BroodWarMatch(map),muta=expired.add("mutalisk",0,origin.x-3*tileSize,origin.y),far=target(expired,"wraith",1,origin.x,origin.y);once(expired,muta,far);expired.projectiles[0].remaining=1;far.x+=20*tileSize;expired.advance(100,false);assert.equal(damage(expired,muta,far),0);assert.equal(expired.projectiles.length,0);row.upgradeOnImpact=true;row.expiry=true;
});
await scenario("projectiles-checksum-restore-and-command-replay",row=>{
 function fixture(){const game=new BroodWarMatch(map),muta=game.add("mutalisk",0,origin.x-3*tileSize,origin.y),main=target(game,"marine",1,origin.x,origin.y);target(game,"marine",1,origin.x+64*fixedScale,origin.y);game.updateVisibility();return {game,muta,main};}
 const {game,muta,main}=fixture();game.updateVisibility();assert(issue(game,0,"attack",{units:[muta.id],target:main.id}));game.advance(1,false);assert(game.projectiles.length>0);
 const state=game.checkpoint(),restored=BroodWarMatch.restore(map,state),altered=structuredClone(state);altered.projectiles[0].remaining--;assert.notEqual(BroodWarMatch.restore(map,altered).worldChecksum(),game.worldChecksum());
 game.advance(180,false);restored.advance(180,false);assert.equal(game.checksum(),restored.checksum());
 const replay=fixture().game;for(const command of game.tape){replay.advance(command.frame-replay.frame,false);assert(replay.command(command));}replay.advance(game.frame-replay.frame,false);assert.equal(game.worldChecksum(),replay.worldChecksum());row.restored=true;row.replayed=true;
});
await scenario("delayed-flame-restores-without-duplicate-kills",row=>{
 const game=new BroodWarMatch(map),firebat=game.add("firebat",0,origin.x,origin.y),main=target(game,"marine",1,origin.x+52*fixedScale,origin.y,{hp:10*fixedScale});once(game,firebat,main);assert.equal(game.projectiles.length,3);
 const copy=BroodWarMatch.restore(map,game.checkpoint());game.advance(100,false);copy.advance(100,false);assert.equal(game.checksum(),copy.checksum());assert.equal(game.events.filter(event=>event.type==="destroyed"&&event.id===main.id).length,1);assert.equal(game.projectiles.length,0);row.delayedRestored=true;
});
await scenario("non-homing-keeps-launch-position-and-bounce-loses-source",row=>{
 const game=new BroodWarMatch(map),wraith=game.add("wraith",0,origin.x-4*tileSize,origin.y),victim=target(game,"marine",1,origin.x,origin.y);once(game,wraith,victim);const goal={x:game.projectiles[0].goalX,y:game.projectiles[0].goalY};victim.y+=2*tileSize;game.advance(1,false);assert.equal(game.projectiles[0].goalY,goal.y);game.advance(100,false);assert.equal(damage(game,wraith,victim),8*fixedScale);
 const chain=new BroodWarMatch(map),muta=chain.add("mutalisk",0,origin.x-3*tileSize,origin.y),main=target(chain,"marine",1,origin.x,origin.y),next=target(chain,"marine",1,origin.x+64*fixedScale,origin.y);once(chain,muta,main);chain.destroy(muta);chain.advance(100,false);assert.equal(damage(chain,muta,main),9*fixedScale);assert.equal(damage(chain,muta,next),0);row.nonHoming=true;row.chainStopped=true;
});
report.passed=report.errors.length===0;await writeFile(new URL("combat.json",out),JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
