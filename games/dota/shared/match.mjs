import {buyback,buybackDeathDelayMs,buybackDeathLoss,creditBuybackGold,updateBuybacks}from "./buyback.mjs";
import {fortify,fortifyDeath,updateFortify}from "./fortify.mjs";
import {setupModes}from "./setup-modes.mjs";
import {activeBattle,afterPick,openingTick,originalSeat,waveFrame}from "./opening.mjs";
import {ItemRules}from "./items.mjs";
import {itemEvent,itemVisuals,itemStats,itemDamage,itemDeathTerms,updateItemStates,attackLifesteal}from "./item-events.mjs";
import {NeutralCamps}from "./neutral-camps.mjs";
import {allowNeutralStep,neutralAcquisition,placeCampUnit,provokeNeutral,updateNeutralGuard}from "./neutral-guard.mjs";
import {allowRoshanStep,attackRoshan,provokeRoshan,roshanAcquisition,roshanReturn,updateRoshanGuard}from "./roshan-leash.mjs";
import {roshanCombat}from "./roshan-combat.mjs";
import {aegisExpiry}from "./aegis-expiry.mjs";
import {DotaVision}from "./vision.mjs";
import {highGroundMissChance}from "./attack-rules.mjs";
import {captureAttackProjectile}from "./attack-projectiles.mjs";
import {stepAttackAbility,beginAttackAbility,releaseAttackAbility}from "./attack-abilities.mjs";
import {heroKit,broadcastHeroKits}from "./hero-kits/registry.mjs";
import {updateWarcry}from "./hero-kits/sven-combat.mjs";
import {slowModifiers,slowedSpeed,skillArmor,skillAttackBonus,skillAttackRange,speedModifiers}from "./skill-modifiers.mjs";
import {canLearnAttributes}from "./attribute-bonus.mjs";
import {isInvisible,detectedTo,directSightTo,sharesVision}from "./detection.mjs";
import {isMagicImmune,nativeTargetClassAllowed,spellDamageTakenBasisPoints,isLocustUnit}from "./spell-protection.mjs";
import {tauntTarget,forceAttack,isSleeping,wakeUp,executeUnit}from "./control-effects.mjs";
import {transport,reveal,disjoint,forcePosition}from "./unit-position.mjs";
import {retainScriptUnit,releaseScriptUnit,updateScriptUnitReferences,restoreScriptUnitReferences}from "./script-unit-references.mjs";
import {Destructibles}from "./destructibles.mjs";
import {evasionBasisPoints,rollEvasion,syncNativeEvasion,updateNativeEvasion}from "./evasion.mjs";
import {isRooted,isAttackDisabled,isPaused,isHexed,hexForm}from "./status.mjs";
import {isSilenced,updateSilences}from "./silence.mjs";
import {updateDisarms}from "./disarm.mjs";
import {nativeIntelligence,setNativeIntelligence,changeNativeIntelligence}from "./native-attributes.mjs";
import {createNativeAudioState}from "./native-audio.mjs";
import {solarTimeAt,isSolarNight,restoreSolarClock,solarSightChanged}from "./solar-clock.mjs";
import {etherealAttackBlocked,etherealDamage,fixedHitDamage}from "./ethereal.mjs";
import {castNativeChain}from "./native-chain.mjs";
import {attackPriority,laneAcquireRange,notifyCreepAggroOrder,notifyCreepAggroAttack,reconsiderChase,updateCreepAggro}from "./creep-aggro.mjs";
import {dispatchOrder,advanceOrderQueue,clearQueuedOrders,validQueueFlag}from "./order-queue.mjs";
import {captureUnitDeathAppearance,markUnitDeath,updateUnitDeathVisuals,removeDeadUnits}from "./unit-deaths.mjs";
import {nativeDamageContext,weaponDamageOptions}from "./native-damage.mjs";
import {alliedAttackAllowed}from "./allied-targeting.mjs";
import {grantNearby,settleHeroBounty,settleFirstBlood,updateKillAnnouncements}from "./hero-bounty.mjs";
import {distantExperience,nearbyAward,scriptExperience,shareDeathExperience}from "./experience.mjs";
import {newBountyState}from "./bounty-dice.mjs";
import {payPlayer,payTeam,payStructureAward,nativeBounty,settleBounty,settleUnitBounty}from "./faction-rewards.mjs";
import {denyFeedback,denyExperience,showCriticalStrike}from "./combat-feedback.mjs";
import {rollBlind,updateBlinds}from "./blind.mjs";
import {beginSpellCast,endSpellCast,beginChannel,endChannel,updateChannels}from "./channeling.mjs";
import {spawnSummoned,commandOwnedUnit,controlledUnit,ownedUnitCommands,weaponSplash}from "./summoned-units.mjs";
import {updateUnitEntry,updateGlobalEntries}from "./unit-entry.mjs";
import {UnitBodies}from "./unit-bodies.mjs";
import {weaponTargetAllowed,bounceWeaponAttack}from "./weapon-attacks.mjs";
import {abilityCommand,abilityRank,abilityAvailable,autocastState,spellSource,spellCommands,spellTarget}from "./ability-commands.mjs";
import {canIssueAbilityOrder,issueAbilityOrder}from "./ability-orders.mjs";
import {inventoryOrder,updateItemEffects,stepInventoryOrder,recordPlayerDamage}from "./item-effects.mjs";
import {runeItems}from "./rune-items.mjs";
import {powerupDefinition,castNativeRoar,removeNativeRoar,updatePowerups}from "./powerups.mjs";
import { advanceRoute, distance, fixed, navigationFor } from "./navigation.mjs";
import {
  armorDamage,
  baseUnit,
  heroes,
  heroStats,
  lanes,
  shopInReach,
  spawn,
  teams,
  ticks,
  worldPoint,
  damageFactors,
  normalizedAttackType,
} from "./combat-rules.mjs";
import { castSpell, spellImpact, updateSpells } from "./spells.mjs";
import { computerOrder } from "./opponent.mjs";
import {inventoryOperationTypes,ownedAbilityTypes}from "./movement.mjs";
import {beginInventoryOrder,stepInventoryTransfer,validInventoryOrder,inventoryCatalog,canCollectItem,dropRapiers}from "./inventory-orders.mjs";
import {summonItems}from "./summon-items.mjs";
import * as bearInventory from "./bear-inventory.mjs";

export const ruleVersion = "6.83d-match-65";
const commands = new Set([
  ...ownedUnitCommands,
  ...inventoryOperationTypes,
  "buyback",
  "fortify",
  "pick",
  "move",
  "stop",
  "hold",
  "attack",
  "attackMove",
  "patrol",
  "learn",
  "cast",
  "groundCast",
  "autocastOn",
  "autocastOff",
  "abilityOrder",
  "buy",
  "use",
  "sell",
  "pickup",
  "useTarget",
  "usePoint",
  "restart",
]);
const pointOrders = new Set(["move", "attackMove", "patrol", "groundCast","usePoint","unitMove"]);
const autocastOrders=new Set(["autocastOn","autocastOff"]);
const teamIndex = (name) => teams.indexOf(name);
const bounded = (v, min, max) =>
  Number.isSafeInteger(v) && v >= min && v <= max;

function playerLayout(values){
  if(!Array.isArray(values)||values.length<2||values.length>10||values.some(value=>!bounded(value,0,1))||![0,1].every(team=>{const count=values.filter(value=>value===team).length;return count>=1&&count<=5;}))throw Error("DotA seat layout requires two factions and at most five seats in each team");
  return [...values];
}

function checksumAsciiLiteral(text) {
  const low = new Uint32Array(256);
  for (let i = 0; i < low.length; i++) low[i] = i;
  let factor = 1;
  for (let i = -1; i < text.length; i++) {
    const code = i < 0 ? text.length : text.charCodeAt(i);
    factor = Math.imul(factor, 16777619);
    for (let j = 0; j < low.length; j++)
      low[j] = Math.imul(low[j] ^ code, 16777619);
  }
  return hash => (Math.imul(hash & -256, factor) + low[hash & 255]) | 0;
}

const checksumUndefined = checksumAsciiLiteral("undefined");
const checksumNull = checksumAsciiLiteral("null");

function withinReach(unit,target,radius,precise){
  return precise?(target.x-unit.x)**2+(target.y-unit.y)**2<=(radius*fixed)**2:distance(unit,target)<=radius;
}

export class DotaMatch {
  static open(grid,data,mode="solo",options={}) {
    return new DotaMatch(grid,data,mode,options,true);
  }

  constructor(grid, data, mode = "solo",options={},timed=false) {
    this.grid = grid;
    this.data = {...data,itemCatalog:inventoryCatalog(data),items:Object.fromEntries(Object.entries(data.itemCatalog).map(([k,v])=>[k,{...v,cost:v.nativeCost}])),shops:data.shopCatalog.map(s=>({...s,stock:s.offers.map(o=>o.itemId)}))};
    this.mode = mode;
    this.playerTeams=playerLayout(Object.hasOwn(options,"playerTeams")?options.playerTeams:[0,1]);
    this.options=setupModes.normalize(options);
    this.roomSeed=bounded(options.roomSeed,0,0xffffffff)?options.roomSeed:683;
    this.baseBuildings = [
      ...data.structures,
      ...data.fountains.map((f) => ({ ...f, role: "fountain" })),
    ];
    this.buildings=setupModes.buildings(this,this.baseBuildings);
    this.nav = navigationFor(grid);
    this.unitBodies=new UnitBodies(this);
    this.vision=new DotaVision(data.vision);
    this.destructibles=new Destructibles(this);
    this.itemIds = Object.keys(this.data.items).sort();
    this.shops = this.data.shops.map((shop,index) => ({
      orderId:20000+index,
      ...shop,
      ...worldPoint(...shop.xy),
    }));
    this.reset(0,timed);
  }

  reset(frame=0,timed=Boolean(this.draft?.opening)) {
    this.draft={};
    this.globalEntryRegistered=false;
    this.unitBodies.invalidate();
    this.vision.reset();
    this.destroyedTrees=[];this.destructibles.restore(this.destroyedTrees);
    this.frame = frame;
    this.started = frame;
    this.phase = "picking";
    this.winner = -1;
    this.round = (this.round ?? 0) + 1;
    this.sequences = this.playerTeams.map(()=>0);
    this.pending = [];
    this.itemRules=new ItemRules(this.data);
    this.neutrals=new NeutralCamps(this.data,{random:(a,b)=>this.random(a,b),bounty:definition=>nativeBounty(this,definition)});
    this.drops=[];this.reveals=[];this.corpses=[];
    this.scriptUnitReferences=[];
    this.solarClock=null;
    this.nativeAudio=createNativeAudioState();
    this.seed = (this.roomSeed+this.round)>>>0;
    this.bountyState=newBountyState(this.seed,this.data.bountyTable);
    this.factionGold=[0,0];
    this.factionKills=[0,0];
    this.firstBloodClaimed=false;
    this.killAnnouncements={teamKills:[0,0],pending:[]};
    this.recentHeroDamage=[];
    this.units = new Map();
    this.structures = [];
    this.players = this.playerTeams.map(()=>null);
    this.wave = 0;
    this.nextId = 1000;
    this.effects = [];
    this.zones = [];
    this.events = [];
    this.eventId = 0;
    for (const [i, def] of this.buildings.entries()) {
      const unit = baseUnit(
        100 + i,
        "structure",
        teamIndex(def.team),
        def.id,
        def.xy,
        def.hp,
        def,
      );
      Object.assign(unit, {
        defIndex: i,
        role: def.role.endsWith("Barracks") ? "barracks" : def.role,
        barracksKind:
          def.role === "meleeBarracks"
            ? "melee"
            : def.role === "rangedBarracks"
              ? "ranged"
              : null,
        lane: def.lane,
        tier: def.tier ?? 0,
        radius: def.role === "ancient" ? 136 : 96,
      });
      if(def.moonWell){unit.maxMana=def.moonWell.limit*100;unit.mana=0;}
      unit.invulnerable = true;
      this.structures.push(unit);
      this.units.set(unit.id, unit);
    }
    this.globalEntryRegistered=true;
    setupModes.apply(this,this.options,timed);
    if(timed){
      this.neutralEvents(this.neutrals.advance(0,[...this.units.values()]));
      this.vision.update(this,true);
    }
  }

