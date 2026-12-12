import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const out=path.join(root,".local/dota/validation/platform-options");
const require=createRequire(path.join(root,"web/package.json"));
const {build}=require("esbuild");
const {createElement,Children}=require("react");
const {renderToStaticMarkup}=require("react-dom/server");
await mkdir(path.join(out,"js"),{recursive:true});
const bundle=path.join(out,"js/options.cjs");
const report={passed:false,cases:[]};
try{
  await build({
    entryPoints:[path.join(root,"games/dota/web/module.tsx")],
    outfile:bundle,bundle:true,jsx:"automatic",platform:"node",format:"cjs",
    nodePaths:[path.join(root,"web/node_modules")],external:["react","react/*","lucide-react"],
    loader:{".css":"empty"},
    plugins:[{name:"html-input",setup(builder){
      builder.onResolve({filter:/\.html\?raw$/},args=>({path:path.resolve(args.resolveDir,args.path.slice(0,-4)),namespace:"page"}));
      builder.onLoad({filter:/.*/,namespace:"page"},async args=>({contents:await readFile(args.path,"utf8"),loader:"text"}));
      builder.onResolve({filter:/^(react(?:\/.+)?|lucide-react)$/},args=>({path:require.resolve(args.path),external:true}));
    }}],
  });
  const game=require(bundle).default;
  assert.equal(game.id,"dota");
  assert.equal(typeof game.Options,"function");
  assert.deepEqual(game.defaultOptions,{selection:"ap",easy:false});
  const choices=["ap","ar","normal","sd"];
  const names=["全阵营选择","全随机","阵营选择","三选一"];
  const render=(value,disabled=false)=>{
    const updates=[];
    const props={value,capacity:10,disabled,onChange:next=>updates.push(next)};
    const element=game.Options(props);
    const html=renderToStaticMarkup(element);
    const controls=[];
    function visit(node){
      if(!node?.props)return;
      if(node.type==="select"||node.type==="input")controls.push(node);
      Children.forEach(node.props.children,visit);
    }
    visit(element);
    const select=controls.find(node=>node.type==="select")?.props;
    const checkbox=controls.find(node=>node.props.type==="checkbox")?.props;
    assert.equal(controls.length,2);
    assert(select&&checkbox);
    assert.equal(select.disabled,disabled);
    assert.equal(checkbox.disabled,disabled);
    assert.deepEqual(Children.toArray(select.children).map(node=>node.props.value),choices);
    assert(names.every(name=>html.includes(name)));
    assert(html.includes("选人模式")&&html.includes("简单模式")&&html.includes("EM"));
    return {select,checkbox,updates,html};
  };
  for(const input of [game.defaultOptions,{}]){
    const view=render(input);
    assert.equal(view.select.value,"ap");
    assert.equal(view.checkbox.checked,false);
  }
  const legacy=render({},true);
  assert.equal(legacy.updates.length,0);
  report.cases.push("Registered waiting controls, legacy AP and disabled guest state");
  const playerTeams=[1,0,1];
  let current={selection:"ap",easy:false,playerTeams};
  for(const selection of choices){
    const previous=render(Object.freeze(current));
    previous.select.onChange({target:{value:selection},currentTarget:{value:selection}});
    assert.deepEqual(previous.updates,[{...current,selection}]);
    current=previous.updates[0];
    const changed=render(Object.freeze(current));
    const next=!current.easy;
    changed.checkbox.onChange({target:{checked:next},currentTarget:{checked:next}});
    assert.deepEqual(changed.updates,[{...current,easy:next}]);
    current=changed.updates[0];
    const guest=render(current,true);
    assert.equal(guest.select.value,selection);
    assert.equal(guest.checkbox.checked,next);
    assert.deepEqual(current.playerTeams,playerTeams);
    report.cases.push({selection,easy:next});
  }
  const rules=renderToStaticMarkup(createElement(game.Rules));
  for(const value of [...names,"简单模式","EM","防御塔","112","Ctrl","Shift","补刀","拉比克","获胜"])assert(rules.includes(value),value);
  report.cases.push("Quick rules retained and mode meanings explained");
  const board=renderToStaticMarkup(createElement(game.Board,{room:{id:"acceptance"},data:{epoch:"test"}}));
  assert(!board.includes("选人模式")&&!board.includes("简单模式")&&!board.includes("<select"));
  report.cases.push("No room controls in the gameplay shell");
  report.passed=true;
}catch(error){
  report.error=error.stack;
  throw error;
}finally{
  await writeFile(path.join(out,"component.json"),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
