import {fixed} from "../navigation.mjs";
import {ticks,worldPoint} from "../simulation-units.mjs";
import {hasUnitAbility,isMagicImmune} from "../spell-protection.mjs";
import {isPaused,isHexed,isRooted} from "../status.mjs";
import {setAbilityCooldown,clearAbilityCooldown} from "../cooldowns.mjs";

const ability=(match,slot)=>match.data.abilities[match.data.heroes.wisp.abilities[slot]];
const now=match=>match.frame*50000;
const frame=us=>Math.ceil(us/50000);
const squared=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;
const within=(a,b,d)=>squared(a,b)<=(d*fixed)**2;
const inside=(point,rect)=>point.x>=rect[0]*fixed&&point.y>=rect[1]*fixed&&point.x<rect[2]*fixed&&point.y<rect[3]*fixed;
const position=(center,angle,radius)=>({x:center.x+Math.round(Math.cos(angle)*fixed*radius),y:center.y+Math.round(Math.sin(angle)*fixed*radius)});
const owner=match=>match.players.find(unit=>unit?.key==="wisp");
const active=unit=>unit?.hp>0;

function state(hero) {
  hero.skillState??={};
  return hero.skillState.wisp??={
    serial:0,link:null,pull:null,slows:[],spirits:null,locks:[],charge:null,chargeUs:0,refunds:[],
    relocate:null,markers:[],effects:[],pings:[],
  };
}

function grant(unit,...ids) {
  unit.skillState??={};
  const buffs=unit.skillState.buffs??=[];
  for(const id of ids) if(!buffs.includes(id)) buffs.push(id);
}

function remove(unit,...ids) {
  if(unit?.skillState?.buffs) unit.skillState.buffs=unit.skillState.buffs.filter(id=>!ids.includes(id));
}

function mark(unit,id,value) {
  unit.skillState??={};
  (unit.skillState.nativeIntegers??={})[id]=value;
}

function clipped(match,point) {
  const def=ability(match,0),margin=def.margin*fixed;
  const [x1,y1,x2,y2]=def.boundsFixed256;
  point.x=Math.max(x1+margin,Math.min(x2-margin,point.x));
  point.y=Math.max(y1+margin,Math.min(y2-margin,point.y));
  return point;
}

function enemy(match,hero,unit,def) {
  if(!active(unit)||unit.team===hero.team||unit.kind==="structure"||hasUnitAbility(match,unit,def.excludedMarker)) return false;
  const fields=match.blueprint(unit);
  return !(unit.ancient||fields.unitTypes?.includes("ancient"))||def.allowedAncientTypes.includes(fields.id??unit.key);
}

function effect(match,hero,slot,name,point,atUs,attached=false) {
  const current=state(hero),art=ability(match,slot)[name];
  const sequence=art.nativeSequences.death?"death":art.sequence;
  current.effects.push({serial:++current.serial,slot,name,x:point.x,y:point.y,target:attached?point.id:0,
    begin:frame(atUs),until:frame(atUs+art.nativeSequences[sequence].durationMs*1000),sequence});
}

function removeBonus(unit,hero,def) {
  if(!unit?.skillState?.speedBonuses) return;
  unit.skillState.speedBonuses=unit.skillState.speedBonuses.filter(entry=>entry.source!==hero.id||entry.ability!==def.id);
}

function speed(unit,hero,def,level) {
  removeBonus(unit,hero,def);
  (unit.skillState.speedBonuses??=[]).push({source:hero.id,ability:def.id,stackGroup:def.id,
    moveBasisPoints:level.moveBasisPoints??0,attackBasisPoints:level.attackBasisPoints??0,until:Number.MAX_SAFE_INTEGER});
}

