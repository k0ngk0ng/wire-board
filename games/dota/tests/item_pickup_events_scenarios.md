# Successful pickup notification

These scenarios precede the shared event glue. The existing hero pickup path still owns admission, approach, free-slot checks, item construction, recipe combination, order clearing, inventory sync and vital updates. A successful path then broadcasts onItemPickup(match, unit, context) once. The frozen context contains the original raw drop itemId and dropId, not the final combined or purchase-transformed inventory entry.

- An encoded actor1/team0 pickup completes through real Match movement and inventory rules. The observer sees the actual triggering hero after the drop was removed, the order cleared and the resulting inventory/vitals synchronized. Repeating a consumed drop cannot notify again.
- A real original two-component recipe consumes the picked component. The observer must still receive the raw component id while seeing the combined result in inventory.
- An original purchaseTransform item becomes a different inventory item without rewriting the captured pickup itemId.
- Missing drops, full ordinary inventory, a drop removed while approaching and a stop order before arrival produce no pickup callback and no fabricated inventory or reward. A still-approaching live order also produces no callback.
- A real JSON checkpoint taken mid-approach resumes with identical authoritative state and exactly one callback per restored Match when the pickup eventually succeeds. The context is immutable and contains only stable scalar identity fields.

Run `node games/dota/tests/item_pickup_events_e2e.mjs`. Reports and a mid-approach checkpoint are retained under `.local/dota/validation/item-pickup-events/`.

This gate deliberately does not register I00K, apply Double Damage, consume native PowerUp items or add full-inventory exceptions. The original I00K pickup/listener/zero-timer roar chain and native Aroa/Broa stacking require their separate source/data and consumer gates before that feature can be called complete.
