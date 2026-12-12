import {keySuffix,mappedAction,skillActions}from "./command-keys.mjs";
import {setupModes}from "../shared/setup-modes.mjs";
import {buybackOffer}from "../shared/buyback.mjs";
import {fortifyOffer}from "../shared/fortify.mjs";
import {TopPanel}from "./top-panel.mjs";
import { heroes } from "../shared/combat-rules.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";
import {spellCommands,spellTarget,abilityRank,abilityAvailable,autocastState}from "../shared/ability-commands.mjs";
import {abilityButtonVisible,bindAbilityButtons}from "./ability-buttons.mjs";
import {attributeAbility,canLearnAttributes}from "../shared/attribute-bonus.mjs";
import {AutocastOverlay}from "./autocast-overlay.mjs";
import {CooldownOverlay}from "./cooldown-overlay.mjs";
import {TimeIndicator}from "./time-indicator.mjs";
import {powerupDefinition} from "../shared/powerups.mjs";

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

  drawFrame() {
    const context = this.context;
    context.clearRect(0, 0, 1600, 1200);
    context.fillStyle = "#000";
    context.fillRect(0, 910, 1600, 290);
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
      button.title = entry.description?entry.name+"\n"+entry.description.replaceAll("|n","\n"):entry.name;
      const active=entry.active??entry.autocast?.enabled;
      if(active!==undefined){button.setAttribute("aria-pressed",String(Boolean(active)));button.dataset.active=String(Boolean(active));}
      if(entry.autocast){button.dataset.autocast=String(entry.autocast.enabled);button.dataset.autocastModel=this.autocastOverlay.model;button.setAttribute("aria-description","右键或长按切换自动施法");}
      if(entry.passive)button.dataset.passive="true";
      if(entry.cooldown){button.dataset.cooldownKind=entry.cooldown.kind;button.dataset.cooldownSlot=String(entry.cooldown.slot);if(entry.cooldown.active)button.style.filter="none";}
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
      if (entry.count) {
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
    this.name.textContent = "Circle of Power";
    this.details.replaceChildren();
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
    const side = match.teamOf(Math.max(0, actor))??0;
    const hero = match.hero(Math.max(0, actor));
    const unit = object?.battleId === undefined ? object?.unit : match.units.get(object.battleId);
    this.portraitFocus.disabled=!unit;this.portraitFocus.onclick=()=>controls.focusSelection?.();
    const own = actor >= 0 && Boolean(hero && unit?.id === hero.id);
    const owned=actor>=0&&unit?.kind==="summoned"&&unit.controllable&&unit.ownerActor===actor;
    const ownedAbilities=owned?match.ownedAbilities(actor,unit.id):[];
    const inventoryOwner=owned?unit:hero;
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
    this.cooldownOverlay.update(match,inventoryOwner,owned?ownedAbilities:null,offers);
    const cooldowns=hero?.cooldowns.map(until=>until>match.frame)??[];
    const commands=own&&info?spellCommands(match,hero):[],presentations=commands.map(({command})=>heroKit(hero.key)?.abilityPresentation?.(match,hero,command)??null),availability=commands.map(({command})=>abilityAvailable(match,hero,command)),autocasts=commands.map(({command})=>autocastState(match,hero,command));
    const derivedStats=unit?match.stats(unit):null;
    const signature = JSON.stringify([
      derivedStats,
      unit?.nativeAbilityLevels,
      unit?.skillState?.nativeAbilityLevels,
      presentations,
      availability,
      autocasts,
      controls.intent()?.type,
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
    if (signature === this.signature) return;
    this.signature = signature;
    const bindings=globalThis.window?.dotaPlatform?.bindings;
    this.details.replaceChildren();
    this.root.dataset.selected = object?.id ?? "circle";
    this.name.textContent =
      object?.displayName ?? object?.name ?? "Circle of Power";
    const lines = (...entries) => {
      for (const value of entries) {
        const line = document.createElement("div");
        line.textContent = value;
        this.details.append(line);
      }
    };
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
          disabled:!offer.available,description:offer.ubertip?.replace(/\|c[0-9a-f]{8}|\|r/gi,""),cooldown:{kind:"circle",slot,active:cooling},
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
      if (!entries.length) lines("请查看其他酒馆的英雄");
    } else if (object?.shop) {
      const items = object.shop.stock;
      for (const [i, id] of items.entries()) {
        const data = match.data.items[id],
          cost = object.shop.offers[i].cost,
          index = match.itemIds.indexOf(id);
        if (data && i < 12)
          add(
            data.name + " · " + cost + " 金",
            data.icon,
            "buy-" + id,
            i % 4,
            Math.floor(i / 4),
            () => controls.send("buy", { arg: index,target:object.shop.orderId }),
            { disabled: !hero || hero.hp === 0 || hero.gold < cost },
          );
      }
    } else if (unit && info) {
      const stats = derivedStats;
      lines(
        "等级 " + unit.level + "  " + info.name,
        "攻击 " + stats.min + "–" + stats.max,
        "护甲 " + Math.round(stats.armor100 / 100),
        "力量 " + stats.STR,
        "敏捷 " + stats.AGI,
        "智力 " + stats.INT,
      );
      if (own && hero.hp === 0)
        lines(
          "复活 " +
            Math.max(0, Math.ceil((hero.respawn - match.frame) / 20)) +
            " 秒",
        );
      if (own && hero.hp > 0) {
        if (menu === "learn") {
          for (const [slot, id] of info.abilities.entries()) {
            const ability = match.data.abilities[id],
              rank = hero.skills[slot];
            const required = ability.minHeroLevel+rank*ability.levelSkip;
            add(
              "学习 " + ability.name + keySuffix(bindings,"skill"+(slot+1),ability.researchHotkey??ability.hotkey),
              ability.researchIcon ?? ability.icon,
              "learn-" + slot,
              ...(ability.researchButton??[slot,0]),
              () => controls.learn(slot),
              {
                disabled:
                  !hero.points ||
                  rank >= ability.levels.length ||
                  hero.level < required,
              },
            );
          }
          const attr = attributeAbility(match,hero);
          if(attr)add(
            "学习 " + attr.name + (attr.hotkey&&!mappedAction(bindings,"Key"+attr.hotkey.toUpperCase())?" ("+attr.hotkey+")":""),
            attr.researchIcon??attr.icon,
            "learn-4",
            ...(attr.researchButton??[0,1]),
            () => controls.learn(4),
            {
              disabled:
                !canLearnAttributes(match,hero),
            },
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
                active:presentation?.active,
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
    } else if (object?.groundItem) {
      const id = object.groundItem.itemId;
      const item = match.data.itemCatalog[id] ?? powerupDefinition(match, id);
      if (item) lines(item.description.replace(/\|n/g,"\n"));
    } else if (unit) {
      const stats = derivedStats;
      lines(
        unit.kind === "structure" && match.protected(unit)
          ? "无敌"
          : unit.team === side
            ? "友军"
            : "敌军",
        "攻击 " + stats.min + "–" + stats.max,
        "护甲 " + Math.round(stats.armor100 / 100),
      );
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
    } else if (!object && !hero)
      lines(
        side === 0 ? "近卫军团" : "天灾军团",
        "力量一馆 · Sven",
        "敏捷一馆 · Sniper",
      );
    const carrying=controls.intent()?.type==="inventory";
    const showInventory=Boolean(inventoryOwner?.inventory&&(object?.shop||own||owned));
    const inventorySignature=showInventory?JSON.stringify([inventoryOwner.id,!!object?.shop,carrying,inventoryOwner.inventory,ownedAbilities.map(value=>value.itemSlot),bindings]):null;
    if(inventorySignature!==this.inventorySignature){
      this.inventorySignature=inventorySignature;
      this.bag.replaceChildren();
      if(showInventory)for (const [slot,entry] of inventoryOwner.inventory.entries()) {
        if(!entry&&!carrying)continue;
        const button=document.createElement("button");
        button.type="button";
        button.dataset.item=String(slot);
        button.style.gridArea=Math.floor(slot/2)+1+" / "+(slot%2+1);
        if(!entry){
          button.setAttribute("aria-label","移到物品栏第 "+(slot+1)+" 格");
          button.onclick=()=>controls.placeInSlot(slot);
          this.bag.append(button);
          continue;
        }
        const item=match.data.itemCatalog[entry.id];
        button.title = object?.shop ? "出售 " + item.name : item.name + keySuffix(bindings,"item"+(slot+1));
        button.setAttribute("aria-label", button.title);
        button.dataset.cooldownKind="item";button.dataset.cooldownSlot=String(slot);
        this.icon(button, item.icon);
        if(entry.charges>0){
          const count=document.createElement("span");count.className="dota-command-count";count.textContent=String(entry.charges);count.style.zIndex="5";button.append(count);
        }
        button.onclick = () => {
          if(controls.intent()?.type==="inventory")controls.placeInSlot(slot);
          else if (object?.shop) controls.send("sell", { arg: slot });
          else if (item.usable||ownedAbilities.some(value=>value.itemSlot===slot)) controls.use(slot);
          else controls.notify(item.name);
        };
        this.bag.append(button);
      }
    }
    if(controls.intent()){
      const cancel=this.selectionCommands.CmdCancel;
      add("取消 (Esc)",cancel.icon,"cancel",...cancel.button,controls.back);
    }
    this.setCommands(entries);
  }

  destroy(){this.topPanel?.destroy();this.abilityInputs.destroy();this.timeIndicator.destroy();this.cooldownOverlay.destroy();this.autocastOverlay.destroy();this.portraitFocus.remove();}
}