function startLink(match,hero,unit,rank) {
  const current=state(hero),def=ability(match,0);
  for(const target of [hero,unit]) {
    grant(target,rank.book,rank.speed,def.speedBuff.id);
    speed(target,hero,def,rank);
  }
  grant(hero,def.release);
  clearAbilityCooldown(hero,5,match.frame);
  current.link={serial:++current.serial,target:unit.id,rank:rank.rank,begin:match.frame,count:0,nextUs:now(match)+def.periodUs,contact:[],
    hp:hero.hp,mana:hero.mana,maxHp:hero.maxHp,maxMana:hero.maxMana};
  if(!within(hero,unit,def.pullRange)) {
    current.pull={serial:++current.serial,target:unit.id,begin:match.frame,nextUs:now(match)+def.periodUs};
    mark(hero,def.pullMarker,1);
  }
}

function endLink(match,hero) {
  const current=state(hero),entry=current.link;
  if(!entry) return;
  const def=ability(match,0),level=def.levels[entry.rank-1];
  for(const unit of [hero,match.units.get(entry.target)]) {
    remove(unit,level.book,level.speed,def.speedBuff.id);
    removeBonus(unit,hero,def);
  }
  remove(hero,def.release);
  current.link=null;
}

function pullTick(match,hero,atUs) {
  const current=state(hero),entry=current.pull,def=ability(match,0);
  const target=match.units.get(entry.target);
  entry.nextUs+=def.periodUs;
  if(!active(hero)||!active(target)) {
    mark(hero,def.pullMarker,2);
    current.pull=null;
    return;
  }
  const point=position(hero,Math.atan2(target.y-hero.y,target.x-hero.x),def.pullStep);
  if(squared(hero,target)<(def.pullStop*fixed)**2||!within(hero,target,def.pullMaximum)) {
    let landing;
    for(let step=0;step<=def.landingSteps&&!landing;step++) {
      const distance=step*def.landingStep*fixed;
      for(const [x,y] of [[distance,distance],[distance,-distance],[-distance,distance],[-distance,-distance]]) {
        const candidate={x:point.x+x,y:point.y+y};
        if(def.landingRects.every(rect=>!inside(candidate,rect))) {
          landing=candidate;
          break;
        }
      }
    }
    Object.assign(point,clipped(match,landing??point));
    match.killTreesInSquare(point.x,point.y,def.treeRadius);
    current.pull=null;
    mark(hero,def.pullMarker,2);
    match.emit("tetherPullEnd",{source:hero.id,target:target.id,skill:0,sourceAtUs:atUs,x:point.x,y:point.y});
  }
  match.forcePosition(hero,point.x,point.y);
}

function collide(match,hero,target,entry,atUs) {
  const current=state(hero),def=ability(match,0),level=def.levels[hero.skills[0]-1];
  const dx=target.x-hero.x,dy=target.y-hero.y;
  const radius=Math.round(Math.hypot(dx,dy)/fixed)+def.radius+1;
  for(const unit of match.units.values()) {
    if(!within(hero,unit,radius)||!enemy(match,hero,unit,def)||entry.contact.includes(unit.id)) continue;
    for(let index=1;index<=def.samples;index++) {
      const x=hero.x+Math.round(index*dx/def.samples),y=hero.y+Math.round(index*dy/def.samples);
      if(!within({x,y},unit,def.radius)) continue;
      entry.contact.push(unit.id);
      const until=frame(atUs+level.slowMs*1000);
      grant(unit,def.slowAbility,def.slowBuff.id);
      (unit.skillState.slows??=[]).push({source:hero.id,ability:def.id,buff:def.slowBuff.id,serial:entry.serial,until,
        moveBasisPoints:def.movePenalty,attackBasisPoints:def.attackPenalty});
      current.slows.push({serial:entry.serial,target:unit.id,until});
      effect(match,hero,0,"impact",unit,atUs,true);
      match.emit("tetherSlow",{source:hero.id,target:unit.id,skill:0,sample:index,sourceAtUs:atUs,until});
      break;
    }
  }
}

function share(unit,hero,entry,field,cap,def,suppress) {
  const prior=entry[cap], delta=hero[field]*prior-entry[field]*hero[cap];
  entry[field]=hero[field];
  entry[cap]=hero[cap];
  if(suppress||!prior||delta<=0||delta*10000>=def.shareLimit*prior*hero[cap]) return;
  const gained=Math.round(delta/prior*def.shareBasisPoints/10000);
  unit[field]=Math.min(unit[cap],unit[field]+gained);
}

