import * as THREE from "three";
import { BattleEffects } from "./battle-effects.mjs";
import { teams } from "../shared/combat-rules.mjs";
import {originalSeat}from "../shared/opening.mjs";
import { fixed } from "../shared/navigation.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";
import {hexForm,isPaused,defaultFlyHeight}from "../shared/status.mjs";
import {isLocustUnit}from "../shared/spell-protection.mjs";
import {DotaMinimap}from "./minimap.mjs";
import {nativeModelTree}from "./model-attachments.mjs";
import {DynamicDestructibles}from "./dynamic-destructibles.mjs";
import {powerupDefinition}from "../shared/powerups.mjs";

function heroesColor(def, side) {
  return def.abilities ? (side ? 7 : 1) : side ? 6 : 0;
}

const animations = {
  stand: /^stand\b/i,
  walk: /^walk\b/i,
  spell: /^spell\b/i,
  attack: /^(?:attack\b|spell attack\b)/i,
  death: /^death\b/i,
};

function animationPattern(action,instance){
  const words=action.toLowerCase().split(/[,\s]+/).filter(Boolean),pattern=animations[action]??new RegExp(words.map(word=>"(?=.*\\b"+word+"\\b)").join(""),"i");
  const accepts=expression=>instance.source.model.sequences.some(item=>expression.test(item.name.replace(/\balternate\b\s*/ig,"").trim())&&instance.alternate===/\balternate\b/i.test(item.name)),base=animations[words[0]];
  return accepts(pattern)?pattern:base&&accepts(base)?base:accepts(animations.stand)?animations.stand:pattern;
}

export class Battlefield {
  constructor(world, data, root) {
    this.world = world;
    this.data = data;
    this.dynamic = new Map();
    this.ground=new Map();
    this.static = new Map();
    this.pool = new Map();
    this.treeEffects=new Map();
    this.overlay = root.querySelector(".dota-unit-bars");
    this.minimap = root.querySelector(".dota-minimap canvas");
    this.minimap.width = this.minimap.height = 256;
    this.minimapView=new DotaMinimap(world,this.minimap);
    this.lastFrame = -1;
    this.circles=[];
    for(const seller of data.rules?.buyback?.sellers??[]){
      const object=world.objects.find(value=>value.type===seller.id&&value.x===seller.x&&value.y===seller.y);
      if(!object)continue;
      object.seller=seller;
      object.displayName=seller.name;
      this.circles.push(object);
    }
    for (const [index,original] of data.shopCatalog.entries()) {
      const shop={...original,stock:original.offers.map(o=>o.itemId),orderId:20000+index};
      const obj = world.objects.find((o) => o.x === shop.xy[0] && o.y === shop.xy[1]);
      if (obj) {
        obj.shop = shop;
        obj.displayName = shop.name;
      }
    }
    for (const [i, def] of [...data.structures, ...data.fountains].entries()) {
      const obj = world.objects.find(
        (o) => o.x === def.xy[0] && o.y === def.xy[1],
      );
      if (obj) {
        obj.battleId = 100 + i;
        obj.displayName = def.name;
        this.static.set(100 + i, obj);
      }
    }
    this.fog = new BattlefieldFog(world);
    this.visuals = new BattleEffects(
      world,
      data,
      (path, team) => this.take(path, team),
      (mesh) => this.release(mesh),
    );
    this.dynamicDestructibles=new DynamicDestructibles(this);
  }

  async prepare() {
    for (const path of this.data.resources) {
      if (path.endsWith(".blp")) this.world.assets.image(path);
      if (path.endsWith(".mdx")) this.world.models.load(path);
    }
    for (const [side, team] of teams.entries()) {
      for (const d of [
        ...Object.values(this.data.heroes),
        ...Object.values(this.data.creeps[team]),
      ]) {
        const mesh = this.take(d.model, heroesColor(d, side));
        if (mesh) this.release(mesh);
      }
    }
    const trees=new Set();
    for(const entry of this.data.destructibles?.entries??[]){
      const tree=this.world.doodads.get(entry.id);if(!tree)continue;
      const key=tree.model+":"+JSON.stringify(tree.overrides);if(trees.has(key))continue;trees.add(key);
      const mesh=this.take(tree.model,0,tree.overrides);if(mesh){mesh.sequence(/^death\b/i);mesh.updateAnimation(0);this.release(mesh);}
    }
    await this.visuals.prime();
  }

