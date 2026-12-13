import { EffectEmitters } from "./effect-emitters.mjs";
import { fixed } from "../shared/navigation.mjs";
import * as THREE from "three";
import {heroVisuals}from "../shared/hero-kits/registry.mjs";
import {NativeLightning}from "./lightning.mjs";
import {abilityCommand}from "../shared/ability-commands.mjs";
import {TerrainRipples}from "./terrain-ripples.mjs";
import {AbilitySplats}from "./ability-splats.mjs";
import {nativeModelTree}from "./model-attachments.mjs";
import {audienceAllows}from "./audience.mjs";

const birth = /^birth\b/i,
  stand = /^stand\b/i,
  death = /^death\b/i;
const keyOf = (e) => [e.kind, e.source, e.target, e.begin].join(":");
const unitScale = (u) => Number(u.weaponVisual?.scale ?? 1);
const projectileModel=value=>typeof value==="string"?value:value?.model??null;
const soundOrigin=new THREE.Vector3();
const attachmentMatrix=new THREE.Matrix4(),attachmentPosition=new THREE.Vector3(),attachmentRotation=new THREE.Quaternion(),attachmentScale=new THREE.Vector3();

export class BattleEffects {
  constructor(world, data, take, release) {
    this.world = world;
    this.data = data;
    this.take = take;
    this.put = release;
    this.emitters = new EffectEmitters(world);
    this.terrainRipples=new TerrainRipples(world);
    this.abilitySplats=new AbilitySplats(world, data);
    this.flights = new Map();
    this.statuses=new Map();
    this.trueSightEffects=new Map();
    this.attachments=new Map();
    this.skillEffects=new Map();
    this.lightnings=new NativeLightning(world);
    this.bursts = [];
    this.salvos = [];
    this.recent = [];
    this.serial = 0;
    this.frame = -1;
    this.time = 0;
  }

  async prime() {
    this.abilitySplats.prime();
    const models = new Set([
      this.data.targetPointConfirm,
      this.data.levelUp?.model,
      ...Object.values(this.data.rules.heroRespawn.effect?.models??{}),
      this.data.abilities.A2ZO.artillery.model,
    ]);
    if(this.data.combatFeedback?.bounty.effect?.model)models.add(this.data.combatFeedback.bounty.effect.model);
    for (const a of Object.values(this.data.abilities))
      for (const path of a.effects??[]) models.add(path);
    for(const item of Object.values(this.data.itemCatalog??{}))for(const path of item.active?.effects??[])if(path.endsWith(".mdx"))models.add(path);
    for(const kit of Object.values(this.data.heroKits??{}))for(const path of kit.resources??[])if(path.endsWith(".mdx"))models.add(path);
    for(const status of Object.values(this.data.statuses??{}))models.add(status.model);
    for (const u of [
      ...Object.values(this.data.heroes),
      ...Object.values(this.data.creeps.sentinel),
      ...Object.values(this.data.creeps.scourge),
      ...this.data.structures,
      ...this.data.fountains,
    ])
      {if (u.projectile) models.add(u.projectile);if(u.trueSightEffect?.model)models.add(u.trueSightEffect.model);}
    const meshes = [];
    const unitModels=new Set(Object.values(this.data.abilities).flatMap(ability=>ability.shadow?.model?[ability.shadow.model]:[]));
    const lightning=this.lightnings.prime(this.data);
    try {
      for (const path of models) {
        const mesh = this.spawn(path, 0, birth, true);
        if (mesh) {
          if(unitModels.has(path))mesh.nativeOpacityByte=128;
          mesh.updateAnimation(0, this.world.camera);
          meshes.push(mesh);
        }
      }
      await this.world.renderer.compileAsync(
        this.world.scene,
        this.world.camera,
      );
    } finally {
      for (const mesh of meshes) this.release(mesh);
      for(const link of lightning)this.lightnings.release(link);
      this.emitters.update(0);
    }
  }

  nearby(x, y) {
    const cam = this.world.cameraTarget,
      range = this.world.distance;
    return (
      Math.abs(x - cam[0]) < range * (1 + this.world.camera.aspect) &&
      Math.abs(y - cam[1]) < range * 2
    );
  }

  spawn(path, team, sequence, oneShot, scale = 1,playerColor) {
    if (!path || !this.world.assets.bytes.has(path)) return null;
    const mesh = this.take(path, playerColor??(team ? 6 : 0));
    if (!mesh) return null;
    const sequences = mesh.source.model.sequences;
    const index = sequences.findIndex((s) => sequence.test(s.name));
    mesh.sequenceIndex = index < 0 ? 0 : index;
    mesh.elapsed = 0;
    mesh.effectOneShot = oneShot;
    mesh.scale.setScalar(scale);
    mesh.rotation.set(0, 0, 0);
    mesh.effectPaint = -1;
    mesh.nativeEmitterHistory=undefined;
    mesh.updateAnimation(0,this.world.camera);
    this.bindModel(mesh);
    return mesh;
  }