  hero(actor) {
    return this.players[actor];
  }

  teamOf(actor){return this.playerTeams[actor];}

  creditPlayerGold(actor,amount){payPlayer(this,actor,amount);}

  emit(kind, fields = {}) {
    this.events.push({ n: ++this.eventId, frame: this.frame, kind, ...fields });
    if (this.events.length > 96) this.events.shift();
  }

  random(a, b) {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return a + (this.seed % (Math.max(0, b - a) + 1));
  }

  apply(op) {
    if (
      !commands.has(op.type) ||
      !validQueueFlag(op) ||
      !bounded(op.actor, 0, this.playerTeams.length-1) ||
      op.sequence !== this.sequences[op.actor] + 1 ||
      !bounded(op.frame, this.frame + 1, this.frame + 120)
    )
      return false;
    if(inventoryOperationTypes.has(op.type)&&!validInventoryOrder(this,op))return false;
    if((ownedAbilityTypes.has(op.type)||op.type==="unitPickup")&&!this.validOwnedOrder(op))return false;
    if(ownedUnitCommands.has(op.type)&&(!bounded(op.unit,1,0xffffffff)||!controlledUnit(this,op.actor,op.unit)))return false;
    if (
      pointOrders.has(op.type) &&
      (!bounded(op.x, -8192, 8191) || !bounded(op.y, -8192, 8191))
    )
      return false;
    if((op.type==="buyback"||op.type==="fortify")&&(op.arg??0)!==0)return false;
    if (op.type === "pick" && !setupModes.allowPick(this,op.actor,op.arg??0,Math.max(this.frame,op.frame-2)))
      return false;
    if(op.type==="learn"&&!bounded(op.arg,0,4))return false;
    if(["cast","groundCast"].includes(op.type)){const descriptor=abilityCommand(this,this.hero(op.actor),op.arg);if(!bounded(op.arg,0,65535)||!descriptor||descriptor.immediateOrder)return false;}
    if(autocastOrders.has(op.type)&&(!bounded(op.arg,0,65535)||!this.canAutocast(this.hero(op.actor),op.arg)))return false;
    if(op.type==="abilityOrder"&&(!bounded(op.arg,0,65535)||!(op.queue===true?abilityCommand(this,this.hero(op.actor),op.arg)?.immediateOrder:canIssueAbilityOrder(this,this.hero(op.actor),op.arg))))return false;
    if (op.type === "buy" && !bounded(op.arg, 0, this.itemIds.length - 1))
      return false;
    if (["sell", "use", "useTarget","usePoint"].includes(op.type) && !bounded(op.arg, 0, 5))
      return false;
    if (
      ["attack", "cast","pickup","useTarget","unitAttack"].includes(op.type) &&
      !bounded(op.target ?? 0, 0, 0xffffffff)
    )
      return false;
    this.sequences[op.actor] = op.sequence;
    this.pending.push({ ...op });
    this.pending.sort(
      (a, b) =>
        a.frame - b.frame || a.actor - b.actor || a.sequence - b.sequence,
    );
    return true;
  }

  kit(key){return heroKit(key);}

  itemOrderBusy(owner,unit){return summonItems.ownedOrderBusy(this,owner,unit);}

  itemEvent(name,...args){
    if(name==="onSpellBlock")roshanCombat.onSpellBlock(this,...args);
    itemEvent(this,name,...args);
  }

  itemVisuals(){return [...itemVisuals(this),...roshanCombat.visuals(this)];}

  castSpell(source,order){return castSpell(this,source,order);}

  rank(unit, slot, capturedRank) {
    const command=abilityCommand(this,unit,slot);if(!command)return {};
    const id=command.abilityId,level=abilityRank(this,unit,slot,capturedRank),base=this.data.abilities[id].levels[level - 1]??{};
    return heroKit(unit.key)?.modifyRank?.(this,unit,slot,base)??base;
  }

  blueprint(unit) {
    if(unit.kind==="proxy"||unit.kind==="summoned"&&unit.definition)return unit.definition;
    if (unit.kind === "structure") return this.buildings[unit.defIndex];
    if (unit.kind === "hero") {
      const base=this.data.heroes[unit.key];
      return heroKit(unit.key)?.unitDefinition?.(this,unit,base)??base;
    }
    if (unit.kind === "neutral" || unit.kind==="roshan")return this.neutrals.statDefinition(unit.key);
    if (unit.kind==="summoned")return this.data.summonedUnits[unit.key];
    return (
      unit.super ? this.data.rules.creepGrowth.superUnits : this.data.creeps
    )[teams[unit.team]][unit.role];
  }

  stats(unit) {
    if (unit.kind === "hero") return this.unitStats(unit,heroStats(this,unit));
    const d = unit.kind==="roshan"?roshanCombat.statsDefinition(this,unit):this.blueprint(unit);
    const skillDamage=skillAttackBonus(unit,this.frame),growth=unit.growthDamage??0,bonus=Math.floor(skillDamage/100);
    const attack=skillAttackRange(unit,this.frame,(d.attackMin??0)+growth,(d.attackMax??0)+growth);
    const laneSpeed=unit.skillState?.laneSpeed;
    const initialSpeed=laneSpeed?.until>this.frame?laneSpeed.moveBasisPoints:0;
    const modifiers=slowModifiers(unit,this.frame),positive=speedModifiers(unit,this.frame),attackSpeed=Math.max(2000,10000+positive.attack-modifiers.attack);
    return this.unitStats(unit,{
      speed: d.moveSpeed?slowedSpeed(Math.round(d.moveSpeed*(10000+initialSpeed+positive.move+(unit.warcryUntil>this.frame?this.data.abilities.A2IS.levels[0].moveSpeedBasisPoints:0))/10000),modifiers):0,
      range: d.range ?? 0,
      min: attack.min+bonus,
      max: attack.max+bonus,
      damageRemainderHundredths:skillDamage-Math.floor(skillDamage/100)*100,
      interval: ticks(Math.round((d.attackTimeMs??1000)*10000/attackSpeed)),
      windup: Math.max(1,ticks(Math.round((d.attackPointMs??300)*10000/attackSpeed))),
      armor100:(d.armorHundredths??(d.armor??0)*100)+(unit.warcryUntil>this.frame?unit.warcryArmor*100:0)+skillArmor(unit,this.frame),
      projectile: d.attackProjectileSpeed ?? 0,
      hpRegen:d.hpRegenHundredths??0,
      manaRegen:d.manaRegenHundredths??0,
    });
  }

  unitStats(unit,stats){for(const owner of this.players)if(owner)stats=heroKit(owner.key)?.modifyUnitStats?.(this,owner,unit,stats)??stats;stats=itemStats(this,unit,stats);const form=hexForm(this,unit);return form?{...stats,speed:form.moveSpeed}:stats;}

  beginSpellCast(unit,context){return beginSpellCast(this,unit,context);}
  endSpellCast(unit,reason="completed"){return endSpellCast(this,unit,reason);}
  beginChannel(unit,options){return beginChannel(this,unit,options);}
  endChannel(unit,reason="order"){return endChannel(this,unit,reason);}

  updateVitals(unit, increase = true) {
    const stats = this.stats(unit);
    unit.hp = Math.min(
      stats.hp,
      unit.hp + (increase ? stats.hp - unit.maxHp : 0),
    );
    unit.mana = Math.min(
      stats.mana,
      unit.mana + (increase ? stats.mana - unit.maxMana : 0),
    );
    unit.maxHp = stats.hp;
    unit.maxMana = stats.mana;
  }

  getHeroInt(unit,includeBonuses=false){return nativeIntelligence(this,unit,includeBonuses);}
  setHeroInt(unit,value,permanent=true){return setNativeIntelligence(this,unit,value,permanent);}
  changeNativeIntelligence(unit,delta){return changeNativeIntelligence(this,unit,delta);}

  pick(actor, index, automatic=false) {
    if (
      !bounded(actor,0,this.playerTeams.length-1)||
      this.phase !== "picking" ||
      this.hero(actor) ||
      !this.data.heroes[heroes[index]] ||
      !heroKit(heroes[index]) ||
      (automatic?this.options.selection!=="ar"||this.draft.slots[actor][0]!==index:!setupModes.allowPick(this,actor,index))
    )
      return false;
    const key = heroes[index];
    const cooldownSlots=Math.max(4,...spellCommands(this,{key}).map(command=>command.cooldownSlot+1));
    const unit = baseUnit(actor + 1, "hero", this.teamOf(actor), key, spawn[this.teamOf(actor)], 0);
    Object.assign(unit, {
      actor,
      playerColor:originalSeat(this,actor),
      properName:this.data.heroes[key].properNames?.length?this.data.heroes[key].properNames[this.random(0,this.data.heroes[key].properNames.length-1)]:this.data.heroes[key].properName,
      gold: setupModes.startingGold(this,actor),
      xp: 0,
      level: 1,
      points: 1,
      attributeRank: 0,
      skills: [0, 0, 0, 0],
      cooldowns: Array(cooldownSlots).fill(0),
      bag: [],
      inventory:Array(6).fill(null),itemCooldowns:{},
      charges: 3,
      chargeAt: 0,
      deaths: 0,
      assists:0,
      kills: 0,
      lastHits: 0,
      denies: 0,
      respawn: 0,
      nextThink: 0,
      idleAggro: true,
      skillState: {},
    });
    this.players[actor] = unit;
    this.units.set(unit.id, unit);
    this.updateVitals(unit);
    this.unitBodies.placeAtFountain(unit);
    this.emit("pick", { source: unit.id });
    const reliable=this.draft.opening?.reliableGold;
    if(reliable?.[actor]){
      creditBuybackGold(this,unit,reliable[actor]);
      reliable[actor]=0;
    }
    afterPick(this,actor);
    if (this.mode === "solo" && this.options.selection!=="ar" && !this.hero(1) && actor === 0)
      this.pick(1,setupModes.choices(this,1)[0]);
    if (this.phase === "picking" && this.players.every(Boolean)) {
      this.phase = "playing";
      if(!this.draft.opening){
        this.started = this.frame;
        this.spawnWave();
      }
      this.vision.update(this,true);
    }
    return true;
  }