  effect(event, match) {
    if(event.kind==="skillSound"||event.kind==="skillSoundStop"){this.world.sound?.event(event,match,this.actor,this.world);return;}
    this.visuals.event(event, match);
  }

  blueprint(unit) {
    return this.match.blueprint(unit);
  }

  appearance(unit){const original=this.blueprint(unit);return hexForm(this.match,unit)??(unit.key==="sven"&&unit.strengthUntil>this.match.frame?{...original,...this.data.abilities.A1WH.transform}:original);}

  applyAppearance(object,definition,stats){
    let changed=false;
    if(object.model!==definition.model){const mesh=this.take(definition.model,object.color);if(!mesh)return;this.release(object.instance);object.instance=mesh;object.model=definition.model;object.appearanceKey=null;object.tintKey=null;object.animationToken=null;object.actionAt=null;changed=true;}
    const portraitChanged=object.appearance?.portrait!==definition.portrait,unitStats=stats??(object.unit?this.match.stats(object.unit):{}),modelScaleBasisPoints=unitStats.modelScaleBasisPoints??10000;
    object.appearance=definition;const alternate=definition.animationProperties?.includes("alternate")??false,poseChanged=changed||object.instance.alternate!==alternate||!object.hitBox,key=object.model+":"+definition.modelScale+":"+alternate+":"+modelScaleBasisPoints;
    if(object.appearanceKey!==key){
      object.appearanceKey=key;object.baseModelScale=Number(definition.modelScale??1);object.modelScaleBasisPoints=modelScaleBasisPoints;object.scale=object.baseModelScale*modelScaleBasisPoints/10000;object.fields.scale=definition.selectionScale??object.fields.scale??1;object.instance.alternate=alternate;object.instance.scale.setScalar(object.scale);
      if(poseChanged){object.instance.sequence(animations.stand);const extent=object.instance.source.model.sequences[object.instance.sequenceIndex]?.extent??object.instance.source.model.extent;object.hitBox=new THREE.Box3(new THREE.Vector3().fromArray(extent.min),new THREE.Vector3().fromArray(extent.max));if(object.hitBox.isEmpty()||object.hitBox.max.z<=object.hitBox.min.z)object.hitBox.set(new THREE.Vector3(-28,-28,0),new THREE.Vector3(28,28,110));}changed=true;
    }
    const color=object.unit?.skillState?.ethereal?.buff==="Aetl"?[192,255,128]:definition.vertexColor??[255,255,255],tintKey=color.join(":");if(object.tintKey!==tintKey){object.tintKey=tintKey;object.vertexColor=color;object.instance.nativeTint=new THREE.Color(color[0]/255,color[1]/255,color[2]/255);object.instance.updateAnimation(0,this.world.camera);changed=true;}
    if((changed||portraitChanged)&&this.world.selected===object)this.world.selectPortrait(object);
  }

  take(path, color,overrides={}) {
    if(!path)return null;
    const key = path + ":" + color+":"+JSON.stringify(overrides);
    const pool = this.pool.get(key);
    const instance = pool?.pop() ?? this.world.models.create(path, color,overrides);
    if (instance) {
      instance.poolKey = key;
      instance.elapsed = 0;
      instance.alternate=false;
      instance.nativeOpacityByte=255;instance.timeScaleMilli=1000;instance.effectOneShot=false;
      instance.nativeTint=null;
      for(const model of nativeModelTree(instance))model.nativeEmitterHistory=undefined;
      instance.rotation.set(0, 0, 0);
      instance.scale.setScalar(1);
      instance.visible = true;
      this.world.scene.add(instance);
    }
    return instance;
  }

  release(instance) {
    this.visuals?.unbindModel(instance);
    this.world.scene.remove(instance);
    const pool = this.pool.get(instance.poolKey) ?? [];
    if (pool.length < 12) {
      pool.push(instance);
      this.pool.set(instance.poolKey, pool);
    } else {
      for(const model of nativeModelTree(instance)){
        model.skeleton.dispose();
        for(const binding of model.bindings){binding.animatedMap?.dispose();binding.mesh.material.dispose();}
      }
    }
  }

  drop(id, obj) {
    this.release(obj.instance);
    this.dynamic.delete(id);
    this.ground.delete(id);
    const index = this.world.objects.indexOf(obj);
    if (index >= 0) this.world.objects.splice(index, 1);
    if(this.world.hero===obj)this.world.hero=null;
    if (this.world.selected === obj) this.world.setSelected(null);
  }