  bindModel(mesh){
    for(const instance of nativeModelTree(mesh)){
      if(this.emitters.active.has(instance))continue;
      instance.effectPaint=-1;
      for(const binding of instance.bindings)binding.mesh.onAfterRender=()=>{mesh.effectPaint=this.world.frame;instance.effectPaint=this.world.frame;};
      this.emitters.bind(instance);
    }
  }

  unbindModel(mesh,options){for(const instance of nativeModelTree(mesh))this.emitters.release(instance,options);}

  release(mesh,options) {
    this.unbindModel(mesh,options);
    mesh.effectOneShot = false;
    this.put(mesh);
  }

  sampleSounds(mesh,token,recovered=false){for(const instance of nativeModelTree(mesh))if(instance.visible){instance.getWorldPosition(soundOrigin);this.world.modelSounds?.sample(instance,instance===mesh?token:token+":nested:"+instance.nativeAttachmentKey,recovered,soundOrigin);}}

  flightSequence(mesh,age){
    const sequences=mesh.source.model.sequences,birthIndex=sequences.findIndex(value=>birth.test(value.name)),standIndex=sequences.findIndex(value=>stand.test(value.name)),duration=birthIndex>=0?Math.max(0,sequences[birthIndex].interval[1]-sequences[birthIndex].interval[0]):0;
    if(birthIndex>=0&&age<duration){mesh.sequenceIndex=birthIndex;mesh.elapsed=age;mesh.effectOneShot=true;}
    else if(standIndex>=0){mesh.sequenceIndex=standIndex;mesh.elapsed=Math.max(0,age-duration);mesh.effectOneShot=Boolean(sequences[standIndex].nonLooping);}
    else{mesh.sequenceIndex=Math.max(0,birthIndex);mesh.elapsed=age;mesh.effectOneShot=birthIndex>=0;}
    return duration;
  }

  animateFlight(shot,dt){
    const mesh=shot.mesh,previous=shot.visualAgeMs??0,next=previous+dt,duration=this.flightSequence(mesh,previous);this.sampleSounds(mesh,shot.soundToken,shot.recovered);
    if(previous<duration&&next>=duration){this.flightSequence(mesh,Math.max(0,duration-1));mesh.elapsed=duration;mesh.updateAnimation(0,this.world.camera);this.sampleSounds(mesh,shot.soundToken,shot.recovered);}
    this.flightSequence(mesh,next);mesh.updateAnimation(0,this.world.camera);this.sampleSounds(mesh,shot.soundToken,shot.recovered);shot.visualAgeMs=next;shot.recovered=false;
  }

  observe(kind, path, point, source, stage) {
    this.recent.push({
      id: ++this.serial,
      kind,
      path,
      source,
      stage,
      frame: this.frame,
      x: Math.round(point.x),
      y: Math.round(point.y),
      z: Math.round(point.z),
    });
    if (this.recent.length > 60) this.recent.shift();
  }

  burst(path, x, y, z, team, seq, source, scale = 1) {
    if (!this.nearby(x, y) || this.bursts.length >= 100) return;
    const mesh = this.spawn(path, team, seq, true, scale);
    if (!mesh) return;
    mesh.position.set(x, y, this.world.height(x, y) + z);
    mesh.updateAnimation(0, this.world.camera);
    const interval = mesh.source.model.sequences[mesh.sequenceIndex]?.interval;
    const lifetime = interval ? Math.max(34, interval[1] - interval[0]) : 500;
    this.bursts.push({
      mesh,
      path,
      source,
      until: performance.now() + lifetime,
      soundToken:"burst:"+source+":"+this.serial+":"+this.frame,
    });
    this.observe("impact", path, mesh.position, source, "impact");
  }

