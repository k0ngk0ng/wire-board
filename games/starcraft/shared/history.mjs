function immutable(value){
 if(value===null||typeof value!=="object")return value;for(const child of Object.values(value))immutable(child);return Object.freeze(value);
}
export function appendEvent(game,value){const entry=immutable(structuredClone(value));game.events.push(entry);return entry;}
export function appendCommand(game,value){const entry=immutable(structuredClone(value));game.tape.push(entry);return entry;}
export function freezeLedger(values){for(let index=0;index<values.length;index++)immutable(values[index]);return values;}
export function copyLedger(values){
 for(let index=values.length-1;index>=0&&!Object.isFrozen(values[index]);index--)values[index]=immutable(structuredClone(values[index]));return values.slice();
}