function linkTick(match,hero,atUs,cancel=false) {
  const current=state(hero),def=ability(match,0),entry=current.link;
  const unit=match.units.get(entry.target);
  entry.count++;
  if(cancel||!active(hero)||!active(unit)||!current.pull&&(!within(hero,unit,def.breakRange)||entry.count>def.evaluations&&!current.relocate)) {
    endLink(match,hero);
    return;
  }
  share(unit,hero,entry,"hp","maxHp",def,hero.skillState.nativeIntegers?.[def.lifeGate]===1);
  share(unit,hero,entry,"mana","maxMana",def,false);
  collide(match,hero,unit,entry,atUs);
}

function updateLink(match,hero) {
  const current=state(hero),def=ability(match,0);
  while(current.link?.nextUs<=now(match)||current.pull?.nextUs<=now(match)) {
    const atUs=Math.min(current.link?.nextUs??Infinity,current.pull?.nextUs??Infinity);
    if(current.link?.nextUs===atUs) {
      current.link.nextUs+=def.periodUs;
      linkTick(match,hero,atUs);
    }
    if(current.pull?.nextUs===atUs) pullTick(match,hero,atUs);
  }
  current.slows=current.slows.filter(entry=>{
    const unit=match.units.get(entry.target);
    if(active(unit)&&entry.until>match.frame) return true;
    remove(unit,def.slowAbility,def.slowBuff.id);
    if(unit?.skillState?.slows) unit.skillState.slows=unit.skillState.slows.filter(value=>value.source!==hero.id||value.ability!==def.id||value.serial!==entry.serial);
    return false;
  });
}

function startSpirits(match,hero) {
  const current=state(hero),def=ability(match,1),orbs=[];
  for(let index=0;index<def.activations.length;index++) {
    const angle=Math.PI*2*index/def.activations.length;
    orbs.push({serial:++current.serial,index,begin:match.frame,visible:index===0,...position(hero,angle,def.spawnRadius)});
  }
  current.spirits={serial:++current.serial,orbs,count:0,angle:0,mode:0,radius:def.initialRadius,nextUs:now(match)+def.periodUs};
}

function detonate(match,hero,orb,atUs,nearby) {
  const def=ability(match,1),level=def.levels[hero.skills[1]-1],targets=[];
  for(const unit of nearby) {
    if(!within(orb,unit,def.blastRadius)||!active(unit)||isMagicImmune(match,unit)) continue;
    const damage=match.damage(hero,unit,level.blastHundredths,"magic",def.damageProfile);
    targets.push([unit.id,damage]);
  }
  effect(match,hero,1,"explosion",orb,atUs);
  match.reveal(hero,orb,def.sight,def.sightMs,{ability:def.id,fly:true});
  match.emit("wispExplosion",{source:hero.id,skill:1,orb:orb.index+1,sourceAtUs:atUs,targets,x:orb.x,y:orb.y});
}

function graze(match,hero,orb,unit,atUs) {
  const current=state(hero),def=ability(match,1),id=def.lockBase+orb.index;
  let lock=current.locks.find(value=>value.target===unit.id&&value.id===id);
  if(lock&&lock.untilUs>=atUs) return;
  if(!lock) {
    lock={target:unit.id,id};
    current.locks.push(lock);
  }
  lock.untilUs=atUs+def.lockMs*1000;
  const raw=def.levels[hero.skills[1]-1].grazeHundredths;
  const damage=match.damage(hero,unit,raw,"magic",def.damageProfile);
  match.emit("spiritGraze",{source:hero.id,target:unit.id,skill:1,sourceAtUs:atUs,raw,damage,orb:orb.index+1});
}

