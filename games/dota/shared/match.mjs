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
  rangedSpawns,
  damageFactors,
} from "./combat-rules.mjs";
import { castSpell, spellImpact, updateSpells } from "./spells.mjs";
import { computerOrder } from "./opponent.mjs";

export const ruleVersion = "6.83d-match-2";
const commands = new Set([
  "pick",
  "move",
  "stop",
  "hold",
  "attack",
  "attackMove",
  "learn",
  "cast",
  "groundCast",
  "buy",
  "use",
  "sell",
  "restart",
]);
const pointOrders = new Set(["move", "attackMove", "groundCast"]);
const teamIndex = (name) => teams.indexOf(name);
const bounded = (v, min, max) =>
  Number.isSafeInteger(v) && v >= min && v <= max;

export class DotaMatch {
  constructor(grid, data, mode = "solo") {
    this.grid = grid;
    this.data = data;
    this.mode = mode;
    this.buildings = [
      ...data.structures,
      ...data.fountains.map((f) => ({ ...f, role: "fountain" })),
    ];
    this.nav = navigationFor(grid);
    this.itemIds = Object.keys(data.items).sort();
    this.shops = data.shops.map((shop) => ({
      ...shop,
      ...worldPoint(...shop.xy),
    }));
    this.reset();
  }

