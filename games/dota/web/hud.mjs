import {canLearnSkill,keySuffix,mappedAction,skillActions}from "./command-keys.mjs";
import {setupModes}from "../shared/setup-modes.mjs";
import {buybackOffer}from "../shared/buyback.mjs";
import {fortifyOffer}from "../shared/fortify.mjs";
import {TopPanel}from "./top-panel.mjs";
import {CommandTip}from "./command-tip.mjs";
import { heroes } from "../shared/combat-rules.mjs";
import {canTradeAtShop}from "../shared/items.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";
import {spellCommands,spellTarget,abilityRank,abilityAvailable,autocastState}from "../shared/ability-commands.mjs";
import {abilityButtonVisible,bindAbilityButtons}from "./ability-buttons.mjs";
import {attributeAbility}from "../shared/attribute-bonus.mjs";
import {AutocastOverlay}from "./autocast-overlay.mjs";
import {CooldownOverlay}from "./cooldown-overlay.mjs";
import {TimeIndicator}from "./time-indicator.mjs";
import {UnitPanel}from "./unit-panel.mjs";
import {HeroPoints}from "./hero-points.mjs";

export class DotaHUD {
  constructor(root, assets, selection) {
    this.root = root;
    this.assets = assets;
    this.canvas = root.querySelector(".dota-hud");
    this.canvas.width = 1600;
    this.canvas.height = 1200;
    this.context = this.canvas.getContext("2d");
    this.skin = assets.urls.has("ui\\console\\nightelf\\nightelfuitile01.blp")
      ? "nightelf"
      : "human";
    this.tiles = Array.from({ length: 4 }, (_, index) =>
      assets.image(
        "ui\\console\\" +
          this.skin +
          "\\" +
          this.skin +
          "uitile0" +
          (index + 1) +
          ".blp",
      ),
    );
    this.commands = root.querySelector(".dota-commands");
    this.abilityInputs=bindAbilityButtons(this.commands);
    this.autocastOverlay=new AutocastOverlay(root,this.commands,assets,selection.commandButtonAutocast);
    this.cooldownOverlay=new CooldownOverlay(root,assets,selection.commandButtonCooldown,this.autocastOverlay);
    this.name = root.querySelector(".dota-unit-name");
    this.details = root.querySelector(".dota-unit-details");
    this.tip = root.querySelector(".dota-unit-tip");
    this.selectionCommands=selection.commands;
    const edges = assets.image(selection.tipBorder);
    const size = edges.height;
    const border = document.createElement("canvas");
    border.width = border.height = size * 3;
    const frame = border.getContext("2d");
    for (const [tile, col, row, rotated] of [
      [4, 0, 0],
      [5, 2, 0],
      [6, 0, 2],
      [7, 2, 2],
      [0, 0, 1],
      [1, 2, 1],
      [2, 1, 0, true],
      [3, 1, 2, true],
    ]) {
      frame.save();
      frame.translate((col + 0.5) * size, (row + 0.5) * size);
      if (rotated) frame.rotate(Math.PI / 2);
      frame.drawImage(
        edges,
        tile * size,
        0,
        size,
        size,
        -size / 2,
        -size / 2,
        size,
        size,
      );
      frame.restore();
    }
    this.tip.style.borderImageSource = "url(" + border.toDataURL() + ")";
    this.tip.style.borderImageSlice = String(size);
    this.tip.style.backgroundImage =
      "url(" + assets.image(selection.unitTip).toDataURL() + ")";
    this.bag = root.querySelector(".dota-inventory");
    this.quickHero = root.querySelector(".dota-hero-icon");
    this.portraitFocus=document.createElement("button");this.portraitFocus.type="button";this.portraitFocus.className="dota-portrait-focus";this.portraitFocus.setAttribute("aria-label","居中所选单位");this.portraitFocus.disabled=true;root.append(this.portraitFocus);
    this.drawFrame();
    this.topPanel=new TopPanel(root,assets);
    this.commandTip=new CommandTip(root,assets);
    this.panel=new UnitPanel(root,assets,this.name,this.details,this.quickHero);
    this.timeIndicator=new TimeIndicator(this.context,this.skin,this.cooldownOverlay);
    this.showCircle();
  }