  syncTrees(match){
    const records=new Map((match.destroyedTrees??[]).map(entry=>[entry.id,entry])),active=new Set();
    for(const definition of this.data.destructibles?.entries??[]){
      const tree=this.world.doodads.get(definition.id);if(!tree)continue;
      const record=records.get(definition.id),visible=!record;
      if(tree.instance.visible!==visible){tree.instance.visible=visible;this.world.cameraRevision++;}
      if(!record||!this.visuals.nearby(definition.x/fixed,definition.y/fixed))continue;
      active.add(definition.id);let item=this.treeEffects.get(definition.id);
      if(!item){
        const mesh=this.take(tree.model,0,tree.overrides);if(!mesh)continue;
        mesh.position.copy(tree.instance.position);mesh.quaternion.copy(tree.instance.quaternion);mesh.scale.copy(tree.instance.scale);mesh.sequence(/^death\b/i);mesh.effectOneShot=true;mesh.elapsed=Math.max(0,(match.frame-record.at)*50);mesh.updateAnimation(0,this.world.camera);
        item={mesh,path:tree.model,kind:"tree",at:record.at,soundToken:"tree:"+match.round+":"+definition.id+":"+record.at,recovered:record.at<match.frame};this.treeEffects.set(definition.id,item);
      }
    }
    for(const [id,item]of this.treeEffects)if(!active.has(id)){this.release(item.mesh);this.treeEffects.delete(id);}
  }