function spiritTick(match,hero,atUs,spell="") {
  const current=state(hero),entry=current.spirits,def=ability(match,1);
  entry.count++;
  if(spell==="A24A") entry.mode=entry.mode===-1?0:-1;
  if(spell==="A24B") entry.mode=entry.mode===1?0:1;
  entry.radius=Math.max(def.minimumRadius,Math.min(def.maximumRadius,entry.radius+entry.mode*def.radiusStep));
  const stop=!active(hero)||entry.count===def.lastEvaluation||spell===def.id&&entry.count>1;
  if(!entry.orbs.length) {
    current.spirits=null;
    return;
  }
  const nearby=[...match.units.values()].filter(unit=>enemy(match,hero,unit,def)).sort((a,b)=>a.id-b.id);
  if(stop) {
    for(const orb of entry.orbs) detonate(match,hero,orb,atUs,nearby);
    current.spirits=null;
    return;
  }
  const period=def.orbitDurationsMs[entry.orbs.length-1];
  entry.angle=(entry.angle-Math.round(360000000*def.periodUs/(period*1000)))%360000000;
  entry.orbs=entry.orbs.filter(orb=>{
    if(!orb.visible&&entry.count===def.activations[orb.index]) {
      orb.visible=true;
      orb.begin=frame(atUs);
    }
    if(!orb.visible) return true;
    const angle=(entry.angle/180000000-2*orb.index/def.activations.length)*Math.PI;
    Object.assign(orb,clipped(match,position(hero,angle,entry.radius)));
    const collision=nearby.some(unit=>unit.kind==="hero"&&active(unit)&&within(orb,unit,def.impactRadius)&&!isMagicImmune(match,unit));
    if(collision) detonate(match,hero,orb,atUs,nearby);
    for(const unit of nearby) if(unit.kind!=="hero"&&active(unit)&&within(orb,unit,def.grazeRadius)) graze(match,hero,orb,unit,atUs);
    return !collision;
  });
}

function removeCharge(match,hero,unit,rank) {
  const def=ability(match,2),level=def.levels[rank-1];
  removeBonus(unit,hero,def);
  remove(unit,level.book,level.attachment,level.attackAbility);
}

function applyCharge(match,hero,unit,rank) {
  const def=ability(match,2),level=def.levels[rank-1];
  grant(unit,level.book,level.attachment,level.attackAbility);
  speed(unit,hero,def,level);
}

function endCharge(match,hero) {
  const current=state(hero),entry=current.charge;
  if(!entry) return;
  removeCharge(match,hero,hero,entry.rank);
  remove(hero,...ability(match,2).buffs.map(value=>value.id));
  if(entry.partner) removeCharge(match,hero,match.units.get(entry.partner),entry.partnerRank);
  current.charge=null;
}

function chargeTick(match,hero) {
  const current=state(hero), entry=current.charge;
  if(!entry) return;
  const def=ability(match,2);
  if(!active(hero)) {
    endCharge(match,hero);
    return;
  }
  hero.hp=Math.max(def.floorHundredths,Math.round(hero.hp*(10000-def.drainBasisPoints)/10000));
  hero.mana=Math.max(def.floorHundredths,Math.round(hero.mana*(10000-def.drainBasisPoints)/10000));
  const unit=match.units.get(current.link?.target);
  if(unit?.id===entry.partner) return;
  if(entry.partner) removeCharge(match,hero,match.units.get(entry.partner),entry.partnerRank);
  entry.partner=0;
  if(active(unit)) {
    entry.partner=unit.id;
    entry.partnerRank=hero.skills[2];
    applyCharge(match,hero,unit,entry.partnerRank);
  }
}

function chargeOrder(match,hero) {
  const current=state(hero),def=ability(match,2),rank=match.rank(hero,2);
  if(current.charge) endCharge(match,hero);
  else {
    current.charge={serial:++current.serial,begin:match.frame,rank:rank.rank,partner:0};
    current.chargeUs||=now(match)+def.periodUs;
    grant(hero,...def.buffs.map(value=>value.id));
    applyCharge(match,hero,hero,rank.rank);
    chargeTick(match,hero);
    match.emit("skillSound",{source:hero.id,key:"wispCharge",x:Math.round(hero.x/fixed),y:Math.round(hero.y/fixed),z:60});
  }
  setAbilityCooldown(hero,2,match.frame,match.frame+ticks(rank.cooldownMs));
  match.emit("cast",{source:hero.id,target:0,skill:2,active:Boolean(current.charge)});
  return true;
}