  command(op) {
    return dispatchOrder(this,op,operation=>this.executeCommand(operation));
  }

  ownedAbilities(actor,id) {
    const unit=controlledUnit(this,actor,id),hero=this.hero(actor);
    if(!unit)return [];
    const kit=heroKit(hero.key);
    const summons=summonItems.ownedAbilities(this,hero,unit);
    if(summons.length)return summons;
    const orders=kit?.ownedAbilities?.(this,hero,unit)??[kit?.ownedAbility?.(this,hero,unit)].filter(Boolean);
    return bearInventory.isSpiritBear(unit)?[...orders,...bearInventory.bearItemCommands(this,unit)]:orders;
  }

  ownedAbility(actor,id) {
    const unit=controlledUnit(this,actor,id),hero=this.hero(actor);
    if(!unit)return null;
    const kit=heroKit(hero.key);
    if(kit?.ownedAbility&&!summonItems.ownedAbilities(this,hero,unit).length)return kit.ownedAbility(this,hero,unit)??null;
    return this.ownedAbilities(actor,id).find(value=>value.abilityId)??null;
  }

  validOwnedOrder(op) {
    if(!activeBattle(this)||!bounded(op.unit,1,0xffffffff)||!bounded(op.actor,0,this.players.length-1))return false;
    const unit=controlledUnit(this,op.actor,op.unit);
    if(!unit)return false;
    if(op.type==="unitPickup")return bounded(op.target,1,0xffffffff)&&(summonItems.isCourier(unit)?summonItems.pickupAllowed(this,unit,op.target):bearInventory.bearPickupAllowed(this,unit,op.target));
    if(!bounded(op.arg,0,65535))return false;
    const descriptor=this.ownedAbilities(op.actor,op.unit).find(row=>row.command===op.arg);
    if(!descriptor)return false;
    const mode=descriptor.target??"none";
    if(op.type==="unitAbilityOrder")return mode==="none";
    if(op.type==="unitAbilityTarget")return (mode==="unit"||mode==="unit-or-point")&&bounded(op.target,1,0xffffffff)&&this.units.has(op.target);
    return op.type==="unitAbilityPoint"&&(mode==="point"||mode==="unit-or-point")&&bounded(op.x,-8192,8191)&&bounded(op.y,-8192,8191);
  }

  ownedInventoryOrder(unit,op) {
    if(!unit||controlledUnit(this,op.actor,unit.id)!==unit||!unit.inventory||!bounded(op.arg,0,5)||!["use","usePoint","useTarget"].includes(op.type))return false;
    if(isPaused(this,unit)||isHexed(this,unit)||unit.stunUntil>this.frame||this.isSleeping(unit)||this.tauntTarget(unit,op))return false;
    return inventoryOrder(this,unit,op);
  }

  executeCommand(op) {
    if(inventoryOperationTypes.has(op.type))return beginInventoryOrder(this,op);
    if(ownedAbilityTypes.has(op.type)||op.type==="unitPickup"){
      if(!this.validOwnedOrder(op))return false;
      const hero=this.hero(op.actor),unit=this.units.get(op.unit);
      if(op.type==="unitPickup"){
        if(isPaused(this,unit)||isHexed(this,unit)||this.tauntTarget(unit,op))return false;
        this.clearOrder(unit);
        unit.order={type:"pickup",target:op.target};
        return true;
      }
      if(summonItems.ownedAbilities(this,hero,unit).some(row=>row.command===op.arg))return summonItems.onOwnedAbilityOrder(this,hero,unit,op.arg,op)===true;
      if(bearInventory.isSpiritBear(unit)&&op.arg>=8){
        const type=op.type==="unitAbilityOrder"?"use":op.type==="unitAbilityTarget"?"useTarget":"usePoint";
        return this.ownedInventoryOrder(unit,{...op,type,arg:op.arg-8});
      }
      return heroKit(hero.key)?.onOwnedAbilityOrder?.(this,hero,unit,op.arg,op)===true;
    }
    if(ownedUnitCommands.has(op.type))return commandOwnedUnit(this,op);
    if (op.type === "restart") {
      if (this.phase !== "ended") return false;
      const frame = this.frame,
        sequences = this.sequences;
      this.reset(frame);
      this.sequences = sequences;
      return true;
    }
    if (op.type === "pick") return this.pick(op.actor, op.arg ?? 0);
    const hero = this.hero(op.actor);
    if(op.type==="buyback")return (op.arg??0)===0&&buyback(this,hero);
    if(op.type==="fortify")return (op.arg??0)===0&&fortify(this,op.actor);
    if (!hero || hero.hp <= 0 || this.phase === "ended") return false;
    const controlled = heroKit(hero.key)?.controlOrder?.(this,hero,op);
    if(typeof controlled==="boolean")return controlled;
    if(op.type==="abilityOrder")return issueAbilityOrder(this,hero,op.arg);
    if(autocastOrders.has(op.type))return this.canAutocast(hero,op.arg)&&heroKit(hero.key).onAutocastOrder(this,hero,op.arg,op.type==="autocastOn")===true;
    if (op.type === "learn") {
      if (op.arg === 4) {
        if (!canLearnAttributes(this,hero)) return false;
        hero.attributeRank++;
        hero.points--;
        this.updateVitals(hero);
        this.emit("learn", { source: hero.id, skill: 4 });
        return true;
      }
      const slot = op.arg,
        rank = hero.skills[slot],
        ability=this.data.abilities[this.data.heroes[hero.key].abilities[slot]],levels=ability.levels;
      if (
        hero.points <= 0 ||
        rank >= levels.length ||
        hero.level < ability.minHeroLevel+rank*ability.levelSkip
      )
        return false;
      hero.skills[slot]++;
      hero.points--;
      heroKit(hero.key)?.onLearn?.(this,hero,slot);
      this.emit("learn", { source: hero.id, skill: slot });
      return true;
    }
    if(isPaused(this,hero)&&!["buy","sell"].includes(op.type)||isHexed(this,hero)&&["attack","cast","groundCast","use","useTarget","usePoint"].includes(op.type))return false;
    const taunt=this.tauntTarget(hero,op);
    if(taunt&&(op.type!=="attack"||op.target!==taunt.id))return false;
    if(op.type==="attack"&&hero.order?.type==="attack"&&hero.order.target===op.target&&this.canAttack(hero,this.units.get(op.target),true)&&this.visibleTo(hero.team,this.units.get(op.target))){notifyCreepAggroOrder(this,hero,op);return true;}
    if (op.type === "buy" || op.type === "sell" || op.type === "use" || op.type==="useTarget" || op.type==="usePoint")
      return inventoryOrder(this,hero,op);
    if(op.type==="pickup"){
      const drop=this.drops.find(d=>d.id===op.target);
      if(!drop||(powerupDefinition(this,drop.itemId)?!runeItems.canPickup(this,hero,drop):!canCollectItem(this,hero,drop)))return false;
      this.clearOrder(hero);hero.order={type:"pickup",target:drop.id};return true;
    }
    if (op.type === "stop" || op.type === "hold") {
      this.clearOrder(hero);
      if (op.type === "hold") hero.order = { type: "hold" };
      hero.idleAggro = true;
      return true;
    }
    if (op.type === "attack" || op.type === "cast") {
      const target = op.type === "cast" ? this.resolveCastTarget(op.target) : this.units.get(op.target);
      if (
        op.type === "attack" &&
        (!this.canAttack(hero, target, true) ||
          !this.visibleTo(hero.team, target))
      )
        return false;
      if (op.type === "cast" && (spellTarget(this,hero,op.arg)==="point"||spellTarget(this,hero,op.arg)==="unit-or-point"&&!target||!this.canCast(hero, op.arg, target)))
        return false;
    }
    if (op.type === "groundCast" && (!["point","unit-or-point"].includes(spellTarget(this,hero,op.arg))||!this.canCast(hero, op.arg))) return false;
    this.clearOrder(hero);
    hero.idleAggro = true;
    hero.order = {
      type: op.type,
      arg: op.arg ?? 0,
      target: op.target ?? 0,
      x: op.x ?? 0,
      y: op.y ?? 0,
    };
    if (op.type === "patrol") { hero.order.fromX = Math.round(hero.x/fixed); hero.order.fromY=Math.round(hero.y/fixed); }
    if (op.type === "move" || op.type === "attackMove" || op.type === "patrol")
      this.go(hero, op.x, op.y);
    notifyCreepAggroOrder(this,hero,op);
    return true;
  }

  syncInventory(hero) {
    if(summonItems.syncInventory(this,hero))return;
    if(bearInventory.isSpiritBear(hero))bearInventory.syncBearInventory(this,hero);
    itemEvent(this,"onInventorySync",hero);
    hero.bag=hero.inventory.filter(Boolean).map(e=>this.itemIds.indexOf(e.originalId??e.id));
    syncNativeEvasion(this,hero);
    broadcastHeroKits(this,"onInventorySync",hero);
  }

  spawnSummoned(owner,definition,xy,options){return spawnSummoned(this,owner,definition,xy,options);}

  tauntTarget(unit,op){return tauntTarget(this,unit,op);}
  forceAttack(unit,target){return forceAttack(this,unit,target);}
  isSleeping(unit){return isSleeping(this,unit);}
  wakeUp(unit){return wakeUp(this,unit);}
  executeUnit(source,target,options){return executeUnit(this,source,target,options);}

  neutralEvents(events) {
    for(const e of events){
      if(e.type==="neutral-spawn")for(const record of e.units){
        const kind=record.neutralKind==="roshan"?"roshan":"neutral";
        const def=this.neutrals.statDefinition(record.key);
        const unit=baseUnit(this.nextId++,kind,-1,record.key,[record.x/fixed,record.y/fixed],record.hp/100,def);
        Object.assign(unit,record,{id:unit.id,kind,originX:record.x,originY:record.y,radius:def.collision});
        this.neutrals.attach(record.token,unit.id);this.units.set(unit.id,unit);
        if(kind==="neutral")placeCampUnit(this,unit);
      }
      if(e.type==="neutral-reward"){
        const source=this.units.get(e.killerId),victim=this.units.get(e.id);
        if(source&&victim)settleBounty(this,source,victim,source,e.gold);
        if(source&&victim)shareDeathExperience(this,source,victim);
        payTeam(this,e.team,e.teamGoldEach);
      }
      if(e.type==="item-drop")this.drops.push({id:this.nextId++,itemId:e.id,charges:e.charges,x:e.x,y:e.y});
      if(e.type==="aegis-expire")aegisExpiry.expire(this,e);
      if(e.type==="neutral-return")roshanReturn(this,e);
      if(e.type==="roshan-growth"||e.type==="roshan-ability-level")roshanCombat.onEvent(this,e);
    }
  }

  giveExperience(hero,amount,source="native",showEyeCandy=true) {
    scriptExperience(this,hero,source==="script"?amount:setupModes.experience(this,amount),showEyeCandy);
  }

  clearOrder(unit,reason="order") {
    if(reason==="death"){
      clearQueuedOrders(unit);
      delete unit.itemRegeneration;
    }
    this.endChannel(unit,reason);this.endSpellCast(unit,reason);this.clearMotion(unit);
  }

