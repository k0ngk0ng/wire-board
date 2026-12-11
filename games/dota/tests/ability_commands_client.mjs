import {heroKit}from "../shared/hero-kits/registry.mjs";

const kit=heroKit("sven"),canCast=kit.canCast,onCast=kit.onCast;
kit.canCast=(match,hero,command,target)=>command>=5?true:canCast(match,hero,command,target);
kit.onCast=(match,hero,order,rank)=>{if(order.arg<4)onCast(match,hero,order,rank);};
await import("../web/client.mjs");
