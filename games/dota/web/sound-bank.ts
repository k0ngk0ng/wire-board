export class DotaSoundBank{
 private entries=new Map<string,string>();
 bytes=0;
 constructor(private maxBytes=134217728,private maxEntries=4096){}
 get size(){return this.entries.size;}
 get(key:string){return this.entries.get(key);}
 register(input:unknown){
  const value=input as {key?:unknown;source?:unknown}|null;
  if(typeof value?.key!=="string"||!value.key||value.key.length>128||typeof value?.source!=="string"||value.source.length>2800000)return false;
  if(!value.source.startsWith("data:audio/wav;base64,")&&!value.source.startsWith("data:audio/mpeg;base64,")&&!/^data:audio\/flac;base64,ZkxhQ[w-z0-9+/]/.test(value.source))return false;
  const previous=this.entries.get(value.key),bytes=this.bytes-(previous?.length??0)+value.source.length;
  if(bytes>this.maxBytes||previous===undefined&&this.entries.size>=this.maxEntries)return false;
  this.entries.set(value.key,value.source);this.bytes=bytes;return true;
 }
}
