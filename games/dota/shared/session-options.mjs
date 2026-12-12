import {validPreparation}from "./preparation.mjs";

const codes={ap:"ap",ar:"ar",normal:"nm",sd:"sd"};

export function sessionId(selection,easy,nonce,preparationSeconds=60){
 if(typeof selection!=="string"||!Object.hasOwn(codes,selection)||typeof easy!=="boolean"||typeof nonce!=="string"||!/^[a-f0-9]{24}$/.test(nonce)||!validPreparation(preparationSeconds))throw Error("开局设置无效");
 const time=preparationSeconds===60?"":"t"+preparationSeconds/30;
 return "d5"+codes[selection]+Number(easy)+time+"_"+nonce;
}

function readSession(id){
 const parsed=typeof id==="string"&&/^d5(ap|ar|nm|sd)([01])(?:t([0-9]))?_[a-f0-9]{24}$/.exec(id);
 if(!parsed)return null;
 const settings={selection:parsed[1]==="nm"?"normal":parsed[1],easy:parsed[2]==="1"};
 if(parsed[3]!==undefined){
  const preparationSeconds=Number(parsed[3])*30;
  if(preparationSeconds===60||!validPreparation(preparationSeconds))return null;
  settings.preparationSeconds=preparationSeconds;
 }
 return settings;
}

export function validSessionId(id){
 return Boolean(readSession(id));
}

export function sessionOptions(id){
 return readSession(id)??{selection:"ap",easy:false};
}