  event(event, match) {
    const source = match.units.get(event.source);
    if(event.kind==="respawn"){
      const effect=this.data.rules.heroRespawn.effect;
      if(!effect||!source||source.hp<=0||event.reincarnation||this.skillEffects.has(event.n))return;
      const model=effect.models[effect.races[this.data.heroes[source.key]?.id]];
      if(!model)return;
      return this.event({...event,kind:"skillEffect",target:source.id,model,attachment:effect.attachment,sequence:effect.sequence,phase:"respawn"},match);
    }
    if(event.kind==="level"){
      const effect=this.data.levelUp;
      if(!event.eyeCandy||!effect||!source||!this.visibleHero(source.id)||this.skillEffects.has(event.n))return;
      return this.event({...event,kind:"skillEffect",target:source.id,model:effect.model,attachment:effect.attachment,sequence:effect.sequence,phase:"levelUp"},match);
    }
    if(event.kind==="bountyGold"){
      const battle=this.world.battle,effect=event.effect;
      if(!effect?.model||!Number.isFinite(event.x)||!Number.isFinite(event.y)||!audienceAllows(event,battle.localActor??battle.actor,battle.actor,battle.observer))return;
      if(effect.attachment==="overhead")return this.event({...event,...effect,kind:"skillEffect"},match);
      this.burst(effect.model,event.x,event.y,0,match.units.get(event.recipient)?.team??source?.team??battle.actor,new RegExp("^"+(effect.sequence??"stand")+"\\b","i"),event.source);
      return;
    }
    if(event.kind==="skillEffect"){
      if(event.persistent)return;
      const target=match.units.get(event.target)??source;
      if(!target||!match.visibleTo(this.team,target)||!this.nearby(target.x/fixed,target.y/fixed))return;
      const mesh=this.spawn(event.model,source?.team??target.team,event.sequence?new RegExp("^"+event.sequence+"\\b","i"):event.durationMs?stand:birth,!event.durationMs);
      if(!mesh)return;
      const interval=mesh.source.model.sequences[mesh.sequenceIndex]?.interval;
      const item={mesh,path:event.model,target:target.id,source:event.source,point:event.attachment??"origin",kind:"skill",phase:event.phase,soundToken:"skill:"+match.round+":"+event.n,until:event.durationMs?Infinity:performance.now()+Math.max(34,interval?interval[1]-interval[0]:500),untilFrame:event.durationMs?event.frame+Math.ceil(event.durationMs/50):Infinity};
      this.positionStatus(item);mesh.updateAnimation(0,this.world.camera);
      this.skillEffects.set(event.n??++this.serial,item);
      this.observe("skill",event.model,mesh.position,event.source,event.phase);
      return;
    }
    if(event.kind==="item"){
      const target=match.units.get(event.target)??source;
      if(target&&match.visibleTo(this.team,target))for(const path of event.paths??[])this.burst(path,target.x/fixed,target.y/fixed,60,target.team,birth,event.source);
      return;
    }
    if (event.kind === "attackImpact") {
      if (!event.model) return;
      const target = match.units.get(event.target);
      if (target && match.visibleTo(this.team, target)) {
        const model = this.world.models.load(event.model);
        if (!model) return;
        const ending = model.model.sequences.some((s) => death.test(s.name))
          ? death
          : birth;
        if (model.model.sequences.some((s) => ending.test(s.name)))
          this.burst(
            event.model,
            event.x,
            event.y,
            event.height,
            event.team,
            ending,
            event.source,
            Number(event.scale??(source ? unitScale(match.blueprint(source)) : 1)),
          );
      }
      return;
    }
    if (
      !source ||
      source.kind !== "hero" ||
      !match.visibleTo(this.team, source)
    )
      return;
    const target = match.units.get(event.target);
    const a = this.data.abilities[event.ability??abilityCommand(match,source,event.skill??1)?.abilityId],
      x = source.x / fixed,
      y = source.y / fixed;
    if (event.kind === "impact" && a?.projectile) {
      for (let i = 0; i < (a.stormBolt?.impactCount??1); i++)
        this.burst(
          projectileModel(event.projectile?.model??event.model??a.projectile),
          event.x,
          event.y,
          a.stormBolt?.impactAttachment==="origin"?0:target?match.blueprint(target).weaponVisual.impactZ:60,
          source.team,
          death,
          source.id,
        );
    } else if (
      event.kind === "cast" &&
      source.key === "sniper" &&
      event.skill === 0
    ) {
      const volley = a.artillery;
      let seed = (event.frame + 1) * 61 + source.id;
      const random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      for (let i = 0; i < volley.count; i++) {
        const r = random() * volley.radius,
          angle = random() * 2 * Math.PI;
        const tx = event.x + r * Math.cos(angle),
          ty = event.y + r * Math.sin(angle);
        if (!this.nearby(tx, ty) && !this.nearby(x, y)) continue;
        const gap = Math.hypot(tx - x, ty - y);
        this.salvos.push({
          kind: "artillery",
          path: volley.model,
          source: source.id,
          team: source.team,
          x,
          y,
          tx,
          ty,
          launchZ: volley.launchZ,
          impactZ: 0,
          arc: volley.arcBasisPoints / 10000,
          gap,
          begin: event.frame + volley.delayMs / 50,
          duration: Math.max(1, (gap * 20) / volley.speed),
          mesh: null,
        });
      }
    } else if (event.kind === "shrapnelPulse") {
      for (const [d, degrees] of a.artillery.impacts) {
        const t = (degrees * Math.PI) / 180;
        this.burst(
          a.effects.at(-1),
          event.x + d * Math.cos(t),
          event.y + d * Math.sin(t),
          0,
          source.team,
          birth,
          source.id,
        );
      }
    }
  }

  confirmation(x, y, team) {
    this.burst(this.data.targetPointConfirm, x, y, 3, team, birth, 0);
  }

  visibleHero(id){
    const object=this.world.battle.dynamic.get(id);
    return object?.instance.visible&&object.unit.hp>0&&!object.unit.hidden;
  }

