function word(value) {
  return Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}

function generator(value) {
  const offsets = ((value % 47) << 26) | ((value % 53) << 18) | ((value % 59) << 10) | ((value % 61) << 2);
  return {value, offsets: offsets >>> 0};
}

function read(table, offset) {
  return table[offset] | (table[offset+1] << 8) | (table[offset+2] << 16) | (table[offset+3] << 24);
}

function rotate(value, bits) {
  return (value << bits) | (value >>> (32 - bits));
}

function advance(state, table) {
  const offsets = state.offsets;
  const first = ((offsets >>> 24) + 4 * (47 - 1)) % (4 * 47);
  const second = (((offsets >>> 16) & 255) + 4 * (53 - 3)) % (4 * 53);
  const third = (((offsets >>> 8) & 255) + 4 * (59 - 6)) % (4 * 59);
  const fourth = ((offsets & 255) + 4 * (61 - 7)) % (4 * 61);
  const mixed = rotate(read(table, first), 1) ^ rotate(read(table, second), 2) ^
    rotate(read(table, third), 3) ^ read(table, fourth);
  state.offsets = ((first << 24) | (second << 16) | (third << 8) | fourth) >>> 0;
  state.value = (state.value + mixed) >>> 0;
  return state.value;
}

export function newBountyState(seed, table) {
  if (!word(seed)) throw new RangeError("Expected a 32-bit unsigned bounty seed");
  if (table?.length !== 256 || new Set(table).size !== 256 ||
      !table.every(value => Number.isInteger(value) && value >= 0 && value <= 255)) {
    throw new RangeError("Expected the original 256-byte bounty permutation");
  }
  return generator(advance(generator(seed), table));
}

export function rollBounty(state, {base, count, sides}, table) {
  if (!word(base) || !word(count) || !word(sides)) throw new RangeError("Invalid bounty dice");
  if (!count || !sides) return base;
  if (count > 16) throw new RangeError("The exact bounty roll supports at most 16 dice");
  if (!word(state?.value) || !word(state?.offsets) || table?.length !== 256) {
    throw new RangeError("Invalid bounty state or table");
  }
  const scale = BigInt(sides);
  let amount = base + count;
  for (let die = 0; die < count; die++) {
    amount += Number((BigInt(advance(state, table)) * scale) >> 32n);
  }
  return amount;
}
