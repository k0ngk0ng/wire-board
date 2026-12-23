import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {BroodWarMatch} from "../shared/match.mjs";
import {catalog,ruleVersion,fixedScale,tileSize,squareDistance} from "../shared/catalog.mjs";
import {researchCatalog,researchCost} from "../shared/research.mjs";
import {createFormationFixture} from "./formation-fixture.mjs";

const root=new URL("../../../",import.meta.url),out=new URL(".local/starcraft/validation/",root),map=JSON.parse(await readFile(new URL(".local/starcraft/assets/map.json",root)));
await mkdir(out,{recursive:true});const report={passed:false,ruleVersion,cases:[],errors:[]},origin={x:50*tileSize,y:40*tileSize},workerKinds={terran:"scv",protoss:"probe",zerg:"drone"};
function issue(game,actor,type,fields={}){return game.command({actor,type,sequence:game.sequences[actor]+1,...fields});}
async function scenario(name,run){const row={name};try{await run(row);row.passed=true;}catch(error){row.passed=false;report.errors.push({name,error:error.stack});console.error(error.stack);}report.cases.push(row);console.log(JSON.stringify(row));}
function miners(game){for(const worker of game.owned(0,workerKinds[game.players[0].race]))if(!worker.order||worker.order.type==="stop"){const mineral=game.nearestMineral(worker);assert(issue(game,0,"gather",{units:[worker.id],target:mineral.id}));}}
function fund(game,price){for(let frame=0;frame<500&&(game.players[0].minerals<price.minerals||game.players[0].gas<price.gas);frame++){miners(game);game.advance(100);}if(game.players[0].minerals<price.minerals||game.players[0].gas<price.gas)report.failureCheckpoint=game.checkpoint();assert(game.players[0].minerals>=price.minerals&&game.players[0].gas>=price.gas,"Insufficient economy for "+JSON.stringify(price));}
function open(race){const game=new BroodWarMatch(map,{races:[race,"terran"]});miners(game);return game;}
function train(game,producer,kind){fund(game,catalog[kind]);const source=typeof producer==="string"?game.owned(0,producer).find(unit=>!unit.remaining):producer;assert(source,"No producer "+producer);assert(issue(game,0,"train",{kind,units:[source.id]}),"Cannot train "+kind);game.advance(catalog[kind].time+24);const unit=game.owned(0,kind).at(-1);assert(unit,"No trained "+kind);return unit;}
function build(game,kind){
 if(game.players[0].race==="zerg"&&game.owned(0,"drone").length<=4){train(game,"larva","drone");miners(game);}
 fund(game,catalog[kind]);const worker=game.owned(0,workerKinds[game.players[0].race]).find(unit=>unit.order?.type!=="construct"&&unit.cargoKind!=="gas"),site=game.findBuildSite(0,kind);assert(worker&&site,"No site "+kind);assert(issue(game,0,"build",{units:[worker.id],kind,...site}));game.advance(catalog[kind].time+2000);const unit=game.owned(0,kind).at(-1);assert.equal(unit.remaining,0,kind);miners(game);return unit;
}
function gas(game,kind){const building=build(game,kind),worker=game.owned(0,workerKinds[game.players[0].race]).at(-1);assert(issue(game,0,"gather",{units:[worker.id],target:building.id}));}
function addon(game,parent,kind){fund(game,catalog[kind]);for(let step=0;step<1200;step++){if(issue(game,0,"addon",{units:[parent.id],kind})){game.advance(catalog[kind].time+24);return game.get(parent.addon);}game.advance(1);}assert.fail("Addon blocked "+kind);}
function research(game,building,kind){fund(game,researchCost(kind,game.players[0].upgrades[kind]??0));assert(issue(game,0,"research",{units:[building.id],kind}));game.advance(researchCost(kind,0).time+24);assert(game.players[0].upgrades[kind]);}
function morph(game,unit,kind){fund(game,catalog[kind]);assert(issue(game,0,"morph",{units:[unit.id],kind}));game.advance(catalog[kind].time+24);assert.equal(unit.kind,kind);assert.equal(unit.remaining,0);return unit;}
function replay(game){const copy=new BroodWarMatch(map,{races:game.players.map(player=>player.race)});for(const command of game.tape){copy.advance(command.frame-copy.frame,false);assert(copy.command(command));}copy.advance(game.frame-copy.frame,false);assert.equal(copy.worldChecksum(),game.worldChecksum());const restored=BroodWarMatch.restore(map,game.checkpoint());game.advance(50);restored.advance(50);assert.equal(restored.checksum(),game.checksum());}
function passive(game,kind,actor,x,y,extra={}){return game.add(kind,actor,x,y,{order:{type:"hold"},cooldown:10000,...extra});}
function hits(game,source,target){return game.events.filter(event=>event.type==="hit"&&event.source===source.id&&(target===undefined||event.target===target.id));}
function damage(game,source,target){return hits(game,source,target).reduce((sum,event)=>sum+event.hpDamage+event.shieldDamage,0);}
function oneAttack(game,source,target){game.updateVisibility();assert(issue(game,source.actor,"attack",{units:[source.id],target:target.id}));game.advance(1,false);source.cooldown=10000;}

