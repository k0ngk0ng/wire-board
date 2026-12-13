import {setItemCooldown}from "./cooldowns.mjs";

const failure = (reason) => ({ ok: false, reason, events: [] });
const validTime = (value) => Number.isSafeInteger(value) && value >= 0;
const copy = (value) => JSON.parse(JSON.stringify(value));

export function canTradeAtShop(hero,shop) {
  return (hero?.team === 0 || hero?.team === 1) && (shop?.team === -1 || shop?.team === hero.team);
}

export class ItemRules {
  constructor(data, options = {}) {
    if (!data.itemCatalog || !Array.isArray(data.recipes) || !data.economyRules) {
      throw new Error("invalid item rules data");
    }
    this.data = data;
    this.catalog = data.itemCatalog;
    this.recipes = data.recipes;
    this.shops = new Map(data.shopCatalog.map((shop) => [shop.id, shop]));
    this.stockOriginMs = options.stockOriginMs ?? 0;
    if (!Number.isSafeInteger(this.stockOriginMs)) throw new Error("invalid stock time");
    this.stocks = {};
    this.offers = new Map();
    for (const shop of data.shopCatalog) {
      for (const offer of shop.offers) this.offers.set(`${shop.id}:${offer.proxyId}`, offer);
    }
  }

  validHero(hero) {
    return (
      hero &&
      Number.isSafeInteger(hero.gold) &&
      hero.gold >= 0 &&
      Array.isArray(hero.inventory) &&
      hero.inventory.length === 6 &&
      hero.inventory.every(
        (entry) =>
          entry === null ||
          (entry &&
            this.catalog[entry.id] &&
            Number.isSafeInteger(entry.charges) &&
            entry.charges >= 0 &&
            validTime(entry.acquiredAtMs)),
      )
    );
  }

  newEntry(id, nowMs, crafted = false) {
    id = this.catalog[id].purchaseTransform ?? id;
    const item = this.catalog[id];
    return {
      id,
      charges: crafted ? (item.craftedCharges ?? item.initialCharges) : item.initialCharges,
      acquiredAtMs: nowMs,
    };
  }

  transformed(entry,id) {
    const next=this.newEntry(id,entry.acquiredAtMs);
    if(entry.owner!==undefined)next.owner=entry.owner;
    const profile=this.data.inventoryOrders?.profiles[next.id];
    if(entry.originalId&&profile?.sharedId){
      next.originalId=next.id;
      next.id=profile.sharedId;
    }
    return next;
  }

  matchRecipe(inventory, recipe) {
    const slots = [];
    const indices = inventory.length === 7 ? [6, 0, 1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5];
    for (const id of recipe.effectiveComponents) {
      const slot = indices.find(
        (index) => inventory[index]?.id === id && !slots.includes(index),
      );
      if (slot === undefined) return null;
      slots.push(slot);
    }
    return slots;
  }

  combinations(inventory, nowMs) {
    const events = [];
    for (let iteration = 0; iteration < 32; iteration++) {
      let selected = null;
      let slots = null;
      for (const recipe of this.recipes) {
        slots = this.matchRecipe(inventory, recipe);
        if (slots) {
          selected = recipe;
          break;
        }
      }
      if (!selected) return { ok: true, events };
      if (slots.length < 2 || !this.catalog[selected.result]) {
        return failure("invalid-recipe");
      }
      for (const slot of slots) inventory[slot] = null;
      const destination = inventory.indexOf(null);
      inventory[destination] = this.newEntry(selected.result, nowMs, true);
      events.push({
        type: "item-combine",
        recipeIndex: selected.index,
        result: selected.result,
        consumedSlots: slots,
        slot: destination,
        atMs: nowMs,
      });
    }
    return failure("recipe-cycle");
  }

  stockAt(shop, offer, nowMs) {
    const key = `${shop.id}:${offer.proxyId}`;
    const policy = offer.stock;
    if (!policy || policy.regenerationMs === 0 || policy.maximum === 0) {
      return { ok: true, key: null, state: null };
    }
    const state = copy(this.stocks[key] ?? {
      quantity: policy.initial,
      nextAtMs: policy.initial < policy.maximum ? this.stockOriginMs + policy.regenerationMs : null,
      lastAtMs: -1,
    });
    if (nowMs < state.lastAtMs) return failure("stock-time");
    if (state.nextAtMs !== null && nowMs >= state.nextAtMs) {
      const count = 1 + Math.floor((nowMs - state.nextAtMs) / policy.regenerationMs);
      state.quantity = Math.min(policy.maximum, state.quantity + count);
      state.nextAtMs = state.quantity === policy.maximum ? null : state.nextAtMs + count * policy.regenerationMs;
    }
    if (state.quantity < 1) return failure("out-of-stock");
    state.quantity--;
    state.lastAtMs = nowMs;
    state.nextAtMs ??= nowMs + policy.regenerationMs;
    return { ok: true, key, state };
  }

