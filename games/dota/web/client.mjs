import { DotaAssets, resourceDigest } from "./assets.mjs";
import {prepareSession}from "./pregame.mjs";
import { DotaSound } from "./sound.mjs";
import { Battlefield } from "./battlefield.mjs";
import { DotaWorld,fitOriginalFrame } from "./world.mjs";
import { OriginalTargeting } from "./targeting.mjs";
import { DotaInput } from "./input.mjs";
import {selectionVolume,shopInSelection}from "./unit-picking.mjs";
import {bindInventoryGestures}from "./inventory-gestures.mjs";
import {inventoryActor,inventoryArgument,validInventoryOrder}from "../shared/inventory-orders.mjs";
import { DotaHUD } from "./hud.mjs";
import { ruleVersion } from "../shared/match.mjs";
import { itemDamageLocked,itemTarget } from "../shared/item-effects.mjs";
import {visibleTarget}from "./visible-target.mjs";
import { PlatformStream } from "./platform-stream.mjs";
import { OperationStream } from "./synchronization.mjs";
import {MissFeedback}from "./miss-feedback.mjs";
import {VisageTags}from "./visage-tags.mjs";
import {abilityCommand,abilityRank,abilityAvailable,autocastState,spellTarget}from "../shared/ability-commands.mjs";
import {buybackOffer}from "../shared/buyback.mjs";
import {fortifyOffer}from "../shared/fortify.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";
import {inventoryOperationTypes,queuedOperationTypes,ownedAbilityTypes}from "../shared/movement.mjs";
import {summonItems}from "../shared/summon-items.mjs";
import {ownedOperation}from "./owned-targeting.mjs";
import {canIssueAbilityOrder}from "../shared/ability-orders.mjs";
import {canLearnSkill,nativeSkill,skillActions,visibleSkill}from "./command-keys.mjs";
import {attributeAbility}from "../shared/attribute-bonus.mjs";
import {ModelSoundEvents}from "./model-sounds.mjs";

const root = document.querySelector(".dota-game");
fitOriginalFrame(root);
const progress = root.querySelector(".dota-loading");
const canvas = root.querySelector(".dota-world");
performance.setResourceTimingBufferSize(3000);
let world;
const fitLoadingFrame=()=>{if(!world)fitOriginalFrame(root);};window.addEventListener("resize",fitLoadingFrame);
const clientScreen=point=>{const value=world.clientPoint(point[0],point[1]);return [value.x,value.y];};
let readyAt = 0;
const errors = [];
window.addEventListener("error", (event) => errors.push(event.message));
window.addEventListener("unhandledrejection", (event) =>
  errors.push(String(event.reason)),
);