  clearMotion(unit) {
    delete unit.teleport;
    unit.order = null;
    unit.windup = null;
    unit.target = 0;
    unit.route = [];
    unit.cursor = 0;
    unit.nextPath = 0;
    unit.action = "stand";
  }

  canAutocast(hero,slot){return Boolean(hero&&abilityRank(this,hero,slot)&&abilityAvailable(this,hero,slot)&&autocastState(this,hero,slot)&&typeof heroKit(hero.key)?.onAutocastOrder==="function");}

  stepAutocastOrder(unit){
    if(!activeBattle(this)||unit.kind!=="hero"||this.hero(unit.actor)!==unit||unit.hp<=0||unit.order||unit.windup||unit.skillState?.spellCast||unit.skillState?.channel||unit.teleport||unit.skillState?.orderQueue?.length)return false;
    const offer=heroKit(unit.key)?.autocastOrder?.(this,unit);
    if(!offer||offer.actor!==unit.actor||offer.type!=="cast"||!validQueueFlag(offer)||offer.queue===true||!bounded(offer.arg,0,65535)||!bounded(offer.target??0,0,0xffffffff)||!this.canAutocast(unit,offer.arg)||!autocastState(this,unit,offer.arg)?.enabled)return false;
    return this.command({actor:unit.actor,type:"cast",arg:offer.arg,target:offer.target??0});
  }

  resolveCastTarget(id) {
    if (!id) return undefined;
    return this.units.get(id) ?? this.drops.find(drop => drop.id === id);
  }

  canCast(hero, slot, target, capturedRankData) {
    const command=abilityCommand(this,hero,slot),kit=heroKit(hero?.key),targetMode=spellTarget(this,hero,slot);
    if (
      !hero || !command || command.immediateOrder || hero.hp<=0 || !kit || isPaused(this,hero)||isHexed(this,hero)||isSilenced(this,hero)||targetMode==="passive" || targetMode==="unit"&&!target ||
      this.isSleeping(hero)||this.tauntTarget(hero,{type:"cast",arg:slot,target:target?.id??0})||
      !abilityRank(this,hero,slot) || !abilityAvailable(this,hero,slot) ||
      hero.stunUntil > this.frame ||
      hero.cooldowns[command.cooldownSlot] > this.frame
    )
      return false;
    const rank = capturedRankData??this.rank(hero, slot),resolved=spellSource(this,hero,slot,rank);
    if (hero.mana < (rank.mana??0) * 100) return false;
    if (target?.itemId !== undefined) {
      return targetMode === "unit" && resolved.ability.targetTypes?.includes("item") === true &&
        this.drops.includes(target) && target.powerupCollector === undefined &&
        kit.canCastItem?.(this,hero,slot,target) === true;
    }
    if(target&&(isLocustUnit(this,target)||!nativeTargetClassAllowed(this,target,resolved.ability,resolved.nativeRank)))return false;
    return kit.canCast?Boolean(kit.canCast(this,hero,slot,target)):true;
  }

  spellTarget(unit, target) {
    return (
      target &&
      target.hp > 0 &&
      !target.invulnerable &&
      !isMagicImmune(this,target) &&
      target.team !== unit.team &&
      target.kind !== "structure" &&
      this.visibleTo(unit.team, target)
    );
  }

  go(unit, x, y) {
    unit.route = unit.pathingDisabled?[[Math.max(-8192*fixed,Math.min(8192*fixed-1,Math.round(x*fixed))),Math.max(-8192*fixed,Math.min(8192*fixed-1,Math.round(y*fixed)))]]:this.nav.routeFor(unit, x, y,this.blueprint(unit));
    unit.cursor = 0;
  }

  transport(unit,x,y,options){const moved=transport(this,unit,x,y,options);if(moved)updateUnitEntry(this,unit);return moved;}

  forcePosition(unit,x,y){return forcePosition(this,unit,x,y);}
  retainScriptUnit(unitId,token,until=null){return retainScriptUnit(this,unitId,token,until);}
  releaseScriptUnit(unitId,token){return releaseScriptUnit(this,unitId,token);}
  castNativeRoar(request){return castNativeRoar(this,request);}
  castNativeChain(request){return castNativeChain(this,request);}
  notifySpellEffect(source,event){broadcastHeroKits(this,"onSpellEffect",source,event);}
  removeNativeRoar(unit,buffId){return removeNativeRoar(this,unit,buffId);}

  disjoint(unit){return disjoint(this,unit);}

  reveal(source,point,radius,durationMs,options){return reveal(this,source,point,radius,durationMs,options);}

  killTreesInSquare(x,y,radius){return this.destructibles.killSquare(x,y,radius);}

  chase(unit, target, reach, precise=false) {
    if (withinReach(unit,target,reach,precise)) return true;
    if (
      unit.nextPath <= this.frame ||
      (unit.cursor >= unit.route.length && unit.nextPath < this.frame + 6)
    ) {
      const delta = Math.max(
        1,
        Math.hypot(unit.x - target.x, unit.y - target.y),
      );
      const gap = Math.max(0, reach - 18);
      const x = Math.round(
        target.x / fixed + ((unit.x - target.x) / delta) * gap,
      );
      const y = Math.round(
        target.y / fixed + ((unit.y - target.y) / delta) * gap,
      );
      this.go(unit, x, y);
      unit.nextPath = this.frame + 15;
    }
    return false;
  }

  updateGrowth(unit) {
    const g = this.data.rules.creepGrowth,
      upgrade = g.upgrades[g.unitUpgrades[unit.key]];
    if (!upgrade) return;
    const enemyBarracks = this.structures.filter(
      (u) => u.team !== unit.team && u.role === "barracks",
    );
    const mega =
      unit.super && enemyBarracks.every((u) => u.hp === 0)
        ? g.mega.upgradeLevelsAdded
        : 0;
    const level = Math.min(
      upgrade.maxLevel,
      Math.floor((this.frame - waveFrame(this)) / ticks(g.statPeriodMs)) + mega,
    );
    const max = (this.blueprint(unit).hp + level * upgrade.hpPerLevel) * 100;
    if (unit.hp > 0) unit.hp += max - unit.maxHp;
    unit.maxHp = max;
    unit.growthDamage = level * upgrade.damagePerLevel;
  }

  barracksWorking(){
    if(!this.wave||this.phase==="ended")return false;
    const period=ticks(this.data.rules.wavePeriodMs),lead=ticks(this.data.rules.laneOpening.workLeadMs);
    return (this.frame-waveFrame(this))%period>=period-lead;
  }

  placeCreep(unit){
    const spacing=32*fixed;
    for(let ring=0;ring<=12;ring++){
      for(let dy=-ring;dy<=ring;dy++)for(let dx=-ring;dx<=ring;dx++){
        if(Math.max(Math.abs(dx),Math.abs(dy))!==ring)continue;
        const x=unit.x+dx*spacing,y=unit.y+dy*spacing;
        if(!this.unitBodies.standable(unit,x,y))continue;
        unit.x=x;
        unit.y=y;
        this.unitBodies.update(unit);
        return;
      }
    }
  }

  spawnWave() {
    this.wave++;
    const g = this.data.rules.creepGrowth;
    if (this.wave === 1)
      for (const unit of this.structures)
        if (
          this.data.rules.buildingProtection.firstWaveUnlocks.includes(unit.key)
        )
          unit.invulnerable = false;
    const ms = (this.frame - waveFrame(this)) * 50;
    for (const lane of lanes)
      for (const team of [0, 1]) {
        const track = this.data.lanes[lane][teams[team]];
        for (const role of ["melee", "ranged", "siege"]) {
          if (role === "siege" && this.wave % this.data.rules.siegeEveryWaves)
            continue;
          const counts = role === "melee" ? g.meleeCount : g.rangedCount;
          const count =
            counts.initial +
            counts.incrementsAtMs.filter((t) => ms >= t).length;
          const counterpart = role === "siege" ? "ranged" : role;
          const improved = this.structures.some(
            (u) =>
              u.team !== team &&
              u.lane === lane &&
              !u.hp &&
              u.barracksKind === counterpart,
          );
          const d = (improved ? g.superUnits : this.data.creeps)[teams[team]][
            role
          ];
          const origin =
            role === "melee" ? track.spawn : track.rangedSpawn;
          for (let i = 0; i < count; i++) {
            const unit = baseUnit(
              this.nextId++,
              "creep",
              team,
              d.id,
              origin,
              d.hp,
              d,
            );
            const aura=track.openingSpeed;
            if(role!=="siege"&&aura&&(this.frame-this.started)*50<aura.beforeMs){
              unit.skillState={laneSpeed:{ability:aura.ability,buff:aura.buff,moveBasisPoints:aura.moveBasisPoints,until:this.frame+ticks(aura.durationMs)}};
            }
            Object.assign(unit, {
              role,
              lane,
              super: improved,
              nextPath: this.frame+1,
              facing: Math.round(this.data.rules.laneOpening.facingDegrees*Math.PI*1000/180),
              radius: d.collision,
            });
            this.placeCreep(unit);
            this.updateGrowth(unit);
            this.units.set(unit.id, unit);
          }
        }
      }
    this.emit("wave", { wave: this.wave });
  }

  protected(unit) {
    return unit.kind === "structure" && unit.invulnerable;
  }

  canAttack(source, target, explicit = false) {
    if (
      source.role==="baseBuilding"||source.kind==="summoned"&&this.stats(source).max<=0 ||
      !target ||
      target.hp <= 0 ||
      target.id === source.id ||
      target.invulnerable ||
      etherealAttackBlocked(this,target)||
      this.protected(target)||
      !weaponTargetAllowed(this,source,target)
    )
      return false;
    if (source.team !== target.team) return true;
    return alliedAttackAllowed(this,source,target,explicit);
  }

  isNight(){return isSolarNight(solarTimeAt(this));}

  sight(unit) {
    const night=this.isNight(),base=this.blueprint(unit).sight[night?"night":"day"];
    return heroKit(unit.key)?.modifySight?.(this,unit,base,night)??base;
  }

  visibleTo(team, target) {
    if(target.hidden)return false;
    if (target.team === team) return true;
    if(isInvisible(this,target,true))return false;
    if(this.isInvisible(target)&&!this.detectedTo(team,target))return false;
    if(directSightTo(this,team,target))return true;
    const visibleCell=team<0||this.vision.stateAt(team,target.x,target.y)===2;
    for(const reveal of this.reveals){
      if(reveal.team!==team||reveal.until<=this.frame||(reveal.from??0)>this.frame)continue;
      if(reveal.precise){
        const dx=reveal.x-target.x,dy=reveal.y-target.y,radius=reveal.radius*fixed;
        if(dx*dx+dy*dy<=radius*radius)return true;
      }else if(visibleCell&&distance(reveal,target)<=reveal.radius)return true;
    }
    if(!visibleCell)return false;
    for (const u of this.units.values()) {
      if (u.hp<=0||u.hidden||u.team!==team&&!sharesVision(this,team,u)) continue;
      const sight = this.sight(u);
      if (
        Math.abs(u.x - target.x) <= sight * fixed &&
        Math.abs(u.y - target.y) <= sight * fixed &&
        this.vision.canSee(u,target,sight,this.blueprint(u).movementType==="fly")
      )
        return true;
    }
    return false;
  }

