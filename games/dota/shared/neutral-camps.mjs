import { fixed } from "./navigation.mjs";
import { roshanCombat } from "./roshan-combat.mjs";

const copy = (value) => JSON.parse(JSON.stringify(value));
const validTime = (value) => Number.isSafeInteger(value) && value >= 0;
const inside = (entity, rect) =>
  entity.x >= rect[0] * fixed &&
  entity.x <= rect[2] * fixed &&
  entity.y >= rect[1] * fixed &&
  entity.y <= rect[3] * fixed;

export class NeutralCamps {
  constructor(data, options = {}) {
    if (!data.neutralCamps || !data.roshan) throw new Error("invalid neutral data");
    this.data = data;
    this.camps = data.neutralCamps;
    this.randomSource = options.random ?? null;
    this.bountySource=options.bounty??null;
    this.mapElapsedAtZeroMs = options.mapElapsedAtZeroMs ?? 0;
    if (!validTime(this.mapElapsedAtZeroMs)) throw new Error("invalid map time");
    this.state = {
      version: 1,
      nowMs: -1,
      seed: (options.seed ?? 1) >>> 0,
      sequence: 0,
      nextCampMs: this.camps.firstSpawnMs,
      nextGrowthMs: data.roshan.growth.periodMs,
      mapElapsedAtZeroMs: this.mapElapsedAtZeroMs,
      previousGroups: {},
      units: [],
      roshan: {
        initialized: false,
        lifetime: 0,
        token: null,
        alive: false,
        respawnAtMs: null,
        aegisExpireAtMs: null,
        nextCheckMs: null,
        leashFlag: false,
      },
    };
  }

  scheduleCamps(delayMs) {
    if(!validTime(delayMs)||this.state.nowMs!==-1)throw Error("Invalid camp start time");
    this.state.campOriginMs=delayMs;
    this.state.nextCampMs=delayMs+this.camps.firstSpawnMs;
    this.state.nextGrowthMs=delayMs+this.data.roshan.growth.periodMs;
  }