function refund(match,source,target,amount) {
  const hero=owner(match),current=hero?.skillState?.wisp,entry=current?.charge;
  if(!entry||amount<=0) return;
  const rank=target===hero?entry.rank:target.id===entry.partner?entry.partnerRank:0;
  const def=ability(match,2);
  if(!rank||target.hp<=def.floorHundredths) return;
  const refund=Math.round(amount*def.levels[rank-1].refundBasisPoints/10000),missing=target.maxHp-target.hp;
  if(refund<=missing) {
    target.hp+=refund;
    return;
  }
  const lethal=refund>=target.hp;
  if(lethal) target.hp=target.maxHp;
  current.refunds.push({target:target.id,at:match.frame+1,amount:lethal?refund-missing:refund});
}

function canRelocate(match,hero,order) {
  const def=ability(match,3),point=worldPoint(order.x,order.y);
  const unexplored=match.vision.stateAt(hero.team,point.x,point.y)===0;
  const restricted=def.forbidden[hero.team].some(rect=>inside(point,rect));
  if(!unexplored&&!restricted) return true;
  const text=def.errors[unexplored?0:1],style=def.errorStyle;
  const audience={source:hero.id,audienceActor:hero.actor,skill:3};
  match.emit("relocateRejected",{...audience,reason:text});
  match.emit("interfaceError",{...audience,target:hero.id,text,lifetimeMs:style.durationMs,color:style.color,nativePositionHundredths:style.position});
  match.emit("skillSound",{...audience,target:hero.id,key:style.sound,global:true});
  return false;
}

function startRelocate(match,hero,point) {
  const current=state(hero),def=ability(match,3);
  current.relocate={serial:++current.serial,...point,begin:match.frame,stage:"delay",count:0,nextUs:now(match)+def.periodUs};
  mark(hero,def.marker,1);
  effect(match,hero,3,"castEffect",hero,now(match),true);
  for(const team of [0,1]) {
    const player=match.players.find(unit=>unit?.team===team);
    if(player) match.reveal(player,point,def.warningSight,def.warningMs,{ability:def.id});
  }
  const indicator=def.minimapIndicator;
  current.pings.push({...point,begin:match.frame,until:match.frame+ticks(def.pingMs+indicator.nativeSequences.death.durationMs)});
  match.emit("minimapPing",{source:hero.id,skill:3,x:Math.round(point.x/fixed),y:Math.round(point.y/fixed),durationMs:def.pingMs,color:indicator.color,extraEffects:indicator.extraEffects});
}

function endRelocate(match,hero) {
  const current=state(hero),entry=current.relocate;
  if(!entry) return;
  mark(hero,ability(match,3).marker,2);
  match.reveals=match.reveals.filter(value=>value.source!==hero.id||value.wispOrigin!==entry.serial);
  match.vision.updated=-1;
  current.relocate=null;
}

function shift(match,hero,unit,point,atUs) {
  const def=ability(match,3);
  effect(match,hero,3,"tripEffect",unit,atUs);
  const moved=match.transport(unit,point.x,point.y);
  if(moved&&unit.kind==="hero") match.emit("cameraPan",{source:unit.id,audienceActor:unit.actor,x:Math.round(point.x/fixed),y:Math.round(point.y/fixed),minimumDistance:0});
  effect(match,hero,3,"tripEffect",unit,atUs);
}

