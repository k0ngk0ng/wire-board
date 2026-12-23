import assert from "node:assert/strict";

export async function runValidationBatch(jobs,run,concurrency=3){
 assert(Number.isSafeInteger(concurrency)&&concurrency>=1&&concurrency<=3,"Validation concurrency must be one to three");let cursor=0;const errors=[];async function consume(){while(!errors.length&&cursor<jobs.length){const job=jobs[cursor++];try{await run(job);}catch(error){errors.push(error);}}}await Promise.all(Array.from({length:Math.min(concurrency,jobs.length)},()=>consume()));if(errors.length)throw new AggregateError(errors,errors.map(error=>error.message??String(error)).join("\n"));
}
