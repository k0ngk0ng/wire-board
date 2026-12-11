import {createServer}from "node:http";
import {serveDota}from "../build/serve.mjs";

const game=await serveDota("127.0.0.1",0);if(!game.listening)await new Promise(resolve=>game.once("listening",resolve));const origin="http://127.0.0.1:"+game.address().port;
const parent=createServer((request,response)=>{const body='<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#161616;color:white"><span>Original frame outer page</span><iframe id="layout-game" title="DotA layout production frame" allow="fullscreen; pointer-lock" allowfullscreen src="'+origin+'/?practice=layout-iframe" style="position:absolute;left:37px;top:41px;width:calc(100vw - 78px);height:calc(100vh - 92px);border:0"></iframe></body></html>';response.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});response.end(body);});
await new Promise(resolve=>parent.listen(0,"127.0.0.1",resolve));console.log(JSON.stringify({origin,embedded:"http://127.0.0.1:"+parent.address().port}));
