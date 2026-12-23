import {readFileSync,readdirSync,mkdirSync,writeFileSync} from "node:fs";
import {createRequire} from "node:module";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url)),game=path.join(root,"games/starcraft");
const policy=JSON.parse(readFileSync(path.join(game,"build/lint-policy.json"),"utf8")),require=createRequire(path.join(root,"web/package.json")),typescript=require("typescript");
let checked=0;
let goChecker;
const issues=[];
function inspect(filename,source){
 checked++;
 const extension=path.extname(filename);
 if(!policy.directories.includes(filename.split("/")[0])&&!policy.rootFiles.includes(filename))issues.push(filename+": directory");
 if(!policy.rootFiles.includes(filename)&&!new RegExp(extension===".py"?policy.pythonFileName:extension===".go"?policy.goFileName:extension===".mts"?policy.typescriptDeclarationFileName:policy.fileName).test(path.basename(filename)))issues.push(filename+": filename");
 if(!policy.sourceExtensions.includes(extension))issues.push(filename+": binary source artifact");
 if([".mjs",".tsx",".mts"].includes(extension)){
  const tree=typescript.createSourceFile(filename,source,typescript.ScriptTarget.ESNext,true,extension===".tsx"?typescript.ScriptKind.TSX:extension===".mts"?typescript.ScriptKind.TS:typescript.ScriptKind.JS);
  function visit(node){
   if(typescript.isStringLiteral(node)&&node.text.length>7&&node.text.startsWith(".local/")&&!node.text.startsWith(".local/starcraft/")&&node.text!==".local/starcraft")issues.push(filename+": output outside game");
   if((typescript.isVariableDeclaration(node)||typescript.isParameter(node)||typescript.isFunctionDeclaration(node))&&node.name&&typescript.isIdentifier(node.name)&&!new RegExp(policy.javascriptIdentifier).test(node.name.text))issues.push(filename+": identifier "+node.name.text);
   if(typescript.isClassDeclaration(node)&&node.name&&!new RegExp(policy.javascriptClass).test(node.name.text))issues.push(filename+": class");
   if(typescript.isNewExpression(node)&&typescript.isIdentifier(node.expression)&&["Audio","AudioContext","webkitAudioContext"].includes(node.expression.text))issues.push(filename+": use platform audio");
   if(filename!==policy.browserExecutableModule&&typescript.isPropertyAssignment(node)&&node.name.text===policy.browserExecutableVariable&&(typescript.isStringLiteral(node.initializer)||typescript.isNoSubstitutionTemplateLiteral(node.initializer)))issues.push(filename+": use portable browser tools instead of a fixed executable");
   if(filename.startsWith("tests/")&&typescript.isCallExpression(node)&&typescript.isIdentifier(node.expression)){
    const string=(value,text)=>value&&typescript.isStringLiteral(value)&&value.text===text;
    if(node.expression.text==="browser"&&(string(node.arguments[0],"eval")||node.arguments[0]&&!typescript.isStringLiteral(node.arguments[0])&&string(node.arguments[1],"eval")))issues.push(filename+": use stdin for browser evaluation");
    if(node.expression.text==="spawnSync"&&string(node.arguments[0],"agent-browser")&&node.arguments[1]&&typescript.isArrayLiteralExpression(node.arguments[1])){const args=node.arguments[1].elements;if(args.some(value=>string(value,"eval"))&&!args.some(value=>string(value,"--stdin")))issues.push(filename+": use stdin for browser evaluation");}
   }
   if(filename.startsWith("shared/")){
    if(typescript.isNumericLiteral(node)&&/[.eE]/.test(node.text))issues.push(filename+": noninteger literal");
    if(typescript.isIdentifier(node)&&["Date","performance","WebAssembly","eval"].includes(node.text))issues.push(filename+": runtime");
    if(typescript.isPropertyAccessExpression(node)&&node.getText(tree)==="Math.random")issues.push(filename+": random");
   }
   typescript.forEachChild(node,visit);
  }
  visit(tree);
  const scanner=typescript.createScanner(typescript.ScriptTarget.ESNext,false,typescript.LanguageVariant.Standard,source);
  while(scanner.scan()!==typescript.SyntaxKind.EndOfFileToken)if([typescript.SyntaxKind.SingleLineCommentTrivia,typescript.SyntaxKind.MultiLineCommentTrivia].includes(scanner.getToken()))issues.push(filename+": comment");
  if(tree.parseDiagnostics.length)issues.push(filename+": syntax");
 }
 if(extension===".json"){try{JSON.parse(source);}catch{issues.push(filename+": JSON");}}
 if(extension===".css"){
  if(source.includes("/*"))issues.push(filename+": comment");
  for(const match of source.matchAll(/\.([a-zA-Z][a-zA-Z0-9-]*)/g))if(!new RegExp(policy.cssClass).test(match[1]))issues.push(filename+": CSS scope");
 }
 if(extension===".html"&&source.includes("<!--"))issues.push(filename+": HTML comment");
 if(extension===".py"){
  const result=spawnSync("python3",["-B",path.join(game,"build/lint_python.py"),filename],{input:source,encoding:"utf8"});
  if(result.status)issues.push(result.stdout||result.stderr);
 }
 if(extension===".go"){
  if(!goChecker){
   const local=path.join(root,".local/starcraft");for(const folder of ["tools","cache/go-build","cache/go-mod","tmp"])mkdirSync(path.join(local,folder),{recursive:true});
   goChecker=path.join(local,"tools/source-policy");
   const build=spawnSync("go",["build","-o",goChecker,path.join(game,"build/lint_go.go")],{cwd:root,encoding:"utf8",env:{...process.env,GOTOOLCHAIN:"local",GOCACHE:path.join(local,"cache/go-build"),GOMODCACHE:path.join(local,"cache/go-mod"),GOTMPDIR:path.join(local,"tmp")}});
   if(build.status){issues.push(filename+": Go policy build "+build.stderr);return;}
  }
  const formatted=spawnSync("gofmt",[],{input:source,encoding:"utf8"});if(formatted.status||formatted.stdout!==source)issues.push(filename+": Go format");
  const result=spawnSync(goChecker,[filename],{cwd:root,input:source,encoding:"utf8"});if(result.status)issues.push(filename+": "+(result.stdout||result.stderr));
 }
}
function walk(directory){
 for(const item of readdirSync(directory,{withFileTypes:true})){
  const filename=path.join(directory,item.name);
  if(item.isDirectory()){
   const relative=path.relative(game,filename).split(path.sep).join("/");if(policy.resourceDirectories.includes(relative))continue;
   if(!policy.directories.includes(relative.split("/")[0])&&!policy.resourceDirectories.some(name=>name.startsWith(relative+"/"))){issues.push(relative+": directory");continue;}walk(filename);
  }else inspect(path.relative(game,filename),readFileSync(filename,"utf8"));
 }
}
if(process.argv[2]==="--stdin")inspect(process.argv[3],readFileSync(0,"utf8"));
else{
 walk(game);
 const output=path.join(root,".local/starcraft/validation");
 mkdirSync(output,{recursive:true});
 writeFileSync(path.join(output,"lint.json"),JSON.stringify({passed:issues.length===0,checked,scope:"games/starcraft maintained source; declared runtime and test asset inputs verified separately",resourceDirectories:policy.resourceDirectories,issues},null,2)+"\n");
}
if(issues.length){console.error(issues.join("\n"));process.exitCode=1;}else console.log("StarCraft source policy passed ("+checked+" files).");