  random(minimum, maximum) {
    let value;
    if (this.randomSource) value = this.randomSource(minimum, maximum);
    else {
      this.state.seed = (Math.imul(this.state.seed, 1664525) + 1013904223) >>> 0;
      value = minimum + (this.state.seed % (maximum - minimum + 1));
    }
    if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
      throw new Error("neutral random outside integer range");
    }
    return value;
  }

  statDefinition(key) {
    return key === this.data.roshan.unit.id ? this.data.roshan.unit : this.camps.units[key];
  }

  unit(key, point, kind, campId, atMs) {
    const definition = this.statDefinition(key);
    const token = `${kind}:${campId}:${++this.state.sequence}`;
    const unit = {
      token,
      id: null,
      key,
      kind: "neutral",
      team: -1,
      campId,
      x: point[0] * fixed,
      y: point[1] * fixed,
      hp: definition.hp * 100,
      maxHp: definition.hp * 100,
      attackMin: definition.attackMin,
      attackMax: definition.attackMax,
      armorHundredths: definition.armorHundredths,
      spawnedAtMs: atMs,
      alive: true,
      neutralKind: kind,
    };
    this.state.units.push(copy(unit));
    return unit;
  }

  roshanStats(atMs) {
    const definition = this.data.roshan;
    const growth = definition.growth;
    const elapsed = Math.max(0, atMs - (this.state.campOriginMs ?? 0));
    const level = Math.min(growth.maxLevel, Math.floor(elapsed / growth.periodMs));
    const rank = Math.min(growth.auraMaxRank, level + growth.auraInitialRank);
    return {
      growthLevel: level,
      maxHp: (definition.unit.hp + level * growth.hpPerLevel) * 100,
      attackMin: definition.unit.attackMin + level * growth.damagePerLevel,
      attackMax: definition.unit.attackMax + level * growth.damagePerLevel,
      armorHundredths: definition.unit.armorHundredths + rank * growth.auraArmorHundredthsPerRank,
      slamRank: Math.min(
        growth.slamMaxRank,
        1 + Math.floor((atMs + this.mapElapsedAtZeroMs) / growth.slamPeriodMs),
      ),
    };
  }

  spawnRoshan(atMs) {
    const state = this.state.roshan;
    state.initialized = true;
    state.lifetime++;
    state.alive = true;
    state.respawnAtMs = null;
    state.aegisExpireAtMs = null;
    state.nextCheckMs = atMs + this.data.roshan.leashCheckMs;
    state.leashFlag = true;
    const unit = this.unit(this.data.roshan.unit.id, this.data.roshan.spawn, "roshan", "roshan", atMs);
    Object.assign(unit, this.roshanStats(atMs), { slamRank: 1 });
    unit.hp = unit.maxHp;
    unit.drops = [];
    if (state.lifetime >= this.data.roshan.cheese.firstLifetime) {
      unit.drops.push({ id: this.data.roshan.cheese.itemId, charges: 1 });
    }
    unit.drops.push({ id: this.data.roshan.aegis.itemId, charges: 1 });
    Object.assign(this.state.units[this.state.units.length - 1], copy(unit));
    roshanCombat.spawn(this.data.roshan, unit);
    state.token = unit.token;
    return { type: "neutral-spawn", kind: "roshan", campId: "roshan", groupId: null, atMs, units: [unit] };
  }

  blocks(entity) {
    const policy = this.camps.blocking;
    if (!entity || entity.removed || entity.alive === false || (Number.isSafeInteger(entity.hp) && entity.hp <= 0)) {
      return false;
    }
    if (!Number.isSafeInteger(entity.x) || !Number.isSafeInteger(entity.y)) return false;
    const key = entity.key ?? entity.type ?? entity.unitTypeId;
    if (policy.ignoreUnitIds.includes(key)) return false;
    const abilities = entity.abilities ?? [];
    return !policy.ignoreAbilityIds.some((id) => Array.isArray(abilities) ? abilities.includes(id) : Boolean(abilities[id]));
  }

  spawnCamps(atMs, entities) {
    const blockers = [...entities, ...this.state.units.filter((unit) => unit.alive && unit.id === null)];
    const events = [];
    for (const camp of this.camps.camps) {
      if (blockers.some((entity) => this.blocks(entity) && inside(entity, camp.blockRect))) continue;
      const previous = this.state.previousGroups[camp.id];
      let index;
      for (let attempt = 0; attempt < 10000; attempt++) {
        index = this.random(0, camp.groups.length - 1);
        if (camp.groups[index] !== previous) break;
        if (attempt === 9999) throw new Error("neutral random cannot leave previous group");
      }
      const groupId = camp.groups[index];
      this.state.previousGroups[camp.id] = groupId;
      const units = this.camps.groups[groupId].map((key) => this.unit(key, camp.spawn, "camp", camp.id, atMs));
      blockers.push(...units);
      events.push({ type: "neutral-spawn", kind: "camp", campId: camp.id, groupId, atMs, units });
    }
    return events;
  }

  checkRoshan(atMs, entities) {
    const state = this.state.roshan;
    const record = this.state.units.find((unit) => unit.token === state.token);
    const current = entities.find((unit) => unit.id === record.id && record.id !== null) ?? record;
    const stats = this.roshanStats(atMs);
    const events = [{ type: "roshan-ability-level", token: state.token, id: record.id, slamRank: stats.slamRank, atMs }];
    if (!this.data.roshan.leashRegions.some((rect) => inside(current, rect))) {
      if (state.leashFlag) state.leashFlag = false;
      else {
        state.leashFlag = true;
        record.x = this.data.roshan.spawn[0] * fixed;
        record.y = this.data.roshan.spawn[1] * fixed;
        events.push({ type: "neutral-return", token: record.token, id: record.id, x: record.x, y: record.y, atMs });
      }
    }
    state.nextCheckMs += this.data.roshan.leashCheckMs;
    return events;
  }

  advance(nowMs, entities) {
    if (!validTime(nowMs) || nowMs < this.state.nowMs) throw new Error("neutral time must be ordered integer milliseconds");
    if (!Array.isArray(entities)) throw new Error("invalid neutral entity list");
    const events = [];
    if (!this.state.roshan.initialized) events.push(this.spawnRoshan(0));
    for (;;) {
      const roshan = this.state.roshan;
      const next = Math.min(
        this.state.nextCampMs,
        this.state.nextGrowthMs,
        roshan.respawnAtMs ?? Number.MAX_SAFE_INTEGER,
        roshan.aegisExpireAtMs ?? Number.MAX_SAFE_INTEGER,
        roshan.nextCheckMs ?? Number.MAX_SAFE_INTEGER,
      );
      if (next > nowMs) break;
      if (next === roshan.aegisExpireAtMs) {
        events.push({ type: "aegis-expire", itemId: this.data.roshan.aegis.itemId, heldOnly: true, reason: "death-timeout", atMs: next });
        roshan.aegisExpireAtMs = null;
      }
      if (next === roshan.respawnAtMs) {
        events.push({ type: "aegis-expire", itemId: this.data.roshan.aegis.itemId, heldOnly: true, reason: "roshan-respawn", atMs: next });
        events.push(this.spawnRoshan(next));
      }
      if (next === this.state.nextGrowthMs) {
        if (roshan.alive) {
          const record = this.state.units.find(unit => unit.token === roshan.token);
          const stats = this.roshanStats(next);
          if (record.growthLevel < stats.growthLevel) {
            const added = stats.maxHp - record.maxHp;
            events.push({ type: "roshan-growth", token: roshan.token, id: record.id, ...stats, hpAddedHundredths: added, atMs: next });
            Object.assign(record, stats, { hp: record.hp + added });
          }
        }
        this.state.nextGrowthMs += this.data.roshan.growth.periodMs;
      }
      if (next === roshan.nextCheckMs) events.push(...this.checkRoshan(next, entities));
      if (next === this.state.nextCampMs) {
        events.push(...this.spawnCamps(next, entities));
        const origin=this.state.campOriginMs??0;
        this.state.nextCampMs = next === origin+this.camps.firstSpawnMs ? origin+this.camps.periodMs : next + this.camps.periodMs;
      }
    }
    this.state.nowMs = nowMs;
    return events;
  }

  attach(token, id) {
    const record = this.state.units.find((unit) => unit.token === token);
    if (!record || !record.alive || !Number.isSafeInteger(id) || id < 1) {
      throw new Error("invalid neutral attachment");
    }
    if (this.state.units.some((unit) => unit.token !== token && unit.id === id)) {
      throw new Error("duplicate neutral match id");
    }
    if (record.id !== null && record.id !== id) throw new Error("neutral attachment changed");
    record.id = id;
  }

  bounty(definition) {
    if(this.bountySource)return this.bountySource(definition);
    const dice = definition.bountyDice;
    if (!dice) return this.random(definition.bountyMin, definition.bountyMax);
    let gold = dice.base;
    for (let index = 0; index < dice.count; index++) gold += this.random(1, dice.sides);
    return gold;
  }

  kill(unit, killer, nowMs) {
    if (!validTime(nowMs) || nowMs < this.state.nowMs) throw new Error("neutral death time must be ordered");
    const record = this.state.units.find((entry) =>
      unit.token ? entry.token === unit.token : entry.id !== null && entry.id === unit.id,
    );
    if (!record || (unit.id && record.id !== unit.id)) return { ok: false, reason: "unknown-neutral", events: [] };
    if (!record.alive) return { ok: false, reason: "already-dead", events: [] };
    const definition = this.statDefinition(record.key);
    const gold = this.bounty(definition);
    record.alive = false;
    record.hp = 0;
    const events = [{ type: "neutral-reward", token: record.token, id: record.id, killerId: killer?.id ?? null, team: killer?.team ?? null, gold, experience: definition.experience, teamGoldEach: record.neutralKind === "roshan" && [0, 1].includes(killer?.team) ? this.data.roshan.teamGold : 0, atMs: nowMs }];
    if (record.neutralKind === "roshan") {
      const state = this.state.roshan;
      const respawnSeconds = this.random(this.data.roshan.respawnMinMs / 1000, this.data.roshan.respawnMaxMs / 1000);
      state.alive = false;
      state.respawnAtMs = nowMs + respawnSeconds * 1000;
      state.aegisExpireAtMs = nowMs + this.data.roshan.aegis.expireAfterDeathMs;
      state.nextCheckMs = null;
      for (const drop of record.drops) {
        events.push({ type: "item-drop", ...drop, x: Number.isSafeInteger(unit.x) ? unit.x : record.x, y: Number.isSafeInteger(unit.y) ? unit.y : record.y, atMs: nowMs });
      }
    }
    this.state.nowMs = nowMs;
    return { ok: true, events };
  }

  snapshot() {
    return copy(this.state);
  }

  restore(snapshot) {
    if (!snapshot || snapshot.version !== 1 || !Number.isSafeInteger(snapshot.nowMs) || snapshot.nowMs < -1 || !validTime(snapshot.seed) || snapshot.seed > 4294967295 || !validTime(snapshot.sequence) || !validTime(snapshot.nextCampMs) || !validTime(snapshot.nextGrowthMs) || !validTime(snapshot.mapElapsedAtZeroMs) || !Array.isArray(snapshot.units) || !snapshot.previousGroups || typeof snapshot.previousGroups !== "object" || Array.isArray(snapshot.previousGroups) || !snapshot.roshan) {
      throw new Error("invalid neutral snapshot");
    }
    if(snapshot.campOriginMs!==undefined&&!validTime(snapshot.campOriginMs))throw Error("invalid camp start checkpoint");
    const tokens = new Set();
    const ids = new Set();
    for (const unit of snapshot.units) {
      if (!unit || typeof unit.token !== "string" || tokens.has(unit.token) || !this.statDefinition(unit.key) || !Number.isSafeInteger(unit.x) || !Number.isSafeInteger(unit.y) || !validTime(unit.spawnedAtMs) || typeof unit.alive !== "boolean" || (unit.id !== null && (!Number.isSafeInteger(unit.id) || unit.id < 1 || ids.has(unit.id)))) {
        throw new Error("invalid neutral snapshot unit");
      }
      if (!["camp", "roshan"].includes(unit.neutralKind) || !validTime(unit.hp) || !validTime(unit.maxHp) || (unit.neutralKind === "camp" && !this.camps.camps.some((camp) => camp.id === unit.campId)) || (unit.neutralKind === "roshan" && (!Array.isArray(unit.drops) || unit.drops.some((drop) => !this.data.itemCatalog[drop.id] || !validTime(drop.charges))))) {
        throw new Error("invalid neutral snapshot unit state");
      }
      tokens.add(unit.token);
      if (unit.id !== null) ids.add(unit.id);
    }
    for (const camp of this.camps.camps) {
      const previous = snapshot.previousGroups[camp.id];
      if (previous !== undefined && !camp.groups.includes(previous)) throw new Error("invalid neutral snapshot pool");
    }
    if (Object.keys(snapshot.previousGroups).some((id) => !this.camps.camps.some((camp) => String(camp.id) === id))) {
      throw new Error("invalid neutral snapshot camp");
    }
    const state = snapshot.roshan;
    if (typeof state.initialized !== "boolean" || typeof state.alive !== "boolean" || typeof state.leashFlag !== "boolean" || !validTime(state.lifetime) || (state.token !== null && !tokens.has(state.token)) || [state.respawnAtMs, state.aegisExpireAtMs, state.nextCheckMs].some((value) => value !== null && !validTime(value))) {
      throw new Error("invalid neutral snapshot Roshan");
    }
    const current = snapshot.units.find((unit) => unit.token === state.token);
    if (state.initialized && (!current || current.key !== this.data.roshan.unit.id || current.neutralKind !== "roshan" || current.alive !== state.alive || state.lifetime !== snapshot.units.filter((unit) => unit.neutralKind === "roshan").length)) {
      throw new Error("invalid neutral snapshot Roshan identity");
    }
    this.state = copy(snapshot);
    this.mapElapsedAtZeroMs = snapshot.mapElapsedAtZeroMs;
  }
}
