#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {pipeline} = require('node:stream/promises');
const {performance} = require('node:perf_hooks');
const product = 'mc0de-file-commander', version = '1.0.0';
const MiB = 1048576;
const defaults = Object.freeze({entries:10000,depth:20,preflight:60000,
  maxFile:4294967296,maxTotal:10737418240,streamTimeout:3600,chunk:MiB});
const usage = 'mc0de-file-commander ROOT --dest DIR [--operation copy|move|rename] [--prefix TEXT] [--apply] [--max-file BYTES] [--max-total BYTES] [--stream-timeout SECONDS] [--json] [--quiet] [--output PATH]\nDefault is a copy plan. Only copy supports --apply. Use existing, separate directories.\n--help | --version';
function check(ok, code='INVALID_ARGUMENTS') { if (!ok) throw new Error(code); }
function parse(args) {
  const o = {operation:'copy',prefix:'',...defaults}, seen = new Set();
  for(let i=0;i<args.length;i++){
    const k=args[i];
    if(!k.startsWith('-')) {check(!o.root && k);o.root=k;continue;}
    check(!seen.has(k)); seen.add(k);
    if(['--apply','--json','--quiet'].includes(k)){o[k.slice(2)]=true;continue;}
    const v=args[++i];
    check(v && (!v.startsWith('--') || (k==='--prefix' && !['--apply','--overwrite','--quiet','--json','--help','--version','--output','--dest','--operation','--prefix','--max-total','--max-file','--stream-timeout'].includes(v))));
    if(['--dest','--operation','--output','--prefix'].includes(k))o[k.slice(2)]=v;
    else {
      const key=new Map([['--max-file','maxFile'],['--max-total','maxTotal'],['--stream-timeout','streamTimeout']]).get(k);
      const t=key==='streamTimeout';
      check(key && /^\d+$/.test(v) && +v>=(t?60:MiB) && +v<=(t?86400:2**40));
      o[key]=+v;
    }
  }
  check(o.root && o.dest && ['copy','move','rename'].includes(o.operation));
  check(o.operation==='rename'?/^[A-Za-z0-9_-]{1,32}$/.test(o.prefix):!o.prefix);
  check(!o.apply || o.operation==='copy');
  return o;
}
const key=s=>s.normalize('NFC').toUpperCase();
const safe=s=>!/[<>:"/\\|?*\x00-\x1f\x7f\ufffd]|[. ]$|^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(s)
  && Buffer.byteLength(s)<=255 && s!=='.' && s!=='..';
const stat=p=>fs.lstatSync(p,{bigint:true});
const same=(a,b)=>a.dev===b.dev && a.ino===b.ino;
const stable=(a,b)=>same(a,b) && b.isFile() && a.size===b.size && a.mtimeNs===b.mtimeNs && a.ctimeNs===b.ctimeNs;
function directory(p){
  const st=stat(p);
  check(st.isDirectory(),'INVALID_DIRECTORY');
  const real=fs.realpathSync.native(p);
  check(same(st,stat(real)),'CHANGED');
  return {real,st};
}
function guard(d){
  check(same(d.st,stat(d.real)) && fs.realpathSync.native(d.real)===d.real,'CHANGED');
}
function inside(a,b){
  const r=path.relative(key(a),key(b));
  return !r || (!path.isAbsolute(r) && r!=='..' && !r.startsWith('..'+path.sep));
}
function absent(p){
  check(!fs.lstatSync(p,{throwIfNoEntry:false}),'COLLISION');
}
function verify(f){
  guard(f.root);
  check(stable(f.st,stat(f.src)) && fs.realpathSync.native(f.src)===f.src,'CHANGED');
}
const flags=fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW||0) | (fs.constants.O_NONBLOCK||0);
function probe(f){
  verify(f);
  const fd=fs.openSync(f.src,flags);
  try {check(stable(f.st,fs.fstatSync(fd,{bigint:true})),'CHANGED');verify(f);}
  finally {fs.closeSync(fd);}
}
function prepare(o,r,now,h){
  const end=now()+o.preflight;
  const root=directory(path.resolve(o.root)), dest=directory(path.resolve(o.dest));
  check(!same(root.st,dest.st) && !inside(root.real,dest.real) && !inside(dest.real,root.real),'OVERLAP');
  let report;
  if(o.output){
    const full=path.resolve(o.output), dir=directory(path.dirname(full)), name=path.basename(full);
    check(safe(name),'UNSAFE_NAME');
    report={dir,path:path.join(dir.real,name)};
    check(!inside(root.real,report.path),'OVERLAP');
    absent(report.path);
  }
  const files=[], names=new Set(), plan=[];
  let entries=0,bytes=0;
  function issue(ruleId,fileId=0){
    r.complete=false;r.findings.push({ruleId,fileId});
  }
  const stop=Symbol();
  function tick(){if(now()>=end){issue('FC-004');throw stop;}}
  function list(dir,depth){
    tick();guard(dir);
    const it=fs.opendirSync(dir.real,{bufferSize:1});
    const children=[];
    try {
      for(;;){
        tick();
        const e=it.readSync();
        if(!e)break;
        if(++entries>o.entries){issue('FC-004');throw stop;}
        if(e.isDirectory?.() && (e.name==='.git'||e.name==='node_modules'))continue;
        if(!safe(e.name))throw new Error('UNSAFE_NAME');
        const p=path.join(dir.real,e.name);
        let st;
        try{st=stat(p);}catch{issue('FC-003');continue;}
        if(st.isSymbolicLink()){issue('FC-003');continue;}
        if(st.isDirectory()){
          if(depth>=o.depth)issue('FC-004');
          else children.push({real:p,st});
        }else if(depth===0){
          check(st.isFile(),'NONREGULAR');
          files.push({root,src:p,st,name:e.name});
        }
      }
    } finally {it.closeSync();}
    for(const child of children){
      try{list(child,depth+1);}catch(e){
        if(e===stop||e.message==='UNSAFE_NAME')throw e;
        issue('FC-003');
      }
    }
  }
  try{
    guard(dest);let destinations=0;
    const it=fs.opendirSync(dest.real,{bufferSize:1});
    try{
      for(;;){
        tick();const e=it.readSync();if(!e)break;
        if(++destinations>o.entries){issue('FC-004');throw stop;}
        names.add(key(e.name));
      }
    }finally{it.closeSync();}
    try{list(root,0);}catch(e){
      if(e===stop || ['NONREGULAR','UNSAFE_NAME'].includes(e.message))throw e;
      issue('FC-003');
    }
    files.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
    for(const [i,f] of files.entries()){
      tick();
      const fileId=i+1, name=o.prefix+f.name;
      check(safe(name),'UNSAFE_NAME');
      f.out=path.join(dest.real,name);
      check(!names.has(key(name)) && key(report?.path||'')!==key(f.out),'COLLISION');
      names.add(key(name));absent(f.out);
      if(f.st.size>BigInt(o.maxFile)){issue('FC-001',fileId);continue;}
      const size=Number(f.st.size);
      if(size+bytes>o.maxTotal){issue('FC-002',fileId);break;}
      try{h.beforeProbe?.(f);probe(f);}catch{issue('FC-003',fileId);continue;}
      f.record={fileId,operation:o.operation,bytes:size,status:'planned'};
      bytes+=size;plan.push(f);r.results.push(f.record);
    }
    tick();
  }catch(e){if(e!==stop)throw e;}
  return {plan,dest,report};
}
async function copyAll(o,r,{plan,dest},now,h){
  const controller=new AbortController(), signal=controller.signal;
  let end,timer,total=0;
  function tick(){
    if(end!==undefined && now()>=end)controller.abort();
    check(!signal.aborted,'STREAM_TIMEOUT');
  }
  try{
    for(const f of plan){
      tick();verify(f);
      const src=await fs.promises.open(f.src,flags);
      try{
        check(stable(f.st,await src.stat({bigint:true})),'CHANGED');
        verify(f);guard(dest);absent(f.out);
        if(end===undefined){
          end=now()+o.streamTimeout*1000;
          timer=setTimeout(()=>controller.abort(),o.streamTimeout*1000);
        }
        tick();
        const dst=await fs.promises.open(f.out,'wx',0o600);
        try{
          tick();guard(dest);
          const created=await dst.stat({bigint:true});
          check(same(created,stat(f.out)) && created.isFile(),'CHANGED');
          let n=0;
          if(f.record.bytes){
            const stream=src.createReadStream({autoClose:false,highWaterMark:MiB,end:f.record.bytes-1});
            await pipeline(stream,async function consume(chunks){
              for await(const chunk of chunks){
                tick();
                check(n+chunk.length<=Math.min(o.maxFile,f.record.bytes) && total+chunk.length<=o.maxTotal,'CHANGED');
                verify(f);
                if(h.beforeWrite)await h.beforeWrite(chunk,signal,stream);
                tick();
                let pos=0;
                while(pos<chunk.length){
                  const {bytesWritten}=await dst.write(chunk,pos,chunk.length-pos);
                  check(bytesWritten>0,'WRITE_FAILED');pos+=bytesWritten;tick();
                }
                n+=pos;total+=pos;
              }
            },{signal});
          }
          tick();verify(f);guard(dest);
          check(n===f.record.bytes && stable(f.st,await src.stat({bigint:true})) &&
            same(created,stat(f.out)) && stat(f.out).size===BigInt(n),'CHANGED');
        }finally{await dst.close();}
      }finally{await src.close();}
      tick();f.record.status='copied';r.counts.completed++;
    }
  }catch(e){if(signal.aborted)throw new Error('STREAM_TIMEOUT');throw e;}
  finally{clearTimeout(timer);}
}
const messages={
  INVALID_ARGUMENTS:'Invalid arguments. See --help. Only copy supports --apply.',
  INVALID_DIRECTORY:'Use existing directories without links.',
  OVERLAP:'Choose separate input, destination and report paths.',
  COLLISION:'A proposed destination conflicts with another path.',
  UNSAFE_NAME:'An entry name is unsafe or too long.',
  NONREGULAR:'Only regular files can be planned.',
  CHANGED:'A file or directory changed during the operation.',
  STREAM_TIMEOUT:'The copy deadline expired.',
  IO_ERROR:'Unable to access a file or finish copying.',
  EXPORT_FAILED:'Could not create the JSON report.'
};
async function run(args,h={}){
  if(args.length===1 && ['--help','--version'].includes(args[0]))
    return {code:0,text:args[0]==='--help'?usage:version};
  const r={product,version,complete:true,findings:[],counts:{planned:0,completed:0,findings:0},results:[]};
  let exporting=false,code=0;
  function count(){r.counts.planned=r.results.length;r.counts.findings=r.findings.length;}
  try{
    const o={...parse(args),...h.limits},now=h.now||(()=>performance.now());
    const job=prepare(o,r,now,h);
    count();
    if(!r.complete)code=2;
    else if(o.apply && job.plan.length)await copyAll(o,r,job,now,h);
    if(job.report){
      exporting=true;guard(job.report.dir);
      const fd=fs.openSync(job.report.path,'wx',0o600);
      try{fs.writeFileSync(fd,JSON.stringify(r)+'\n');}finally{fs.closeSync(fd);}
    }
  }catch(e){
    r.complete=false;code=1;count();
    r.error=exporting?'EXPORT_FAILED':Object.hasOwn(messages,e.message)?e.message:'IO_ERROR';
    r.message=messages[r.error];
  }
  const lines=[r.message,...r.results.map(x=>'File '+x.fileId+' | '+x.operation+' | '+x.status+' | '+x.bytes+' bytes'),
    ...r.findings.map(x=>x.ruleId+(x.fileId?' | File '+x.fileId:' | scan')),
    (code===1?'Failed':code===2?'Incomplete':'Complete')+' | planned '+r.counts.planned+' | copied '+r.counts.completed+' | findings '+r.counts.findings];
  return {code,text:args.includes('--json')?JSON.stringify(r):lines.filter(Boolean).join('\n')};
}
module.exports={run,defaults};
if(require.main===module)run(process.argv.slice(2)).then(({code,text})=>{
  process.exitCode=code;console.log(text);
}).catch(()=>{process.exitCode=1;console.error('Operation failed.');});