  buy(hero, id, context = {}) {
    if (!this.validHero(hero) || !validTime(context.nowMs)) return failure("invalid-hero");
    if (context.authorized === false) return failure("unauthorized");
    const item = this.catalog[id];
    if (!item) return failure("unknown-item");
    const shop = this.shops.get(context.shopId);
    if (!shop) return failure("unknown-shop");
    if (!canTradeAtShop(hero,shop)) return failure("unauthorized");
    if (context.inRange !== true) return failure("not-in-range");
    const offer = shop.offers.find((candidate) => candidate.itemId === id);
    if (!offer) return failure("not-in-stock");
    if (hero.gold < offer.cost) return failure("insufficient-gold");
    const stock = this.stockAt(shop, offer, context.nowMs);
    if (!stock.ok) return stock;
    const inventory = copy(hero.inventory);
    let slot = item.stackable ? inventory.findIndex((entry) => entry?.id === id) : -1;
    if (slot >= 0) {
      const charges = inventory[slot].charges + Math.max(1, item.initialCharges);
      if (!Number.isSafeInteger(charges)) return failure("invalid-charges");
      inventory[slot].charges = charges;
    } else {
      slot = inventory.indexOf(null);
      if (slot < 0) slot = 6;
      inventory[slot] = this.newEntry(id, context.nowMs);
    }
    const combined = this.combinations(inventory, context.nowMs);
    if (!combined.ok) return combined;
    if (inventory[6]) return failure("inventory-full");
    hero.inventory = inventory.slice(0, 6);
    hero.gold -= offer.cost;
    if (stock.key) this.stocks[stock.key] = stock.state;
    return {
      ok: true,
      events: [
        { type: "item-buy", itemId: id, cost: offer.cost, slot, atMs: context.nowMs },
        ...combined.events,
      ],
    };
  }

  sell(hero, slot, context = {}) {
    if (!this.validHero(hero) || !validTime(context.nowMs)) return failure("invalid-hero");
    if (context.authorized === false) return failure("unauthorized");
    if (!Number.isInteger(slot) || slot < 0 || slot >= 6) return failure("invalid-slot");
    const entry = hero.inventory[slot];
    if (!entry) return failure("empty-slot");
    const item = this.catalog[entry.id];
    if (!item.pawnable) return failure("not-pawnable");
    const shop = this.shops.get(context.shopId);
    if (!shop) return failure("unknown-shop");
    if (!canTradeAtShop(hero,shop)) return failure("unauthorized");
    if (context.inRange !== true) return failure("not-in-range");
    const chargeCount = item.perishable && item.initialCharges > 0 ? entry.charges : 1;
    const divisor = item.perishable && item.initialCharges > 0 ? item.initialCharges : 1;
    const value = Math.floor(
      (item.nativeCost * this.data.economyRules.pawnBasisPoints * chargeCount) /
        (10000 * divisor),
    );
    if (!Number.isSafeInteger(hero.gold + value)) return failure("invalid-gold");
    hero.gold += value;
    hero.inventory[slot] = null;
    return { ok: true, events: [{ type: "item-sell", itemId: entry.id, slot, gold: value, atMs: context.nowMs }] };
  }

  combine(hero, nowMs) {
    if (!this.validHero(hero) || !validTime(nowMs)) return failure("invalid-hero");
    const inventory = copy(hero.inventory);
    const result = this.combinations(inventory, nowMs);
    if (result.ok) hero.inventory = inventory;
    return result;
  }