async function start() {
  await prepareSession();
  let manifest=window.dotaPlatform?.manifest;
  if(!manifest){
    const response=await fetch("/manifest.json");
    if(!response.ok)throw Error("找不到 DotA 原版资源清单");
    manifest=await response.json();
  }
  const assets = new DotaAssets(manifest, (loaded, total) => {
    window.dotaPlatform?.send("progress",{loaded,total});
    progress.textContent =
      "加载中 " +
      Math.round((loaded * 100) / total) +
      "%　" +
      (loaded / 1048576).toFixed(1) +
      " / " +
      (total / 1048576).toFixed(1) +
      " MB";
  });
  await assets.prepare();
  const fontBody = assets.bytes.get("fonts\\nim_____.ttf");
  if (fontBody) {
    const font = new FontFace("Warcraft", fontBody);
    await font.load();
    document.fonts.add(font);
  }
  progress.textContent = "初始化原版场景";
  const readScenePart = async (logical, path) => {
    if (manifest.delivery) {
      const body = assets.bytes.get(logical);
      if (!body) throw Error("资源包缺少场景数据 " + logical);
      return body;
    }
    const part = await fetch(path);
    if (!part.ok) throw Error("无法读取原版场景数据 " + path);
    return part.arrayBuffer();
  };
  const [rawScene, mapBytes, rawCombat] = await Promise.all([
    readScenePart("dota-scene.json", "/scene.json"),
    readScenePart("dota-scene.w3x", "/scene.w3x"),
    readScenePart("dota-combat.json", "/combat.json"),
  ]);
  const scene = JSON.parse(new TextDecoder().decode(rawScene));
  world = new DotaWorld(canvas, assets, scene);
  window.removeEventListener("resize",fitLoadingFrame);
  await world.load(mapBytes);
  const combat = JSON.parse(new TextDecoder().decode(rawCombat));
  const identity =
    ruleVersion +
    ":" +
    manifest.assets["dota-pathing.bin"].sha256 +
    ":" +
    (await resourceDigest(rawCombat));
  const hud = new DotaHUD(root, assets, {...scene.selection,commands:scene.commands});
  const field = new Battlefield(world, combat, root);
  const misses=new MissFeedback(root,world,combat.attackRules.text);
  const visageTags=new VisageTags(root,world);
  world.battle = field;
  const sound = new DotaSound(root,window.dotaPreviewAudio??window.dotaPlatform);
  await sound.prepare(assets, combat.sounds);
  world.sound=sound;
  world.modelSounds=new ModelSoundEvents(combat.modelSounds,(key,event)=>sound.modelEvent(key,event));
  await field.prepare();
  const feedback = root.querySelector(".dota-feedback");
  let firstBlood=null;
  function showFirstBlood(event,state){
    const text=combat.rules.killAnnouncements?.firstBloodText;
    if(!text||event.until<=state.frame)return;
    firstBlood?.line.remove();
    const line=document.createElement("div");
    line.className="dota-first-blood";
    line.setAttribute("role","status");
    function append(value,color){
      const part=document.createElement("span");
      part.style.color=color;
      part.textContent=value;
      line.append(part);
    }
    for(const actor of event.actors){
      const unit=state.hero(actor);
      if(!unit)continue;
      if(line.childNodes.length)line.append("/");
      append(window.dotaPlatform?.playerNames?.[actor]??unit.playerName??unit.properName??combat.heroes[unit.key].name,combat.topPanel.board.playerColors[unit.playerColor]);
    }
    line.append(" "+text.verb+" ");
    append(text.phrase,text.color);
    line.append(" (+"+event.gold+" "+(event.actors.length>1?text.shared:text.gold)+")");
    root.append(line);
    firstBlood={line,until:event.until};
  }
  let feedbackTimeout,
    match,
    input,
    intent = null,
    menu = "",
    learningPoints = 0,
    seenEvents = 0,
    observedRound = 0,
    waitingForOpponent = false;
  const selectedIds=new Set(),controlGroups=new Map(),selectionRings=new Map();
  const unitCommands={move:"unitMove",attack:"unitAttack",stop:"unitStop",hold:"unitHold"};
  const configurationCommands=new Set(["pick","learn","buy","sell","buyback","fortify","restart","autocastOn","autocastOff"]);
  const ownedUnit=unit=>Boolean(stream.actor>=0&&unit&&(unit.kind==="hero"?unit.actor===stream.actor:unit.kind==="summoned"&&unit.controllable&&unit.ownerActor===stream.actor));
  const commandable=unit=>ownedUnit(unit)&&(!unit.hidden||Boolean(unit.skillState?.lifestealer?.infest));
  const selectableUnit=unit=>commandable(unit)&&unit.hp>0;
  const selectedUnits=()=>[...selectedIds].sort((a,b)=>a-b).map(id=>match?.units.get(id)).filter(selectableUnit);
  const selectedObject=id=>world.objects.find(object=>object.battleId===id);
  const paintSelection=object=>{world.setSelected(object??null);if(object)world.selectPortrait(object);if(world.portrait)world.portrait.visible=Boolean(object);hud.signature=null;};
  const syncSelectionRings=()=>{
    for(const [id,ring]of selectionRings)if(!selectedIds.has(id)||!selectableUnit(match?.units.get(id))||world.selected?.battleId===id){world.scene.remove(ring);ring.material.dispose();selectionRings.delete(id);}
    if(!world.selection)return;
    for(const unit of selectedUnits()){
      if(world.selected?.battleId===unit.id)continue;
      const object=selectedObject(unit.id);let ring=selectionRings.get(unit.id);
      if(!object?.instance.visible){if(ring)ring.visible=false;continue;}
      if(!ring){ring=world.selection.clone();ring.material=world.selection.material.clone();ring.material.color.setHex(0x00ff00);selectionRings.set(unit.id,ring);world.scene.add(ring);}
      const size=Number(object.fields.scale)*scene.selection.scaleFactor;ring.visible=true;ring.position.set(object.x,object.y,world.height(object.x,object.y)+scene.selection.baseZ);ring.scale.set(size,size,1);
    }
  };
  const syncSelection=()=>{
    const previous=selectedIds.size;
    for(const id of selectedIds){const unit=match?.units.get(id);if(!commandable(unit)||unit.hp<=0&&unit.kind!=="hero")selectedIds.delete(id);}
    if(selectedIds.size){const primary=selectedObject([...selectedIds].sort((a,b)=>a-b)[0]);if(primary&&world.selected!==primary)paintSelection(primary);}
    else if(previous)paintSelection(null);
    root.dataset.selectionCount=String(selectedIds.size);syncSelectionRings();
  };
  const applySelection=(ids,object=null)=>{selectedIds.clear();for(const id of [...new Set(ids)].sort((a,b)=>a-b))if(ownedUnit(match?.units.get(id)))selectedIds.add(id);paintSelection(selectedIds.size?selectedObject([...selectedIds][0])??object:object);syncSelection();};
  const selectByEvent=(event,authority)=>{
    const actor=stream.actor;
    if(actor<0||event.audienceActor!==actor||match.round!==authority.round||match.phase!=="playing")return;
    const checkpoint=stream.history.values().next().value;
    if(checkpoint?.round===authority.round&&event.n<=checkpoint.eventId)return;
    const team=authority.teamOf(actor),unit=match.units.get(event.target),target=authority.units.get(event.target);
    if(!unit||!target||unit.hp<=0||target.hp<=0||unit.hidden||target.hidden||unit.team!==team||target.team!==team)return;
    if(!authority.visibleTo(team,target)||!match.visibleTo(team,unit))return;
    const object=selectedObject(unit.id);
    if(!object?.instance.visible)return;
    if(event.additive){
      if(!selectableUnit(unit)||!ownedUnit(target)||selectedIds.has(unit.id))return;
      applySelection([...selectedUnits().map(member=>member.id),unit.id],object);
    }else applySelection(ownedUnit(unit)&&ownedUnit(target)?[unit.id]:[],object);
    menu="";intent=null;
  };
  const notify = (message,duration=3000) => {
    clearTimeout(feedbackTimeout);
    if (waitingForOpponent) {
      feedback.textContent = "等待对方进入战场";
      return;
    }
    feedback.textContent = message;
    feedbackTimeout = setTimeout(() => {
      feedback.textContent = "";
    }, duration);
  };
  const select = (obj,modifiers={}) => {
    if (!obj || (!obj.isTavern && !obj.seller && !obj.unit && !obj.shop && !obj.groundItem)) return;
    const host=world.hero?.unit?.skillState?.lifestealer?.infest?.host;
    if(host&&host===obj.battleId&&obj.unit?.skillState?.lifestealerHost===world.hero.battleId)obj=world.hero;
    if(intent)notify("");
    if(ownedUnit(obj.unit)){
      const ids=modifiers.shiftKey?[...selectedIds]:[];
      if(modifiers.shiftKey&&selectedIds.has(obj.unit.id))applySelection(ids.filter(id=>id!==obj.unit.id));
      else applySelection([...ids,obj.unit.id],obj);
    }else if(!modifiers.shiftKey)applySelection([],obj);
    if (obj === world.hero) sound.play(obj.unit.key + "Select");
    menu = "";
    intent = null;
    hud.signature = null;
    if (match) hud.update(match, stream.actor, world.selected, menu, controls);
    if (obj.isTavern)
      hud.showTip(
        obj,
        world.project(obj, obj.instance.nativeBounds.max.z * obj.scale + 8),
      );
  };
  const selectRect=(bounds,modifiers={})=>{
    const inside=selectionVolume(world,bounds),ids=[];
    for(const object of world.objects){
      if(!selectableUnit(object.unit)||!inside(object))continue;
      ids.push(object.battleId);
    }
    if(!ids.length&&!modifiers.shiftKey){
      const shop=shopInSelection(world,bounds);
      if(shop){select(shop);return;}
    }
    applySelection(modifiers.shiftKey?[...selectedIds,...ids]:ids);menu="";intent=null;hud.signature=null;if(match)hud.update(match,stream.actor,world.selected,menu,controls);
  };
  const commanded=()=>selectedUnits()[0]??null;
  const send = (type, fields = {},modifiers={}) => {
    const queued=queuedOperationTypes.has(type)&&(fields.queue===true||modifiers.shiftKey||input?.keys.has("Shift")||window.dotaPlatform?.controllerModifiers?.()?.shift),values={...fields};if(queued)values.queue=true;else delete values.queue;
    if(queued&&intent)intent={...intent,queued:true};
    if(!queued){if(intent)notify("");intent=null;}
    if(configurationCommands.has(type)||inventoryOperationTypes.has(type))return stream.send(type,values);
    if(ownedAbilityTypes.has(type)||type==="unitPickup"){
      if(commanded()?.id!==values.unit||!match.validOwnedOrder({...values,type,actor:stream.actor}))return false;
      return stream.send(type,values);
    }
    const units=Object.hasOwn(unitCommands,type)?selectedUnits():[commanded()].filter(Boolean);let sent=false;
    for(const unit of units){
      if(type==="move"&&match.stats(unit).speed<=0||type==="attack"&&!match.canAttack(unit,match.units.get(fields.target),true))continue;
      const operation=unit.kind==="summoned"?unitCommands[type]:null;if(unit.kind==="summoned"&&!operation)continue;
      if(stream.send(operation??type,operation?{...values,unit:unit.id}:values))sent=true;
    }
    return sent;
  };
  const own = () => match?.hero(Math.max(0, stream.actor));
  const focus = () => {
    if (world.hero) {
      select(world.hero);
      world.resetCamera();
    }
  };
  const focusSelection=()=>{const unit=match?.units.get(world.selected?.battleId);if(unit){world.cameraTarget=[unit.x/256,unit.y/256];world.updateCamera();}};
  const controlGroup=(digit,event)=>{
    const ids=selectedUnits().map(unit=>unit.id);
    if(event.ctrlKey){controlGroups.set(digit,ids);return true;}
    if(event.shiftKey){controlGroups.set(digit,[...new Set([...(controlGroups.get(digit)??[]),...ids])].sort((a,b)=>a-b));return true;}
    const members=(controlGroups.get(digit)??[]).filter(id=>selectableUnit(match?.units.get(id)));if(!members.length)return true;
    const unit=match.units.get(members[0]);world.cameraTarget=[unit.x/256,unit.y/256];world.updateCamera();field.sync(match,stream.actor);applySelection(members);menu="";intent=null;hud.update(match,stream.actor,world.selected,menu,controls);return true;
  };
  const carrying=()=>intent?.type==="inventory";
  const carriedItem=()=>{
    if(!carrying())return null;
    const unit=commanded(),entry=unit?.inventory?.[intent.slot];
    return unit?.id===intent.unit&&entry?.id===intent.itemId&&entry.acquiredAtMs===intent.acquiredAtMs?entry:null;
  };
  const takeItem=slot=>{
    if(!match||stream.actor<0||match.phase==="ended"||window.dotaPlatform?.inputBlocked?.())return false;
    if(world.selected?.shop&&world.hero)select(world.hero);
    const unit=commanded();
    if(!unit||inventoryActor(match,stream.actor,unit.id)!==unit)return false;
    const entry=unit.inventory[slot];
    if(!entry)return false;
    intent={type:"inventory",unit:unit.id,slot,itemId:entry.id,acquiredAtMs:entry.acquiredAtMs};
    notify("");
    hud.update(match,stream.actor,world.selected,menu,controls);
    return true;
  };
  const placeItem=(type,fields={},destination=0,modifiers={})=>{
    if(!carriedItem()||window.dotaPlatform?.inputBlocked?.())return;
    const op={unit:intent.unit,arg:inventoryArgument(match,commanded(),intent.slot,destination),...fields};
    if(!validInventoryOrder(match,{...op,type,actor:stream.actor}))return;
    if(send(type,op,modifiers))controls.back();
  };
  const placeInSlot=destination=>{
    if(!carrying())return;
    if(destination===intent.slot){controls.back();return;}
    placeItem("unitSwapItem",{},destination);
  };
  const placeOnMap=(obj,point,modifiers)=>{
    if(!point)return;
    if(obj?.shop)placeItem("unitSellItem",{target:obj.shop.orderId},0,modifiers);
    else if(obj?.unit)placeItem("unitGiveItem",{target:obj.battleId},0,modifiers);
    else if(!obj||obj.groundItem)placeItem("unitDropItem",{x:Math.round(point.x),y:Math.round(point.y)},0,modifiers);
  };
  const controls = {
    placeInSlot,
    confirmedFrame:()=>stream.anchor?.frame,
    send,
    intent:()=>intent,
    focus,
    focusSelection,
    notify,
    target: (type) => {
      const unit=commanded();if(!unit||unit.hp<=0||type==="move"&&match.stats(unit).speed<=0||type==="patrol"&&unit.kind==="summoned")return;
      intent = { type };
      notify(type === "move" ? "选择移动位置" : "选择攻击目标或地面");
    },
    openSkills: () => {
      menu = "learn";
      learningPoints = own()?.points??0;
      intent = null;
      hud.signature = null;
    },
    back: () => {
      menu = "";
      intent = null;
      notify("");
      hud.signature = null;
    },
    learn: (slot) => {
      const hero=own();
      if(commanded()!==hero||!canLearnSkill(match,hero,slot))return;
      send("learn", { arg: slot });
      hud.signature = null;
    },
    autocast:(slot)=>{
      const hero=own();if(commanded()!==hero||!hero||hero.hp<=0||!match.canAutocast(hero,slot))return;const state=autocastState(match,hero,slot);if(state)send(state.enabled?"autocastOff":"autocastOn",{arg:slot});
    },
    cast: (slot) => {
      const hero = own();
      if(commanded()!==hero)return;
      const descriptor=abilityCommand(match,hero,slot);
      if (!hero || !descriptor||!abilityRank(match,hero,slot)||!abilityAvailable(match,hero,slot) || hero.hp <= 0) return;
      if(descriptor.immediateOrder){if(canIssueAbilityOrder(match,hero,slot))send("abilityOrder",{arg:slot});return;}
      const a = combat.abilities[descriptor.abilityId];
      const targetMode=spellTarget(match,hero,slot);
      if (targetMode === "passive") return;
      if (hero.mana < match.rank(hero, slot).mana * 100) {
        notify("魔法不足");
        return;
      }
      if (hero.cooldowns[descriptor.cooldownSlot] > match.frame) {
        notify("技能冷却中");
        return;
      }
      if (targetMode === "none") {
        send("cast", { arg: slot });
        return;
      }
      intent = {
        type: targetMode === "point" ? "groundCast" : targetMode==="unit-or-point"?"mixedCast":"cast",
        arg: slot,
      };
      notify(
        a.name +
          " · " +
          (intent.type === "groundCast" ? "选择施放位置" : "选择技能目标"),
      );
    },
    castOwned:(slot)=>{
      const unit=commanded();
      if(!unit||unit.kind!=="summoned")return false;
      const order=match.ownedAbilities(stream.actor,unit.id).find(value=>value.command===slot);
      if(!order)return false;
      const ability=combat.abilities[order.abilityId],item=match.data.itemCatalog[order.itemId],level=ability?.levels?.[(order.rank??1)-1];
      if(order.until>match.frame){notify(item?"物品冷却中":"技能冷却中");return true;}
      if(!summonItems.isCourier(unit)&&unit.mana<(item?.active?.manaCostHundredths??(level?.mana??0)*100)&&order.autocast===undefined){notify("魔法不足");return true;}
      if(!order.target||order.target==="none")return send("unitAbilityOrder",{unit:unit.id,arg:slot});
      intent={type:"owned",unit:unit.id,arg:slot,abilityId:order.abilityId,itemId:order.itemId,rank:order.rank??1,target:order.target};
      notify((ability??item).name+" · "+(order.target==="point"?"选择施放位置":"选择技能目标"));
      return true;
    },
    use: (slot) => {
      if(commanded()?.kind==="summoned")return controls.castOwned(8+slot);
      const hero=own(),entry=hero?.inventory[slot];
      if(commanded()!==hero)return;
      if(!entry||hero.hp<=0)return;
      const active=match.data.itemCatalog[entry.id].active;
      if(!active||active.automatic||active.unavailable)return;
      if(hero.mana<(active.manaCostHundredths??0)){notify("魔法不足");return;}
      if(itemDamageLocked(match,hero,active)){notify("受伤后暂时无法使用跳刀");return;}
      if((hero.itemCooldowns[match.data.itemCatalog[entry.id].cooldownGroup]??0)>(match.frame-match.started)*50){notify("物品冷却中");return;}
      if(active.target==="self"){send("use",{arg:slot});return;}
      intent={type:"item",arg:slot,itemId:entry.id};
    },
  };
  const Stream=window.dotaPlatform?PlatformStream:OperationStream;
  const stream = new Stream(
    new Uint8Array(assets.bytes.get("dota-pathing.bin")),
    combat,
    (state, authority) => {
      match = state;
      if (waitingForOpponent !== (stream.waiting === true)) {
        waitingForOpponent = stream.waiting === true;
        notify("");
      }
      if(firstBlood&&(observedRound!==state.round||authority.frame>=firstBlood.until)){
        firstBlood.line.remove();
        firstBlood=null;
      }
      const previous = world.hero;
      if (observedRound !== state.round) {
        observedRound = state.round;
        seenEvents = 0;
        world.setSelected(null);
        selectedIds.clear();controlGroups.clear();syncSelectionRings();
        intent = null;
        menu = "";
        if (!state.hero(Math.max(0, stream.actor))) {
          const side=state.teamOf(Math.max(0,stream.actor))??0;
          world.cameraTarget = state.options.selection==="ar"?[...combat.rules.buyback.respawnCenters[side]]:[-7000,6500];
          world.updateCamera();
          hud.showCircle();
        }
      }
      field.sync(state, stream.actor);
      if (world.hero && world.hero !== previous) select(world.hero);
      syncSelection();
      if(menu==="learn"){
        const hero=own();
        if(!hero||commanded()!==hero||hero.hp<=0||hero.points<learningPoints&&![0,1,2,3,4].some(slot=>canLearnSkill(state,hero,slot)))menu="";
        learningPoints=hero?.points??0;
      }
      for (const event of authority.events)
        if (event.n > seenEvents) {
          if(event.kind==="firstBlood")showFirstBlood(event,authority);
          if(event.kind==="selectUnit")selectByEvent(event,authority);
          if(event.kind==="respawn"&&event.source===own()?.id)focus();
          if (event.kind === "rejected" && event.actor === stream.actor)
            notify(
              {
                buy: "当前商店不在购买范围内、金币不足或物品栏已满",
                cast: "目标无效、技能冷却中或魔法不足",
                groundCast: "技能冷却中或魔法不足",
                pick: "该英雄已被选中",
                learn: "技能点或英雄等级不足",
                sell: "请在商店附近出售物品",
              }[event.type] ?? "当前不能执行此命令",
            );
          if (
            event.kind === "cast" ||
            event.kind === "impact" ||
            event.kind === "strike" ||
            event.kind === "attackImpact" ||
            event.kind === "level" && event.eyeCandy ||
            event.kind === "respawn" ||
            event.kind === "bountyGold" ||
            event.kind === "shrapnelPulse" ||
            event.kind === "item"
            || event.kind === "skillEffect" || event.kind === "skillSound" || event.kind === "skillSoundStop"
          ) {
            field.effect(event, authority);
          }
          if(event.kind==="itemAnnouncement"&&stream.actor>=0&&authority.teamOf(stream.actor)===event.team){
            const buyer=authority.units.get(event.source);
            if(buyer)notify((buyer.properName??combat.heroes[buyer.key]?.name??buyer.key)+" "+event.message,4000);
          }

          if(event.kind==="glimpseReturn"&&event.ownerActor===stream.actor&&event.moved){
            world.cameraTarget=[event.x,event.y];
            world.updateCamera();
          }
          if(event.kind==="cameraPan"&&event.audienceActor===stream.actor&&stream.actor>=0){
            const distance=Math.round(Math.hypot(world.camera.position.x-event.x,world.camera.position.y-event.y)*256);
            if(!event.minimumDistance||distance>event.minimumDistance*256){
              world.cameraTarget=[event.x,event.y];
              world.updateCamera();
            }
          }
          if(event.kind==="miss"&&authority.units.get(event.source)&&authority.visibleTo(authority.teamOf(Math.max(0,stream.actor))??0,authority.units.get(event.source)))misses.event(event,authority);
          if(event.kind==="skillText"&&authority.units.get(event.target)&&authority.visibleTo(authority.teamOf(Math.max(0,stream.actor))??0,authority.units.get(event.target)))misses.event(event,authority);
          if(event.kind==="interfaceError")misses.event(event,authority);
          if(event.floatingText)misses.event(event,authority);
          seenEvents = event.n;
        }
      if(carrying()&&!carriedItem())controls.back();
      if(intent?.type==="owned"&&(commanded()?.id!==intent.unit||!state.ownedAbilities(stream.actor,intent.unit).some(value=>value.command===intent.arg&&value.itemId===intent.itemId&&value.abilityId===intent.abilityId)))controls.back();
      sound.sync(state,state.teamOf(Math.max(0,stream.actor))??0,world);
      hud.update(state, stream.actor, world.selected, menu, controls);
    },
    identity,
  );
  stream.onRejected = notify;
  await stream.ready;
  input = new DotaInput(root, world, {
    select,
    selectRect,
    feedback: notify,
    takeItem:slot=>{if(carrying())controls.back();else takeItem(slot);},
    hover: (obj) => {
      const visible =
        obj && (obj.unit || obj.isTavern || obj.seller || obj.shop || obj.groundItem) ? obj : null;
      hud.showTip(
        visible,
        visible &&
          world.project(
            visible,
            (visible.instance.nativeBounds?.max.z ?? 100) * visible.scale + 8,
          ),
      );
    },
    hasCommandUnit:()=>Boolean(commanded()),
    targetRequested: () => Boolean(intent),
    townPortalTargeting:()=>intent?.type==="item"&&match.data.itemCatalog[intent.itemId]?.active?.family==="townPortal",
    cancelTarget: controls.back,
    endQueue:()=>{if(intent?.queued)controls.back();},
    move: (point, time, obj, right,modifiers={}) => {
      const hero = commanded();
      if (!hero || hero.hp <= 0) return;
      if(right && intent){controls.back();return;}
      if(carrying()){placeOnMap(obj,point,modifiers);return;}
      if(intent)obj=visibleTarget(match,hero,obj);
      if(right&&obj?.unit&&hero.kind==="hero"){
        const order=heroKit(hero.key)?.smartTargetOrder?.(match,hero,obj.unit);
        if(order){send(order.type,{arg:order.arg,target:order.target},modifiers);return;}
      }
      if(intent?.type==="owned"){
        const operation=ownedOperation(match,hero,intent,obj,point);
        if(!operation){notify("目标无效");return;}
        send(operation.type,operation.fields,modifiers);return;
      }
      const slot = intent?.arg;
      const type=intent?.type==="mixedCast"?(obj?.unit?"cast":"groundCast"):intent?.type;
      const coords = {
        x: Math.max(-8192, Math.min(8191, Math.round(point.x))),
        y: Math.max(-8192, Math.min(8191, Math.round(point.y))),
      };
      if(type==="item"){
        const active=match.data.itemCatalog[intent.itemId].active;
        const unitTarget=active.target!=="point"&&(obj?.unit||active.allowGroundItem&&obj?.groundItem);
        const centered=active.type==="bottleStore"&&(obj?.groundItem||obj?.unit?.role==="fountain")||active.target==="point"&&obj?.unit?.kind==="summoned";
        const position=centered?{x:Math.round(obj.x),y:Math.round(obj.y)}:coords;
        const operation=unitTarget?{type:"useTarget",arg:slot,target:obj.groundItem?.id??obj.battleId}:{type:"usePoint",arg:slot,...position};
        if(!itemTarget(match,hero,active,operation).valid){notify("目标无效");return;}
        send(operation.type,operation,modifiers);return;
      }
      if (type === "cast") {
        const target=obj?.unit??obj?.groundItem;
        if (!target||!match.canCast(hero,slot,target)) {
          const ability=combat.abilities[abilityCommand(match,hero,slot)?.abilityId];
          notify(obj?.groundItem&&ability?.messages?.rune||"目标无效");
          return;
        }
        send("cast", { arg: slot, target: target.id },modifiers);
        return;
      }
      if (type === "groundCast") {
        send(type, { arg: slot, ...coords },modifiers);
        return;
      }
      if(obj?.groundItem&&type!=="move"&&type!=="attack"){
        if(hero.kind==="summoned"){
          if(!send("unitPickup",{unit:hero.id,target:obj.groundItem.id},modifiers))notify("该单位无法拾取此物品");
        }else send("pickup",{target:obj.groundItem.id},modifiers);
        return;
      }
      if (
        obj?.unit &&
        type !== "move" &&
        (type === "attack" || obj.unit.team !== hero.team)
      ) {
        if(!selectedUnits().some(unit=>match.canAttack(unit,obj.unit,true))){notify("目标无效");return;}
        send("attack", { target: obj.battleId },modifiers);
        return;
      }
      world.lastInput = world.hero?{ time, x: world.hero.x, y: world.hero.y }:null;
      world.nativeInputToFrameMs = null;
      if(hero.kind==="summoned"&&type==="attack"){send("hold",{},modifiers);return;}
      if (send(type === "attack" ? "attackMove" : type==="patrol"?"patrol":"move", coords,modifiers)) {
        sound.play(hero.key + "Move");
        field.visuals.confirmation(coords.x, coords.y, hero.team);
      }
    },
    bindingsChanged:()=>{
      if(intent){intent=null;notify("");}
      hud.abilityInputs.reset();
      hud.signature=null;
      if(match)hud.update(match,stream.actor,world.selected,menu,controls);
    },
    acceptsAction:action=>{
      const unit=commanded();
      return Boolean(unit&&(action.startsWith("item")||unit===own()));
    },
    controllerAction:action=>{
      const parts=/^(item|skill)([1-6])$/.exec(action);
      const unit=commanded();
      if(!parts||!unit||stream.actor<0||unit.hp<=0||match.phase==="ended")return;
      const index=Number(parts[2])-1;
      if(parts[1]==="item"){if(carrying())placeInSlot(index);else controls.use(index);return;}
      if(unit!==own())return;
      if(menu==="learn"){
        if(index<4)controls.learn(index);
        return;
      }
      const command=skillActions(match,unit)[index];
      const descriptor=abilityCommand(match,unit,command);
      if(descriptor&&visibleSkill(match,unit,descriptor))controls.cast(command);
    },
    shortcut: (key,event={}) => {
      const hero = own();
      if (!hero) return false;
      const k = key.toLowerCase();
      if(event.altKey||event.metaKey)return false;
      const digit=event.code?.match(/^Digit([0-9])$/)?.[1]??(!event.code&&/^[0-9]$/.test(k)?k:null);if(digit!==null)return controlGroup(digit,event);
      if(event.ctrlKey)return false;
      if (k === "f1") {
        focus();
        return true;
      }
      if(world.selected?.seller){
        if(stream.actor<0||world.selected.seller.seat!==hero.playerColor)return false;
        const offers=[buybackOffer(match,hero),fortifyOffer(match,stream.actor)];
        const slot=offers.findIndex(value=>value.visible&&value.hotkey.toLowerCase()===k);
        if(slot<0)return false;
        if(offers[slot].available)send(slot===0?"buyback":"fortify");
        return true;
      }
      if (k === "o" && menu !== "learn") {
        select(world.hero);
        controls.openSkills();
        return true;
      }
      if (k === "escape") {
        controls.back();
        return false;
      }
      if (menu !== "learn") {
        if (k === "s" || k === "h") {
          send(k === "s" ? "stop" : "hold");
          return true;
        }
        if (k === "a" || k === "m" || k==="p") {
          controls.target(k === "a" ? "attack" : k==="p" ? "patrol" : "move");
          return true;
        }
      }
      const primary=commanded();
      if(primary!==hero){
        const owned=primary&&match.ownedAbilities(stream.actor,primary.id).find(value=>value.abilityId&&combat.abilities[value.abilityId]?.hotkey?.toLowerCase()===k);
        return owned?controls.castOwned(owned.command):false;
      }
      const attributes=attributeAbility(match,hero);
      if (
        menu === "learn" &&
        attributes&&k === attributes.hotkey.toLowerCase()
      ) {
        controls.learn(4);
        return true;
      }
      const slot=nativeSkill(match,hero,window.dotaPlatform?.bindings,k,menu==="learn");
      if (slot < 0) return false;
      if (menu === "learn") controls.learn(slot);
      else controls.cast(slot);
      return true;
    },
  });
  const inventoryGestures=bindInventoryGestures(root,{
    take:takeItem,
    cancel:controls.back,
    active:carrying,
    image:()=>{
      const entry=carriedItem(),icon=entry&&match.data.itemCatalog[entry.id]?.icon;
      return icon&&assets.urls.has(icon.toLowerCase())?assets.image(icon.toLowerCase()):null;
    },
    place:(x,y)=>{
      const node=document.elementFromPoint(x,y);
      const slot=node?.closest(".dota-inventory button[data-item]");
      if(slot&&root.contains(slot)){placeInSlot(Number(slot.dataset.item));return;}
      if(node!==canvas)return;
      const point=world.framePoint(x,y);
      if(!input.inside(point)||point.y>=input.fieldBottom())return;
      placeOnMap(world.pick(point.x,point.y),world.groundAt(point.x,point.y),{});
    },
  });
  const resizeHud=()=>{
    hud.resize?.(world.frameWidth);
    field.minimapView?.invalidateHud();
  };
  resizeHud();
  world.onLayoutChange=()=>{input.release();hud.abilityInputs.reset();inventoryGestures.reset();resizeHud();};
  world.onFrame = (time) => {stream.update(time);world.camera.updateMatrixWorld();sound.updateListener(world);if(match){misses.update(match);visageTags.update(match,stream.actor);}hud.autocastOverlay.render(time);hud.cooldownOverlay?.render(time);hud.heroPoints?.render(time);};
  const targeting=new OriginalTargeting(root,world,()=>({intent,hero:commanded(),units:selectedUnits(),match}));
  input.targeting=targeting;
  world.beforeFrame = (elapsed) => {
    input.update(elapsed);
    if(match)syncSelectionRings();
    if(input.locked()){
      input.placeCursor();
      const point=world.clientPoint(input.virtual.x,input.virtual.y);
      hud.commandTip.locked(point.x,point.y);
      if(carrying())inventoryGestures.update(input.virtual.x,input.virtual.y);
    }
    inventoryGestures.refresh();
  };
  window.addEventListener("pagehide",()=>{inventoryGestures.destroy();input.release();visageTags.clear();world.destroyLayout();hud.destroy();},{once:true});
  if (assets.unresolved.size)
    throw Error("原版场景缺少资源\n" + [...assets.unresolved].join("\n"));
  readyAt = performance.now();
  root.dataset.dotaReady = "true";
  progress.hidden = true;
  window.dotaPlatform?.send("ready");
  const inspectLayout=()=>({logical:[world.frameWidth,world.frameHeight],viewport:[...world.layout.viewport],backing:[canvas.width,canvas.height],display:[canvas.getBoundingClientRect().left,canvas.getBoundingClientRect().top,canvas.getBoundingClientRect().width,canvas.getBoundingClientRect().height],scaleMillionths:Math.round(world.layout.scale*1000000),cameraAspectMillionths:Math.round(world.camera.aspect*1000000),portraitAspectMillionths:Math.round(world.portraitCamera.aspect*1000000),bodyInstance:world.hero?.instance.uuid??null,bodySkeleton:world.hero?.instance.skeleton.uuid??null,portraitInstance:world.portrait?.uuid??null,portraitSkeleton:world.portrait?.skeleton.uuid??null,portraitAnimationMs:Math.round(world.portrait?.elapsed??0)});
  window.dota = Object.freeze({
    inspectLayout,
    inspectMinimap:()=>field.minimapView.inspect(),
    inspectPick:(x,y)=>{const point=world.framePoint(x,y),object=world.pick(point.x,point.y);return object?{id:object.id,type:object.type,battleId:object.battleId}:null;},
    inspectModel: (path) => world.models.inspectStatic(path),
    inspectEffects: () => field.visuals.inspect(),
    inspectAutocast:(command)=>hud.autocastOverlay.inspect(command),
    inspectHeroPoints:()=>hud.heroPoints?.inspect()??null,
    inspectCooldown:(kind,slot)=>hud.cooldownOverlay?.inspect(kind,slot),
    inspectMisses:()=>misses.inspect(),
    inspectVisageTags:()=>visageTags.inspect(),
    inspectShadows:()=>({terrain:world.shadows.inspect(),units:world.unitShadows.inspect()}),
    inspectVision:(x,y)=>({state:match.vision.stateAt(match.teamOf(Math.max(0,stream.actor))??0,Math.round(x*256),Math.round(y*256)),height:match.vision.height(Math.round(x*256),Math.round(y*256)),colors:match.data.vision.fogColors}),
    inspectTerrain: (x, y) => ({
      height: world.height(x, y),
      screen: clientScreen(world.project({ x, y }, 0)),
      frameScreen:world.project({x,y},0),
    }),
    inspect: () => ({
      layout:inspectLayout(),
      input:{sequence:stream.sequence,pointer:{...input.pointer},virtual:{...input.virtual},overGame:input.overGame,pointers:input.points.size},
      selection:world.selected?{id:world.selected.id,battleId:world.selected.battleId??null,type:world.selected.type,units:[...selectedIds].sort((a,b)=>a-b)}:null,
      controlGroups:Object.fromEntries([...controlGroups].map(([digit,ids])=>[digit,[...ids]])),
      network: stream.inspect(),
      match: match && {
        options:match.options,
        team:match.teamOf(stream.actor),
        frame:match.frame,
        phase: match.phase,
        winner: match.winner,
        round: match.round,
        wave: match.wave,
        stockAt:match.draft?.opening?.stockAt,
        waveAt:match.draft?.opening?.waveAt,
        entities: match.units.size,
        actor: stream.actor,
        hero: own() && {
          key: own().key,
          level: own().level,
          xp: own().xp,
          gold: own().gold,
          points: own().points,
          skills: [...own().skills],
          bag: own().bag.map((i) => match.data.items[match.itemIds[i]].name),
          inventory:own().inventory.map(e=>e&&({...e,name:match.data.itemCatalog[e.id].name})),
          itemCooldowns:own().itemCooldowns,
          cooldowns: own().cooldowns,
        },
        events: (stream.hosted?stream.state:match).events
          .filter(
            (e) =>
              e.source === own()?.id || ["wave", "victory"].includes(e.kind),
          )
          .slice(-20),
      },
      sound: {
        clips: sound.clips.size,
        played: sound.played,
        muted: sound.muted,
      },
      staticInstances: world.sceneData.units.length + world.decorations.length,
      taverns: world.taverns.map((item) => ({
        id: item.id,
        type: item.type,
        name: item.displayName,
        screen: clientScreen(world.project(item)),
        frameScreen:world.project(item),
      })),
      camera: {
        target: [...world.cameraTarget],
        distance: world.distance,
        locked: input.locked(),
        fullscreen: document.fullscreenElement === world.viewport,
      },
      performance: {
        ...world.performance,
        rendererMemory: { ...world.renderer.info.memory },
        activeModels: field.dynamic.size,
        pooledModels: [...field.pool.values()].reduce(
          (n, p) => n + p.length,
          0,
        ),
        cpuUs: [...world.cpuTimes],
        frameIntervalsUs: [...world.frameTimes],
        drawCallsPerFrame: [...world.drawCounts],
      },
      targeting:{mode:targeting.mode,range:targeting.range.visible,area:targeting.area.visible,intent:intent?.type??null,carried:carrying()?{unit:intent.unit,slot:intent.slot,itemId:intent.itemId}:null},
      buildingShadows:world.shadows.records.length,
      animations:world.objects.filter((o)=>o.unit?.kind==="creep").map((o)=>({key:o.unit.key,action:o.unit.action,sequence:o.instance.source.model.sequences[o.instance.sequenceIndex].name})),
      selectionVisible: Boolean(world.selection?.visible),
      sourceMap:
        "326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495",
      terrainTiles: world.terrain.columns * world.terrain.rows,
      modelInstances: world.objects.length + world.decorations.length,
      frame: world.frame,
      visibleObjects: world.objects.map((item) => ({
        id: item.id,
        type: item.type,
        screen: clientScreen(world.project(item)),
        frameScreen:world.project(item),
        selectionScreen:clientScreen(world.project(item,item.hitBox?(item.hitBox.min.z+item.hitBox.max.z)*item.scale/2:70)),
        frameSelectionScreen:world.project(item,item.hitBox?(item.hitBox.min.z+item.hitBox.max.z)*item.scale/2:70),
        battleId: item.battleId,
        role: item.unit?.role,
        lane: item.unit?.lane,
        kind: item.unit?.kind,
        team: item.unit?.team,
        hp: item.unit?.hp,
        stunUntil:item.unit?.stunUntil,
        action:item.unit?.action,
        x: item.x,
        y: item.y,
        shop: item.shop?.name,
        seller:item.seller?.seat,
        groundItem:item.groundItem,
        name: item.displayName,
      })),
      loadedBytes: assets.loaded,
      reusedBytes: assets.reusedBytes,
      packRequests: assets.packRequests ?? 0,
      wireBytes: assets.wireBytes ?? null,
      unresolved: [...assets.unresolved],
      portraitAnimated: world.portraitFrames > 1,
      heroBounds: world.heroBounds(),
      nativeInputToFrameMs: world.nativeInputToFrameMs ?? null,
      heroVisibleGeosets:
        world.hero?.instance.bindings.filter((binding) => binding.mesh.visible)
          .length ?? 0,
      hero: world.hero
        ? {
            hp: Math.ceil(world.hero.unit.hp / 100),
            mana: Math.floor(world.hero.unit.mana / 100),
            x: world.hero.x,
            y: world.hero.y,
            z: world.hero.instance.position.z,
          }
        : null,
      lateAssetRequests: performance
        .getEntriesByType("resource")
        .filter(
          (entry) =>
            entry.startTime >= readyAt &&
            (new URL(entry.name).pathname.startsWith("/objects/") ||
              new URL(entry.name).pathname.endsWith(".pack.gz")),
        ).length,
      errors: [...errors, ...world.errors, ...field.visuals.emitters.errors,...hud.autocastOverlay.errors,...(hud.cooldownOverlay?.errors??[]),...(hud.heroPoints?.errors??[])],
    }),
  });
}

start().catch((error) => {
  progress.textContent = error.message;
  root.dataset.dotaError = "true";
  window.dotaPlatform?.send("error",error.message);
  console.error(error);
});