  sync(match, actor) {
    const roleChanged=this.localActor!==actor;
    this.observer=actor<0;
    this.localActor=actor;
    const world = this.world,
      local=Math.max(actor,0),side = match.teamOf(local)??0;
    const fogChanged=this.fog.vision!==match.vision||this.fog.visualRevision!==match.vision.visualRevision||this.actor!==side||this.fog.active!==(match.phase!=="picking"||Boolean(match.draft?.opening));
    const changed =
      fogChanged ||
      this.lastFrame !== match.frame ||
      this.match !== match ||
      this.unitMap!==match.units||
      this.revision !== world.cameraRevision||roleChanged;
    const roundChanged = this.round !== match.round;
    const resetStaticAnimation=roundChanged||this.unitMap!==match.units||match.frame<this.lastFrame;
    if (roundChanged) {
      this.dynamicDestructibles?.reset();
      for (const [id, obj] of this.dynamic) this.drop(id, obj);
      for (const [id, obj] of this.ground) this.drop(id, obj);
      world.hero = null;
      this.visuals.reset();
      for(const item of this.treeEffects.values())this.release(item.mesh);this.treeEffects.clear();
      if (world.portrait) {
        world.portraitScene.remove(world.portrait);
        world.portrait.skeleton.dispose();
        for (const b of world.portrait.bindings) b.mesh.material.dispose();
        world.portrait = null;
        world.portraitKey = null;
      }
      this.fog.active=false;
    }
    this.round = match.round;
    this.match = match;
    this.unitMap=match.units;
    this.actor = side;
    const seat=actor<0?undefined:match.hero(actor)?.playerColor??(match.draft?.opening?originalSeat(match,actor):undefined);
    if(roleChanged||roundChanged||this.circleOwner!==seat){
      this.circleOwner=seat;
      for(const circle of this.circles??[]){
        const owner=actor>=0&&this.circleOwner===circle.seller.seat;
        circle.instance.nativeAlpha=(owner?circle.seller.ownerAlpha:circle.seller.otherAlpha)/255;
      }
    }
    if (!changed && !roundChanged) return;
    this.lastFrame = match.frame;
    this.revision = world.cameraRevision;
    this.syncTrees(match);
    this.dynamicDestructibles?.sync(match,this.observer?-1:side);
    if (world.hero && world.hero.unit?.key !== match.hero(local)?.key) {
      this.drop(world.hero.battleId, world.hero);
      world.hero = null;
      world.cameraTarget = [-7000, 6500];
      world.updateCamera();
    }
    for (const [id, obj] of this.static) {
      obj.unit = match.units.get(id);
      const visible = obj.unit.hp > 0&&!obj.unit.hidden;
      if (obj.instance.visible !== visible) {
        obj.instance.visible = visible;
        world.cameraRevision++;
      }
      if(obj.instance.nativeBuilding){
        const unit=obj.unit,instance=obj.instance;
        const producing=unit.role==="barracks"&&match.barracksWorking();
        const idle=producing?/^stand\s+work$/i:unit.role==="barracks"?/^stand$/i:animations.stand;
        if(resetStaticAnimation){
          obj.attackAnimationUntil=0;obj.attackAnimationAt=null;instance.effectOneShot=false;instance.sequence(idle);instance.elapsed=producing?((match.frame-(match.draft.opening?.waveAt??match.started))*50+match.data.rules.laneOpening.workLeadMs)%match.data.rules.wavePeriodMs:0;
          instance.rotation.z=((obj.rootFacing??obj.facing)*Math.PI)/180;instance.updateAnimation(0,world.camera);
          instance.nativeInverse.copy(instance.matrixWorld).invert();instance.nativeSphere=instance.nativeBounds.getBoundingSphere(new THREE.Sphere()).applyMatrix4(instance.matrixWorld);instance.nativeSphere.radius+=40;
        }
        if(!visible){obj.attackAnimationUntil=0;obj.attackAnimationAt=null;}
        else if(unit.action==="attack"&&obj.attackAnimationAt!==unit.actionAt){
          instance.sequence(/\battack\b/i);instance.elapsed=Math.max(0,(match.frame-unit.actionAt)*50);instance.effectOneShot=true;
          if(match.blueprint(unit).rootedTurning)instance.rotation.z=unit.facing/1000;
          instance.updateMatrixWorld(true);instance.nativeInverse.copy(instance.matrixWorld).invert();
          instance.nativeSphere=instance.nativeBounds.getBoundingSphere(new THREE.Sphere()).applyMatrix4(instance.matrixWorld);instance.nativeSphere.radius+=40;
          const sequence=instance.source.model.sequences[instance.sequenceIndex];
          obj.attackAnimationAt=unit.actionAt;obj.attackAnimationUntil=unit.actionAt+Math.ceil((sequence.interval[1]-sequence.interval[0])/50);
          if(match.frame>=obj.attackAnimationUntil){instance.effectOneShot=false;instance.sequence(animations.stand);}
          instance.updateAnimation(0,world.camera);
        }else if(match.frame>=(obj.attackAnimationUntil??0)){
          instance.effectOneShot=false;instance.sequence(idle);
        }
      }
    }
    for (const [id, obj] of this.dynamic)
      if (!match.units.has(id)) this.drop(id, obj);
    for (const u of match.units.values()) {
      if (u.kind === "structure") continue;
      const own = u.kind === "hero" && u.actor === local;
      const x = u.x / fixed,
        y = u.y / fixed;
      const near =
        Math.abs(x - world.cameraTarget[0]) <
          world.distance * (1 + world.camera.aspect) &&
        Math.abs(y - world.cameraTarget[1]) < world.distance * 2;
      let obj = this.dynamic.get(u.id);
      if(u.hidden&&!(own&&u.skillState?.lifestealer?.infest)){if(obj)this.drop(u.id,obj);continue;}
      if (!own && (!near || u.hp <= 0 || !match.visibleTo(side, u))) {
        if (obj) this.drop(u.id, obj);
        continue;
      }
      const definition=this.appearance(u);
      if(!definition.model){if(obj)this.drop(u.id,obj);continue;}
      if (!obj) {
        const d = definition,
          color =
            u.playerColor??(u.kind === "hero" ? (u.team === 0 ? 1 : 7) : u.team === 0 ? 0 : 6);
        const instance = this.take(d.model, color);
        if (!instance) continue;
        instance.alternate=d.animationProperties?.includes("alternate")??false;
        obj = {
          id: u.kind === "hero" ? u.key : "creep-" + u.id,
          type: d.id,
          battleId: u.id,
          model: d.model,
          name: u.properName??d.properName ?? d.name,
          displayName: u.properName??d.properName ?? d.name,
          color,
          team: color,
          scale: Number(d.modelScale ?? 1),
          fields: { scale: d.selectionScale ?? 1 },
          instance,
        };
        this.dynamic.set(u.id, obj);
        world.objects.push(obj);
        instance.scale.setScalar(obj.scale);
        instance.sequence(animations.stand);
        const seq = instance.source.model.sequences[instance.sequenceIndex];
        const extent = seq?.extent ?? instance.source.model.extent;
        obj.hitBox = new THREE.Box3(
          new THREE.Vector3().fromArray(extent.min),
          new THREE.Vector3().fromArray(extent.max),
        );
        if (obj.hitBox.isEmpty() || obj.hitBox.max.z <= obj.hitBox.min.z)
          obj.hitBox.set(
            new THREE.Vector3(-28, -28, 0),
            new THREE.Vector3(28, 28, 110),
          );
      }
      obj.unit = u;
      const stats=match.stats(u);
      this.applyAppearance(obj,definition,stats);
      if(u.kind==="summoned"){
        obj.type=definition.id??obj.type;
        obj.name=obj.displayName=u.properName??definition.properName??definition.name??obj.name;
      }else if(u.properName)obj.name=obj.displayName=u.properName;
      obj.goalX = x;
      obj.goalY = y;
      obj.motionSpeed = stats.speed;
      if (obj.x === undefined || isPaused(match,u)||Math.hypot(x - obj.x, y - obj.y) > 220) {
        obj.x = x;
        obj.y = y;
        obj.instance.position.set(x, y, world.height(x, y));
      }
      obj.flyHeight=(u.skillState?.nativeFlyHeightFixed??Math.round(defaultFlyHeight(match,u)*fixed))/fixed;obj.instance.position.set(obj.x,obj.y,world.height(obj.x,obj.y)+obj.flyHeight);
      obj.instance.visible = u.hp > 0&&!u.hidden;
      obj.instance.rotation.z = u.facing / 1000;
      const presentation=u.kind==="hero"?heroKit(u.key)?.presentation?.(match,u):null;
      const windWalk=u.skillState?.invisibility?.some(entry=>entry.enabled!==false&&(entry.until===undefined||entry.until>match.frame)&&match.data.abilities[entry.ability]?.nativeFields?.code==="AOwk");
      obj.instance.nativeOpacityByte=presentation?.opacityByte??u.skillState?.nativeOpacityByte??(windWalk&&obj.instance.visible&&match.visibleTo(side,u)?127:255);
      const animateWhilePaused=u.hp>0&&u.animationOverride?.whilePaused===true&&u.animationOverride.begin<=match.frame&&u.animationOverride.until>match.frame;
      obj.instance.timeScaleMilli=isPaused(match,u)&&!animateWhilePaused?0:presentation?.timeScaleMilli??stats.timeScaleMilli??u.skillState?.nativeTimeScaleMilli??definition.timeScaleMilli??1000;
      const birth=this.blueprint(u).nativeSequences?.birth,birthUntil=u.bornAt!==undefined&&birth?u.bornAt+Math.ceil(birth.durationMs/50):0;
      const override=u.hp>0&&u.animationOverride?.until>match.frame?u.animationOverride:u.hp>0&&birthUntil>match.frame&&(u.action==="stand"||u.bornAt===match.frame)?{begin:u.bornAt,until:birthUntil,sequence:"birth"}:null;
      const animationToken=override?override.begin+":"+override.sequence:null;
      if(override){
        obj.instance.sequence(new RegExp("\\b"+override.sequence+"\\b","i"));obj.instance.effectOneShot=override.loop!==true;
        if(obj.animationToken!==animationToken)obj.instance.elapsed=Math.max(0,(match.frame-override.begin)*50);
      }else{
        obj.instance.effectOneShot=false;obj.instance.sequence(animationPattern(u.action??"stand",obj.instance));
        if(obj.animationToken!==null&&obj.animationToken!==undefined||obj.actionAt!==u.actionAt&&!["walk","stand"].includes(u.action))obj.instance.elapsed=0;
      }
      obj.animationToken=animationToken;
      obj.actionAt = u.actionAt;
      if(obj.instance.visible&&obj.emitterInstance!==obj.instance){obj.instance.updateAnimation(0,world.camera);this.visuals.bindModel(obj.instance);obj.emitterInstance=obj.instance;}
      if(!obj.instance.visible&&obj.emitterInstance){this.visuals.unbindModel(obj.instance);obj.emitterInstance=null;}
      if (own && !world.hero) {
        world.hero = obj;
        world.cameraTarget = [x, y];
        world.updateCamera();
      }
    }
    this.visuals.sync(match, side);
    for(const [id,obj]of this.ground)if(!match.drops.some(d=>d.id===id))this.drop(id,obj);
    for(const drop of match.drops){
      if(!match.visibleTo(side,{...drop,team:-2})){const object=this.ground.get(drop.id);if(object)this.drop(drop.id,object);continue;}
      let object=this.ground.get(drop.id);
      if(!object){
        const definition=match.data.itemCatalog[drop.itemId]??powerupDefinition(match,drop.itemId),model=definition?.groundModel;
        if(!model)continue;
        const instance=this.take(model,0);if(!instance)continue;
        const bounds=instance.source.model.extent;
        object={id:"item-"+drop.id,model,groundItem:drop,name:definition.name,displayName:definition.name,scale:Number(definition.groundScale??1),fields:{scale:1},instance,hitBox:new THREE.Box3(new THREE.Vector3().fromArray(bounds.min),new THREE.Vector3().fromArray(bounds.max))};
        instance.scale.setScalar(object.scale);this.ground.set(drop.id,object);world.objects.push(object);
      }
      object.groundItem=drop;object.x=drop.x/fixed;object.y=drop.y/fixed;object.instance.position.set(object.x,object.y,world.height(object.x,object.y));
    }
    if (fogChanged || roundChanged || roleChanged)
      this.fog.update(match, side);
  }