  showTip(object, point) {
    this.tip.hidden = !object;
    if (!object) return;
    this.tip.textContent = object.displayName ?? object.name;
    this.tip.style.left = point[0] + "px";
    this.tip.style.top = point[1] + "px";
  }

  resize(width){
    if(!width||width===this.canvas.width)return;
    const extra=width-1600,side=extra/2;
    this.canvas.width=width;
    this.drawFrame();
    this.timeIndicator.time=undefined;
    if(!extra)return;
    const original=document.createElement("canvas");
    original.width=1600;
    original.height=1200;
    original.getContext("2d").drawImage(this.canvas,0,0);
    const ctx=this.context;
    ctx.clearRect(0,0,width,1200);
    let start=512,offset=side;
    for(const [index,cut]of [997,1170,1344,1518].entries()){
      ctx.drawImage(original,start,0,cut-start,48,start+offset,0,cut-start,48);
      const next=side+Math.round(side*(index+1)/4);
      if(next>offset)ctx.drawImage(original,cut-24,0,48,48,cut+offset,0,next-offset,48);
      start=cut;
      offset=next;
    }
    ctx.drawImage(original,start,0,1600-start,48,start+extra,0,1600-start,48);
    ctx.drawImage(original,0,848,800,352,0,848,800,352);
    ctx.drawImage(original,800,848,800,352,800+extra,848,800,352);
    for(let left=800;left<800+extra;){
      const segment=Math.min(160,(800+extra-left)/2);
      ctx.save();
      ctx.translate(left+800,0);
      ctx.scale(-1,1);
      ctx.drawImage(original,800-segment,848,segment,352,800-segment,848,segment,352);
      ctx.restore();
      ctx.drawImage(original,800-segment,848,segment,352,left+segment,848,segment,352);
      left+=2*segment;
    }
  }

  drawFrame() {
    const context = this.context;
    context.clearRect(0, 0, 1600, 1200);
    context.fillStyle = "#000";
    context.fillRect(0, 948, 1600, 252);
    context.clearRect(415, 967.55, 180, 171.2);
    let x = 0;
    for (const tile of this.tiles) {
      if (x > 0)
        context.drawImage(tile, 0, 0, tile.width, 48, x, 0, tile.width, 48);
      x += tile.width;
    }
    for(const [index,sourceY,targetX,targetY,width,height]of [[0,160,0,848,512,352],[1,212,512,900,512,300],[2,160,1024,848,512,352],[3,160,1536,848,64,352]])context.drawImage(this.tiles[index],0,sourceY,width,height,targetX,targetY,width,height);
    const path = "war3mapmap.blp";
    if (this.assets.urls.has(path)) {
      context.drawImage(this.assets.image(path), 18, 914, 267, 267);
    }
  }

