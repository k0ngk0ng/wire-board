export class NativeChecksumReference {
  checksum() {
    let hash = 2166136261;
    const include = (value) => {
      hash = Math.imul(hash ^ value, 16777619) >>> 0;
    };
    const includeState=(value)=>{
      if(Array.isArray(value)){
        include(91);include(value.length);for(const child of value)includeState(child);include(93);
      }else if(value&&typeof value==="object"){
        include(123);for(const key of Object.keys(value).sort()){includeState(key);includeState(value[key]);}include(125);
      }else{
        const text=JSON.stringify(value)??"undefined";include(text.length);for(const letter of text)include(letter.charCodeAt(0));
      }
    };
    const orderType = (value) =>
      ["move", "attackMove", "attack", "cast", "groundCast", "hold"].indexOf(
        value,
      );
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
      for (const value of [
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
      ])
        include(value ?? 0);
      for(const letter of unit.stunBuff??"")include(letter.charCodeAt(0));
      includeState([unit.kind,unit.key,unit.team,unit.actor,unit.playerColor,unit.properName,unit.skillState,unit.inventory,unit.itemCooldowns,unit.invisible,unit.invisibleUntil,unit.hidden,unit.trueSightRadius,unit.magicImmune,unit.illusion,unit.mechanical,unit.abilities,unit.nativeAbilities,unit.buffs,unit.nativeBuffs,unit.nativeIntegers,unit.removedNativeAbilities,unit.pathingDisabled,unit.animationOverride,unit.deathNotified,unit.disjointGeneration,unit.diedAt,unit.removeAt,unit.deathSerial]);
      if(unit.itemRegeneration)includeState(unit.itemRegeneration);
      if(["unitSwapItem","unitGiveItem","unitDropItem","unitSellItem","useItem"].includes(unit.order?.type))includeState(unit.order);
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
    for(const records of [...vision.visible,...vision.explored])for(const value of records)include(value);
    return hash.toString(16).padStart(8, "0");
  }
}