  reset() {
    this.frame = 0;
    this.started = 0;
    this.phase = "picking";
    this.winner = -1;
    this.round = (this.round ?? 0) + 1;
    this.sequences = [0, 0];
    this.pending = [];
    this.seed = 683 + this.round;
    this.units = new Map();
    this.structures = [];
    this.players = [null, null];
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
      unit.invulnerable = true;
      this.structures.push(unit);
      this.units.set(unit.id, unit);
    }
  }

  hero(actor) {
    return this.players[actor];
  }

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
      !bounded(op.actor, 0, 1) ||
      op.sequence !== this.sequences[op.actor] + 1 ||
      !bounded(op.frame, this.frame + 1, this.frame + 120)
    )
      return false;
    if (
      pointOrders.has(op.type) &&
      (!bounded(op.x, -8192, 8191) || !bounded(op.y, -8192, 8191))
    )
      return false;
    if (op.type === "pick" && !bounded(op.arg ?? 0, 0, heroes.length - 1))
      return false;
    if (
      ["learn", "cast", "groundCast"].includes(op.type) &&
      !bounded(op.arg, 0, op.type === "learn" ? 4 : 3)
    )
      return false;
    if (op.type === "buy" && !bounded(op.arg, 0, this.itemIds.length - 1))
      return false;
    if (["sell", "use"].includes(op.type) && !bounded(op.arg, 0, 5))
      return false;
    if (
      ["attack", "cast"].includes(op.type) &&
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

  rank(unit, slot, rank = unit.skills[slot]) {
    const id = this.data.heroes[unit.key].abilities[slot];
    return this.data.abilities[id].levels[rank - 1] ?? {};
  }

  blueprint(unit) {
    if (unit.kind === "structure") return this.buildings[unit.defIndex];
    if (unit.kind === "hero") return this.data.heroes[unit.key];
    return (
      unit.super ? this.data.rules.creepGrowth.superUnits : this.data.creeps
    )[teams[unit.team]][unit.role];
  }

  stats(unit) {
    if (unit.kind === "hero") return heroStats(this, unit);
    const d = this.blueprint(unit);
    const bonus = unit.growthDamage ?? 0;
    return {
      speed: d.moveSpeed
        ? Math.max(
            100,
            Math.round(
              (d.moveSpeed *
                (100 - (unit.slowUntil > this.frame ? unit.slowPercent : 0))) /
                100,
            ),
          )
        : 0,
      range: d.range ?? 0,
      min: (d.attackMin ?? 0) + bonus,
      max: (d.attackMax ?? 0) + bonus,
      interval: ticks(
        (d.attackTimeMs ?? 1000) * (unit.attackSlowUntil > this.frame ? 5 : 1),
      ),
      windup: Math.max(1, ticks(d.attackPointMs ?? 300)),
      armor100:
        ((d.armor ?? 0) +
          (unit.warcryUntil > this.frame ? unit.warcryArmor : 0)) *
        100,
      projectile: d.attackProjectileSpeed ?? 0,
    };
  }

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

  pick(actor, index) {
    if (
      this.phase !== "picking" ||
      this.hero(actor) ||
      this.hero(1 - actor)?.key === heroes[index]
    )
      return false;
    const key = heroes[index];
    const unit = baseUnit(actor + 1, "hero", actor, key, spawn[actor], 0);
    Object.assign(unit, {
      gold: 4375,
      xp: 0,
      level: 1,
      points: 1,
      attributeRank: 0,
      skills: [0, 0, 0, 0],
      cooldowns: [0, 0, 0, 0],
      bag: [],
      charges: 3,
      chargeAt: 0,
      deaths: 0,
      kills: 0,
      lastHits: 0,
      denies: 0,
      respawn: 0,
      nextThink: 0,
      idleAggro: true,
    });
    this.players[actor] = unit;
    this.units.set(unit.id, unit);
    this.updateVitals(unit);
    this.emit("pick", { source: unit.id });
    if (this.mode === "solo" && !this.hero(1) && actor === 0)
      this.pick(1, 1 - index);
    if (this.phase === "picking" && this.players.every(Boolean)) {
      this.phase = "playing";
      this.started = this.frame;
      this.spawnWave();
    }
    return true;
  }

  command(op) {
    if (op.type === "restart") {
      if (this.phase !== "ended") return false;
      const frame = this.frame,
        sequences = this.sequences;
      this.reset();
      this.frame = frame;
      this.sequences = sequences;
      return true;
    }
    if (op.type === "pick") return this.pick(op.actor, op.arg ?? 0);
    const hero = this.hero(op.actor);
    if (!hero || hero.hp <= 0 || this.phase === "ended") return false;
    if (op.type === "learn") {
      if (op.arg === 4) {
        if (
          !hero.points ||
          hero.attributeRank >= this.data.attributeBonus.levels ||
          hero.level < 1 + 2 * hero.attributeRank
        )
          return false;
        hero.attributeRank++;
        hero.points--;
        this.updateVitals(hero);
        this.emit("learn", { source: hero.id, skill: 4 });
        return true;
      }
      const slot = op.arg,
        rank = hero.skills[slot],
        levels =
          this.data.abilities[this.data.heroes[hero.key].abilities[slot]]
            .levels;
      if (
        hero.points <= 0 ||
        rank >= levels.length ||
        hero.level < (slot === 3 ? [6, 11, 16][rank] : 1 + rank * 2)
      )
        return false;
      hero.skills[slot]++;
      hero.points--;
      this.emit("learn", { source: hero.id, skill: slot });
      return true;
    }
    if (op.type === "buy" || op.type === "sell" || op.type === "use")
      return this.itemOrder(hero, op);
    if (op.type === "stop" || op.type === "hold") {
      this.clearOrder(hero);
      if (op.type === "hold") hero.order = { type: "hold" };
      hero.idleAggro = op.type === "hold";
      return true;
    }
    if (op.type === "attack" || op.type === "cast") {
      const target = this.units.get(op.target);
      if (
        op.type === "attack" &&
        (!this.canAttack(hero, target, true) ||
          !this.visibleTo(hero.team, target))
      )
        return false;
      if (op.type === "cast" && !this.canCast(hero, op.arg, target))
        return false;
    }
    if (op.type === "groundCast" && !this.canCast(hero, op.arg)) return false;
    this.clearOrder(hero);
    hero.idleAggro = true;
    hero.order = {
      type: op.type,
      arg: op.arg ?? 0,
      target: op.target ?? 0,
      x: op.x ?? 0,
      y: op.y ?? 0,
    };
    if (op.type === "move" || op.type === "attackMove")
      this.go(hero, op.x, op.y);
    return true;
  }

  itemOrder(hero, op) {
    if (op.type === "buy") {
      const item = this.data.items[this.itemIds[op.arg]];
      if (
        !item ||
        hero.gold < item.cost ||
        hero.bag.length >= 6 ||
        !shopInReach(this, hero, op.arg)
      )
        return false;
      hero.gold -= item.cost;
      hero.bag.push(op.arg);
      this.updateVitals(hero);
      this.emit("buy", { source: hero.id, item: op.arg });
      return true;
    }
    const index = hero.bag[op.arg];
    if (index === undefined) return false;
    const item = this.data.items[this.itemIds[index]];
    if (op.type === "sell") {
      if (!this.shops.some((shop) => distance(shop, hero) <= 1200))
        return false;
      hero.gold += Math.floor(item.cost / 2);
    } else {
      if (!item.effects.heal && !item.effects.restoreMana) return false;
      hero.hp = Math.min(hero.maxHp, hero.hp + (item.effects.heal ?? 0) * 100);
      hero.mana = Math.min(
        hero.maxMana,
        hero.mana + (item.effects.restoreMana ?? 0) * 100,
      );
    }
    hero.bag.splice(op.arg, 1);
    this.updateVitals(hero, false);
    return true;
  }

  clearOrder(unit) {
    unit.order = null;
    unit.windup = null;
    unit.target = 0;
    unit.route = [];
    unit.cursor = 0;
    unit.nextPath = 0;
    unit.action = "stand";
  }

  canCast(hero, slot, target) {
    if (
      !hero.skills[slot] ||
      hero.stunUntil > this.frame ||
      hero.cooldowns[slot] > this.frame
    )
      return false;
    const rank = this.rank(hero, slot);
    if (hero.mana < rank.mana * 100) return false;
    if (hero.key === "sven")
      return (
        slot === 2 ||
        slot === 3 ||
        (slot === 0 && this.spellTarget(hero, target))
      );
    return (
      (slot === 0 && hero.charges > 0) ||
      (slot === 3 && this.spellTarget(hero, target))
    );
  }

  spellTarget(unit, target) {
    return (
      target &&
      target.hp > 0 &&
      target.team !== unit.team &&
      target.kind !== "structure" &&
      this.visibleTo(unit.team, target)
    );
  }

  go(unit, x, y) {
    unit.route = this.nav.routeFor(unit, x, y);
    unit.cursor = 0;
  }

  chase(unit, target, reach) {
    if (distance(unit, target) <= reach) return true;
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
      Math.floor((this.frame - this.started) / ticks(g.statPeriodMs)) + mega,
    );
    const max = (this.blueprint(unit).hp + level * upgrade.hpPerLevel) * 100;
    if (unit.hp > 0) unit.hp += max - unit.maxHp;
    unit.maxHp = max;
    unit.growthDamage = level * upgrade.damagePerLevel;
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
    const ms = (this.frame - this.started) * 50;
    for (const [laneIndex, lane] of lanes.entries())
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
            role === "melee" ? track.spawn : rangedSpawns[team][lane];
          for (let i = 0; i < count; i++) {
            const unit = baseUnit(
              this.nextId++,
              "creep",
              team,
              d.id,
              origin,
              d.hp,
            );
            const dx = 32 * (((i + 1) % 3) - 1),
              dy = 32 * Math.floor((i + 1) / 3);
            if (i && this.nav.walkable(origin[0] + dx, origin[1] + dy)) {
              unit.x += dx * fixed;
              unit.y += dy * fixed;
            }
            Object.assign(unit, {
              role,
              lane,
              super: improved,
              nextPath: this.frame + laneIndex,
              radius: d.collision,
            });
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
      !target ||
      target.hp <= 0 ||
      target.id === source.id ||
      this.protected(target)
    )
      return false;
    if (source.team !== target.team) return true;
    return Boolean(
      explicit && target.kind === "creep" && target.hp * 2 < target.maxHp,
    );
  }

  sight(unit) {
    const night = Math.floor((this.frame - this.started) / 4800) % 2 === 1;
    if (unit.kind === "hero")
      return this.data.heroes[unit.key].sight[night ? "night" : "day"];
    return unit.kind === "structure" ? 1600 : night ? 800 : 850;
  }

  visibleTo(team, target) {
    if (target.team === team || target.kind === "structure") return true;
    const sniper = this.hero(team);
    if (
      sniper?.key === "sniper" &&
      sniper.action === "spell" &&
      sniper.order?.type === "cast" &&
      sniper.order.arg === 3 &&
      sniper.order.target === target.id
    )
      return true;
    for (const u of this.units.values()) {
      if (u.team !== team || u.hp <= 0) continue;
      const sight = this.sight(u);
      if (
        Math.abs(u.x - target.x) <= sight * fixed &&
        Math.abs(u.y - target.y) <= sight * fixed &&
        distance(u, target) <= sight
      )
        return true;
    }
    return false;
  }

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

  nearest(unit, radius) {
    let best = null,
      score = Infinity;
    for (const u of this.enemies(unit, radius)) {
      if (!this.canAttack(unit, u)) continue;
      const rank = distance(unit, u) + (u.kind === "structure" ? 1100 : 0);
      if (rank < score) {
        best = u;
        score = rank;
      }
    }
    return best;
  }

  attack(unit, target, stats) {
    if (!this.canAttack(unit, target, unit.kind === "hero")) return false;
    const range = stats.range + target.radius;
    if (distance(unit, target) > range) {
      if (unit.kind === "structure" || unit.order?.type === "hold")
        return false;
      this.chase(unit, target, range);
      return false;
    }
    unit.route = [];
    unit.cursor = 0;
    if (unit.nextAttack <= this.frame) {
      unit.windup = {
        type: "attack",
        target: target.id,
        at: this.frame + stats.windup,
      };
      unit.nextAttack = this.frame + stats.interval;
      unit.action = "attack";
      unit.actionAt = this.frame;
      unit.facing = Math.round(
        Math.atan2(target.y - unit.y, target.x - unit.x) * 1000,
      );
    }
    return true;
  }

  damage(source, target, raw, type) {
    if (!target || target.hp <= 0 || this.phase !== "playing") return 0;
    let amount = raw;
    if (type === "magic" && target.kind === "hero")
      amount = Math.floor((amount * 75) / 100);
    if (type === "physical") {
      const multiplier =
        damageFactors[this.blueprint(source).attackType]?.[
          this.blueprint(target).armorType
        ] ?? 100;
      amount = Math.round((amount * multiplier) / 100);
      amount = armorDamage(amount, this.stats(target).armor100);
    }
    target.hp = Math.max(0, target.hp - Math.max(0, amount));
    if (target.hp === 0) this.death(source, target);
    return amount;
  }

  death(killer, unit) {
    this.clearOrder(unit);
    this.emit("death", { source: killer.id, target: unit.id });
    const ally = killer.team === unit.team;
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
      unit.deaths++;
      unit.respawn =
        this.frame +
        this.data.rules.heroRespawn.secondsAtLevel[unit.level - 1] * 20;
      unit.gold = Math.max(0, unit.gold - 30 * unit.level);
      unit.strengthUntil =
        unit.warcryUntil =
        unit.stunUntil =
        unit.slowUntil =
          0;
    }
    const def = unit.kind === "hero" ? {} : this.blueprint(unit);
    const reward =
      def.bountyMin !== undefined
        ? [def.bountyMin, def.bountyMax]
        : [
            unit.kind === "hero" ? 200 + unit.level * 9 : 150,
            unit.kind === "hero" ? 200 + unit.level * 9 : 200,
          ];
    if (killer.kind === "hero") {
      if (ally) killer.denies++;
      else {
        killer.gold += this.random(reward[0], reward[1]);
        if (unit.kind === "hero") killer.kills++;
        if (unit.kind === "creep") killer.lastHits++;
      }
    }
    for (const hero of this.players) {
      if (!hero || hero.hp <= 0 || hero.team === unit.team) continue;
      if (unit.kind === "structure")
        hero.gold += unit.role === "tower" ? 160 : 50;
      if (distance(hero, unit) > 1300) continue;
      const gain =
        def.experience ??
        (unit.kind === "hero"
          ? 100 + 50 * unit.level
          : unit.role === "ranged"
            ? 41
            : 62);
      hero.xp += ally ? Math.floor(gain / 2) : gain;
      while (
        hero.level < this.data.rules.maxHeroLevel &&
        hero.xp >= this.data.rules.heroExperienceThresholds[hero.level - 1]
      ) {
        hero.level++;
        hero.points++;
        this.updateVitals(hero);
        this.emit("level", { source: hero.id, level: hero.level });
      }
    }
  }

  launchAttack(unit, target) {
    if (!this.canAttack(unit, target, unit.kind === "hero")) return;
    const stats = this.stats(unit);
    if (distance(unit, target) > stats.range + target.radius + 80) return;
    const amount = this.random(stats.min, stats.max) * 100;
    if (unit.kind === "hero")
      this.emit("strike", { source: unit.id, target: target.id });
    const delay = stats.projectile
      ? Math.max(1, ticks((1000 * distance(unit, target)) / stats.projectile))
      : 0;
    const hit = {
      kind: "attack",
      source: unit.id,
      target: target.id,
      amount,
      at: this.frame + delay,
      x: unit.x,
      y: unit.y,
      begin: this.frame,
    };
    if (delay) this.effects.push(hit);
    else this.impact(hit);
  }

  impact(hit) {
    const source = this.units.get(hit.source),
      target = this.units.get(hit.target);
    if (!source || !target || (target.hp <= 0 && !hit.homing)) return;
    if (hit.kind !== "attack") {
      spellImpact(this, source, target, hit);
      return;
    }
    if (this.stats(source).projectile > 0)
      this.emit("attackImpact", {
        source: source.id,
        target: target.id,
        model: this.blueprint(source).projectile,
        x: Math.round(target.x / fixed),
        y: Math.round(target.y / fixed),
        height: this.blueprint(target).weaponVisual.impactZ,
        team: source.team,
        begin: hit.begin,
      });
    this.damage(source, target, hit.amount, "physical");
    if (
      source.kind === "hero" &&
      source.skills[1] &&
      source.team !== target.team &&
      target.kind !== "structure"
    ) {
      const rank = this.rank(source, 1);
      if (source.key === "sven") {
        for (const other of this.units.values()) {
          if (
            other !== target &&
            other.team === target.team &&
            other.hp > 0 &&
            other.kind !== "structure" &&
            distance(other, target) <= rank.aoe
          )
            this.damage(
              source,
              other,
              Math.round((hit.amount * rank.damageBasisPoints) / 10000),
              "cleave",
            );
        }
      } else if (
        this.random(1, 100) <= Math.floor(rank.chanceBasisPoints / 100)
      ) {
        this.damage(source, target, rank.damage * 100, "physical");
        target.slowUntil = this.frame + ticks(rank.durationMs);
        target.slowPercent = Math.round(rank.moveSlowBasisPoints / 100);
        target.attackSlowUntil = this.frame + ticks(rank.durationMs);
      }
    }
  }

  stepUnit(unit) {
    if (unit.hp <= 0 || unit.stunUntil > this.frame) return;
    if (unit.windup) {
      if (this.frame < unit.windup.at) return;
      const windup = unit.windup;
      unit.windup = null;
      if (windup.type === "attack")
        this.launchAttack(unit, this.units.get(windup.target));
      else castSpell(this, unit, windup);
      return;
    }
    const order = unit.order;
    if (order?.type === "cast" || order?.type === "groundCast") {
      const target = this.units.get(order.target);
      if (!this.canCast(unit, order.arg, target)) {
        this.clearOrder(unit);
        return;
      }
      const rank = this.rank(unit, order.arg);
      const aim =
        order.type === "groundCast" ? worldPoint(order.x, order.y) : target;
      if (!aim || this.chase(unit, aim, rank.castRange)) {
        unit.windup = {
          ...order,
          at:
            this.frame +
            ticks(
              this.data.heroes[unit.key].castPointMs +
                (unit.key === "sniper" && order.arg === 3
                  ? rank.castTimeMs
                  : 0),
            ),
        };
        unit.action = "spell";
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
        (order?.type !== "attack" && target && distance(unit, target) > 1000)
      ) {
        unit.target = 0;
        target = null;
        if (order?.type === "attack") unit.order = null;
      }
      if (
        !target &&
        (unit.kind !== "hero" || unit.idleAggro) &&
        (this.frame + unit.id) % 5 === 0
      ) {
        const radius =
          unit.kind === "structure"
            ? this.stats(unit).range
            : unit.kind === "hero"
              ? this.stats(unit).range + 125
              : 650;
        if (radius > 0) target = this.nearest(unit, radius);
        if (target) unit.target = target.id;
      }
      if (target) this.attack(unit, target, this.stats(unit));
      else if (
        unit.kind === "creep" &&
        unit.cursor >= unit.route.length &&
        unit.nextPath <= this.frame
      )
        this.laneOrder(unit);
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
    if (unit.cursor < unit.route.length) {
      const x = unit.x,
        y = unit.y;
      advanceRoute(unit, this.stats(unit).speed);
      unit.facing = Math.round(Math.atan2(unit.y - y, unit.x - x) * 1000);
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
      hero.mana = Math.min(
        hero.maxMana,
        hero.mana +
          stats.manaRegen +
          (fountain
            ? Math.round(
                (hero.maxMana * fountain.manaBasisPointsPerSecond) / 10000,
              ) + fountain.manaHundredthsPerSecond
            : 0),
      );
    }
  }

  advance(count = 1) {
    for (let i = 0; i < count; i++) {
      this.frame++;
      while (this.pending.length && this.pending[0].frame <= this.frame) {
        const op = this.pending.shift();
        if (!this.command(op))
          this.emit("rejected", { actor: op.actor, type: op.type });
      }
      if (this.phase !== "playing") continue;
      const elapsed = this.frame - this.started;
      if (
        elapsed &&
        elapsed % ticks(this.data.rules.passiveGold.periodMs) === 0
      )
        for (const hero of this.players)
          hero.gold += this.data.rules.passiveGold.normal;
      if (
        elapsed &&
        elapsed % ticks(this.data.rules.creepGrowth.statPeriodMs) === 0
      )
        for (const u of this.units.values())
          if (u.kind === "creep") this.updateGrowth(u);
      if (elapsed && elapsed % ticks(this.data.rules.wavePeriodMs) === 0)
        this.spawnWave();
      if (elapsed && elapsed % 20 === 0) this.second();
      for (const hero of this.players) {
        if (
          hero.hp === 0 &&
          hero.respawn < this.frame &&
          elapsed % ticks(this.data.rules.heroRespawn.pollMs) === 0
        ) {
          Object.assign(hero, worldPoint(...spawn[hero.team]), {
            hp: hero.maxHp,
            mana: hero.maxMana,
            respawn: 0,
            idleAggro: true,
          });
          this.emit("respawn", { source: hero.id });
        }
      }
      if (this.mode === "solo" && this.frame % 10 === 0) {
        const op = computerOrder(this, 1);
        if (op) this.command(op);
      }
      updateSpells(this);
      for (const unit of this.units.values()) {
        if (this.phase !== "playing") break;
        this.stepUnit(unit);
      }
      const due = this.effects.filter((effect) => effect.at <= this.frame);
      this.effects = this.effects.filter((effect) => effect.at > this.frame);
      for (const effect of due) this.impact(effect);
      if (elapsed % 20 === 0)
        for (const unit of this.units.values())
          if (
            unit.kind === "creep" &&
            unit.hp === 0 &&
            !this.effects.some(
              (e) => e.source === unit.id || e.target === unit.id,
            )
          )
            this.units.delete(unit.id);
    }
  }

  checkpoint() {
    const state = {
      frame: this.frame,
      started: this.started,
      phase: this.phase,
      winner: this.winner,
      round: this.round,
      sequences: this.sequences,
      pending: this.pending,
      seed: this.seed,
      wave: this.wave,
      nextId: this.nextId,
      eventId: this.eventId,
      effects: this.effects,
      zones: this.zones,
      units: [...this.units.values()],
    };
    return structuredClone(state);
  }

  restore(checkpoint) {
    const state = structuredClone(checkpoint);
    const units = state.units;
    delete state.units;
    Object.assign(this, state);
    this.units = new Map(units.map((u) => [u.id, u]));
    this.structures = units.filter((u) => u.kind === "structure");
    this.players = [this.units.get(1) ?? null, this.units.get(2) ?? null];
    this.events = [];
  }

  checksum() {
    let hash = 2166136261;
    const include = (value) => {
      hash = Math.imul(hash ^ value, 16777619) >>> 0;
    };
    const orderType = (value) =>
      ["move", "attackMove", "attack", "cast", "groundCast", "hold"].indexOf(
        value,
      );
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
        unit.target,
        unit.nextAttack,
        unit.nextPath,
        unit.waypoint,
        unit.stunUntil,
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
      include(unit.route.length - unit.cursor);
      for (let i = unit.cursor; i < unit.route.length; i++) {
        include(unit.route[i][0]);
        include(unit.route[i][1]);
      }
    }
    for (const effect of this.effects)
      for (const value of [
        effect.source,
        effect.target,
        effect.skill,
        effect.amount,
        effect.at,
        effect.x,
        effect.y,
        effect.travelMs,
      ])
        include(value ?? 0);
    for (const zone of this.zones)
      for (const value of [
        zone.source,
        zone.x,
        zone.y,
        zone.next,
        zone.remaining,
        zone.rank,
      ])
        include(value);
    return hash.toString(16).padStart(8, "0");
  }
}