  animate(elapsed) {
    const world = this.world;
    if (!this.match) return;
    for (const obj of this.dynamic.values()) {
      if (!obj.instance.visible) continue;
      const dx = obj.goalX - obj.x,
        dy = obj.goalY - obj.y,
        gap = Math.hypot(dx, dy);
      if (gap > 0) {
        const direction = obj.unit.facing / 1000;
        const correction =
          obj.unit.action === "walk" &&
          gap <= obj.motionSpeed * 0.11 &&
          dx * Math.cos(direction) + dy * Math.sin(direction) < -0.5;
        if (!correction) {
          const ratio = Math.min(
            1,
            (((obj.motionSpeed * elapsed) / 1000) *
              (gap > obj.motionSpeed * 0.15 ? 1.5 : 1.12)) /
              gap,
          );
          obj.x += dx * ratio;
          obj.y += dy * ratio;
          obj.instance.position.set(obj.x, obj.y, world.height(obj.x, obj.y)+(obj.flyHeight??0));
        }
      }
      const point = world.project(obj);
      if (
        point[0] < -180 ||
        point[0] > (world.frameWidth??world.canvas.width) + 180 ||
        point[1] < -160 ||
        point[1] > (world.frameHeight??world.canvas.height)
      )
        continue;
      obj.instance.updateAnimation(elapsed*(obj.instance.timeScaleMilli??1000)/1000,world.camera);
      this.visuals.sampleSounds(obj.instance,"unit:"+this.match.round+":"+obj.unit.id+":"+(obj.animationToken??obj.unit.actionAt));
    }
    for(const [id,obj]of this.static)if(obj.instance.nativeBuilding&&obj.instance.visible)this.visuals.sampleSounds(obj.instance,"building:"+this.match.round+":"+id+":"+obj.unit.actionAt);
    this.dynamicDestructibles?.animate(elapsed);
    world.buildingSplats?.update();
    this.visuals.animate(elapsed);
    for(const item of this.treeEffects.values()){
      item.mesh.updateAnimation(elapsed,this.world.camera);this.visuals.sampleSounds(item.mesh,item.soundToken,item.recovered);item.recovered=false;
    }
    for(const object of this.ground.values())object.instance.updateAnimation(elapsed);
    if (world.selected?.unit) world.setSelected(world.selected);
    this.drawBars();
  }