  positionStatus(status){
    const object=this.world.battle.dynamic.get(status.target)??this.world.battle.static.get(status.target);
    if(!object){
      const match=this.world.battle.match,unit=match.units.get(status.target);
      if(!unit||match.blueprint(unit).model||status.point!=="origin")return false;
      const definition=match.blueprint(unit),x=unit.x/fixed,y=unit.y/fixed,height=(unit.skillState?.nativeFlyHeightFixed??definition.defaultFlyHeightFixed??0)/fixed;
      status.mesh.position.set(x,y,this.world.height(x,y)+height);status.mesh.scale.setScalar(Number(definition.modelScale??1)*(match.stats(unit).modelScaleBasisPoints??10000)/10000);status.attachment="origin";
      return true;
    }
    const instance=object.instance,pose=instance.source?instance:instance.nativePose,model=pose?.source.model;
    if(!model)return false;
    const parts=status.point.toLowerCase().split(/[,\s-]+/).filter(Boolean);
    const attachment=model.attachments.find(node=>{const names=node.name.toLowerCase().split(/[,\s-]+/);return parts.every(part=>names.includes(part));});
    instance.updateMatrixWorld(true);
    if(pose!==instance)pose.updateMatrixWorld(true);
    if(attachment){
      const bone=pose.bones[attachment.objectId];
      if(pose===instance)attachmentMatrix.copy(bone.matrixWorld);else attachmentMatrix.multiplyMatrices(instance.matrixWorld,bone.matrixWorld);
      status.mesh.position.fromArray(model.pivotPoints[attachment.objectId]).applyMatrix4(attachmentMatrix);
      attachmentMatrix.decompose(attachmentPosition,attachmentRotation,attachmentScale);status.mesh.quaternion.copy(attachmentRotation);
      status.attachment=attachment.name;
    }else{
      status.mesh.position.copy(instance.position).add(new THREE.Vector3(0,0,status.point==="origin"?0:this.world.battle.match.blueprint(object.unit).weaponVisual?.impactZ??60));
      status.attachment="origin";
    }
    status.mesh.scale.setScalar(object.scale);
    return true;
  }