  isInvisible(unit){return isInvisible(this,unit);}
  detectedTo(team,unit){return detectedTo(this,team,unit);}

  enemies(unit, radius, includeStructures = true) {
    const result = [];
    const span = radius * fixed;
    for (const u of this.units.values()) {
      if (
        u.team !== unit.team &&
        u.hp > 0 &&
        (includeStructures || u.kind !== "structure") &&
        Math.abs(u.x - unit.x) <= span &&
        Math.abs(u.y - unit.y) <= span &&
        distance(unit, u) <= radius
      )
        result.push(u);
    }
    return result;
  }

  nearest(unit, radius, precise=false) {
    const automatic=unit.kind==="creep"||unit.role==="tower"||unit.kind==="neutral";
    let best = null,
      score = Infinity;
    for (const u of this.enemies(unit, radius)) {
      if((precise||unit.kind==="creep"||unit.role==="tower")&&!withinReach(unit,u,radius,true))continue;
      if((unit.kind==="roshan"||u.kind==="roshan")&&!roshanAcquisition(this,unit,u))continue;
      if(unit.kind==="neutral"&&!neutralAcquisition(this,unit,u))continue;
      if (!this.canAttack(unit, u)) continue;
      if(!this.visibleTo(unit.team,u))continue;
      const rank = distance(unit,u)+(automatic?attackPriority(this,unit,u)*(radius+1):u.kind==="structure"?1100:0);
      if (rank < score || rank===score&&u.id<best.id) {
        best = u;
        score = rank;
      }
    }
    return best;
  }

  attack(unit, target, stats,attackAbility) {
    if(isAttackDisabled(this,unit)||unit.skillState?.channel)return false;
    if (!this.canAttack(unit, target, unit.kind === "hero"||unit.order?.type==="attack")) return false;
    const range = stats.range + target.radius;
    const precise=stats.rangeBuffer!==undefined;
    if (!withinReach(unit,target,range,precise)) {
      if (unit.kind === "structure" || unit.order?.type === "hold" || stats.speed<=0)
        return false;
      this.chase(unit, target, range, precise);
      return false;
    }
    unit.route = [];
    unit.cursor = 0;
    if (unit.nextAttack <= this.frame) {
      if(target.kind==="roshan"&&!attackRoshan(this,unit,target))return false;
      if(target.kind==="neutral")provokeNeutral(this,target,unit);
      unit.windup = {
        type: "attack",
        target: target.id,
        at: this.frame + stats.windup,
        ...(attackAbility?{attackAbility}:{}),
      };
      unit.nextAttack = this.frame + stats.interval;
      unit.action = "attack";
      unit.actionAt = this.frame;
      unit.facing = Math.round(
        Math.atan2(target.y - unit.y, target.x - unit.x) * 1000,
      );
      beginAttackAbility(this,unit,target,attackAbility);
      broadcastHeroKits(this,"onAttackStart",unit,target);
      notifyCreepAggroAttack(this,unit,target,{nativeAttackEvent:!attackAbility?.manual});
    }
    return true;
  }

  trackHeroDamage(source,target){
    if(target.kind!=="hero"||target.illusion||target.isIllusion)return;
    const rule=this.data.topPanel?.assists;
    if(!rule||rule.excluded.includes(this.blueprint(target).id))return;
    this.recentHeroDamage.push([this.frame,source.ownerActor??source.actor??-1,target.actor]);
    if(this.recentHeroDamage.length>rule.maxEntries)this.recentHeroDamage.shift();
  }

  damage(source, target, raw, type,options={}) {
    if(!Number.isSafeInteger(raw)||raw<0)throw Error("Raw damage must use nonnegative safe integer hundredths");
    const context=nativeDamageContext(this.blueprint(source),type,options);
    if (!target || target.hp <= 0 || target.invulnerable || !activeBattle(this)) return 0;
    if(type==="magic"&&isMagicImmune(this,target)&&!options.bypassMagicImmunity)return 0;
    let amount=etherealDamage(this,target,raw,type);
    if(type==="physical"&&amount===0&&raw>0)return 0;
    if(target.kind==="hero"&&heroKit(target.key)?.modifyRawDamage)amount=heroKit(target.key).modifyRawDamage(this,source,target,amount,type,context);
    if(!Number.isSafeInteger(amount)||amount<0)throw Error("Raw damage hook must return nonnegative safe integer hundredths");
    if (type === "magic" && target.kind === "hero")
      amount = Math.floor((amount * 75) / 100);
    if (type === "physical") {
      const attackType=normalizedAttackType(options.attackType??this.blueprint(source).attackType);
      const multiplier =
        damageFactors[attackType]?.[
          this.blueprint(target).armorType
        ] ?? 100;
      amount = armorDamage(amount, this.stats(target).armor100);
      amount = Math.round((amount * multiplier) / 100);
    }
    if(type==="magic")amount=Math.floor(amount*spellDamageTakenBasisPoints(this,target)/10000);
    amount=fixedHitDamage(this,source,target,amount);
    if(target.kind==="hero")amount=heroKit(target.key)?.modifyIncomingDamage?.(this,source,target,amount,type,options)??amount;
    if(target.kind==="summoned"){
      const owner=this.hero(target.ownerActor);
      if(owner&&owner.id===target.ownerHeroId)amount=heroKit(owner.key)?.modifySummonDamage?.(this,owner,source,target,amount,type,options)??amount;
    }
    amount=itemDamage(this,source,target,amount,type,options);
    if(!Number.isSafeInteger(amount)||amount<0)throw Error("Incoming damage must use nonnegative integer hundredths");
    if(target.kind==="hero"){
      recordPlayerDamage(this,source,target,amount,options);
    }
    if(amount>0&&source.team>=0&&source.team!==target.team&&target.itemRegeneration?.breakOnDamage)delete target.itemRegeneration;
    const lifeContext=Object.freeze({
      ...(source.kind==="hero"?heroKit(source.key)?.lifeDamageContext?.(this,source,target,raw,amount,type,options):null),
      hpBefore:target.hp,maxHp:target.maxHp,frame:this.frame,
    });
    broadcastHeroKits(this,"onBeforeLifeDamage",source,target,amount,type,lifeContext);
    if(target.kind==="hero")heroKit(target.key)?.onNativeDamagedAction?.(this,target,{phase:"native-damaged-action",eventDamageHundredths:amount,atUs:this.frame*50000});
    if(target.skillState?.aegisExpiry)aegisExpiry.damaged(this,target,amount);
    if(!Number.isSafeInteger(target.hp)||target.hp<0)throw Error("Damage life phase must retain nonnegative integer hundredths");
    const deathAppearance=amount>=target.hp?captureUnitDeathAppearance(this,target):undefined;
    const settlementContext=Object.freeze({...lifeContext,settlementHpBefore:target.hp});
    this.trackHeroDamage(source,target);
    target.hp = Math.max(0, target.hp - Math.max(0, amount));
    if(target.kind==="roshan"&&amount>0)provokeRoshan(this,target,source);
    if(target.kind==="neutral"&&amount>0)provokeNeutral(this,target,source);
    broadcastHeroKits(this,"onDamage",source,target,amount,type,settlementContext);
    itemEvent(this,"onDamage",source,target,amount,type,{...options,...settlementContext});
    if (target.hp === 0&&!target.deathNotified) this.death(source, target,{creditHero:options.creditHero,appearance:deathAppearance,splitCollapse:options.splitCollapse});
    return amount;
  }

  death(killer, unit,context={}) {
    if(unit.deathNotified)return false;unit.deathNotified=true;
    if(unit.skillState)delete unit.skillState.itemMuteUntil;
    this.markUnitDeath(unit,context.appearance);
    let terms;
    if(unit.kind==="hero"){
      for(const player of this.players){
        if(!player)continue;
        terms=heroKit(player.key)?.deathTerms?.(this,killer,unit);
        if(terms)break;
      }
    }
    const reductions=unit.kind==="hero"?itemDeathTerms(this,killer,unit):null;
    const override=this.units.get(terms?.creditSourceId);
    const requestedCredit=typeof context.creditHero==="object"?context.creditHero:this.units.get(context.creditHero);
    const owner=this.units.get(killer.ownerHeroId??killer.owner);
    const credited=override?.kind==="hero"?override:requestedCredit?.kind==="hero"&&requestedCredit.team===killer.team?requestedCredit:owner?.kind==="hero"&&owner.team===killer.team?owner:killer;
    const creditHero=credited.kind==="hero"?credited.id:0;
    const actual=context.sharedVictim??unit;
    const rawKiller=context.splitCollapse?null:killer;
    const nearby=unit.kind==="hero"?nearbyAward(this,rawKiller,actual):null;
    this.clearOrder(unit,"death");
    this.emit("death", { source: killer.id, target: unit.id,creditHero });
    const event=this.events[this.events.length-1];
    dropRapiers(this,unit);
    itemEvent(this,"onDeath",killer,unit);
    if(unit.skillState?.warcry)updateWarcry(this,unit);
    broadcastHeroKits(this,"onUnitDeath",killer,unit,{creditHero,noRewards:false});
    const ally = credited.team === unit.team;
    if(unit.kind==="neutral"||unit.kind==="roshan"){this.neutralEvents(this.neutrals.kill(unit,credited,(this.frame-this.started)*50).events);return;}
    if (unit.role === "tower") {
      const protection = this.data.rules.buildingProtection;
      const unlocked = protection.onTowerDeath[unit.key] ?? [];
      for (const building of this.structures) {
        if (unlocked.includes(building.key)) building.invulnerable = false;
        const prerequisites = protection.ancientRequiresDead[building.key];
        if (
          prerequisites &&
          prerequisites.every((id) =>
            this.structures.some((u) => u.key === id && u.hp === 0),
          )
        )
          building.invulnerable = false;
      }
    }
    if (unit.role === "barracks")
      for (const creep of this.units.values())
        if (creep.kind === "creep" && creep.team !== unit.team && creep.super)
          this.updateGrowth(creep);
    if (unit.kind === "structure" && unit.role === "ancient") {
      this.phase = "ended";
      this.winner = 1 - unit.team;
      this.emit("victory", { team: this.winner, target: unit.id });
      return;
    }
    if (unit.kind === "hero") {
      const reincarnation=this.itemRules.death(unit,{nowMs:(this.frame-this.started)*50});
      const revive=reincarnation.events.find(e=>e.type==="aegis-reincarnate");
      if(revive){
        if(context.sharedVictim)settleFirstBlood(this,rawKiller,unit);
        unit.aegisPosition=[unit.x,unit.y];unit.respawn=this.started+ticks(revive.reviveAtMs);
        this.syncInventory(unit);this.emit("reincarnate",{source:unit.id});return;
      }
      if(heroKit(unit.key)?.onDeath?.(this,killer,unit))return;
      grantNearby(this,rawKiller,actual,nearby);
      distantExperience(this,credited,actual);
      const final=settleHeroBounty(this,credited,unit,rawKiller,actual);
      if(final?.kind==="hero")event.creditHero=final.id;
      unit.deaths++;
      const respawnMs=buybackDeathDelayMs(this,unit)+this.data.rules.heroRespawn.secondsAtLevel[unit.level-1]*1000+(terms?.respawnPreScaleAddMs??0);
      unit.respawn=this.frame+ticks(Math.max(0,respawnMs-reductions.respawnReductionMs));
      if(terms?.buybackBlockedForDeath)unit.skillState.buybackBlockedForDeath=true;
      unit.gold = Math.max(0, unit.gold - buybackDeathLoss(this,unit,Math.max(0,30 * unit.level-reductions.goldLossReduction)));
      unit.strengthUntil =
        unit.warcryUntil =
        unit.stunUntil =
        unit.slowUntil =
          0;
      unit.attackSlowUntil=0;
      if(unit.skillState?.slows)unit.skillState.slows=[];
    }
    if(unit.skillState?.arcWardenDouble)settleFirstBlood(this,killer,unit);
    if(ally&&credited.kind==="hero"&&credited!==unit)credited.denies++;
    if(unit.kind!=="hero")settleUnitBounty(this,killer,unit,credited,this.blueprint(unit));
    if(unit.kind==="structure")payStructureAward(this,unit,ally);
    if(ally&&credited!==unit){const feedback=denyFeedback(this,killer,unit);if(feedback){const {kind,...fields}=feedback;this.emit(kind,fields);}for(const reward of denyExperience(this,killer,unit)){const recipient=this.units.get(reward.target);if(recipient)this.giveExperience(recipient,reward.experience,"script");}}
    if(!context.sharedVictim)shareDeathExperience(this,rawKiller,unit);
  }

