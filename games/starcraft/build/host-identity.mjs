import {mkdir,readFile,readdir,writeFile} from "node:fs/promises";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {catalog,ruleVersion} from "../shared/catalog.mjs";
import {researchCatalog} from "../shared/research.mjs";
import {spellCatalog} from "../shared/spells.mjs";
import maps from "../shared/maps.json" with {type:"json"};

const root=new URL("../../../",import.meta.url),shared=new URL("games/starcraft/shared/",root),map=JSON.parse(await readFile(new URL(".local/starcraft/assets/map.json",root))),hash=createHash("sha256"),protocol="broodwar-browser-host-2",files=[...(await readdir(shared)).filter(name=>name!=="host-data.json").map(name=>"games/starcraft/shared/"+name),"games/starcraft/server/module.go"].sort();
for(const name of files){hash.update(name+"\0");hash.update(await readFile(new URL(name,root)));}
hash.update(protocol);hash.update(map.sourceHash);const identity=hash.digest("hex"),metadata={identity,protocol,ruleVersion,mapHash:map.sourceHash,map:"heartbreak-ridge",width:map.width,height:map.height,maps:Object.fromEntries(Object.entries(maps).map(([id,entry])=>[id,{name:entry.name,sourceHash:entry.sourceHash,width:entry.width,height:entry.height,slots:entry.slots,terrain:entry.terrain}])),sourceFiles:files};
await mkdir(new URL("games/starcraft/server/",root),{recursive:true});
function set(name,keys){return "var "+name+" = map[string]bool{\n"+keys.sort().map(key=>"\t"+JSON.stringify(key)+": true,\n").join("")+"}\n";}
const mapSource="var referenceMaps = map[string]mapInfo{\n"+Object.entries(maps).map(([id,entry])=>"\t"+JSON.stringify(id)+": {SourceHash: "+JSON.stringify(entry.sourceHash)+", Width: "+entry.width+", Height: "+entry.height+", Slots: "+entry.slots+"},\n").join("")+"}\n";
const source="package starcraft\n\nconst rulesIdentity = "+JSON.stringify(identity)+"\nconst protocolVersion = "+JSON.stringify(protocol)+"\nconst referenceMapHash = "+JSON.stringify(map.sourceHash)+"\n\n"+mapSource+"\n"+set("unitKinds",Object.keys(catalog))+"\n"+set("researchKinds",Object.keys(researchCatalog))+"\n"+set("spellKinds",Object.keys(spellCatalog));
const formatted=spawnSync("gofmt",[],{input:source,encoding:"utf8"});if(formatted.status)throw Error(formatted.stderr);
const metadataText=JSON.stringify(metadata,null,2)+"\n";
if(process.argv.includes("--check")){assert.equal(await readFile(new URL("host-data.json",shared),"utf8"),metadataText,"Browser host identity is stale");assert.equal(await readFile(new URL("games/starcraft/server/identity.go",root),"utf8"),formatted.stdout,"Server host identity is stale");}
else{await writeFile(new URL("host-data.json",shared),metadataText);await writeFile(new URL("games/starcraft/server/identity.go",root),formatted.stdout);}
console.log(JSON.stringify({identity,ruleVersion,protocol,sourceFiles:files.length,verified:process.argv.includes("--check")}));