  syncAttachments(match,team){
    const active=new Set();
    const corpses=new Set(match.corpses??[]),definitions=[...heroVisuals(match),...corpses];this.lightnings.sync(match,team,definitions);this.terrainRipples.sync(match,team,definitions);
    this.abilitySplats.sync(match,team,definitions);
    for(const definition of definitions){
      if(definition.kind==="terrain-ripple"||definition.kind==="ubersplat")continue;
      if(!audienceAllows(definition,this.world.battle.localActor??team,team,this.world.battle.observer))continue;
      const corpse=corpses.has(definition);
      const target=match.units.get(definition.target),object=this.world.battle.dynamic.get(definition.target)??this.world.battle.static.get(definition.target);
      const spatial=definition.kind==="projectile"||definition.kind==="ground"||definition.kind==="unit",owner=target??match.units.get(definition.source)??match.units.get(definition.ownerHeroId);
      if(!definition.model||corpse&&definition.hidden||!owner&&(!corpse||!Number.isSafeInteger(definition.team)))continue;
      const ownerTeam=owner?.team??definition.team;
      if(!spatial&&(!target||target.hp<=0&&!definition.allowDead||!match.visibleTo(team,target)||!object||!object.instance.visible&&!definition.allowDead))continue;
      const x=spatial?definition.x/fixed:target.x/fixed,y=spatial?definition.y/fixed:target.y/fixed;
      if(spatial&&match.vision.stateAt(team,definition.x,definition.y)!==2)continue;
      if(!this.nearby(x,y))continue;
      let item=this.attachments.get(definition.key);
      if(item&&item.path!==definition.model){this.release(item.mesh);this.attachments.delete(definition.key);item=null;}
      if(!item){
        const playerColor=definition.playerColor??(definition.kind==="unit"?this.world.battle.dynamic.get(definition.source)?.color??(ownerTeam?7:1):undefined);
        const mesh=this.spawn(definition.model,ownerTeam,new RegExp("^"+(definition.sequence??"stand")+"\\b","i"),definition.loop===false,definition.scale??object?.scale??1,playerColor);
        if(!mesh)continue;
        if(definition.begin!==undefined)mesh.elapsed=Math.max(0,(match.frame-definition.begin)*50);
        item={mesh,path:definition.model,key:definition.key,target:target?.id??0,source:definition.source,point:definition.attachment??"origin",kind:definition.kind??"attachment",phase:definition.phase,deathOnRemove:definition.deathOnRemove,soundToken:"attachment:"+match.round+":"+definition.key,recovered:definition.begin!==undefined&&definition.begin<match.frame};
        this.attachments.set(definition.key,item);
      }
      if(spatial){
        item.mesh.position.set(x,y,this.world.height(x,y)+(definition.height??(definition.kind==="ground"||definition.kind==="unit"?0:60)));
        item.mesh.rotation.z=(definition.facingMilliRadians??0)/1000;
      }else this.positionStatus(item);
      item.mesh.nativeOpacityByte=definition.opacityByte??255;item.timeScaleMilli=definition.timeScaleMilli??1000;
      if(corpse){
        const sequence=item.mesh.source.model.sequences[definition.sequenceIndex];
        if(sequence?.name===definition.sequence)item.mesh.sequenceIndex=definition.sequenceIndex;
        item.mesh.alternate=definition.animationProperties?.includes("alternate")??false;item.mesh.effectOneShot=true;
        item.corpse=true;item.ruleAgeMs=Math.max(0,(match.frame-definition.begin)*50);item.mesh.elapsed=item.ruleAgeMs;
        const point={x:definition.x,y:definition.y,height:definition.height??0,facingMilliRadians:definition.facingMilliRadians??0};
        item.mesh.nativeEmitterHistory=item.ruleAgeMs>0?[{elapsedMs:0,...point},{elapsedMs:item.ruleAgeMs,...point}]:[{elapsedMs:0,...point}];
      }
      if(definition.ruleSequence){
        const sequence=item.mesh.source.model.sequences[item.mesh.sequenceIndex];
        if(sequence?.name!==definition.sequence){
          item.mesh.sequence(new RegExp("^"+definition.sequence+"$","i"));
          item.mesh.elapsed=Math.max(0,(match.frame-definition.begin)*50);
        }
        item.ruleSequence=true;
        item.mesh.effectOneShot=definition.loop===false;
      }
      if(definition.vertexColor)item.mesh.nativeTint=new THREE.Color(...definition.vertexColor.map(value=>value/255));
      if(definition.elapsedMs!==undefined)item.mesh.elapsed=definition.elapsedMs;
      if(!corpse)item.mesh.nativeEmitterHistory=definition.nativeEmitterHistory;
      active.add(definition.key);
    }
    for(const [key,item]of this.attachments)if(!active.has(key)){
      if(definitions.some(value=>value.key===key)){
        this.release(item.mesh,{discard:true});
      }else if(item.deathOnRemove&&item.mesh.source.model.sequences.some(sequence=>death.test(sequence.name))){
        item.mesh.sequence(death);item.mesh.elapsed=0;item.mesh.effectOneShot=true;
        const interval=item.mesh.source.model.sequences[item.mesh.sequenceIndex].interval;
        this.bursts.push({...item,until:performance.now()+Math.max(34,interval[1]-interval[0]),soundToken:item.soundToken+":death"});
      }else this.release(item.mesh);
      this.attachments.delete(key);
    }
    for(let i=(this.bursts?.length??0)-1;i>=0;i--){
      const item=this.bursts[i];
      if(!item.deathOnRemove||item.kind!=="attachment")continue;
      const target=match.units.get(item.target),point=item.mesh.position;
      if(target?match.visibleTo(team,target):match.vision.stateAt(team,Math.round(point.x*fixed),Math.round(point.y*fixed))===2)continue;
      this.release(item.mesh,{discard:true});
      this.bursts.splice(i,1);
    }
    for(const [key,item]of this.skillEffects){
      const target=match.units.get(item.target);
      const hidden=!target||!match.visibleTo(team,target)||item.phase==="levelUp"&&!this.visibleHero(item.target);
      if(hidden||item.untilFrame<=match.frame){
        this.release(item.mesh,{discard:hidden});
        this.skillEffects.delete(key);
      }
    }
  }

  syncStatuses(match,team){
    const active=new Set();
    for(const unit of match.units.values()){
      if(unit.hp<=0||(unit.stunBuffUntil??0)<=match.frame||!match.visibleTo(team,unit))continue;
      const definition=this.data.statuses?.[unit.stunBuff];
      const object=this.world.battle.dynamic.get(unit.id);
      if(!definition||!object?.instance.visible||!this.nearby(object.x,object.y))continue;
      active.add(unit.id);
      let status=this.statuses.get(unit.id);
      if(!status){
        const mesh=this.spawn(definition.model,unit.team,stand,false,object.scale);
        if(!mesh)continue;
        status={mesh,path:definition.model,target:unit.id,point:definition.attachment,source:unit.id,kind:"stun"};
        this.statuses.set(unit.id,status);
      }
      this.positionStatus(status);
    }
    for(const [id,status]of this.statuses)if(!active.has(id)){
      this.release(status.mesh);this.statuses.delete(id);
    }
  }