  use(hero, slot, context = {}) {
    if (!this.validHero(hero) || !validTime(context.nowMs)) return failure("invalid-hero");
    if (context.authorized === false) return failure("unauthorized");
    if (!Number.isInteger(slot) || slot < 0 || slot >= 6) return failure("invalid-slot");
    const entry = hero.inventory[slot];
    if (!entry) return failure("empty-slot");
    const item = this.catalog[entry.id];
    const active = item.active;
    if (active?.automatic) return failure("automatic-item");
    if (active?.unavailable) return failure("unavailable-item");
    if (!item.usable) return failure("not-usable");
    if (!active) return failure("unimplemented-active");
    if ((item.perishable || active.consumeAllCharges) && entry.charges < 1) return failure("no-charges");
    if (active.playerDamageLockMs && hero.lastPlayerDamageAtMs !== undefined) {
      if (!validTime(hero.lastPlayerDamageAtMs)) return failure("invalid-hero");
      if (context.nowMs < hero.lastPlayerDamageAtMs + active.playerDamageLockMs) return failure("damage-lock");
    }
    const cooldown = hero.itemCooldowns?.[item.cooldownGroup] ?? 0;
    if (!validTime(cooldown)) return failure("invalid-cooldown");
    if (context.nowMs < cooldown) return failure("cooldown");
    if (context.validTarget === false) return failure("invalid-target");
    const targetId = context.targetId ?? null;
    if (targetId !== null && (!Number.isSafeInteger(targetId) || targetId < 1)) {
      return failure("invalid-target");
    }
    const sourcePoint = context.point;
    const point = Array.isArray(sourcePoint) ? { x: sourcePoint[0], y: sourcePoint[1] } : sourcePoint;
    if (point && (!Number.isSafeInteger(point.x) || !Number.isSafeInteger(point.y))) {
      return failure("invalid-target");
    }
    if ((["unit","anyUnit"].includes(active.target)||active.target==="ally"&&active.type!=="regenerate") && targetId === null) return failure("invalid-target");
    if (active.target === "point" && !point) return failure("invalid-target");
    const requiresTarget = ["treeOrAlly", "pointOrAlly", "alliedBuildingOrPoint"].includes(active.target);
    if (requiresTarget && targetId === null && !point && !context.treeId) {
      return failure("invalid-target");
    }
    const mana = active.manaCostHundredths ?? 0;
    if (mana && (!Number.isSafeInteger(hero.mana) || hero.mana < mana)) {
      return failure("insufficient-mana");
    }
    context.beforeUse?.();
    const effect = copy(active);
    if (active.consumeAllCharges) {
      effect.hpHundredths = active.hpHundredthsPerCharge * entry.charges;
      effect.manaHundredths = active.manaHundredthsPerCharge * entry.charges;
      effect.chargesUsed = entry.charges;
      entry.charges = 0;
    }
    if (active.transformTo) hero.inventory[slot] = this.transformed(entry,active.transformTo);
    else if (item.perishable) {
      entry.charges--;
      if (entry.charges === 0) hero.inventory[slot] = null;
    }
    setItemCooldown(hero,item.cooldownGroup,context.nowMs,context.nowMs+active.cooldownMs);
    return {
      ok: true,
      events: [{ type: "item-use", itemId: entry.id, slot, atMs: context.nowMs, targetId, point: point ?? null, treeId: context.treeId ?? null, effect }],
    };
  }

  effects(hero) {
    if (!this.validHero(hero)) throw new Error("invalid item hero");
    const result = {};
    for (const entry of hero.inventory) {
      if (!entry) continue;
      for (const [key, value] of Object.entries(this.catalog[entry.id].effects)) {
        result[key] = key === "moveSpeed" ? Math.max(result[key] ?? 0, value) : (result[key] ?? 0) + value;
      }
    }
    return result;
  }

  death(hero, context = {}) {
    if (!this.validHero(hero) || !validTime(context.nowMs)) return failure("invalid-hero");
    const slot = hero.inventory.findIndex((entry) => entry?.id === this.data.roshan.aegis.itemId);
    if (slot < 0) return { ok: true, events: [] };
    hero.inventory[slot] = null;
    return { ok: true, events: [{ type: "aegis-reincarnate", reviveAtMs: context.nowMs + this.data.roshan.aegis.reviveMs, restoreHpAndMana: true, atMs: context.nowMs }] };
  }

  expireAegis(hero, context = {}) {
    if (!this.validHero(hero) || !validTime(context.nowMs)) return failure("invalid-hero");
    const events = [];
    for (let slot = 0; slot < 6; slot++) {
      if (hero.inventory[slot]?.id !== this.data.roshan.aegis.itemId) continue;
      hero.inventory[slot] = null;
      events.push({ type: "item-expire", itemId: this.data.roshan.aegis.itemId, atMs: context.nowMs, effect: { type: "regeneratePercent", ...this.data.roshan.aegis.expiryRegeneration } });
      break;
    }
    return { ok: true, events };
  }

  snapshot() {
    return { version: 1, stockOriginMs: this.stockOriginMs, stocks: copy(this.stocks) };
  }

  restore(snapshot) {
    if (!snapshot || snapshot.version !== 1 || !Number.isSafeInteger(snapshot.stockOriginMs) || !snapshot.stocks || typeof snapshot.stocks !== "object" || Array.isArray(snapshot.stocks)) {
      throw new Error("invalid item snapshot");
    }
    for (const [key, state] of Object.entries(snapshot.stocks)) {
      const offer = this.offers.get(key);
      if (!offer || !offer.stock || !state || !Number.isSafeInteger(state.quantity) || state.quantity < 0 || state.quantity > offer.stock.maximum || !validTime(state.lastAtMs) || (state.nextAtMs !== null && !Number.isSafeInteger(state.nextAtMs))) {
        throw new Error("invalid item snapshot stock");
      }
    }
    this.stockOriginMs = snapshot.stockOriginMs;
    this.stocks = copy(snapshot.stocks);
  }
}