  drawBars() {
    const match = this.match,
      world = this.world;
    if (!match) return;
    const w = world.frameWidth??world.canvas.width,
      h = world.frameHeight??world.canvas.height;
    if (this.overlay.width !== w || this.overlay.height !== h) {
      this.overlay.width = w;
      this.overlay.height = h;
    }
    const ctx = this.overlay.getContext("2d");
    ctx.clearRect(0, 0, w, h);
    for (const obj of [...this.dynamic.values(), ...this.static.values()]) {
      const u = obj.unit;
      if (
        !u ||
        u.hp <= 0 ||
        isLocustUnit(match,u)||
        !obj.instance.visible ||
        (u.kind === "structure" && u.hp === u.maxHp && world.selected !== obj)
      )
        continue;
      const [x, y] = world.project(
        obj,
        u.kind === "structure" ? 165 : u.kind === "hero" ? 138 : 88,
      );
      if (x < 0 || x > w || y < 2 || y > h * 0.72) continue;
      const width = u.kind === "hero" ? 48 : 33,
        height = 4;
      ctx.fillStyle = "#131510";
      ctx.fillRect(x - width / 2 - 1, y - 1, width + 2, height + 2);
      ctx.fillStyle = u.team === this.actor ? "#40c83f" : "#df4735";
      ctx.fillRect(x - width / 2, y, (width * u.hp) / u.maxHp, height);
    }
    this.minimapView.draw(match,this.actor,{observer:this.observer});
  }
}