  syncTrueSight(match,team){
    const active=new Set();
    for(const [id,object]of this.world.battle.static){
      const unit=match.units.get(id),definition=unit&&match.blueprint(unit).trueSightEffect;
      if(!definition?.model||!unit||unit.hp<=0||unit.hidden||!object.instance.visible||!match.visibleTo(team,unit)||!this.nearby(object.x,object.y))continue;
      active.add(id);let item=this.trueSightEffects.get(id);
      if(item&&item.path!==definition.model){this.release(item.mesh);this.trueSightEffects.delete(id);item=null;}
      if(!item){
        const mesh=this.spawn(definition.model,unit.team,birth,false,object.scale);if(!mesh)continue;
        item={mesh,path:definition.model,target:id,source:id,point:definition.attachment,kind:"true-sight",ability:definition.ability,soundToken:"true-sight:"+match.round+":"+id,visualAgeMs:Math.max(0,(match.frame-(unit.bornAt??0))*50),recovered:match.frame>0};
        this.flightSequence(mesh,item.visualAgeMs);this.trueSightEffects.set(id,item);
      }
      this.positionStatus(item);item.mesh.updateAnimation(0,this.world.camera);
    }
    for(const [id,item]of this.trueSightEffects)if(!active.has(id)){this.release(item.mesh);this.trueSightEffects.delete(id);}
  }

  sync(match, team) {
    this.team = team;
    if (this.frame !== match.frame) {
      this.frame = match.frame;
      this.time = performance.now();
    }
    const active = new Set();
    for (const e of match.effects) {
      const src = match.units.get(e.source),
        dst = match.units.get(e.target);
      if (
        !src ||
        !dst ||
        !(match.visibleTo(team, src) || match.visibleTo(team, dst))
      )
        continue;
      const def = match.blueprint(src),
        dest = match.blueprint(dst);
      const spell =
        e.kind === "spell" ? this.data.abilities[abilityCommand(match,src,e.skill)?.abilityId] : null;
      const captured=e.projectile??{},path=projectileModel(Object.hasOwn(captured,"model")?captured.model:spell?spell.projectile:def.projectile);
      if (!path) continue;
      const x = e.x / fixed,
        y = e.y / fixed,
        tx = dst.x / fixed,
        ty = dst.y / fixed;
      if (!this.nearby(x, y) && !this.nearby(tx, ty)) continue;
      const id = keyOf(e);
      active.add(id);
      let shot = this.flights.get(id);
      if (!shot) {
        const scale = Number(captured.scale??spell?.flight?.scale ?? unitScale(def));
        const mesh = this.spawn(path, src.team, stand, false, scale);
        if (!mesh) continue;
        const angle = captured.facingMilliRadians!==undefined?captured.facingMilliRadians/1000:this.world.battle.static.get(src.id)?.instance.rotation.z ?? src.facing / 1000,
          c = Math.cos(angle),
          s = Math.sin(angle),
          v = {...def.weaponVisual,...captured.weaponVisual},launchX=captured.launchX??v.launchX??0,launchY=captured.launchY??v.launchY??0,
          sourceHeight=(src.skillState?.nativeFlyHeightFixed??def.defaultFlyHeightFixed??0)/fixed,destinationHeight=(dst.skillState?.nativeFlyHeightFixed??dest.defaultFlyHeightFixed??0)/fixed,
          launchZ=e.launchZ??captured.launchZ??spell?.flight?.height??(v.launchZ??0)+sourceHeight,
          impactZ=captured.impactZ??(captured.weaponVisual?.impactZ!==undefined?captured.weaponVisual.impactZ+destinationHeight:spell?.flight?.height??(dest.weaponVisual?.impactZ??60)+destinationHeight);
        const sx = e.secondary?x:x + launchX * c - launchY * s,
          sy = e.secondary?y:y + launchX * s + launchY * c;
        mesh.position.set(
          sx,
          sy,
          this.world.height(sx, sy) + launchZ,
        );
        mesh.updateAnimation(0, this.world.camera);
        shot = {
          mesh,
          path,
          source: src.id,
          kind: e.kind,
          sx,
          sy,
          launchZ,
          impactZ,
          arc: (captured.arcBasisPoints??(spell ? (spell.arcBasisPoints??spell.projectile?.arcBasisPoints??0) : v.arcBasisPoints??0)) / 10000,
          begin: e.begin,
          markedHalf: false,
          soundToken:"flight:"+match.round+":"+id,
          visualAgeMs:Math.max(0,(match.frame-e.begin)*50),
          recovered:match.frame>e.begin,
        };
        this.flightSequence(mesh,shot.visualAgeMs);mesh.updateAnimation(0,this.world.camera);this.sampleSounds(mesh,shot.soundToken,shot.recovered);shot.recovered=false;
        this.flights.set(id, shot);
        this.observe(e.kind, path, mesh.position, src.id, "launch");
      }
      Object.assign(shot, {
        x,
        y,
        tx,
        ty,
        end: e.at,
        homing: e.homing,
        speed:captured.speed??e.speed??1000,
        radius: Math.hypot(tx - shot.sx, ty - shot.sy),
      });
    }
    for (const u of match.players) {
      if (
        u?.key !== "sniper" ||
        u.windup?.type !== "cast" ||
        u.windup.arg !== 3
      )
        continue;
      const target = match.units.get(u.windup.target),
        path = this.data.abilities.A04P.aimEffect;
      if (
        !target ||
        !match.visibleTo(team, target) ||
        !this.nearby(target.x / fixed, target.y / fixed)
      )
        continue;
      const id = "aim:" + u.id;
      active.add(id);
      let marker = this.flights.get(id);
      if (!marker) {
        const mesh = this.spawn(path, u.team, stand, false);
        if (!mesh) continue;
        marker = { mesh, path, kind: "aim", source: u.id };
        this.flights.set(id, marker);
      }
      marker.mesh.position.set(
        target.x / fixed,
        target.y / fixed,
        this.world.height(target.x / fixed, target.y / fixed) +
          match.blueprint(target).weaponVisual.impactZ,
      );
    }
    for (const [key, shot] of this.flights)
      if (!active.has(key)) {
        this.release(shot.mesh);
        this.flights.delete(key);
      }
    this.syncStatuses(match,team);
    this.syncTrueSight(match,team);
    this.syncAttachments(match,team);
  }

