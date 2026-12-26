export function initial() {
  return { left: 9, turn: 0, winner: null };
}

export function move(state, seat, count) {
  if (state.winner !== null || seat !== state.turn) throw Error("TURN");
  if (
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 2 ||
    count > state.left
  )
    throw Error("COUNT");
  const left = state.left - count;
  return { left, turn: 1 - seat, winner: left === 0 ? seat : null };
}