  killNoReward(source,target,reason){
    if(!target||target.hp<=0)return false;
    const appearance=captureUnitDeathAppearance(this,target);target.hp=0;target.deathNotified=true;this.markUnitDeath(target,appearance);this.clearOrder(target,"death");
    this.emit("death",{source:source?.id??0,target:target.id,noRewards:true,reason});
    dropRapiers(this,target);
    itemEvent(this,"onDeath",null,target);
    if(target.skillState?.warcry)updateWarcry(this,target);
    broadcastHeroKits(this,"onUnitDeath",null,target,{source:source?.id??0,creditHero:0,noRewards:true,reason});
    return true;
  }

  markUnitDeath(unit,appearance){
    if(unit.skillState?.laneSpeed)delete unit.skillState.laneSpeed;
    fortifyDeath(this,unit);
    if(unit.kind==="structure")this.destructibles.releaseBuilding(unit);
    return markUnitDeath(this,unit,appearance);
  }

  launchAttack(unit, target,attackAbility) {
    if (!this.canAttack(unit, target, unit.kind === "hero"||unit.order?.type==="attack")) {if(attackAbility)this.clearOrder(unit,"invalidated");return;}
    const stats = this.stats(unit);
    const limit=(attackAbility?.range??stats.range)+target.radius+(stats.rangeBuffer??80);
    if (!withinReach(unit,target,limit,stats.rangeBuffer!==undefined)) {if(attackAbility)this.clearOrder(unit,"invalidated");return;}
    const accepted=attackAbility?releaseAttackAbility(this,unit,target,attackAbility):null;
    if(attackAbility&&!accepted)return;
    const definition=this.blueprint(unit);
    const amount = this.random(stats.min, stats.max) * 100+(stats.damageRemainderHundredths??0);
    if (unit.kind === "hero")
      this.emit("strike", { source: unit.id, target: target.id });
    const hit = {
      kind: "attack",
      source: unit.id,
      target: target.id,
      amount,
      miss:false,
      at: this.frame,
      x: unit.x,
      y: unit.y,
      begin: this.frame,
      targetGeneration:target.disjointGeneration??0,
      attackType:definition.attackType,
      weapon:structuredClone({weaponType:definition.weaponType,splash:definition.splash,weaponBounce:definition.weaponBounce,attackType:definition.attackType}),
      ...(accepted?{attackAbility:accepted}:{}),
    };
    if(unit.kind==="hero")heroKit(unit.key)?.onAttackRoll?.(this,unit,target,hit);
    if(unit.kind==="roshan")roshanCombat.onAttackRoll(this,unit,target,hit);
    itemEvent(this,"onAttackRoll",unit,target,hit);
    if(unit.kind==="summoned"){
      const owner=this.hero(unit.ownerActor);
      if(owner&&owner.id===unit.ownerHeroId)heroKit(owner.key)?.onOwnedAttackRoll?.(this,owner,unit,target,hit);
    }
    hit.amount=Math.max(0,hit.amount);
    hit.projectile=captureAttackProjectile(this,unit,target,hit,stats);
    const delay=hit.projectile.speed?Math.max(1,ticks(1000*distance(unit,target)/hit.projectile.speed)):0;
    hit.at=this.frame+delay;hit.disjointable=delay>0;
    const chance=hit.neverMiss?0:highGroundMissChance(this,unit,target);
    hit.miss=chance>0&&this.random(1,this.data.attackRules.rollScale)<=chance;
    if(rollBlind(this,unit,hit)){hit.miss=true;hit.missReason="blind";}
    if(!hit.miss&&!hit.neverMiss){
      const evasion=target.kind==="hero"?heroKit(target.key)?.evasionBasisPoints?.(this,target,unit,hit)??evasionBasisPoints(this,target,unit,hit):evasionBasisPoints(this,target,unit,hit);
      if(rollEvasion(this,target,evasion)){hit.miss=true;hit.missReason="evasion";}
    }
    if (delay) this.effects.push(hit);
    else this.impact(hit);
    if(accepted?.spellStart)this.endSpellCast(unit,"completed");
    return hit;
  }

  impact(hit) {
    const source = this.units.get(hit.source),
      target = this.units.get(hit.target);
    if (!source || !target || (target.hp <= 0 && !hit.homing)) return;
    if(hit.disjointable&&hit.targetGeneration!==(target.disjointGeneration??0))return;
    if (hit.kind !== "attack") {
      spellImpact(this, source, target, hit);
      return;
    }
    if ((hit.projectile?.speed??this.stats(source).projectile) > 0)
      this.emit("attackImpact", {
        source: source.id,
        target: target.id,
        model: Object.hasOwn(hit.projectile??{},"model")?hit.projectile.model:this.blueprint(source).projectile,
        x: Math.round(target.x / fixed),
        y: Math.round(target.y / fixed),
        height: hit.projectile?.impactZ??this.blueprint(target).weaponVisual.impactZ,
        scale:hit.projectile?.scale,
        team: source.team,
        begin: hit.begin,
      });
    if(hit.miss){
      this.emit("miss",{source:source.id,target:target.id,reason:hit.missReason??"high-ground",x:Math.round(source.x/fixed),y:Math.round(source.y/fixed)});
      if(source.kind==="hero")heroKit(source.key)?.onAttackImpact?.(this,source,target,hit,0);
      return;
    }
    if(hit.critical>10000)showCriticalStrike(this,source,target,hit);
    if(source.kind==="hero")heroKit(source.key)?.onBeforeAttackDamage?.(this,source,target,hit);
    if(source.kind==="roshan")roshanCombat.onBeforeAttackDamage(this,source,target,hit);
    if(!hit.secondary)itemEvent(this,"onBeforeAttackDamage",source,target,hit);
    const weapon=Object.hasOwn(hit,"weapon")?hit.weapon:this.blueprint(source);
    const damage=this.damage(source,target,Math.max(0,hit.amount-(hit.itemBlock??0)),"physical",weaponDamageOptions(weapon,hit.attackType,this.data.attackRules.rangedWeaponTypes));
    weaponSplash(this,source,target,hit);
    bounceWeaponAttack(this,source,target,hit);
    if(source.kind==="hero")heroKit(source.key)?.onAttackImpact?.(this,source,target,hit,damage);
    if(!hit.secondary){
      attackLifesteal(this,source,target,damage);
      itemEvent(this,"onAttackHit",source,target,hit,damage);
      if(source.kind==="hero")heroKit(source.key)?.onAttackHit?.(this,source,target,hit,damage);
      for(const owner of this.players)if(owner)heroKit(owner.key)?.onAllyAttackHit?.(this,owner,source,target,hit,damage);
    }
  }