  position(mesh, x, y, tx, ty, launchZ, impactZ, arc, t, gap) {
    const z0 = this.world.height(x, y) + launchZ,
      z1 = this.world.height(tx, ty) + impactZ;
    const z = z0 + (z1 - z0) * t + 4 * arc * gap * t * (1 - t);
    mesh.position.set(x + (tx - x) * t, y + (ty - y) * t, z);
    mesh.rotation.order = "ZYX";
    mesh.rotation.z = Math.atan2(ty - y, tx - x);
    mesh.rotation.y = -Math.atan2(
      z1 - z0 + 4 * arc * gap * (1 - 2 * t),
      Math.max(1, gap),
    );
  }

  animate(dt) {
    this.terrainRipples.animate(dt);
    const now = performance.now(),
      partial = Math.max(0, Math.min(1, (now - this.time) / 50)),
      frame = this.frame + partial;
    for (const shot of this.flights.values()) {
      const mesh = shot.mesh;
      if (shot.kind !== "aim") {
        let t;
        if (shot.homing) {
          const dx = shot.tx - shot.x,
            dy = shot.ty - shot.y,
            gap = Math.hypot(dx, dy),
            step = Math.min(gap, shot.speed*partial/20);
          const x = shot.x + (dx * step) / Math.max(1, gap),
            y = shot.y + (dy * step) / Math.max(1, gap);
          mesh.position.set(x, y, this.world.height(x, y) + shot.launchZ);
          mesh.rotation.z = Math.atan2(dy, dx);
          t = Math.hypot(x - shot.sx, y - shot.sy) / Math.max(1, shot.radius);
        } else {
          t = Math.max(
            0,
            Math.min(
              1,
              (frame - shot.begin) / Math.max(1, shot.end - shot.begin),
            ),
          );
          this.position(
            mesh,
            shot.sx,
            shot.sy,
            shot.tx,
            shot.ty,
            shot.launchZ,
            shot.impactZ,
            shot.arc,
            t,
            shot.radius,
          );
        }
        shot.fraction = t;
        if (t >= 0.4 && !shot.markedHalf) {
          this.observe(
            shot.kind,
            shot.path,
            mesh.position,
            shot.source,
            "flight",
          );
          shot.markedHalf = true;
        }
      }
      if(shot.kind==="aim"){mesh.updateAnimation(dt,this.world.camera);this.sampleSounds(mesh,"aim:"+shot.source);}
      else this.animateFlight(shot,dt);
    }
    this.salvos = this.salvos.filter((shell) => {
      if (frame < shell.begin) return true;
      const t = Math.min(1, (frame - shell.begin) / shell.duration);
      shell.fraction = t;
      if (!shell.mesh) {
        shell.mesh = this.spawn(shell.path, shell.team, stand, false);
        if (!shell.mesh) return false;
      }
      this.position(
        shell.mesh,
        shell.x,
        shell.y,
        shell.tx,
        shell.ty,
        shell.launchZ,
        shell.impactZ,
        shell.arc,
        t,
        shell.gap,
      );
      shell.mesh.updateAnimation(dt, this.world.camera);
      this.sampleSounds(shell.mesh,"salvo:"+shell.source+":"+shell.begin+":"+shell.tx+":"+shell.ty);
      if (t < 1) return true;
      this.release(shell.mesh);
      this.burst(
        shell.path,
        shell.tx,
        shell.ty,
        0,
        shell.team,
        death,
        shell.source,
      );
      return false;
    });
    this.bursts = this.bursts.filter((b) => {
      if (now >= b.until) {
        this.release(b.mesh);
        return false;
      }
      b.mesh.updateAnimation(dt, this.world.camera);
      this.sampleSounds(b.mesh,b.soundToken);
      return true;
    });
    for(const status of this.statuses.values()){
      this.positionStatus(status);
      status.mesh.updateAnimation(dt,this.world.camera);
    }
    for(const item of this.trueSightEffects.values()){this.positionStatus(item);this.animateFlight(item,dt);}
    for(const item of this.attachments.values()){
      if(item.kind!=="projectile"&&item.kind!=="ground"&&item.kind!=="unit")this.positionStatus(item);
      const sequence=item.mesh.source.model.sequences[item.mesh.sequenceIndex];
      if(!item.ruleSequence&&/^birth\b/i.test(sequence?.name??"")&&item.mesh.elapsed>=sequence.interval[1]-sequence.interval[0]&&item.mesh.source.model.sequences.some(value=>stand.test(value.name))){
        item.mesh.sequence(stand);item.mesh.effectOneShot=false;
      }
      if(item.corpse)item.mesh.elapsed=item.ruleAgeMs+Math.min(49,Math.max(0,Math.round(now-this.time)));
      else this.sampleSounds(item.mesh,item.soundToken,item.recovered);
      item.mesh.updateAnimation(item.corpse?0:dt*(item.timeScaleMilli??1000)/1000,this.world.camera);
      this.sampleSounds(item.mesh,item.soundToken,item.recovered);item.recovered=false;
    }
    for(const [key,item]of this.skillEffects){
      if(now>=item.until){this.release(item.mesh);this.skillEffects.delete(key);continue;}
      this.positionStatus(item);item.mesh.updateAnimation(dt,this.world.camera);
      this.sampleSounds(item.mesh,item.soundToken);
    }
    this.emitters.update(dt);
    this.lightnings.animate();
  }

