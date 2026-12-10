import {fixed}from "./navigation.mjs";

export const ticks=milliseconds=>Math.ceil(milliseconds/50);
export const worldPoint=(x,y)=>({x:Math.round(x*fixed),y:Math.round(y*fixed)});