function trip(match,hero,entry,atUs,back) {
  const current=state(hero),def=ability(match,3),point=back?entry.home:entry;
  const passenger=match.units.get(current.link?.target);
  const actor=passenger?.actor??passenger?.ownerActor;
  const allowed=active(passenger)&&Number.isSafeInteger(actor)&&passenger.team===hero.team&&!passenger.skillState?.nativeBooleans?.[139]&&!match.isHelpDisabled?.(actor);
  match.killTreesInSquare(entry.x,entry.y,def.treeRadius);
  match.killTreesInSquare(entry.home.x,entry.home.y,def.treeRadius);
  shift(match,hero,hero,point,atUs);
  if(allowed) {
    mark(passenger,def.passengerMarker,1);
    current.markers.push({target:passenger.id,until:frame(atUs+def.passengerMs*1000)});
    shift(match,hero,passenger,point,atUs);
  }
  match.unitBodies.invalidate();
  match.vision.updated=-1;
  match.emit("relocateTrip",{source:hero.id,skill:3,sourceAtUs:atUs,target:allowed?passenger.id:0,back,x:point.x,y:point.y});
}

function updateRelocate(match,hero) {
  const current=state(hero),def=ability(match,3),entry=current.relocate;
  current.markers=current.markers.filter(marker=>{
    if(marker.until>match.frame) return true;
    const unit=match.units.get(marker.target);
    if(unit) mark(unit,def.passengerMarker,2);
    return false;
  });
  if(!entry||entry.nextUs>now(match)) return;
  if(!active(hero)) {
    endRelocate(match,hero);
    return;
  }
  if(entry.stage==="delay") {
    if(hero.stunUntil>match.frame||isRooted(match,hero)||isHexed(match,hero)||isPaused(match,hero)||def.interruptMarkers.some(id=>hasUnitAbility(match,hero,id))) {
      endRelocate(match,hero);
      return;
    }
    entry.count++;
    if(entry.count*def.periodUs!==def.levels[hero.skills[3]-1].delayMs*1000) {
      entry.nextUs+=def.periodUs;
      return;
    }
    entry.home={x:hero.x,y:hero.y};
    entry.stage="outgoing";
    entry.depart=match.frame;
    entry.returnUs=entry.nextUs+def.returnMs*1000;
    entry.nextUs+=def.outboundUs;
    entry.textUs=now(match)+1000000;
    const reveal=match.reveal(hero,entry.home,def.originSight,def.returnMs,{ability:def.id});
    reveal.wispOrigin=entry.serial;
    return;
  }
  if(entry.stage==="outgoing") {
    trip(match,hero,entry,entry.nextUs,false);
    entry.stage="return";
    entry.nextUs=entry.returnUs;
  } else {
    trip(match,hero,entry,entry.returnUs,true);
    endRelocate(match,hero);
  }
}

function tick(match,hero) {
  const current=hero.skillState?.wisp;
  if(!current) return;
  if(current.refunds.length) current.refunds=current.refunds.filter(entry=>{
    if(entry.at>match.frame) return true;
    const target=match.units.get(entry.target);
    if(active(target)) target.hp=Math.min(target.maxHp,target.hp+entry.amount);
    return false;
  });
  if(current.link||current.pull||current.slows.length) updateLink(match,hero);
  while(current.spirits&&current.spirits.nextUs<=now(match)) {
    const atUs=current.spirits.nextUs;
    current.spirits.nextUs+=ability(match,1).periodUs;
    spiritTick(match,hero,atUs);
  }
  if(current.locks.length) current.locks=current.locks.filter(lock=>lock.untilUs>=now(match));
  if(current.chargeUs&&current.chargeUs<=now(match)) {
    current.chargeUs+=ability(match,2).periodUs;
    chargeTick(match,hero);
  }
  if(current.relocate||current.markers.length) updateRelocate(match,hero);
  const entry=current.relocate;
  if(entry?.stage==="return"&&entry.textUs<=now(match)&&entry.textUs<entry.returnUs) {
    const seconds=Math.round((entry.returnUs-entry.textUs)/1000000);
    match.emit("relocateCountdown",{source:hero.id,target:hero.id,textTarget:hero.id,text:String(seconds),floatingText:ability(match,3).countdown,skill:3});
    entry.textUs+=1000000;
  }
  if(current.effects.length) current.effects=current.effects.filter(value=>value.until>match.frame);
  if(current.pings.length) current.pings=current.pings.filter(value=>value.until>match.frame);
}

