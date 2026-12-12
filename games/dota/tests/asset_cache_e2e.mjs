import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createReadStream} from "node:fs";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createServer} from "node:http";
import {registerHooks} from "node:module";
import {gzipSync,gunzipSync} from "node:zlib";
import {bodyKey} from "../web/body-cache.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/protection-items/asset-cache/",base);
const full=process.argv.includes("--full");
const packedDirectory=process.argv.find(value=>value.startsWith("--pack="))?.slice(7)??"production-roster112";
assert(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(packedDirectory));
const report={passed:false,full,browserObserved:false,scope:"Real DotaAssets, HTTP, gzip, checksums and object URLs with controlled IndexedDB transactions",cases:[],errors:[]};
await mkdir(out,{recursive:true});
const hooks=registerHooks({resolve(specifier,context,next){
  if(!specifier.startsWith(".")&&!specifier.includes(":"))return next(specifier,{...context,parentURL:new URL("../../../web/package.json",import.meta.url).href});
  return next(specifier,context);
}});
const {DotaAssets,resourcePath}=await import("../web/assets.mjs");
hooks.deregister();
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const array=bytes=>Uint8Array.from(bytes).buffer;
const network=globalThis.fetch;
const routes=new Map();
let sequence=0;
const server=createServer((request,response)=>{
  const prefix=request.url.indexOf("/",1);
  const current=routes.get(Number(request.url.slice(1,prefix)));
  if(!current){response.writeHead(410);response.end();return;}
  const path=request.url.slice(prefix);
  current.hits.set(path,(current.hits.get(path)??0)+1);
  const body=current.files.get(path);
  if(!body){response.writeHead(404);response.end();return;}
  response.writeHead(200,{"content-type":"application/octet-stream"});
  if(body instanceof URL)createReadStream(body).on("error",error=>response.destroy(error)).pipe(response);
  else response.end(body);
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const origin="http://127.0.0.1:"+server.address().port;
globalThis.fetch=(url,options)=>{
  const address=new URL(url,origin);
  assert.equal(address.origin,origin);
  address.pathname="/"+sequence+address.pathname;
  return network(address,options);
};

function database(mode,bodies=new Map(),cancel=null){
  const stats={mode,reads:0,readsAfterFailure:0,writes:0,failures:0,closed:0};
  const request=fn=>{
    const operation={};
    queueMicrotask(()=>{
      try{operation.result=fn();operation.onsuccess?.();}
      catch(error){operation.error=error;operation.onerror?.();}
    });
    return operation;
  };
  const handle={
    close(){stats.closed++;},
    transaction(name,access){
      assert.equal(name,"bodies");
      const writes=[];
      const store={
        get(key){
          stats.reads++;
          if(stats.failures)stats.readsAfterFailure++;
          return request(()=>{
            if(mode==="read")throw new DOMException("Injected read failure","UnknownError");
            return bodies.get(key);
          });
        },
        put(body,key){
          assert.equal(access,"readwrite");
          if(mode==="sync"){stats.failures++;throw new DOMException("Injected synchronous write failure","InvalidStateError");}
          writes.push([key,body]);
        }
      };
      const tx={objectStore:()=>store};
      if(access==="readwrite"){
        stats.writes++;
        queueMicrotask(()=>{
          if(mode==="sync")return;
          if(mode==="healthy"){
            for(const [key,value] of writes)bodies.set(key,value);
            tx.oncomplete();
            return;
          }
          stats.failures++;
          if(mode==="quota")tx.error=new DOMException("Storage full","QuotaExceededError");
          else if(mode!=="empty")tx.error=new DOMException("Failed to write blobs (InvalidBlob)","UnknownError");
          cancel?.();
          if(mode==="error")tx.onerror();
          else tx.onabort();
        });
      }
      return tx;
    }
  };
  globalThis.indexedDB={open:()=>request(()=>handle)};
  return stats;
}

function small(packed,count=18){
  const assets={},files=new Map(),bodies=new Map();
  const delivery={format:"dota-gzip-pack-v1",baseURL:origin+"/packs/",packs:{},members:{}};
  for(let i=0;i<count;i++){
    const bytes=Buffer.from("original-resource-"+i+"-".repeat(100+i*3));
    const name="unit/"+i+".bin",file="test-"+i+".bin";
    assets[name]={file,bytes:bytes.length,sha256:sha(bytes)};
    bodies.set(file,array(bytes));
    if(packed){
      const compressed=gzipSync(bytes),id=sha(compressed);
      delivery.packs[id]={file:id+".pack.gz",sha256:id,bytes:compressed.length,rawBytes:bytes.length};
      delivery.members[file]=[id,0];
      files.set("/packs/"+id+".pack.gz",compressed);
    }else files.set("/objects/"+file,bytes);
  }
  assets["alias/same.bin"]=assets["unit/0.bin"];
  return {manifest:{assets,...(packed?{delivery}:{})},files,bodies};
}

async function production(packed){
  const folder=new URL(packed?packedDirectory+"/":"assets/",base);
  const source=await readFile(new URL("manifest.json",folder));
  const manifest=JSON.parse(source),files=new Map(),warm=new Map();
  if(packed){
    const delivery=manifest.delivery;
    delivery.baseURL=origin+"/packs/";
    for(const pack of Object.values(delivery.packs)){
      delete pack.url;
      files.set("/packs/"+pack.file,new URL("objects/"+pack.file,folder));
    }
    const [id,first]=Object.entries(delivery.packs)[0];
    const compressed=await readFile(files.get("/packs/"+first.file));
    assert.equal(sha(compressed),id);
    const decoded=gunzipSync(compressed);
    for(const entry of Object.values(manifest.assets)){
      const [pack,start]=delivery.members[entry.file];
      if(pack===id)warm.set(bodyKey(entry),array(decoded.subarray(start,start+entry.bytes)));
    }
  }else{
    for(const entry of Object.values(manifest.assets))files.set("/objects/"+entry.file,new URL(entry.file,folder));
    const groups=[...new Map(Object.values(manifest.assets).map(e=>[bodyKey(e),e])).values()];
    for(const entry of groups.slice(-2))warm.set(bodyKey(entry),array(await readFile(new URL(entry.file,folder))));
  }
  return {manifest,files,warm,manifestSha256:sha(source)};
}

async function load(entry,fixture,mode,warm,expectedError=null){
  const loader=new DotaAssets(fixture.manifest,(loaded,total)=>{
    assert(loaded>=0&&loaded<=total);
    assert(loaded>=(entry.progress??0));
    entry.progress=loaded;
  });
  const stats=database(mode,warm,mode==="cancel"?()=>loader.destroy():null);
  const hits=new Map();
  const id=++sequence;
  routes.set(id,{hits,files:fixture.files});
  try{
    if(expectedError){
      await assert.rejects(loader.prepare(),expectedError);
      if(fixture.badPath)assert(!loader.urls.has(resourcePath(fixture.badPath)));
      if(fixture.manifest.delivery)assert.equal(loader.urls.size,0);
      if(mode==="cancel")assert(loader.controller.signal.aborted);
    }else{
      await loader.prepare();
      const members=Object.entries(fixture.manifest.assets);
      assert.equal(loader.loaded,loader.total);
      assert.equal(entry.progress,loader.total);
      assert.equal(loader.bytes.size,members.length);
      assert.equal(loader.urls.size,members.length);
      const verified=new Set();
      for(const [logical,record] of members){
        const body=loader.bytes.get(resourcePath(logical));
        assert(body instanceof ArrayBuffer);
        assert.equal(body.byteLength,record.bytes);
        assert(loader.resolve(logical)?.startsWith("blob:"));
        if(verified.has(record.sha256))continue;
        assert.equal(sha(new Uint8Array(body)),record.sha256);
        verified.add(record.sha256);
      }
      if(fixture.manifest.assets["alias/same.bin"]){
        assert.equal(loader.resolve("unit/0.bin"),loader.resolve("alias/same.bin"));
        assert.equal(loader.bytes.get(resourcePath("unit/0.bin")),loader.bytes.get(resourcePath("alias/same.bin")));
      }
      const [sample,description]=members.at(-1);
      const restored=await (await network(loader.resolve(sample))).arrayBuffer();
      assert.equal(sha(new Uint8Array(restored)),description.sha256);
      entry.uniqueDigests=verified.size;
      entry.members=members.length;
      entry.manifestSha256=fixture.manifestSha256;
    }
    assert.equal(stats.closed,1);
    assert([...hits.values()].every(count=>count===1),"No request may be retried");
  }finally{
    Object.assign(entry,{stats,requests:hits.size,wireBytes:loader.wireBytes,reusedBytes:loader.reusedBytes,total:loader.total,packRequests:loader.packRequests});
    loader.destroy();
    routes.delete(id);
    assert(!loader.bytes.size&&!loader.urls.size);
  }
}

async function check(name,run){
  const entry={name,passed:false};
  report.cases.push(entry);
  try{
    await run(entry);
    entry.passed=true;
  }catch(error){
    report.errors.push({name,error:error.stack});
  }
  globalThis.indexedDB=undefined;
  globalThis.gc?.();
}

try{
  for(const packed of [false,true]){
    const kind=packed?"packed":"loose";
    for(const mode of ["invalidBlob","error","empty","sync","quota"]){
      await check(kind+"-"+mode,async entry=>{
        const fixture=small(packed),record=fixture.manifest.assets["unit/17.bin"],warm=new Map([[bodyKey(record),fixture.bodies.get(record.file)]]);
        await load(entry,fixture,mode,warm);
        assert.equal(entry.reusedBytes,record.bytes);
        assert.equal(entry.requests,17);
        assert(entry.stats.failures>=1&&entry.stats.writes<=(packed?4:8));
        if(!packed)assert(entry.stats.readsAfterFailure>0);
        assert.equal(warm.size,1);
      });
    }
    await check(kind+"-healthy-reopen",async entry=>{
      const fixture=small(packed),warm=new Map(),initial={};
      await load(initial,fixture,"healthy",warm);
      assert.equal(warm.size,18);
      await load(entry,fixture,"healthy",warm);
      assert.equal(entry.requests,0);
      assert.equal(entry.stats.writes,0);
      assert.equal(entry.reusedBytes,entry.total);
    });
    for(const error of ["read","corrupt-cache","http"]){
      await check(kind+"-"+error,async entry=>{
        const fixture=small(packed,1);
        const record=fixture.manifest.assets["unit/0.bin"];
        const warm=new Map();
        if(error==="corrupt-cache")warm.set(bodyKey(record),new ArrayBuffer(record.bytes));
        if(error==="http")fixture.files.clear();
        fixture.badPath="unit/0.bin";
        await load(entry,fixture,error==="read"?"read":"invalidBlob",warm,error==="read"?/Injected read failure/:error==="http"?/无法读取|CDN 响应失败/:/校验失败/);
        assert.equal(entry.requests,error==="http"?1:0);
      });
    }
    await check(kind+"-abort",async entry=>{
      const fixture=small(packed,1);
      await load(entry,fixture,"cancel",new Map(),{name:"AbortError"});
      assert.equal(entry.stats.failures,1);
    });
  }
  await check("packed-legacy-migration-failed",async entry=>{
    const fixture=small(true),record=fixture.manifest.assets["unit/0.bin"];
    const warm=new Map([[record.file,fixture.bodies.get(record.file)]]);
    await load(entry,fixture,"invalidBlob",warm);
    assert.equal(entry.stats.writes,1);
    assert.equal(entry.requests,17);
    assert.equal(entry.reusedBytes,record.bytes);
    assert(warm.has(record.file)&&!warm.has(bodyKey(record)));
  });
  for(const kind of ["loose","packed-wire","packed-member"]){
    await check(kind+"-bad-digest-after-write-fault",async entry=>{
      const fixture=small(kind!=="loose",12),first=fixture.manifest.assets["unit/0.bin"];
      const warm=kind==="loose"?new Map():new Map([[first.file,fixture.bodies.get(first.file)]]);
      const record=fixture.manifest.assets["unit/11.bin"];
      fixture.badPath="unit/11.bin";
      if(kind==="packed-wire"){
        const [pack]=fixture.manifest.delivery.members[record.file];
        fixture.files.get("/packs/"+pack+".pack.gz")[6]^=1;
      }else record.sha256="0".repeat(64);
      await load(entry,fixture,"invalidBlob",warm,kind==="packed-wire"?/原始正文摘要不符/:kind==="packed-member"?/成员摘要不符/:/原版资源校验失败/);
      assert(entry.stats.failures>0);
    });
  }
  if(full)for(const packed of [false,true]){
    await check(packed?"full-packed":"full-loose",async entry=>{
      const fixture=await production(packed);
      const reused=[...fixture.warm.values()].reduce((sum,body)=>sum+body.byteLength,0);
      await load(entry,fixture,"invalidBlob",fixture.warm);
      assert.equal(entry.reusedBytes,reused);
      assert.equal(entry.requests,fixture.files.size-(packed?1:fixture.warm.size));
      assert(entry.stats.failures>=1&&entry.stats.writes<=(packed?4:8));
      if(!packed)assert(entry.stats.readsAfterFailure>0);
    });
  }
  report.passed=!report.errors.length;
}finally{
  globalThis.fetch=network;
  globalThis.indexedDB=undefined;
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
  await writeFile(new URL(full?"result-full.json":"result.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({passed:report.passed,count:report.cases.length,failures:report.errors.map(entry=>entry.name)}));
if(!report.passed)process.exitCode=1;
