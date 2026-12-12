const codes={ap:"ap",ar:"ar",normal:"nm",sd:"sd"};

export function sessionId(selection,easy,nonce){
 if(!Object.hasOwn(codes,selection)||typeof easy!=="boolean"||typeof nonce!=="string"||!/^[a-f0-9]{24}$/.test(nonce))throw Error("开局设置无效");
 return "d5"+codes[selection]+Number(easy)+"_"+nonce;
}

export function sessionOptions(id){
 const parsed=/^d5(ap|ar|nm|sd)([01])_[a-f0-9]{24}$/.exec(id);
 return {selection:parsed?.[1]==="nm"?"normal":parsed?.[1]??"ap",easy:parsed?.[2]==="1"};
}