class BattlefieldFog {
  constructor(world) {
    this.world = world;
    const size = 256;
    this.values = new Uint8Array(size * size);
    this.texture = new THREE.DataTexture(
      this.values,
      size,
      size,
      THREE.RedFormat,
    );
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
    this.mini = document.createElement("canvas");
    this.mini.width = this.mini.height = size;
    this.image = this.mini.getContext("2d").createImageData(size, size);
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      depthTexture: new THREE.DepthTexture(1, 1),
    });
    this.screen = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.material = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        sceneMap: { value: this.target.texture },
        depthMap: { value: this.target.depthTexture },
        fogMap: { value: this.texture },
        inverseProjection: { value: world.camera.projectionMatrixInverse },
        cameraWorld: { value: world.camera.matrixWorld },
        fogTint:{value:new THREE.Vector4()},
        blackTint:{value:new THREE.Vector4()},
      },
      vertexShader:
        "varying vec2 screenUv;void main(){screenUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}",
      fragmentShader: `uniform sampler2D sceneMap,depthMap,fogMap;uniform mat4 inverseProjection,cameraWorld;uniform vec4 fogTint,blackTint;varying vec2 screenUv;
void main(){float depth=texture2D(depthMap,screenUv).r;vec4 p=inverseProjection*vec4(screenUv*2.0-1.0,depth*2.0-1.0,1.0);vec2 world=(cameraWorld*vec4(p.xyz/p.w,1.0)).xy;float v=texture2D(fogMap,(world+8192.0)/16384.0).r;vec3 color=texture2D(sceneMap,screenUv).rgb;vec3 fog=mix(color,fogTint.rgb,fogTint.a);vec3 black=mix(color,blackTint.rgb,blackTint.a);vec3 result=depth>0.999999?color:v<0.5019608?mix(black,fog,v/0.5019608):mix(fog,color,(v-0.5019608)/0.4980392);gl_FragColor=vec4(result,1.0);
#include <colorspace_fragment>
}`,
    });
    this.screen.add(
      new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material),
    );
  }

  update(match, side) {
    this.vision=match.vision;
    this.visualRevision=match.vision.visualRevision;
    this.active = match.phase !== "picking"||Boolean(match.draft?.opening);
    if (!this.active) return;
    const vision=match.vision;
    for(let i=0;i<this.values.length;i++)this.values[i]=vision.visible[side][i]?255:vision.explored[side][i]||match.data.vision.maskedAreasPartiallyVisible?128:0;
    const colors=match.data.vision.fogColors;
    for(const [name,key]of [["FoggedTerrain","fogTint"],["BlackMaskedTerrain","blackTint"]]){
      const [a,r,g,b]=colors[name],color=new THREE.Color().setRGB(r/255,g/255,b/255,THREE.SRGBColorSpace);
      this.material.uniforms[key].value.set(color.r,color.g,color.b,a/255);
    }
    this.texture.needsUpdate = true;
    const pixels = this.image.data;
    for (let y = 0; y < 256; y++)
      for (let x = 0; x < 256; x++){
        const value=this.values[y*256+x];
        pixels[((255-y)*256+x)*4+3]=value===255?0:value===128?colors.FoggedTerrain[0]:255;
      }
    this.mini.getContext("2d").putImageData(this.image, 0, 0);
  }

  render() {
    const w = this.world,
      r = w.renderer;
    if (!this.active) {
      r.render(w.scene, w.camera);
      return;
    }
    if (
      this.target.width !== w.canvas.width ||
      this.target.height !== w.canvas.height
    )
      this.target.setSize(w.canvas.width, w.canvas.height);
    r.setRenderTarget(this.target);
    r.clear();
    r.render(w.scene, w.camera);
    r.setRenderTarget(null);
    r.setViewport(0, 0, w.canvas.width, w.canvas.height);
    r.render(this.screen, this.camera);
  }
}
