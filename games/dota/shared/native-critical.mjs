import {uniformDraw}from "./evasion.mjs";

const coefficients=[0,38,147,320,547,819,1126,1461,1815,2184,2562,2953,3333,3781,4203,4607,5000,5799,6666,7706,10000];
const drawScale=8388608;

export function nativeCriticalCoefficient(chanceBasisPoints){
 if(!Number.isSafeInteger(chanceBasisPoints)||chanceBasisPoints<500||chanceBasisPoints>10000||chanceBasisPoints%500)throw RangeError("Original critical table requires positive canonical five-percent rates");return coefficients[chanceBasisPoints/500];
}

export function rollNativeCritical(match,unit,{ability,chanceBasisPoints}){
 const coefficient=nativeCriticalCoefficient(chanceBasisPoints);if(!unit||typeof ability!=="string"||!/^[a-zA-Z0-9]{4}$/.test(ability))throw Error("A native four-character critical ability is required");
 unit.skillState??={};unit.skillState.nativeCriticalPrd??={};const state=unit.skillState.nativeCriticalPrd[ability]??={counter:1};
 if(!Number.isSafeInteger(state.counter)||state.counter<1)throw Error("Native critical counter must be a positive integer");
 const threshold=Math.floor(Math.fround(Math.fround(coefficient/10000)*state.counter)*drawScale),success=uniformDraw(match,drawScale)<=threshold;state.counter=success?1:state.counter+1;return success;
}