  setCommands(entries) {
    this.abilityInputs.update(entries);
    const commandSignature=JSON.stringify(entries.map(({disabled,execute,toggle,...visual})=>visual));
    if(commandSignature===this.commandSignature&&entries.length===this.commands.children.length){
      for(const [index,entry]of entries.entries()){
        const button=this.commands.children[index];
        button.disabled=Boolean(entry.disabled&&!entry.autocast);
        button.onclick=entry.execute??null;
      }
      this.autocastOverlay.sync();
      this.cooldownOverlay.sync();
      return;
    }
    this.commandSignature=commandSignature;
    this.commands.replaceChildren();
    for (const entry of entries) {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("aria-label", entry.name);
      button.dataset.tooltipTitle = entry.description?entry.name+"\n"+entry.description.replaceAll("|n","\n"):entry.name;
      const active=entry.active??entry.autocast?.enabled;
      if(active!==undefined){button.setAttribute("aria-pressed",String(Boolean(active)));button.dataset.active=String(Boolean(active));}
      if(entry.autocast){button.dataset.autocast=String(entry.autocast.enabled);button.dataset.autocastModel=this.autocastOverlay.model;button.setAttribute("aria-description","右键或长按切换自动施法");}
      if(entry.passive)button.dataset.passive="true";
      if(entry.cooldown){button.dataset.cooldownKind=entry.cooldown.kind;button.dataset.cooldownSlot=String(entry.cooldown.slot);if(entry.cooldown.active)button.style.filter="none";}
      if(entry.level!==undefined)button.dataset.abilityLevel=String(entry.level);
      if (entry.action) button.dataset.command = entry.action;
      const path = entry.icon?.toLowerCase();
      if (path && this.assets.urls.has(path)) {
        const source = this.assets.image(path);
        const image = document.createElement("canvas");
        image.width = source.width;
        image.height = source.height;
        image.getContext("2d").drawImage(source, 0, 0);
        button.append(image);
      } else button.textContent = entry.name;
      button.style.gridArea = entry.row + 1 + " / " + (entry.column + 1);
      button.disabled = Boolean(entry.disabled&&!entry.autocast);
      if(entry.count&&entry.action==="skills"&&this.heroPoints){
        this.heroPoints.appendCommandCount(button,entry.count);
      }else if (entry.count) {
        const count = document.createElement("span");
        count.className = "dota-command-count";
        count.textContent = entry.count;
        count.style.zIndex="5";
        button.append(count);
      }
      if (entry.execute) button.onclick = entry.execute;
      this.commands.append(button);
    }
    this.autocastOverlay.sync();
    this.cooldownOverlay.sync();
  }

  showCircle() {
    this.commandTip.reset();
    this.name.textContent = "Circle of Power";
    this.panel.reset();
    this.setCommands([]);
    this.root.dataset.selected = "circle";
  }

  icon(button, path) {
    const image = this.assets.image(path);
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext("2d").drawImage(image, 0, 0);
    button.replaceChildren(canvas);
  }

