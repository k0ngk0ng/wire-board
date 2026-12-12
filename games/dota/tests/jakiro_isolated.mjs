import assert from "node:assert/strict";
import {registerHooks}from "node:module";

const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
registerHooks({load(url,context,next){
 const result=next(url,context);
 if(url!==registry)return result;
 const source=Buffer.from(result.source).toString();
 if(/\bjakiro:\s*jakiroKit\b/.test(source))return result;
 assert(source.includes("export const heroKeys="));
 return {...result,source:'import {jakiroKit}from "./jakiro.mjs";\n'+source.replace("export const heroKeys=","kits.jakiro=jakiroKit;\nexport const heroKeys=")};
}});