  stepUnit(unit) {
    if (unit.hp <= 0) return;
    if(isPaused(this,unit))return;
    if(unit.stunUntil>this.frame||this.isSleeping(unit)){unit.action="stand";return;}
    if(unit.skillState?.channel||unit.skillState?.spellCast?.backswingUntil>this.frame)return;
    if(unit.kind==="neutral")updateNeutralGuard(this,unit);
    if(unit.kind==="roshan"){
      updateRoshanGuard(this,unit);
      if(roshanCombat.stepUnit(this,unit))return;
    }
    if(unit.windup?.type==="attack"&&isAttackDisabled(this,unit)){unit.windup=null;unit.action="stand";}
    const lane=unit.kind==="creep"||unit.role==="tower";
    const scan=(this.frame+unit.id)%5===0;
    if(lane&&(unit.windup?.type==="attack"||unit.order?.type==="attack"||unit.target)){
      const forced=unit.order?.type==="attack";
      const target=this.units.get(unit.windup?.target??(forced?unit.order.target:unit.target));
      const outOfRange=target&&unit.role==="tower"&&(unit.x-target.x)**2+(unit.y-target.y)**2>((this.blueprint(unit).range+target.radius)*fixed)**2;
      const checkSight=scan||unit.windup?.at===this.frame||unit.nextAttack<=this.frame&&!unit.windup;
      if(!target||!target.hp||outOfRange||target.hidden||checkSight&&!this.visibleTo(unit.team,target)){
        const last=forced&&unit.kind==="creep"?unit.order:null;
        this.clearOrder(unit);
        if(last?.lastKnownX!==undefined){
          unit.order={type:"attackMove",x:last.lastKnownX,y:last.lastKnownY};
          this.go(unit,last.lastKnownX,last.lastKnownY);
        }
      }
    }
    if (unit.windup) {
      if (this.frame < unit.windup.at) return;
      const windup = unit.windup;
      unit.windup = null;
      if (windup.type === "attack")
        this.launchAttack(unit, this.units.get(windup.target),windup.attackAbility);
      else castSpell(this, unit, windup);
      return;
    }
    const order = unit.order;
    if(order?.type==="attack"){
      const target=this.units.get(order.target);
      if(target&&this.visibleTo(unit.team,target)){order.lastKnownX=Math.round(target.x/fixed);order.lastKnownY=Math.round(target.y/fixed);}
      else if(order.lastKnownX!==undefined&&unit.kind!=="structure"){
        this.clearOrder(unit);unit.order={type:"attackMove",x:order.lastKnownX,y:order.lastKnownY};this.go(unit,order.lastKnownX,order.lastKnownY);return;
      }
    }
    if (inventoryOperationTypes.has(order?.type)) {
      stepInventoryTransfer(this,unit);
    } else if (order?.type === "pickup" || order?.type === "useItem") {
      stepInventoryOrder(this,unit);
    } else if (order?.type === "cast" || order?.type === "groundCast") {
      if(stepAttackAbility(this,unit,order))return;
      const target = this.resolveCastTarget(order.target);
      if (!this.canCast(unit, order.arg, target)) {
        this.clearOrder(unit);
        return;
      }
      const rank = this.rank(unit, order.arg);
      const aim =
        order.type === "groundCast" ? worldPoint(order.x, order.y) : target;
      if (!aim || this.chase(unit, aim, rank.castRange)) {
        const resolved=spellSource(this,unit,order.arg,rank),ability=resolved.ability,native=rank.nativeAbility!==undefined||rank.nativeRank!==undefined;
        const aimTarget=target?.itemId!==undefined?{target:0,itemTarget:target.id}:{target:target?.id??0};
        this.beginSpellCast(unit,{ability:ability.id,slot:order.arg,...aimTarget,kind:"hero",...(native?{nativeRank:resolved.nativeRank}:{})});
        if(heroKit(unit.key)?.onCastStart?.(this,unit,order,rank)===false){this.clearOrder(unit);return;}
        unit.windup = {
          ...order,
          ...(native?{rankData:structuredClone(rank)}:{}),
          at:
            this.frame +
            ticks(
              this.blueprint(unit).castPointMs+(rank.castTimeMs??0),
            ),
        };
        unit.action = ability.animation===""?unit.action:ability.animation??"spell";
        unit.castSkill=order.arg;
        unit.actionAt = this.frame;
        unit.route = [];
        unit.cursor = 0;
      }
    } else if (order?.type !== "move") {
      let target = this.units.get(
        order?.type === "attack" ? order.target : unit.target,
      );
      if (
        !this.canAttack(unit, target, order?.type === "attack") ||
        (order?.type !== "attack" && target && unit.kind!=="neutral" && unit.kind!=="roshan" && distance(unit, target) > 1000)
      ) {
        unit.target = 0;
        target = null;
        if (order?.type === "attack") unit.order = null;
      }
      if(target&&scan&&order?.type!=="attack"&&(unit.kind==="creep"||unit.kind==="neutral"&&unit.neutralKind==="camp"))
        target=reconsiderChase(this,unit,target);
      if (
        !target &&
        (unit.kind === "hero" ? unit.idleAggro : unit.idleAggro!==false) &&
        scan &&
        (order?.type==="attackMove"||order?.type==="patrol"||!unit.skillState?.invisibility?.some(entry=>
          (entry.until===undefined||entry.until>this.frame)&&this.data.abilities[entry.ability]?.nativeFields?.code==="AOwk"
        ))
      ) {
        const heroStats=unit.kind==="hero"?this.stats(unit):null;
        const radius =
          unit.kind === "structure"
            ? this.stats(unit).range
            : unit.kind === "hero"
              ? heroStats.acquireRange??Math.max(500,heroStats.range + 125)
              : unit.kind==="roshan"?this.data.roshan.acquireRange
              : unit.kind==="neutral"?(this.blueprint(unit).acquireRange??300)
              : unit.kind==="creep"?laneAcquireRange(this,unit):650;
        if (radius > 0) target = this.nearest(unit,radius,heroStats?.acquireRange!==undefined);
        if (target) unit.target = target.id;
      }
      if (target) this.attack(unit, target, this.stats(unit));
      else if (
        unit.kind === "creep" &&
        unit.cursor >= unit.route.length &&
        unit.nextPath <= this.frame
      )
        this.laneOrder(unit);
      else if(order?.type === "patrol" && !unit.target && unit.cursor>=unit.route.length && unit.nextPath<=this.frame){
        if(distance(unit,worldPoint(order.x,order.y))<48){
          [order.x,order.fromX]=[order.fromX,order.x];
          [order.y,order.fromY]=[order.fromY,order.y];
        }
        this.go(unit,order.x,order.y);unit.nextPath=this.frame+20;
      }
      else if (
        order?.type === "attackMove" &&
        !unit.target &&
        unit.cursor >= unit.route.length &&
        distance(unit, worldPoint(order.x, order.y)) > 48 &&
        unit.nextPath <= this.frame
      ) {
        this.go(unit, order.x, order.y);
        unit.nextPath = this.frame + 30;
      }
    }
    if (unit.kind === "structure" || unit.windup) return;
    if(isRooted(this,unit)){unit.action="stand";return;}
    if (unit.cursor < unit.route.length) {
      const x = unit.x,
        y = unit.y;
      const cursor=unit.cursor;advanceRoute(unit, this.stats(unit).speed);const nextX=unit.x,nextY=unit.y,nextCursor=unit.cursor;unit.x=x;unit.y=y;
      if(unit.kind==="neutral"&&!allowNeutralStep(this,unit,nextX,nextY))return;
      if(unit.kind==="roshan"&&!allowRoshanStep(this,unit,nextX,nextY))return;
      this.unitBodies.move(unit,nextX,nextY);unit.cursor=unit.x===nextX&&unit.y===nextY?nextCursor:cursor;
      if(unit.kind==="hero")heroKit(unit.key)?.onMoveResolved?.(this,unit,x,y);
      this.unitBodies.repath(unit);
      if(unit.x!==x||unit.y!==y)unit.facing = Math.round(Math.atan2(unit.y - y, unit.x - x) * 1000);
      unit.action = "walk";
    } else {
      if (unit.action !== "attack" || this.frame - unit.actionAt > 10)
        unit.action = "stand";
      if (order?.type === "move") unit.order = null;
    }
  }

  laneOrder(unit) {
    const path = this.data.lanes[unit.lane][teams[unit.team]].waypoints;
    while (
      unit.waypoint < path.length - 1 &&
      distance(unit, worldPoint(...path[unit.waypoint])) <= 300
    )
      unit.waypoint++;
    const goal = path[unit.waypoint];
    this.go(unit, ...goal);
    unit.nextPath = this.frame + 50;
  }

  second() {
    for(const unit of this.units.values())if(unit.kind!=="hero"&&unit.hp>0){const stats=this.stats(unit);unit.hp=Math.min(unit.maxHp,unit.hp+(stats.hpRegen??0));if(Number.isSafeInteger(unit.mana)&&Number.isSafeInteger(unit.maxMana)&&unit.maxMana>0)unit.mana=Math.min(unit.maxMana,unit.mana+(stats.manaRegen??0));}
    for (const hero of this.players) {
      if (!hero) continue;
      if (hero.hp === 0) continue;
      const stats = this.stats(hero);
      const fountain = this.data.fountains.find(
        (f) =>
          teamIndex(f.team) === hero.team &&
          distance(hero, worldPoint(...f.xy)) <= f.healing.radius,
      )?.healing;
      hero.hp = Math.min(
        hero.maxHp,
        hero.hp +
          stats.hpRegen +
          (fountain
            ? Math.round((hero.maxHp * fountain.hpBasisPointsPerSecond) / 10000)
            : 0),
      );
      hero.mana = Math.max(0,Math.min(
        hero.maxMana,
        hero.mana +
          stats.manaRegen +
          (fountain
            ? Math.round(
                (hero.maxMana * fountain.manaBasisPointsPerSecond) / 10000,
              ) + fountain.manaHundredthsPerSecond
            : 0),
      ));
    }
  }

  advance(count = 1) {
    for (let i = 0; i < count; i++) {
      this.frame++;
      openingTick(this);
      const hasDueInput=this.pending.length>0&&this.pending[0].frame<=this.frame;
      if(this.phase==="picking"&&this.frame<this.draft.opening?.waveAt&&!hasDueInput&&!this.players.some(Boolean)){
        this.neutralEvents(this.neutrals.advance((this.frame-this.started)*50,[...this.units.values()]));
        continue;
      }
      updateFortify(this);
      updatePowerups(this);
      updateGlobalEntries(this);
      if(activeBattle(this)){
        this.vision.update(this,solarSightChanged(this)||this.reveals.some(record=>record.precise&&record.until===this.frame));
        updateCreepAggro(this);
        updateKillAnnouncements(this);
      }
      const acceptedActors=new Set();
      while (this.pending.length && this.pending[0].frame <= this.frame) {
        const op = this.pending.shift();
        if (!this.command(op))
          this.emit("rejected", { actor: op.actor, type: op.type });
        else acceptedActors.add(op.actor);
      }
      if (!activeBattle(this)) {updateUnitDeathVisuals(this);updateScriptUnitReferences(this);continue;}
      updateChannels(this);
      updateSilences(this);
      updateDisarms(this);
      updateBlinds(this);
      this.reveals=this.reveals.filter(reveal=>reveal.until>this.frame);
      const elapsed = this.frame - this.started;
      const waveElapsed=this.frame-waveFrame(this);
      runeItems.tick(this);
      if(waveElapsed===0&&this.wave===0)this.spawnWave();
      if(elapsed&&elapsed%20===0)for(const unit of this.structures){
        const well=this.blueprint(unit).moonWell;
        if(!well||unit.hp<=well.minimumLife*100||elapsed%ticks(well.periodMs)!==0)continue;
        const time=solarTimeAt(this),day=time>well.dayStart*400&&time<well.dayEnd*400;
        unit.mana=Math.max(0,Math.min(unit.maxMana,unit.mana+100*(day?-well.dayLoss:well.nightGain)));
      }
      if (
        waveElapsed>0 &&
        elapsed % ticks(this.data.rules.passiveGold.periodMs) === 0
      ){
        const amount=setupModes.passiveGold(this);
        for(const [actor,hero]of this.players.entries()){
          if(hero)hero.gold+=amount;
          else this.draft.opening.balances[actor]+=amount;
        }
      }
      if (
        waveElapsed>0 &&
        waveElapsed % ticks(this.data.rules.creepGrowth.statPeriodMs) === 0
      )
        for (const u of this.units.values())
          if (u.kind === "creep") this.updateGrowth(u);
      if (waveElapsed>0 && waveElapsed % ticks(this.data.rules.wavePeriodMs) === 0)
        this.spawnWave();
      if (elapsed && elapsed % 20 === 0) this.second();
      for(const unit of this.units.values()){
        if(unit.skillState?.laneSpeed?.until<=this.frame)delete unit.skillState.laneSpeed;
        if(unit.skillState?.warcry)updateWarcry(this,unit);
        const bonuses=unit.skillState?.attackPercentBonuses;
        if(bonuses?.some(entry=>entry.commandAura&&entry.until<=this.frame))unit.skillState.attackPercentBonuses=bonuses.filter(entry=>!entry.commandAura||entry.until>this.frame);
        updateNativeEvasion(this,unit);
        if(unit.skillState?.roshanCombat)roshanCombat.onTick(this,unit);
        updateItemStates(this,unit);
        if(unit.kind!=="hero"&&unit.itemRegeneration)updateItemEffects(this,unit);
      }
      for (const hero of this.players) {
        if(!hero)continue;
        if(hero.skillState?.aegisExpiry)aegisExpiry.tick(this,hero);
        updateItemEffects(this,hero);
        heroKit(hero.key)?.onTick?.(this,hero);
        if (
          hero.hp === 0 &&
          hero.respawn < this.frame &&
          elapsed % ticks(this.data.rules.heroRespawn.pollMs) === 0
        ) {
          Object.assign(hero, hero.aegisPosition?{x:hero.aegisPosition[0],y:hero.aegisPosition[1]}:worldPoint(...spawn[hero.team]), {
            hp: hero.maxHp,
            mana: hero.maxMana,
            respawn: 0,
            deathNotified:false,
            idleAggro: true,
          });
          if(!hero.aegisPosition)this.unitBodies.placeAtFountain(hero);
          const reincarnation=Boolean(hero.aegisPosition);
          delete hero.aegisPosition;
          delete hero.skillState.buybackBlockedForDeath;
          heroKit(hero.key)?.onRespawn?.(this,hero);
          this.emit("respawn", { source: hero.id,...(reincarnation?{reincarnation:true}:{}) });
        }
      }
      this.neutralEvents(this.neutrals.advance(elapsed*50,[...this.units.values()]));
      updateGlobalEntries(this);
      for(const u of this.units.values())if((u.kind==="summoned"||u.skillState?.nativeTimedLife)&&u.hp>0&&u.expires&&u.expires<=this.frame)this.killNoReward(null,u,"timed-life");
      if (this.mode === "solo" && this.frame % 10 === 0) {
        const op = computerOrder(this, 1);
        if (op&&this.command(op))acceptedActors.add(op.actor);
      }
      updateSpells(this);
      for (const unit of this.units.values()) {
        if (!activeBattle(this)) break;
        const queued=Boolean(unit.skillState?.orderQueue?.length);
        advanceOrderQueue(this,unit,operation=>this.executeCommand(operation));
        if(unit.kind==="hero"&&!queued&&!acceptedActors.has(unit.actor))this.stepAutocastOrder(unit);
        this.stepUnit(unit);
        updateUnitEntry(this,unit);
      }
      const due = this.effects.filter((effect) => effect.at <= this.frame);
      this.effects = this.effects.filter((effect) => effect.at > this.frame);
      for (const effect of due) this.impact(effect);
      updateUnitDeathVisuals(this);
      updateScriptUnitReferences(this);
      removeDeadUnits(this);
      updateBuybacks(this);
      this.destructibles.update();
    }
  }