function death(match,killer,unit) {
  const hero=owner(match),current=hero?.skillState?.wisp;
  if(!current) return;
  if(unit===hero||unit.id===current.link?.target) endLink(match,hero);
  if(unit===hero||unit.id===current.pull?.target) {
    if(current.pull) mark(hero,ability(match,0).pullMarker,2);
    current.pull=null;
  }
  if(unit===hero) {
    endCharge(match,hero);
    endRelocate(match,hero);
    if(current.spirits) spiritTick(match,hero,now(match));
  } else if(unit.id===current.charge?.partner) {
    removeCharge(match,hero,unit,current.charge.partnerRank);
    current.charge.partner=0;
  }
}

function visuals(match,hero) {
  const current=hero.skillState?.wisp,result=[];
  if(!current) return result;
  function add(slot,entry,art,name,point,target=0,sequence) {
    const stand=entry.begin+ticks(art.nativeSequences.birth?.durationMs??0);
    const clip=sequence??(art.nativeSequences.stand&&match.frame>=stand?"stand":art.sequence);
    const instantRemoval=art===ability(match,3).ground&&art.nativeSequences.death?.durationMs===1;
    result.push({kind:target?"attachment":art.id?"unit":"ground",key:["wisp",hero.id,entry.serial,name,target].join(":"),
      source:hero.id,target,skill:slot,model:art.model,attachment:art.attachment,x:point.x,y:point.y,
      height:art.height??0,scale:Number(art.scale??1),sequence:clip,loop:clip==="stand",begin:clip==="stand"?stand:entry.begin,
      until:entry.until??null,allowDead:true,deathOnRemove:Boolean(art.nativeSequences.death&&!sequence&&!instantRemoval)});
  }
  if(current.link) {
    const entry=current.link,def=ability(match,0),unit=match.units.get(entry.target);
    if(unit) {
      const distant=!current.pull&&squared(hero,unit)>=(def.pullRange*fixed)**2;
      const settings={...def.lightning,color:def.colors[distant?1:0]};
      result.push({kind:"lightning",key:["wisp",hero.id,entry.serial,"tether",Number(distant)].join(":"),source:hero.id,target:unit.id,skill:0,
        type:settings.type,texture:settings.texture,settings,x:hero.x,y:hero.y,tx:unit.x,ty:unit.y,sourceHeight:60,targetHeight:60,
        begin:entry.begin,until:match.frame+2});
    }
  }
  if(current.pull) add(0,current.pull,ability(match,0).pullEffect,"pull",hero,hero.id);
  for(const orb of current.spirits?.orbs??[]) if(orb.visible) add(1,orb,ability(match,1).carrier,"orb",orb);
  if(current.charge) {
    const def=ability(match,2),entry=current.charge;
    for(const unit of [hero,match.units.get(entry.partner)]) if(unit) {
      for(const [index,art] of def.effects.entries()) add(2,entry,art,"charge"+index,unit,unit.id);
    }
    for(const art of def.buffs) if(art.model) add(2,entry,art,art.id,hero,hero.id);
  }
  if(current.relocate) {
    const entry=current.relocate;
    add(3,{...entry,begin:entry.depart??entry.begin},ability(match,3).ground,entry.home?"home":"destination",entry.home??entry);
  }
  for(const entry of current.effects) add(entry.slot,entry,ability(match,entry.slot)[entry.name],entry.name,entry,entry.target,entry.sequence);
  return result;
}