  update(match, actor, object, menu, controls) {
    this.timeIndicator.update(match);
    const hero = match.hero(Math.max(0, actor));
    const selected = object?.battleId === undefined ? object?.unit : match.units.get(object.battleId);
    if(selected&&selected.team!==match.teamOf(Math.max(0,actor))&&!match.visibleTo(match.teamOf(Math.max(0,actor)),selected))object=null;
    const unit=object?selected:null;
    this.portraitFocus.disabled=!unit;this.portraitFocus.onclick=()=>controls.focusSelection?.();
    const own = actor >= 0 && Boolean(hero && unit?.id === hero.id);
    const owned=actor>=0&&unit?.kind==="summoned"&&unit.controllable&&unit.ownerActor===actor;
    const ownedAbilities=owned?match.ownedAbilities(actor,unit.id):[];
    const inspectInventory=unit?.kind==="hero"&&!own;
    const inventoryOwner=owned||inspectInventory?unit:hero;
    const readOnly=inspectInventory||actor<0||Boolean(object?.shop&&!canTradeAtShop(hero,object.shop));
    const info = unit?.kind === "hero" ? match.data.heroes[unit.key] : null;
    this.topPanel?.update(match,actor);
    const circle=object?.seller&&actor>=0&&hero?.playerColor===object.seller.seat;
    const offers=circle?[buybackOffer(match,hero),fortifyOffer(match,actor)]:[];
    const draft=match.options?.selection==="sd"&&!hero&&actor>=0&&match.phase==="picking";
    const stockFrame=Math.min(match.frame,controls.confirmedFrame?.()??match.frame);
    const stocking=Boolean(!hero&&object?.isTavern&&match.draft?.opening?.stockAt>stockFrame);
    this.root.querySelector(".dota-health").textContent = unit
      ? Math.ceil(unit.hp / 100) + " / " + Math.ceil(unit.maxHp / 100)
      : "";
    this.root.querySelector(".dota-mana").textContent = unit?.maxMana
      ? Math.floor(unit.mana / 100) + " / " + Math.floor(unit.maxMana / 100)
      : "";
    const picked = hero && match.data.heroes[hero.key];
    if (this.iconKey !== hero?.key) {
      this.quickHero.hidden = !picked;
      if (picked) {
        this.icon(this.quickHero, picked.icon);
        this.heroPoints??=new HeroPoints(this.quickHero,this.autocastOverlay,match.data.levelUp.quick);
        this.quickHero.onclick = controls.focus;
      }
      this.iconKey = hero?.key;
    }
    const result = this.root.querySelector(".dota-result");
    result.hidden = match.phase !== "ended";
    if (!result.hidden) {
      result.querySelector("strong").textContent =
        match.winner === 0 ? "近卫军团获胜" : "天灾军团获胜";
      result.querySelector("button").onclick = () => controls.send("restart");
    }
    this.cooldownOverlay.update(match,inspectInventory&&actor>=0?null:inventoryOwner,owned?ownedAbilities:null,offers);
    const cooldowns=hero?.cooldowns.map(until=>until>match.frame)??[];
    const commands=own&&info?spellCommands(match,hero):[],presentations=commands.map(({command})=>heroKit(hero.key)?.abilityPresentation?.(match,hero,command)??null),availability=commands.map(({command})=>abilityAvailable(match,hero,command)),autocasts=commands.map(({command})=>autocastState(match,hero,command));
    const derivedStats=unit?match.stats(unit):null;
    const showInventory=Boolean(inventoryOwner?.inventory&&(object?.shop||own||owned||inspectInventory));
    const changed=this.panel?.update(match,actor,object,unit,derivedStats,showInventory);
    this.heroPoints?.sync(hero);
    const intent=controls.intent();
    const signature = JSON.stringify([
      derivedStats,
      unit?.nativeAbilityLevels,
      unit?.skillState?.nativeAbilityLevels,
      presentations,
      availability,
      autocasts,
      intent?.type,intent?.arg,intent?.unit,intent?.slot,intent?.itemId,
      object?.id,
      object?.displayName,
      actor,draft,stocking,offers.map(offer=>[offer.available,offer.visible,offer.cooldownUntil,offer.cost,offer.reason]),
      unit?.id,
      own,
      menu,
      match.round,
      match.phase,
      match.players.map((p) => p?.key),
      hero?.level,
      hero?.points,
      hero?.skills,
      hero?.attributeRank,
      hero?.bag,
      inventoryOwner?.inventory,
      Object.values(inventoryOwner?.itemCooldowns??{}).map(until=>until>(match.frame-match.started)*50),
      hero?.charges,
      cooldowns,
      hero?.warcryUntil > match.frame,
      hero?.strengthUntil > match.frame,
      hero?.hp === 0,
      hero?.hp === 0 ? Math.ceil((hero.respawn - match.frame) / 20) : 0,
      object?.shop&&hero?object.shop.offers.map(offer=>hero.gold>=offer.cost):null,
      match.protected(unit ?? {}),
      owned,
      ownedAbilities,
      ownedAbilities.map(value=>value.until>match.frame),
      unit?.hp===0,
    ]);
    if (signature === this.signature) {
      if(changed)this.commandTip?.refresh();
      return;
    }
    this.signature = signature;
    const bindings=globalThis.window?.dotaPlatform?.bindings;
    this.root.dataset.selected = object?.id ?? "circle";
    const entries = [];
    const add = (name, icon, action, column, row, execute, options = {}) =>
      entries.push({ name, icon, action, column, row, execute, ...options });
    const btn = (name) =>
      "replaceabletextures\\commandbuttons\\btn" + name + ".blp";
    if(draft){
      for(const [column,index]of setupModes.choices(match,actor).entries()){
        const key=heroes[index],definition=match.data.heroes[key];
        add(definition.properName??definition.name,definition.icon,"pick-"+key,column,0,()=>controls.send("pick",{arg:index}));
      }
    }else if(circle){
      for(const [slot,offer]of offers.entries()){
        if(!offer.visible)continue;
        const command=slot===0?"buyback":"fortify",cooling=offer.remainingFrames>0;
        const title=offer.name+" ("+offer.hotkey+")"+(offer.cost&&!cooling?" · "+offer.cost+" 金":"");
        add(title,offer.available||cooling?offer.icon:offer.disabledIcon,command,...offer.button,()=>controls.send(command),{
          gold:cooling?null:offer.cost,disabled:!offer.available,description:offer.ubertip?.replace(/\|c[0-9a-f]{8}|\|r/gi,""),cooldown:{kind:"circle",slot,active:cooling},
        });
      }
    }else if (object?.isTavern && !hero) {
      for (const [index, key] of heroes.entries()) {
        const d = match.data.heroes[key];
        if (
          d?.tavern === object.type &&
          (match.options?setupModes.offered(match,actor,index):!match.players.some((p) => p?.key === key))
        )
          add(d.properName,d.icon,"pick-"+key,...d.button,()=>controls.send("pick",{arg:index}),{
            disabled:stocking,
            cooldown:match.draft?.opening?{kind:"stock",slot:d.button[0]+4*d.button[1],active:stocking}:undefined,
          });
      }
    } else if (object?.shop) {
      for (const {itemId,icon,button,cost} of object.shop.offers) {
        const data=match.data.items[itemId],index=match.itemIds.indexOf(itemId);
        add(data.name+" · "+cost+" 金",icon,"buy-"+itemId,...button,
          () => controls.send("buy",{arg:index,target:object.shop.orderId}),
          {disabled:readOnly||!hero||hero.hp===0||hero.gold<cost});
      }
      for (const {proxyId,icon,button} of object.shop.proxyOnlyOffers) {
        const profile=match.data.commandTips.shops[proxyId];
        add(profile.tip,icon,"recipe-"+proxyId,...button,null,
          {disabled:true,tip:{heading:profile.tip,body:profile.ubertip}});
      }
    } else if (unit && info) {
      if (own && hero.hp > 0) {
        if (menu === "learn") {
          for (const [slot, id] of info.abilities.entries()) {
            const ability = match.data.abilities[id];
            add(
              "学习 " + ability.name + keySuffix(bindings,"skill"+(slot+1),ability.researchHotkey??ability.hotkey),
              ability.researchIcon ?? ability.icon,
              "learn-" + slot,
              ...(ability.researchButton??[slot,0]),
              () => controls.learn(slot),
              {disabled:!canLearnSkill(match,hero,slot)},
            );
          }
          const attr = attributeAbility(match,hero);
          if(attr)add(
            "学习 " + attr.name + (attr.hotkey&&!mappedAction(bindings,"Key"+attr.hotkey.toUpperCase())?" ("+attr.hotkey+")":""),
            attr.researchIcon??attr.icon,
            "learn-4",
            ...(attr.researchButton??[0,1]),
            () => controls.learn(4),
            {disabled:!canLearnSkill(match,hero,4)},
          );
          add("返回", btn("cancel"), "back", 3, 2, controls.back);
        } else {
          const cmd=(raw,name,action,execute,options={})=>{
            const d=this.selectionCommands[raw];
            add(name,d.icon,action,...d.button,execute,options);
          };
          cmd("CmdMove","移动 (M)","move",()=>controls.target("move"));
          cmd("CmdStop","停止 (S)","stop",()=>controls.send("stop"));
          cmd("CmdHoldPos","原地不动 (H)","hold",()=>controls.send("hold"));
          cmd("CmdAttack","攻击 (A)","attack",()=>controls.target("attack"));
          cmd("CmdPatrol","巡逻 (P)","patrol",()=>controls.target("patrol"));
          cmd("CmdSelectSkill","英雄技能 (O)","skills",controls.openSkills,{count:hero.points>0?hero.points:null});
          const attr=attributeAbility(match,hero);
          if(attr&&hero.attributeRank>0&&!attr.hiddenByRank?.[hero.attributeRank-1]&&abilityButtonVisible(attr))add(attr.name,attr.icon,"attribute-bonus",...attr.button,null,{disabled:true,passive:true,description:attr.description});
          const slots=skillActions(match,hero,commands);
          for (const [index,descriptor] of commands.entries()) {
            const {command,abilityId,cooldownSlot}=descriptor,original=match.data.abilities[abilityId];
            if (!abilityRank(match,hero,command)||!availability[index]) continue;
            const presentation=presentations[index],a={...original,button:presentation?.button??original.button,icon:presentation?.icon??original.icon,name:presentation?.name??original.name},
              passive = a.kind==="passive"||spellTarget(match,hero,command)==="passive";
            if(!abilityButtonVisible(a))continue;
            add(
              a.name + (passive?"":keySuffix(bindings,"skill"+(slots.indexOf(command)+1),a.hotkey)),
              a.icon,
              "cast-" + command,
              ...a.button,
              () => controls.cast(command),
              {
                displayName:presentation?.name,active:presentation?.active,
                level:unit.skillState?.nativeAbilityLevels?.[abilityId]??unit.nativeAbilityLevels?.[abilityId]??abilityRank(match,hero,command),
                autocast:autocasts[index],
                toggle:autocasts[index]?()=>controls.autocast(command):null,
                passive,
                description:presentation?.description,
                disabled: passive || cooldowns[cooldownSlot],
                cooldown:{kind:"ability",slot:command,active:cooldowns[cooldownSlot]},
                count:(unit.key === "sniper" && command === 0
                    ? String(hero.charges)
                    : ""),
              },
            );
          }
        }
      }
    } else if (unit) {
      const stats = derivedStats;
      if(owned&&unit.hp>0){
        const command=(raw,name,action,execute)=>{const definition=this.selectionCommands[raw];add(name,definition.icon,action,...definition.button,execute);};
        if(stats.speed>0)command("CmdMove","移动 (M)","move",()=>controls.target("move"));
        command("CmdStop","停止 (S)","stop",()=>controls.send("stop"));
        command("CmdHoldPos","原地不动 (H)","hold",()=>controls.send("hold"));
        if(stats.max>0)command("CmdAttack","攻击 (A)","attack",()=>controls.target("attack"));
        const occupied=new Set(entries.map(entry=>entry.row*4+entry.column));
        for(const descriptor of ownedAbilities){
          if(!descriptor.abilityId)continue;
          const ability=match.data.abilities[descriptor.abilityId],button=descriptor.button??ability?.button;
          if(!abilityButtonVisible({button}))continue;
          const preferred=button[1]*4+button[0],position=[preferred,8,9,10,11,4,5,6,7,0,1,2,3].find(id=>!occupied.has(id));
          if(position===undefined)continue;
          occupied.add(position);
          const invoke=()=>controls.castOwned(descriptor.command),active=descriptor.until>match.frame,toggle=typeof descriptor.autocast==="boolean";
          add(ability.name+(ability.hotkey?" ("+ability.hotkey+")":""),ability.icon,"unit-cast-"+descriptor.command,position%4,Math.floor(position/4),invoke,{
            disabled:active,autocast:toggle?{enabled:descriptor.autocast}:null,toggle:toggle?invoke:null,
            cooldown:{kind:"owned",slot:descriptor.command,active},
          });
        }
      }
    }
    const carrying=intent?.type==="inventory";
    const cancel=intent&&!carrying?{name:"取消 (Esc)",icon:this.selectionCommands.CmdCancel.icon,action:"cancel",execute:controls.back}:null;
    let cancelSlot;
    if(cancel){
      if(intent.type==="item"&&own)cancelSlot=intent.arg;
      else if(intent.type==="owned"&&intent.itemId&&intent.unit===unit?.id)
        cancelSlot=ownedAbilities.find(value=>value.command===intent.arg&&value.itemId===intent.itemId)?.itemSlot;
      else{
        const action=["cast","groundCast","mixedCast"].includes(intent.type)?"cast-"+intent.arg
          :intent.type==="owned"&&intent.unit===unit?.id?"unit-cast-"+intent.arg:intent.type;
        const index=entries.findIndex(entry=>entry.action===action);
        if(index>=0){
          const {column,row}=entries[index];
          entries[index]={...cancel,column,row};
        }
      }
    }
    const inventoryMode=showInventory?JSON.stringify([match.round,inventoryOwner.id,!!object?.shop,readOnly,actor<0,carrying]):null;
    if(inventoryMode!==this.inventoryMode){
      this.inventoryMode=inventoryMode;
      this.bag.replaceChildren();
      this.slots=[];
    }
    if(showInventory){
      let position=0;
      for(const [slot,entry]of inventoryOwner.inventory.entries()){
        const previous=this.slots[slot];
        if(!entry&&(!carrying||readOnly)){
          previous?.button.remove();
          this.slots[slot]=null;
          continue;
        }
        const cancelling=slot===cancelSlot&&entry?.id===intent.itemId;
        const same=previous&&previous.id===entry?.id&&previous.originalId===entry?.originalId&&previous.cancelling===cancelling;
        const button=same?previous.button:document.createElement("button");
        if(!same){
          previous?.button.remove();
          button.type="button";
          button.dataset.item=String(slot);
          button.style.gridArea=Math.floor(slot/2)+1+" / "+(slot%2+1);
          button.disabled=readOnly;
          this.slots[slot]={id:entry?.id,originalId:entry?.originalId,button,cancelling};
          const next=this.bag.children[position];
          if(next)this.bag.insertBefore(button,next);
          else this.bag.append(button);
        }
        position++;
        if(cancelling){
          if(!same){
            button.dataset.command=cancel.action;
            button.dataset.tooltipTitle=cancel.name;
            button.setAttribute("aria-label",cancel.name);
            this.icon(button,cancel.icon);
          }
          button.onclick=cancel.execute;
          continue;
        }
        if(!entry){
          button.setAttribute("aria-label","移到物品栏第 "+(slot+1)+" 格");
          button.onclick=()=>controls.placeInSlot(slot);
          continue;
        }
        const item=match.data.itemCatalog[entry.id];
        const title=readOnly?item.name:object?.shop?"出售 "+item.name:item.name+keySuffix(bindings,"item"+(slot+1));
        if(button.dataset.tooltipTitle!==title){
          button.dataset.tooltipTitle=title;
          button.setAttribute("aria-label",title);
        }
        if(!same){
          if(!readOnly||actor<0){
            button.dataset.cooldownKind="item";
            button.dataset.cooldownSlot=String(slot);
          }
          this.icon(button,item.icon);
        }
        const record=this.slots[slot];
        if(entry.charges>0){
          if(!record.count){
            record.count=document.createElement("span");
            record.count.className="dota-command-count";
            record.count.style.zIndex="5";
            button.append(record.count);
          }
          if(record.count.textContent!==String(entry.charges))record.count.textContent=String(entry.charges);
        }else if(record.count){
          record.count.remove();
          record.count=null;
        }
        if(!readOnly)button.onclick=()=>{
          if(controls.intent()?.type==="inventory")controls.placeInSlot(slot);
          else if(object?.shop)controls.send("sell",{arg:slot});
          else if(item.usable||ownedAbilities.some(value=>value.itemSlot===slot))controls.use(slot);
          else controls.notify(item.name);
        };
      }
    }
    this.setCommands(entries);
    this.commandTip?.update(match,{actor,unit:object?.shop?inventoryOwner:unit,object,bindings,readOnly,intent},cancelSlot===undefined?entries:[...entries,cancel]);
  }

  destroy(){this.panel?.destroy();this.commandTip?.destroy();this.topPanel?.destroy();this.abilityInputs.destroy();this.timeIndicator.destroy();this.heroPoints?.destroy();this.cooldownOverlay.destroy();this.autocastOverlay.destroy();this.portraitFocus.remove();}
}
