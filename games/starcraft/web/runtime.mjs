let runtime;
const audioSuspensions=new Set();
export function installRuntime(value){runtime=value;}
export function currentRuntime(){if(!runtime)throw Error("星际运行环境尚未就绪");return runtime;}
export function watchAudioSuspended(listener){audioSuspensions.add(listener);return ()=>audioSuspensions.delete(listener);}
export function suspendAudio(){for(const listener of audioSuspensions)listener();}