  checkpoint() {
    return structuredClone(this.snapshotData());
  }

  snapshotData() {
    return {
      playerTeams:this.playerTeams,
      options:this.options,draft:this.draft,roomSeed:this.roomSeed,recentHeroDamage:this.recentHeroDamage,
      globalEntryRegistered:this.globalEntryRegistered,
      frame: this.frame,
      started: this.started,
      phase: this.phase,
      winner: this.winner,
      round: this.round,
      sequences: this.sequences,
      pending: this.pending,
      seed: this.seed,
      bountyState:this.bountyState,
      factionGold:this.factionGold,
      factionKills:this.factionKills,
      firstBloodClaimed:this.firstBloodClaimed,
      killAnnouncements:this.killAnnouncements,
      wave: this.wave,
      nextId: this.nextId,
      eventId: this.eventId,
      effects: this.effects,
      zones: this.zones,
      corpses:this.corpses,
      scriptUnitReferences:this.scriptUnitReferences,
      solarClock:this.solarClock,
      nativeAudio:this.nativeAudio,
      units: [...this.units.values()],
      itemState:this.itemRules.snapshot(),neutralState:this.neutrals.snapshot(),drops:this.drops,reveals:this.reveals,destroyedTrees:this.destroyedTrees,temporaryDestructibles:this.destructibles.checkpoint(),
      visionState:this.vision.snapshot(),
    };
  }

  restore(checkpoint) {
    this.restoreOwned(structuredClone(checkpoint));
  }

  restoreOwned(state) {
    const layout=playerLayout(state.playerTeams??[0,1]);
    if(!Array.isArray(state.sequences)||state.sequences.length!==layout.length)throw Error("DotA checkpoint seat sequences do not match faction layout");
    const units=state.units,unitMap=new Map(units.map(unit=>[unit.id,unit])),players=layout.map((team,actor)=>{const hero=unitMap.get(actor+1);if(!hero||hero.kind!=="hero")return null;if(hero.actor!==undefined&&hero.actor!==actor)throw Error("DotA checkpoint hero actor does not match its seat");hero.actor=actor;return hero;});
    const scriptUnitReferences=restoreScriptUnitReferences({frame:state.frame,units:unitMap},state.scriptUnitReferences);
    const solarClock=restoreSolarClock(state,players);
    this.unitBodies.invalidate();
    delete state.units;
    Object.assign(this, state);
    this.playerTeams=layout;
    this.options=setupModes.normalize(state.options);
    this.roomSeed=state.roomSeed??683;
    this.recentHeroDamage=state.recentHeroDamage??[];
    this.bountyState=state.bountyState??newBountyState((this.roomSeed+this.round)>>>0,this.data.bountyTable);
    this.factionGold=state.factionGold??[0,0];
    this.factionKills=state.factionKills??[0,0];
    this.firstBloodClaimed=state.firstBloodClaimed??false;
    this.killAnnouncements=state.killAnnouncements??{teamKills:[0,0],pending:[]};
    this.draft=state.draft??{round:state.round,slots:layout.map(()=>[])};
    this.buildings=setupModes.buildings(this,this.baseBuildings);
    this.globalEntryRegistered=state.globalEntryRegistered??true;
    this.corpses=state.corpses??[];
    this.nativeAudio=state.nativeAudio??createNativeAudioState();
    this.units = unitMap;
    this.scriptUnitReferences=scriptUnitReferences;
    this.solarClock=solarClock;
    this.itemRules.restore(state.itemState);this.neutrals.restore(state.neutralState);
    this.destructibles.restore(this.destroyedTrees??[],state.temporaryDestructibles,units);
    this.vision.restore(state.visionState);
    this.structures = units.filter((u) => u.kind === "structure");
    this.players = players;
    this.events = [];
  }

  checksum() {
    let hash = 2166136261;
    const include = (value) => {
      hash = Math.imul(hash ^ value, 16777619);
    };
    const includeNumbers=(values)=>{
      const result=this.nativeStateHash?.(hash,values,true);
      if(result!==undefined){hash=result;return;}
      for(let i=0;i<values.length;i++)hash=Math.imul(hash^(values[i]??0),16777619);
    };
    const includeState=this.nativeStateHash?value=>{hash=this.nativeStateHash(hash,value);}:(value)=>{
      if (value === undefined) {
        hash = checksumUndefined(hash);
      } else if (value === null) {
        hash = checksumNull(hash);
      } else if (Array.isArray(value)) {
        include(91);
        include(value.length);
        for (let i = 0; i < value.length; i++) {
          const child = value[i];
          if (child === undefined) hash = checksumUndefined(hash);
          else includeState(child);
        }
        include(93);
      } else if (typeof value === "object") {
        include(123);for(const key of Object.keys(value).sort()){includeState(key);includeState(value[key]);}include(125);
      }else{
        const text = JSON.stringify(value) ?? "undefined";
        include(text.length);
        for (const letter of text)
          hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619);
      }
    };
    const orderTypes = ["move", "attackMove", "attack", "cast", "groundCast", "hold"];
    const orderType = value => orderTypes.indexOf(value);
    includeState(this.playerTeams);
    includeState(this.options);includeState(this.draft);include(this.roomSeed);includeState(this.recentHeroDamage);
    includeState(this.factionGold);includeState(this.factionKills);includeState(this.firstBloodClaimed);includeState(this.killAnnouncements);includeState(this.bountyState);
    includeState(this.destructibles.checkpoint());
    includeState(this.globalEntryRegistered);
    if(this.solarClock)includeState(this.solarClock);
    if(this.scriptUnitReferences.length)includeState(this.scriptUnitReferences);
    for (const value of [
      this.frame,
      this.started,
      this.round,
      this.seed,
      this.winner,
      this.wave,
      this.nextId,
    ])
      include(value);
    for (const unit of this.units.values()) {
      const numbers = [
        unit.id,
        unit.x,
        unit.y,
        unit.hp,
        unit.mana,
        unit.maxHp,
        unit.maxMana,
        unit.target,
        unit.nextAttack,
        unit.nextPath,
        unit.waypoint,
        unit.stunUntil,
        unit.stunBuffUntil,
        unit.slowUntil,
        unit.attackSlowUntil,
        unit.slowPercent,
        unit.strengthUntil,
        unit.warcryUntil,
        unit.growthDamage,
        unit.invulnerable,
        unit.idleAggro,
        unit.gold,
        unit.xp,
        unit.level,
        unit.points,
        unit.attributeRank,
        unit.charges,
        unit.chargeAt,
        unit.respawn,
        unit.kills,
        unit.assists,
        unit.deaths,
        unit.lastHits,
        unit.denies,
        orderType(unit.order?.type),
        unit.order?.arg,
        unit.order?.x,
        unit.order?.y,
        unit.order?.target,
        orderType(unit.windup?.type),
        unit.windup?.at,
        unit.windup?.target,
        ...(unit.skills ?? []),
        ...(unit.cooldowns ?? []),
        ...(unit.bag ?? []),
      ];
      includeNumbers(numbers);
      for(const letter of unit.stunBuff??"")include(letter.charCodeAt(0));
      includeState([unit.kind,unit.key,unit.team,unit.actor,unit.playerColor,unit.properName,unit.skillState,unit.inventory,unit.itemCooldowns,unit.invisible,unit.invisibleUntil,unit.hidden,unit.trueSightRadius,unit.magicImmune,unit.illusion,unit.mechanical,unit.abilities,unit.nativeAbilities,unit.buffs,unit.nativeBuffs,unit.nativeIntegers,unit.removedNativeAbilities,unit.pathingDisabled,unit.animationOverride,unit.deathNotified,unit.disjointGeneration,unit.diedAt,unit.removeAt,unit.deathSerial]);
      if(unit.itemRegeneration)includeState(unit.itemRegeneration);
      if(inventoryOperationTypes.has(unit.order?.type)||unit.order?.type==="useItem")includeState(unit.order);
      if(unit.kind==="neutral"||unit.kind==="roshan")includeState([unit.originX,unit.originY]);
      if(unit.lastPlayerDamageAtMs!==undefined)includeState(unit.lastPlayerDamageAtMs);
      if(unit.order?.type==="attack")includeState([unit.order.lastKnownX,unit.order.lastKnownY]);
      if(unit.kind==="summoned")includeState([unit.definition,unit.ownerActor,unit.ownerHeroId,unit.owner,unit.ability,unit.controllable,unit.expires,unit.bornAt,unit.diedAt,unit.removeAt]);
      include(unit.route.length - unit.cursor);
      for (let i = unit.cursor; i < unit.route.length; i++) {
        include(unit.route[i][0]);
        include(unit.route[i][1]);
      }
    }
    for (const effect of this.effects){
      includeState(effect);
      for (const value of [
        effect.source,
        effect.target,
        effect.skill,
        effect.amount,
        effect.at,
        effect.x,
        effect.y,
        effect.travelMs,
        effect.miss,
        effect.rank,
        effect.begin,
        effect.homing,
        effect.speed,
        effect.stepMs,
        effect.impactSteps,
        effect.critical,
      ])
        include(value ?? 0);
    }
    for (const zone of this.zones)
      for (const value of [
        zone.source,
        zone.first,
        zone.x,
        zone.y,
        zone.next,
        zone.remaining,
        zone.rank,
      ])
        include(value);
    const vision=this.vision.snapshot();
    includeState(this.drops);
    includeState(this.itemRules.stocks);
    includeState(this.reveals);
    includeState(this.destroyedTrees);
    includeState(this.corpses);
    includeState(this.nativeAudio);
    include(vision.updated);
    for(const records of [...vision.visible,...vision.explored])includeNumbers(records);
    return (hash >>> 0).toString(16).padStart(8, "0");
  }
}