await scenario("complete-native-inventory-and-active-unit-identities",async row=>{
 const source=JSON.parse(await readFile(new URL(".local/starcraft/assets/catalog-source.json",root)));assert(Object.keys(source).length>=100);
 const ids={ghost:1,"battlecruiser":12,valkyrie:58,"dark-templar":61,corsair:60,observer:84,ultralisk:39,guardian:44,devourer:62,lurker:103,cocoon:59,"lurker-egg":97,"physics-lab":118,"covert-ops":117,"missile-turret":124,observatory:159,"photon-cannon":162,"creep-colony":143,"sunken-colony":146,"spore-colony":144,"greater-spire":137,"ultralisk-cavern":140};
 for(const [kind,id]of Object.entries(ids)){assert.equal(catalog[kind]?.id,id,kind);assert.equal(source[kind].id,id);}
 for(const kind of ["science-vessel","medic","queen","defiler","high-templar","carrier","reaver","scarab","interceptor","dark-archon","arbiter"])assert(source[kind],"Missing remaining original data "+kind);
 assert.equal(catalog.battlecruiser.hp,500);assert.equal(catalog.lurker.minerals,50);assert.equal(catalog.observer.detector,true);assert.equal(catalog["dark-templar"].permanentCloak,true);assert.equal(catalog.ghost.organic,true);assert.equal(catalog.ghost.mechanical,false);
 assert.equal(catalog.zergling.burrow.frame,272);assert.equal(catalog.hydralisk.burrow.frame,280);assert.equal(catalog.drone.burrow.frame,374);row.nativeKinds=Object.keys(source).length;row.activeAdded=Object.keys(ids).length;
});
await scenario("terran-economy-to-battlecruiser-valkyrie-and-ghost",row=>{
 const game=open("terran");build(game,"supply-depot");const barracks=build(game,"barracks");gas(game,"refinery");build(game,"academy");build(game,"factory");const starport=build(game,"starport");addon(game,starport,"control-tower");fund(game,catalog.battlecruiser);assert(!issue(game,0,"train",{units:[starport.id],kind:"battlecruiser"}));
 const science=build(game,"science-facility");addon(game,science,"physics-lab");const cruiser=train(game,starport,"battlecruiser");build(game,"armory");build(game,"supply-depot");const valkyrie=train(game,starport,"valkyrie"),other=build(game,"science-facility"),covert=addon(game,other,"covert-ops"),ghost=train(game,barracks,"ghost");research(game,covert,"personnel-cloaking");assert(issue(game,0,"cloak",{units:[ghost.id],enabled:true}));assert(ghost.cloaked);replay(game);row.units=[cruiser.kind,valkyrie.kind,ghost.kind];row.frame=game.frame;
});
await scenario("protoss-economy-to-dark-templar-corsair-and-observer",row=>{
 const game=open("protoss");build(game,"pylon");const gateway=build(game,"gateway");gas(game,"assimilator");build(game,"cybernetics-core");build(game,"citadel-of-adun");build(game,"templar-archives");const templar=train(game,gateway,"dark-templar");const stargate=build(game,"stargate"),corsair=train(game,stargate,"corsair");build(game,"pylon");const robotics=build(game,"robotics-facility");build(game,"observatory");const observer=train(game,robotics,"observer");replay(game);row.units=[templar.kind,corsair.kind,observer.kind];row.frame=game.frame;
});
await scenario("zerg-economy-to-lurker-ultralisk-guardian-and-devourer",row=>{
 const game=open("zerg"),base=game.owned(0,"hatchery")[0];train(game,"larva","overlord");build(game,"spawning-pool");gas(game,"extractor");morph(game,base,"lair");const den=build(game,"hydralisk-den");research(game,den,"lurker-aspect");const hydra=train(game,"larva","hydralisk"),lurker=morph(game,hydra,"lurker");build(game,"queens-nest");morph(game,base,"hive");const spire=build(game,"spire");morph(game,spire,"greater-spire");const first=train(game,"larva","mutalisk"),second=train(game,"larva","mutalisk");morph(game,first,"guardian");morph(game,second,"devourer");train(game,"larva","overlord");const cavern=build(game,"ultralisk-cavern"),ultra=train(game,"larva","ultralisk");research(game,cavern,"chitinous-plating");research(game,cavern,"anabolic-synthesis");replay(game);row.units=[lurker.kind,first.kind,second.kind,ultra.kind];row.frame=game.frame;
});
await scenario("unit-morph-population-refund-id-and-private-control",row=>{
 const game=new BroodWarMatch(map,{races:["zerg","terran"]}),hydra=game.add("hydralisk",0,origin.x,origin.y),base=game.owned(0,"hatchery")[0];base.kind="lair";game.players[0].upgrades["lurker-aspect"]=1;game.players[0].minerals=50;game.players[0].gas=100;
 const before=game.supply(0),hp=hydra.hp;assert(issue(game,0,"morph",{units:[hydra.id],kind:"lurker"}));assert.equal(hydra.kind,"lurker-egg");assert.equal(game.supply(0).usedHalf,before.usedHalf);assert.equal(game.supply(0).reservedHalf,before.reservedHalf+2);assert(!issue(game,0,"morph",{units:[hydra.id],kind:"lurker"}));assert(!issue(game,1,"cancel",{units:[hydra.id]}));game.advance(20);
 assert(issue(game,0,"cancel",{units:[hydra.id]}));assert.equal(hydra.kind,"hydralisk");assert.equal(hydra.hp,hp);assert.equal(game.players[0].minerals,50);assert.equal(game.players[0].gas,100);assert.equal(game.supply(0).reservedHalf,before.reservedHalf);
 game.players[0].minerals=50;game.players[0].gas=100;assert(issue(game,0,"morph",{units:[hydra.id],kind:"lurker"}));const restored=BroodWarMatch.restore(map,game.checkpoint());game.advance(catalog.lurker.time);restored.advance(catalog.lurker.time);assert.equal(hydra.id,game.owned(0,"lurker")[0].id);assert.equal(game.checksum(),restored.checksum());assert.equal(game.supply(0).usedHalf,before.usedHalf+2);row.retainedId=hydra.id;
});
await scenario("unit-morph-exact-wallet-supply-and-cocoon-death",row=>{
 for(const delta of [-1,0,1]){
  const game=new BroodWarMatch(map,{races:["zerg","terran"]}),hydra=game.add("hydralisk",0,origin.x,origin.y);game.owned(0,"hatchery")[0].kind="lair";game.players[0].upgrades["lurker-aspect"]=1;game.players[0].minerals=50+delta;game.players[0].gas=100;assert.equal(issue(game,0,"morph",{units:[hydra.id],kind:"lurker"}),delta>=0);
 }
 const game=new BroodWarMatch(map,{races:["zerg","terran"]}),muta=game.add("mutalisk",0,origin.x,origin.y);game.add("greater-spire",0,origin.x,origin.y+4*tileSize);game.players[0].minerals=50;game.players[0].gas=100;assert(issue(game,0,"morph",{units:[muta.id],kind:"guardian"}));assert.equal(muta.kind,"cocoon");assert(!issue(game,0,"move",{units:[muta.id],x:origin.x+tileSize,y:origin.y}));game.destroy(muta);game.advance(catalog.guardian.time+1);assert.equal(game.owned(0,"guardian").length,0);row.boundaries=[-1,0,1];row.noDeadMorph=true;
});
await scenario("unit-morph-half-supply-adjacent-integers",row=>{
 for(const delta of [-1,0,1]){
  const game=new BroodWarMatch(map,{races:["zerg","terran"]}),hydra=game.add("hydralisk",0,origin.x,origin.y);game.owned(0,"hatchery")[0].kind="lair";game.players[0].upgrades["lurker-aspect"]=1;game.players[0].minerals=1000;game.players[0].gas=1000;
  const desired=game.supply(0).capacityHalf-2+delta;while(game.supply(0).usedHalf<desired)game.add("zergling",0,origin.x,origin.y+tileSize);
  const money=game.players[0].minerals;assert.equal(issue(game,0,"morph",{units:[hydra.id],kind:"lurker"}),delta<=0);if(delta>0)assert.equal(game.players[0].minerals,money);
 }
 row.boundaries=[-1,0,1];
});
await scenario("larva-egg-cancel-full-refund-consumes-larva",row=>{
 const game=new BroodWarMatch(map,{races:["zerg","terran"]}),larva=game.owned(0,"larva")[0],before=game.supply(0),money=game.players[0].minerals;assert(issue(game,0,"train",{units:[larva.id],kind:"drone"}));assert.equal(larva.kind,"egg");assert(issue(game,0,"cancel",{units:[larva.id]}));assert.equal(larva.hp,0);assert.equal(game.players[0].minerals,money);assert.equal(game.supply(0).reservedHalf,before.reservedHalf);assert(!issue(game,0,"cancel",{units:[larva.id]}));row.fullRefund=true;row.larvaConsumed=true;
});
await scenario("unit-morph-health-ratio-whole-hitpoint-quantization",row=>{
 const game=new BroodWarMatch(map,{races:["zerg","terran"]}),muta=game.add("mutalisk",0,origin.x,origin.y,{hp:60*fixedScale+128});game.add("greater-spire",0,origin.x,origin.y+4*tileSize);game.players[0].minerals=50;game.players[0].gas=100;assert(issue(game,0,"morph",{units:[muta.id],kind:"guardian"}));assert.equal(muta.hp,100*fixedScale);muta.hp=79*fixedScale+128;assert(issue(game,0,"cancel",{units:[muta.id]}));assert.equal(muta.hp,47*fixedScale);assert.equal(game.players[0].minerals,50);assert.equal(game.players[0].gas,100);row.startHp=100;row.cancelHp=47;
});
await scenario("advanced-ancestor-tech-and-building-morphs",row=>{
 const game=new BroodWarMatch(map,{races:["zerg","terran"]}),base=game.owned(0,"hatchery")[0];base.kind="hive";game.add("spawning-pool",0,origin.x,origin.y);const spire=game.add("spire",0,origin.x+4*tileSize,origin.y);game.players[0].minerals=1000;game.players[0].gas=1000;
 assert(issue(game,0,"morph",{units:[spire.id],kind:"greater-spire"}));assert(game.hasRequirements(0,"mutalisk"));assert(!game.hasRequirements(0,"guardian"));game.advance(catalog["greater-spire"].time);assert(game.hasRequirements(0,"guardian"));assert(game.canResearch(0,"flyer-attacks",spire));assert(game.canResearch(0,"burrowing",base));
 const colony=game.add("creep-colony",0,origin.x,origin.y+4*tileSize);assert(issue(game,0,"morph",{units:[colony.id],kind:"sunken-colony"}));game.advance(catalog["sunken-colony"].time);assert.equal(colony.kind,"sunken-colony");row.retainedOldTechnology=true;
});
await scenario("detector-boundaries-permanent-cloak-and-power-loss",row=>{
 for(const delta of [-1,0,1]){
  const game=new BroodWarMatch(map),observer=game.add("observer",0,origin.x,origin.y),templar=passive(game,"dark-templar",1,origin.x+catalog.observer.bounds.right+catalog["dark-templar"].bounds.left+catalog.observer.sight*tileSize+delta,origin.y);game.add("wraith",0,templar.x,templar.y+tileSize);game.updateVisibility();assert.equal(game.visible(0).some(unit=>unit.id===templar.id),delta<=0);assert(game.visible(1).some(unit=>unit.id===templar.id));game.destroy(observer);game.updateVisibility();assert(!game.visible(0).some(unit=>unit.id===templar.id));
 }
 const game=new BroodWarMatch(map,{races:["protoss","terran"]}),cannon=game.add("photon-cannon",0,origin.x,origin.y),pylon=game.add("pylon",0,origin.x-3*tileSize,origin.y),templar=passive(game,"dark-templar",1,origin.x+2*tileSize,origin.y);game.add("wraith",0,templar.x,templar.y+tileSize);game.updateVisibility();assert(game.visible(0).some(unit=>unit.id===templar.id));game.destroy(pylon);game.updateVisibility();assert(!game.visible(0).some(unit=>unit.id===templar.id));assert(cannon.hp>0);row.boundaries=[-1,0,1];row.poweredDetection=true;
});
await scenario("cloak-research-energy-cost-maintenance-and-orders",row=>{
 const game=new BroodWarMatch(map),ghost=game.add("ghost",0,origin.x,origin.y),enemy=game.add("marine",1,origin.x+2*tileSize,origin.y);game.updateVisibility();assert(!issue(game,0,"cloak",{units:[ghost.id],enabled:true}));assert.equal(ghost.energy,50*fixedScale);game.players[0].upgrades["personnel-cloaking"]=1;assert(issue(game,0,"move",{units:[ghost.id],...game.findFree(origin.x+tileSize,origin.y)}));const order=structuredClone(ghost.order);
 assert(issue(game,0,"cloak",{units:[ghost.id],enabled:true}));assert.deepEqual(ghost.order,order);assert.equal(ghost.energy,25*fixedScale);assert(!game.visible(1).some(unit=>unit.id===ghost.id));assert(!issue(game,1,"attack",{units:[enemy.id],target:ghost.id}));game.advance(1,false);assert.equal(ghost.energy,25*fixedScale-10);
 assert(issue(game,0,"cloak",{units:[ghost.id],enabled:false}));const energy=ghost.energy;game.advance(1,false);assert.equal(ghost.energy,energy+8);
 const wraith=game.add("wraith",0,origin.x,origin.y);game.players[0].upgrades["cloaking-field"]=1;assert(issue(game,0,"cloak",{units:[wraith.id],enabled:true}));wraith.energy=12;game.advance(1,false);assert.equal(wraith.cloaked,false);assert(wraith.energy>=0);row.drain=[10,13];row.regeneration=8;
});
await scenario("mixed-cloak-no-double-cost-and-energy-cap",row=>{
 const game=new BroodWarMatch(map),first=game.add("wraith",0,origin.x,origin.y),second=game.add("wraith",0,origin.x+tileSize,origin.y,{energy:25*fixedScale-1});game.players[0].upgrades["cloaking-field"]=1;
 assert(issue(game,0,"cloak",{units:[first.id,second.id],enabled:true}));assert(first.cloaked);assert(!second.cloaked);const energy=first.energy;assert(!issue(game,0,"cloak",{units:[first.id],enabled:true}));assert.equal(first.energy,energy);
 assert(issue(game,0,"cloak",{units:[first.id,second.id]}));assert(!first.cloaked&&!second.cloaked);first.energy=200*fixedScale-1;game.advance(1,false);assert.equal(first.energy,200*fixedScale);game.players[0].upgrades["apollo-reactor"]=1;game.advance(1,false);assert.equal(first.energy,200*fixedScale+8);first.energy=250*fixedScale;game.advance(1,false);assert.equal(first.energy,250*fixedScale);row.partial=true;row.max=250;
});
await scenario("burrow-transition-restrictions-and-native-pose",row=>{
 const game=new BroodWarMatch(map,{races:["zerg","terran"]}),ling=game.add("zergling",0,origin.x,origin.y);assert(!issue(game,0,"burrow",{units:[ling.id],enabled:true}));game.players[0].upgrades.burrowing=1;assert(issue(game,0,"burrow",{units:[ling.id],enabled:true}));assert(!issue(game,0,"move",{units:[ling.id],x:ling.x+tileSize,y:ling.y}));game.advance(catalog.zergling.burrow.delay-1,false);assert(!ling.burrowed);game.advance(1,false);assert(ling.burrowed);assert(!issue(game,0,"move",{units:[ling.id],x:ling.x+tileSize,y:ling.y}));
 assert(issue(game,0,"burrow",{units:[ling.id],enabled:false}));const restored=BroodWarMatch.restore(map,game.checkpoint());game.advance(60,false);restored.advance(60,false);assert(!ling.burrowed);assert.equal(game.checksum(),restored.checksum());row.delay=catalog.zergling.burrow.delay;
});
await scenario("lurker-line-pierces-once-and-ground-only",row=>{
 const game=new BroodWarMatch(map),lurker=game.add("lurker",0,origin.x,origin.y),main=passive(game,"marine",1,origin.x+3*tileSize,origin.y),second=passive(game,"marine",1,origin.x+5*tileSize,origin.y),air=passive(game,"wraith",1,main.x,main.y),ally=passive(game,"marine",0,main.x,main.y+tileSize);game.updateVisibility();assert(issue(game,0,"attack",{units:[lurker.id],target:main.id}));game.advance(5,false);assert.equal(hits(game,lurker).length,0);
 assert(issue(game,0,"burrow",{units:[lurker.id],enabled:true}));game.advance(catalog.lurker.burrow.delay,false);assert(lurker.burrowed);oneAttack(game,lurker,main);game.advance(35,false);assert.equal(damage(game,lurker,main),20*fixedScale);assert.equal(damage(game,lurker,second),20*fixedScale);assert.equal(hits(game,lurker,main).length,1);assert.equal(damage(game,lurker,air),0);assert.equal(damage(game,lurker,ally),0);row.pierced=2;
});
await scenario("burrowed-unit-allows-passage-and-blocks-building",row=>{
 const {game,units}=createFormationFixture(map,["zergling","marine"],true),[ling,marine]=units;ling.burrowed=true;marine.x=ling.x+6*tileSize;marine.y=ling.y;const point={x:ling.x,y:ling.y};
 assert(issue(game,0,"move",{units:[marine.id],...point}));game.advance(500,false);assert.equal(marine.x,ling.x);assert.equal(marine.y,ling.y);assert(issue(game,0,"move",{units:[marine.id],x:point.x+6*tileSize,y:point.y}));game.advance(500,false);
 const site=game.snapBuild("supply-depot",ling.x,ling.y);assert(!game.canBuild(0,"supply-depot",site.x,site.y));game.destroy(ling);assert(game.canBuild(0,"supply-depot",site.x,site.y));row.walkedOver=true;row.buildBlocked=true;
});
await scenario("lurker-line-fixed-integer-width-boundaries",row=>{
 for(const delta of [-1,0,1]){
  const game=new BroodWarMatch(map),lurker=game.add("lurker",0,origin.x,origin.y,{burrowed:true}),main=passive(game,"marine",1,origin.x+3*tileSize,origin.y),side=passive(game,"marine",1,origin.x+4*tileSize,origin.y+catalog.marine.bounds.top+catalog.lurker.groundWeapon.innerSplash+delta);oneAttack(game,lurker,main);game.advance(30,false);assert.equal(damage(game,lurker,side)>0,delta<=0);
 }
 row.boundaries=[-1,0,1];
});
await scenario("burrowed-lurker-out-of-range-orders-never-move",row=>{
 const game=new BroodWarMatch(map),lurker=game.add("lurker",0,origin.x,origin.y,{burrowed:true}),victim=passive(game,"marine",1,origin.x+9*tileSize,origin.y);game.add("observer",0,victim.x,victim.y+tileSize);game.updateVisibility();assert(issue(game,0,"attack",{units:[lurker.id],target:victim.id}));game.advance(50,false);assert.equal(lurker.x,origin.x);assert.equal(lurker.y,origin.y);assert(issue(game,0,"attack-move",{units:[lurker.id],x:victim.x,y:victim.y}));game.advance(50,false);assert.equal(lurker.x,origin.x);assert.equal(lurker.y,origin.y);row.orders=["attack","attack-move"];
});
await scenario("air-splash-corsair-valkyrie-ground-and-ally-filter",row=>{
 for(const kind of ["corsair","valkyrie"]){
  const game=new BroodWarMatch(map),source=game.add(kind,0,origin.x-4*tileSize,origin.y),main=passive(game,"wraith",1,origin.x,origin.y),near=passive(game,"wraith",1,origin.x+tileSize,origin.y),ally=passive(game,"wraith",0,near.x,near.y+tileSize),ground=passive(game,"marine",1,main.x,main.y);oneAttack(game,source,main);game.advance(100,false);assert(damage(game,source,main)>0);assert(damage(game,source,near)>0);assert.equal(damage(game,source,ally),0);assert.equal(damage(game,source,ground),0);
  const shots=game.events.filter(event=>event.type==="shot"&&event.source===source.id);assert.equal(shots.length,catalog[kind].airWeapon.hits*catalog[kind].airWeapon.factor);
 }
 row.weapons=[100,103];
});
await scenario("devourer-spore-cap-expiry-damage-and-cooldown",row=>{
 const game=new BroodWarMatch(map),devourer=game.add("devourer",0,origin.x-4*tileSize,origin.y),main=passive(game,"battlecruiser",1,origin.x,origin.y),near=passive(game,"wraith",1,main.x+tileSize,main.y),ally=passive(game,"wraith",0,main.x,main.y+tileSize);oneAttack(game,devourer,main);game.advance(40,false);assert.equal(main.acidSpores.length,1);assert.equal(near.acidSpores.length,1);assert.equal(ally.acidSpores?.length??0,0);
 const marine=game.add("marine",0,main.x-tileSize,main.y);oneAttack(game,marine,near);assert.equal(damage(game,marine,near),7*fixedScale);
 near.cooldown=0;assert(issue(game,1,"attack",{units:[near.id],target:ally.id}));game.advance(1,false);assert.equal(near.cooldown,25);near.cooldown=10000;
 main.hp=500*fixedScale;for(let index=0;index<10;index++){devourer.cooldown=0;assert(issue(game,0,"attack",{units:[devourer.id],target:main.id}));game.advance(1,false);devourer.cooldown=10000;game.advance(30,false);main.hp=500*fixedScale;}
 assert.equal(main.acidSpores.length,9);const until=Math.max(...main.acidSpores),copy=BroodWarMatch.restore(map,game.checkpoint());game.advance(until-game.frame+1,false);copy.advance(until-copy.frame+1,false);assert.equal(main.acidSpores.length,0);assert.equal(game.checksum(),copy.checksum());row.max=9;
});
await scenario("acid-spores-maintain-detection-until-expiry",row=>{
 const game=new BroodWarMatch(map),devourer=game.add("devourer",0,origin.x-4*tileSize,origin.y),observer=game.add("observer",0,origin.x,origin.y+tileSize),wraith=passive(game,"wraith",1,origin.x,origin.y,{cloaked:true,energy:250*fixedScale});game.players[1].upgrades["cloaking-field"]=1;game.players[1].upgrades["apollo-reactor"]=1;oneAttack(game,devourer,wraith);game.advance(30,false);assert.equal(wraith.acidSpores.length,1);game.destroy(observer);game.updateVisibility();assert(game.visible(0).some(unit=>unit.id===wraith.id));const until=wraith.acidSpores[0];game.advance(until-game.frame+1,false);assert(wraith.cloaked);assert(!game.visible(0).some(unit=>unit.id===wraith.id));row.visibleWhileSpored=true;
});
await scenario("static-defenses-power-and-weapon-targets",row=>{
 for(const [kind,groundAllowed,airAllowed]of [["missile-turret",false,true],["spore-colony",false,true],["sunken-colony",true,false],["photon-cannon",true,true]]){
  const game=new BroodWarMatch(map),source=game.add(kind,0,origin.x,origin.y),ground=passive(game,"siege-tank",1,origin.x+4*tileSize,origin.y),air=passive(game,"wraith",1,origin.x+4*tileSize,origin.y+tileSize);if(kind==="photon-cannon")game.add("pylon",0,origin.x-3*tileSize,origin.y);game.updateVisibility();assert.equal(issue(game,0,"attack",{units:[source.id],target:ground.id}),groundAllowed);if(groundAllowed){game.advance(1,false);source.cooldown=10000;game.advance(50,false);assert(damage(game,source,ground)>0);}source.cooldown=0;assert.equal(issue(game,0,"attack",{units:[source.id],target:air.id}),airAllowed);if(airAllowed){game.advance(1,false);source.cooldown=10000;game.advance(50,false);assert(damage(game,source,air)>0);}
 }
 const game=new BroodWarMatch(map),cannon=game.add("photon-cannon",0,origin.x,origin.y),target=passive(game,"marine",1,origin.x+3*tileSize,origin.y);game.updateVisibility();assert(issue(game,0,"attack",{units:[cannon.id],target:target.id}));game.advance(60,false);assert.equal(hits(game,cannon).length,0);game.add("pylon",0,origin.x-3*tileSize,origin.y);game.advance(60,false);assert(hits(game,cannon).length>0);row.types=4;
});
await scenario("mixed-combat-and-observer-direct-attack",row=>{
 const game=new BroodWarMatch(map),marine=game.add("marine",0,origin.x,origin.y),observer=game.add("observer",0,origin.x,origin.y-tileSize),victim=passive(game,"scv",1,origin.x+2*tileSize,origin.y);game.updateVisibility();assert(issue(game,0,"attack",{units:[marine.id,observer.id],target:victim.id}));assert.equal(marine.order.type,"attack");assert.equal(observer.order.type,"move");game.advance(60,false);assert(damage(game,marine,victim)>0);row.combatantAttacks=true;row.observerMoves=true;
});
await scenario("advanced-upgrades-speed-sight-armor-and-checkpoint-seed",row=>{
 for(const [kind,key]of [["observer","gravitic-boosters"],["ultralisk","anabolic-synthesis"]]){
  const game=new BroodWarMatch(map),point=game.findFree(origin.x,origin.y),unit=game.add(kind,0,point.x,point.y),destination=game.findFree(point.x+6*tileSize,point.y),copy=BroodWarMatch.restore(map,game.checkpoint());game.players[0].upgrades[key]=1;assert(issue(game,0,"move",{units:[unit.id],...destination}));assert(issue(copy,0,"move",{units:[unit.id],...destination}));game.advance(1,false);copy.advance(1,false);assert(squareDistance(unit,point)>squareDistance(copy.get(unit.id),point));
 }
 const game=new BroodWarMatch(map),observer=game.add("observer",0,origin.x,origin.y);game.updateVisibility();const before=game.visibility[0].size;game.players[0].upgrades["sensor-array"]=1;game.updateVisibility();assert(game.visibility[0].size>before);assert(observer.hp>0);
 for(const [level,expected]of [[0,5],[1,3]]){const combat=new BroodWarMatch(map),marine=combat.add("marine",0,origin.x-tileSize,origin.y),ultra=passive(combat,"ultralisk",1,origin.x,origin.y);combat.players[1].upgrades["chitinous-plating"]=level;oneAttack(combat,marine,ultra);assert.equal(damage(combat,marine,ultra),expected*fixedScale);}
 const state=game.checkpoint();state.seed=(state.seed+1)>>>0;assert.notEqual(BroodWarMatch.restore(map,state).worldChecksum(),game.worldChecksum());row.speedUpgrades=2;row.seedInWorld=true;
});
report.passed=report.errors.length===0;await writeFile(new URL("roster.json",out),JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
