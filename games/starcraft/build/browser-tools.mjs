import {accessSync,constants,statSync} from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";

function executableFile(filename){try{if(!statSync(filename).isFile())return false;accessSync(filename,constants.X_OK);return true;}catch{return false;}}

export function resolveBrowserExecutable({env=process.env,platform=process.platform,cwd=process.cwd(),canRun=executableFile}={}){
 const paths=platform==="win32"?path.win32:path.posix,configured=env.AGENT_BROWSER_EXECUTABLE_PATH;
 if(configured?.trim()){const selected=paths.resolve(cwd,configured);if(!canRun(selected))throw Error("Configured StarCraft browser is not an executable file: "+selected);return selected;}
 if(!["darwin","linux","win32"].includes(platform))throw Error("Unsupported StarCraft browser platform: "+platform+"; set AGENT_BROWSER_EXECUTABLE_PATH");
 const names=platform==="win32"?["chrome.exe","chromium.exe","google-chrome.exe"]:["google-chrome","google-chrome-stable","chromium","chromium-browser","chrome"],searchPath=env.PATH??env.Path??env.path??"",candidates=searchPath.split(paths.delimiter).filter(Boolean).flatMap(directory=>names.map(name=>paths.resolve(cwd,directory,name)));
 if(platform==="darwin")for(const directory of ["/Applications",...env.HOME?[paths.join(env.HOME,"Applications")]:[]])candidates.push(paths.join(directory,"Google Chrome.app/Contents/MacOS/Google Chrome"),paths.join(directory,"Chromium.app/Contents/MacOS/Chromium"));
 if(platform==="linux")candidates.push("/usr/bin/google-chrome","/usr/bin/google-chrome-stable","/usr/bin/chromium","/usr/bin/chromium-browser","/opt/google/chrome/chrome");
 if(platform==="win32")for(const directory of [env.ProgramFiles??env.PROGRAMFILES,env["ProgramFiles(x86)"]??env["PROGRAMFILES(X86)"],env.LOCALAPPDATA].filter(Boolean))candidates.push(paths.join(directory,"Google/Chrome/Application/chrome.exe"),paths.join(directory,"Chromium/Application/chrome.exe"));
 for(const candidate of new Set(candidates))if(canRun(candidate))return candidate;
 throw Error("No executable Chrome or Chromium found for StarCraft; set AGENT_BROWSER_EXECUTABLE_PATH to an installed browser");
}

export function browserEnvironment(env=process.env){
 const socket=env.STARCRAFT_BROWSER_SOCKET_DIR;if(socket!==undefined&&(typeof socket!=="string"||!socket.trim()||!path.isAbsolute(socket)))throw Error("STARCRAFT_BROWSER_SOCKET_DIR must be an absolute task-owned directory");
 return {...env,...socket!==undefined?{AGENT_BROWSER_SOCKET_DIR:socket}:{},AGENT_BROWSER_EXECUTABLE_PATH:resolveBrowserExecutable({env})};
}

export function evaluateBrowser(code,{args=[],timeout=45000,maxBuffer=1024*1024,...options}={},execute=spawnSync){
 if(typeof code!=="string")throw Error("Browser evaluation requires a script string");
 const run=execute("agent-browser",[...args,"eval","--stdin","--json"],{...options,timeout,maxBuffer,input:code,encoding:"utf8"});
 if(run.error)throw run.error;
 if(run.status!==0)throw Error(run.stderr||run.stdout||"Browser evaluation failed"+(run.signal?": "+run.signal:""));
 const response=JSON.parse(run.stdout);if(!response.success)throw Error(JSON.stringify(response));return response.data.result;
}