export const wispKit={
  target(slot) {return slot===0?"unit":slot===3?"point":"none";},
  abilityAvailable(match,hero,command) {
    const current=hero.skillState?.wisp;
    if(command===0||command===5) return Boolean(current?.link)===(command===5);
    if(command===6||command===7) return Boolean(current?.spirits);
    return true;
  },
  canCast(match,hero,slot,target) {
    if(slot===0) return Boolean(active(target)&&target!==hero&&(target.team===hero.team||target.team<0)&&target.kind!=="structure"&&!target.invulnerable&&match.visibleTo(hero.team,target));
    return !target;
  },
  abilityPresentation(match,hero,slot) {
    const current=hero.skillState?.wisp,base=match.data.heroes.wisp;
    const helper=base.auxiliaryAbilities.find(entry=>entry.command===slot);
    const def=match.data.abilities[helper?.abilityId??base.abilities[slot]];
    if(!def) return null;
    const active=slot===2?Boolean(current?.charge):slot===6?current?.spirits?.mode===-1:slot===7?current?.spirits?.mode===1:false;
    return {active,icon:slot===2&&active?def.off.icon:def.icon,name:def.name,description:def.levelDescriptions[(helper?.fixedRank??hero.skills[slot]??1)-1]};
  },
  onLearn(match,hero,slot) {
    if(slot===2&&hero.skills[2]===1&&!hero.illusion&&!hero.isIllusion) state(hero).chargeUs=now(match)+ability(match,2).periodUs;
  },
  controlOrder(match,hero,op) {
    if(op.type==="cast"&&op.arg===2) {
      if(op.target||!match.canCast(hero,2)) return false;
      return chargeOrder(match,hero);
    }
    if((op.type==="hold"||op.type==="stop")&&hero.skillState?.wisp?.charge&&!isPaused(match,hero)) chargeTick(match,hero);
  },
  onCastStart(match,hero,order) {return order.arg!==3||canRelocate(match,hero,order);},
  onCast(match,hero,order,rank) {
    if(order.arg===0) startLink(match,hero,match.units.get(order.target),rank);
    if(order.arg===1) startSpirits(match,hero);
    if(order.arg===3) startRelocate(match,hero,worldPoint(order.x,order.y));
  },
  onSpellEffect(match,hero,event) {
    const current=hero.skillState?.wisp;
    if(hero.key!=="wisp"||!current) return;
    if(current.link) linkTick(match,hero,now(match),event.ability===ability(match,0).release);
    if(current.spirits) spiritTick(match,hero,now(match),event.ability);
  },
  onTick:tick,
  onUnitDeath:death,
  onBeforeLifeDamage:refund,
  visuals,
  aiOrder(match,hero,target) {
    if(hero.skills[0]) {
      const allies=match.players.filter(unit=>unit&&unit!==hero&&unit.team===hero.team&&match.canCast(hero,0,unit)&&within(hero,unit,match.rank(hero,0).castRange));
      allies.sort((a,b)=>a.hp*b.maxHp-b.hp*a.maxHp||a.id-b.id);
      if(allies.length) return {actor:hero.actor,type:"cast",arg:0,target:allies[0].id};
    }
    if(!target||!match.visibleTo(hero.team,target)) return null;
    const current=hero.skillState?.wisp,cast=arg=>({actor:hero.actor,type:"cast",arg,target:0});
    if(match.canCast(hero,1)&&within(hero,target,ability(match,1).maximumRadius)) return cast(1);
    if(current?.spirits) {
      const distance=Math.round(Math.hypot(hero.x-target.x,hero.y-target.y)/fixed);
      const desired=Math.abs(distance-current.spirits.radius)<50?0:distance>current.spirits.radius?1:-1;
      const command=(desired||current.spirits.mode)>0?7:6;
      if(desired!==current.spirits.mode&&match.canCast(hero,command)) return cast(command);
    }
    if(match.canCast(hero,2)&&(!current?.charge&&hero.hp*2>hero.maxHp||current?.charge&&hero.hp*3<hero.maxHp)) return cast(2);
    if(match.canCast(hero,3)&&match.vision.stateAt(hero.team,target.x,target.y)>0&&!ability(match,3).forbidden[hero.team].some(rect=>inside(target,rect)))
      return {actor:hero.actor,type:"groundCast",arg:3,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
    return null;
  },
};