  reset() {
    this.terrainRipples.reset();
    this.abilitySplats.reset();
    for (const item of [
      ...this.flights.values(),
      ...this.bursts,
      ...this.salvos,
      ...this.statuses.values(),
      ...this.trueSightEffects.values(),
      ...this.attachments.values(),
      ...this.skillEffects.values(),
    ])
      if (item.mesh) this.release(item.mesh);
    this.flights.clear();
    this.statuses.clear();
    this.trueSightEffects.clear();
    this.attachments.clear();
    this.skillEffects.clear();
    this.lightnings.reset();
    this.emitters.reset();
    this.world.modelSounds?.reset();
    this.bursts = [];
    this.salvos = [];
    this.recent = [];
  }

  inspect() {
    const painted=instance=>instance.effectPaint>=this.world.frame-2||this.emitters.particles.some(particle=>particle.record.state.instance===instance&&particle.record.batch.painted>=this.world.frame-2)||[...this.emitters.states].some(state=>state.instance===instance&&state.records.some(record=>record.kind==="ribbon"&&record.points.length>1&&record.batch.painted>=this.world.frame-2));
    const visible = (item) => {
      const p = item.mesh.position.clone().project(this.world.camera);
      const frameScreen=[Math.round(((p.x+1)*(this.world.frameWidth??this.world.canvas.width))/2),Math.round(((1-p.y)*(this.world.frameHeight??this.world.canvas.height))/2)],client=this.world.clientPoint?.(...frameScreen)??{x:frameScreen[0],y:frameScreen[1]};
      return {
        path: item.path,
        source: item.source,
        kind: item.kind ?? "impact",
        fraction: item.fraction ?? 0,
        world: item.mesh.position.toArray(),
        screen:[client.x,client.y],frameScreen,
        painted:nativeModelTree(item.mesh).some(painted),
        nested:nativeModelTree(item.mesh).slice(1).map(instance=>({path:instance.source.path,key:instance.nativeAttachmentKey,nodeId:instance.nativeAttachmentOwner?.nativeAttachments.find(entry=>entry.instance===instance)?.definition.objectId,visible:instance.visible,ageMs:instance.nativeAttachmentAgeMs,elapsedMs:Math.round(instance.elapsed),sequence:instance.source.model.sequences[instance.sequenceIndex]?.name,world:instance.getWorldPosition(new THREE.Vector3()).toArray(),opacity:Math.max(0,...instance.bindings.map(binding=>binding.mesh.material.opacity)),painted:painted(instance)})),
        target:item.target,
        attachment:item.attachment,
        scale:item.mesh.scale.x,
        opacity:Math.max(0,...item.mesh.bindings.map(binding=>binding.mesh.material.opacity)),
        elapsedMs:Math.round(item.mesh.elapsed),
        ruleAgeMs:item.corpse?item.ruleAgeMs:undefined,
        key:item.key,
        phase:item.phase,
        sequence:item.mesh.source.model.sequences[item.mesh.sequenceIndex]?.name,
      };
    };
    return {
      terrainRipples:this.terrainRipples.inspect(),
      abilitySplats:this.abilitySplats.inspect(),
      flights: [
        ...this.flights.values(),
        ...this.salvos.filter((s) => s.mesh),
      ].map(visible),
      bursts: this.bursts.map(visible),
      statuses:[...this.statuses.values()].map(visible),
      trueSight:[...this.trueSightEffects.values()].map(visible),
      attachments:[...this.attachments.values()].map(visible),
      skillEffects:[...this.skillEffects.values()].map(visible),
      lightnings:this.lightnings.inspect(),
      particles: this.emitters.inspect(),
      recent: [...this.recent],
    };
  }
}
