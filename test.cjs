'use strict';
const test=require('node:test'), a=require('node:assert/strict'), fs=require('node:fs'),
  p=require('node:path'), os=require('node:os'), cp=require('node:child_process');
const {run,defaults}=require('./mc0de-file-commander.cjs');
const {join}=p,M=1048576,read=fs.readFileSync,write=fs.writeFileSync,ls=fs.readdirSync;
function tree(dir){
  return ls(dir).sort().map(x=>{
    const f=join(dir,x);return [x,fs.lstatSync(f).isDirectory()?tree(f):read(f)];
  });
}
function fixture(t,files={}){
  const base=fs.mkdtempSync(join(os.tmpdir(),'fc-')),s=join(base,'src'),d=join(base,'dest'),r=join(base,'report');
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  fs.mkdirSync(s);fs.mkdirSync(d);
  for(const [k,v] of Object.entries(files))write(join(s,k),v);
  const args=[s,'--dest',d,'--json'];
  async function go(code,extra=[],hooks={}){
    const result=await run([...args,...extra],hooks);
    a.equal(result.code,code,result.text);
    a.ok(!result.text.includes('\x1b'));
    const x=JSON.parse(result.text);
    a.equal(x.product,'mc0de-file-commander');a.equal(x.version,'1.0.0');
    a.equal(x.complete,code===0);a.equal(x.counts.findings,x.findings.length);
    a.equal(x.counts.planned,x.results.length);
    a.equal(x.counts.completed,x.results.filter(y=>y.status==='copied').length);
    a.ok(!/healthy|score/i.test(result.text));return x;
  }
  return {base,s,d,r,args,go};
}
const apply=['--apply'],report=r=>['--output',r];
test('metadata, offline source, bin, npm allowlist and built-ins',()=>{
  const pkg=require('./package.json'),src=read(join(__dirname,pkg.main),'utf8');
  a.equal(pkg.name,'mc0de-file-commander');a.equal(pkg.version,'1.0.0');
  a.equal(pkg.main,pkg.name+'.cjs');a.equal(pkg.bin[pkg.name],'./'+pkg.main);
  a.equal(pkg.type,'commonjs');a.equal(pkg.author,'mC0de');a.equal(pkg.homepage,'https://mc0de.com/');
  a.equal(pkg.license,'MIT');a.match(read(join(__dirname,'LICENSE.txt'),'utf8'),/MIT License/i);
  a.equal(pkg.engines.node,'>=18');a.deepEqual(pkg.dependencies||{},{});a.equal(pkg.scripts.test,'node --test test.cjs');
  a.ok(src.startsWith('#!/usr/bin/env node'));a.doesNotMatch(src,/net-safety|child_process|fetch\(|eval\(|unlink|truncate|rmSync/);
  a.deepEqual([...src.matchAll(/require\('([^']+)'\)/g)].map(m=>m[1]),['node:fs','node:path','node:stream/promises','node:perf_hooks']);
  const cmd=process.env.npm_execpath?[process.execPath,process.env.npm_execpath]:['npm'];
  const info=JSON.parse(cp.execFileSync(cmd[0],[...cmd.slice(1),'pack','--dry-run','--json','--offline'],{cwd:__dirname}))[0];
  a.deepEqual(info.files.map(f=>f.path).sort(),['LICENSE.txt','README.md',pkg.main,'package.json']);
});
test('direct CLI help, version, quiet final summary and single JSON',t=>{
  const {args}=fixture(t,{a:'data'});
  function cli(...v){
    const x=cp.spawnSync(process.execPath,[join(__dirname,'mc0de-file-commander.cjs'),...v],{encoding:'utf8'});
    a.equal(x.status,0);a.equal(x.stderr,'');return x.stdout.trim();
  }
  a.match(cli('--help'),/ROOT/);a.equal(cli('--version'),'1.0.0');
  a.match(cli(...args.slice(0,-1),'--quiet'),/File 1 .*planned[\s\S]*Complete/);
  a.equal(JSON.parse(cli(...args,'--quiet')).counts.planned,1);
});
test('defaults, endpoints and invalid arguments before scan or report',async t=>{
  a.deepEqual(defaults,{entries:10000,depth:20,preflight:60000,maxFile:4294967296,maxTotal:10737418240,streamTimeout:3600,chunk:M});
  const {go,base,r}=fixture(t,{a:'a'}),old=tree(base);
  for(const k of ['--max-file','--max-total','--stream-timeout']){
    const [min,max]=k==='--stream-timeout'?[60,86400]:[M,2**40];
    for(const v of [min,max])await go(0,[k,String(v)]);
    for(const v of [min-1,max+1,1.5,'NaN','1e7','-1','']){
      let called=false;await go(1,[...apply,...report(r),k,String(v)],{now(){called=true;return 0;}});
      a.equal(called,false);
    }
  }
  for(const v of [['--overwrite'],['--unknown'],['--operation','delete'],['--output'],['--max-file'],['--prefix','a'],['--dest','a'],['extra']])await go(1,v);
  for(const v of [[],['--dest','x'],['root']])a.equal((await run(v)).code,1);
  a.deepEqual(tree(base),old);
});
test('two planned copies, exact dry snapshots with and without report, then apply',async t=>{
  const {go,base,s,d,r}=fixture(t,{b:'bbb',a:'a'});
  fs.mkdirSync(join(s,'nested'));write(join(s,'nested','ignored'),'x');
  const old=tree(base),original=tree(s);
  const x=await go(0);
  a.deepEqual(x.results,[1,2].map(fileId=>({fileId,operation:'copy',bytes:fileId===1?1:3,status:'planned'})));
  a.deepEqual(tree(base),old);
  a.deepEqual(await go(0,report(r)),x);a.deepEqual(JSON.parse(read(r)),x);
  a.deepEqual(tree(base).filter(([k])=>k!=='report'),old);
  a.equal((await go(0,apply)).counts.completed,2);
  a.deepEqual(tree(d),original.slice(0,2));a.deepEqual(tree(s),original);
});
test('empty and zero-byte files',async t=>{
  const {go,s,d}=fixture(t);a.deepEqual((await go(0)).results,[]);
  write(join(s,'a'),'');await go(0,apply);a.deepEqual(tree(d),tree(s));
});
test('move and prefixed rename are plans only, prefix alphabet and length',async t=>{
  const {go,base,d}=fixture(t,{a:'x'}),old=tree(base);
  for(const op of ['move','rename']){
    const v=['--operation',op,...(op==='rename'?['--prefix','Ab0_-']:[])];
    a.equal((await go(0,v)).results[0].operation,op);await go(1,[...v,...apply]);
  }
  const v=['--operation','rename'];
  await go(1,v);
  for(const prefix of ['','a'.repeat(33),'ä','../','a b'])await go(1,[...v,'--prefix',prefix]);
  for(const prefix of ['a','a'.repeat(32)])await go(0,[...v,'--prefix',prefix]);
  a.deepEqual(tree(base),old);write(join(d,'prea'),'x');await go(1,[...v,'--prefix','pre']);
});
test('file and total limits exact and over, incomplete plans never copy, no payload reads',async t=>{
  const {go,s,d,r,base}=fixture(t,{a:'1234',b:'12345'});
  const h={limits:{maxFile:4,maxTotal:6},beforeWrite:()=>a.fail()};
  const old=tree(base);
  const x=await go(2,report(r),h);a.deepEqual(JSON.parse(read(r)),x);
  a.deepEqual(tree(base).filter(([k])=>k!=='report'),old);
  a.deepEqual(x.findings,[{fileId:2,ruleId:'FC-001'}]);a.equal(x.counts.planned,1);
  await go(2,apply,h);
  for(const k of ['a','b'])write(join(s,k),'xxx');
  a.equal((await go(0,[],h)).counts.planned,2);
  write(join(s,'c'),'x');write(join(s,'d'),'');
  const y=await go(2,apply,h);a.equal(y.counts.planned,2);a.deepEqual(y.findings,[{fileId:3,ruleId:'FC-002'}]);a.deepEqual(ls(d),[]);
});
test('9 MiB deterministic binary, actual read sizes, all original and copied bytes',async t=>{
  const buf=Buffer.alloc(9*M);for(let i=0;i<buf.length;i++)buf[i]=i%251;
  const {go,s,d}=fixture(t,{a:buf});let n=0;
  await go(0,apply,{beforeWrite(chunk){a.ok(chunk.length<=M);n+=chunk.length;}});
  a.equal(n,buf.length);a.deepEqual(read(join(s,'a')),buf);a.deepEqual(read(join(d,'a')),buf);
});
test('missing, file, same, nested, ancestor directories and report overlaps',async t=>{
  const {s,d,r,go,base}=fixture(t,{a:'sentinel'});
  fs.mkdirSync(join(s,'child'));const old=tree(base);
  for(const [root,dest] of [[r,d],[join(s,'a'),d],[s,r],[s,s],[s,join(s,'child')],[s,base]])
    a.equal((await run([root,'--dest',dest,...apply])).code,1);
  for(const f of [join(s,'child','x'),join(s,'x'),join(d,'a'),join(d,'A'),join(base,'missing','r')])
    await go(1,[...apply,...report(f)]);
  a.deepEqual(tree(base),old);
});
test('existing report and case-insensitive collision block all writes including earlier copies',async t=>{
  const {go,d,r,base}=fixture(t,{a:'abc','a.txt':'xyz'});
  write(r,Buffer.from([0,255,1]));let old=tree(base);
  await go(1,[...apply,...report(r)]);a.deepEqual(tree(base),old);
  write(join(d,'A.txt'),'old');old=tree(base);await go(1,apply);a.deepEqual(tree(base),old);
});
test('case-only pair and unsafe names via directory fixture',async t=>{
  const {go,s,d}=fixture(t,{'a.txt':'hello'});
  const orig=fs.opendirSync,st=fs.lstatSync;
  try{
    for(const name of ['A.txt','bad:stream','CON','bad.']){
      fs.opendirSync=(path,opt)=>{
        const it=orig(path,opt);if(path!==fs.realpathSync.native(s))return it;
        let first=true;return {readSync(){if(first){first=false;return {name};}return it.readSync();},closeSync(){it.closeSync();}};
      };
      fs.lstatSync=(path,opt)=>st(p.basename(path)==='A.txt'?join(s,'a.txt'):path,opt);
      a.equal((await go(1,apply)).error,name==='A.txt'?'COLLISION':'UNSAFE_NAME');
    }
  }finally{fs.opendirSync=orig;fs.lstatSync=st;}
  a.deepEqual(ls(d),[]);
});
test('actual directory junction root, external link and occupied action/report paths',async t=>{
  const {s,d,r,base,go}=fixture(t,{a:'x'}),ext=join(base,'external');
  fs.mkdirSync(ext);write(join(ext,'secret'),'outside');const old=tree(ext);
  const link=(x)=>fs.symlinkSync(ext,x,process.platform==='win32'?'junction':'dir');
  try{link(r);}catch(e){if(e.code==='EPERM')return t.skip('No junction privilege');throw e;}await go(1,[...apply,...report(r)]);
  a.equal((await run([r,'--dest',d])).code,1);
  a.equal((await run([s,'--dest',r])).code,1);
  link(join(s,'link'));let seen=0;
  const x=await go(2,apply,{beforeProbe(){seen++;}});a.equal(seen,1);
  a.equal(x.findings[0].ruleId,'FC-003');a.deepEqual(ls(d),[]);
  link(join(d,'a'));await go(1,apply);
  for(const f of [r,join(d,'a'),join(s,'link')])a.ok(fs.lstatSync(f).isSymbolicLink());
  a.deepEqual(tree(ext),old);
});
test('native file symlinks preserve target and links',async t=>{
  const {go,s,d,r,base}=fixture(t,{a:'a'}),target=join(base,'external');write(target,'sentinel');
  try{fs.symlinkSync(target,r);}catch(e){if(e.code==='EPERM')return t.skip('No file symlink privilege');throw e;}
  await go(1,report(r));fs.symlinkSync(target,join(s,'external'));await go(2,apply);
  fs.symlinkSync(target,join(d,'a'));await go(1,apply);
  for(const f of [r,join(d,'a'),join(s,'external')])a.ok(fs.lstatSync(f).isSymbolicLink());
  a.equal(read(target,'utf8'),'sentinel');
});
test('FIFO rejected before open',{skip:process.platform==='win32'},async t=>{
  const {go,s}=fixture(t);cp.execFileSync('mkfifo',[join(s,'pipe')]);
  a.equal((await go(1,apply)).error,'NONREGULAR');
});
test('simulated nonregular input never opened',async t=>{
  const {go,s}=fixture(t,{a:'x'});const orig=fs.lstatSync;let probes=0;
  try{
    fs.lstatSync=(f,o)=>p.basename(f)==='a'?{isDirectory:()=>false,isFile:()=>false,isSymbolicLink:()=>false}:orig(f,o);
    a.equal((await go(1,apply,{beforeProbe(){probes++;}})).error,'NONREGULAR');
  }finally{fs.lstatSync=orig;}
  a.equal(probes,0);
});
test('depth 20/21, excluded directories and no gitignore filtering',async t=>{
  const {go,s,d}=fixture(t,{'.gitignore':'a',a:'x'});
  for(const dir of ['.git','node_modules'])fs.mkdirSync(join(s,dir,...Array(22).fill('x')),{recursive:true});
  const deep=join(s,...Array(20).fill('x'));fs.mkdirSync(deep,{recursive:true});
  a.equal((await go(0)).counts.planned,2);fs.mkdirSync(join(deep,'x'));
  a.equal((await go(2,apply)).findings[0].ruleId,'FC-004');a.deepEqual(ls(d),[]);
});
test('bounded iteration at 10000 and 10001 entries using injected directory records',async t=>{
  const {go,s,d}=fixture(t);const orig=fs.opendirSync;
  try{
    for(const count of [10000,10001]){
      let n=0;
      fs.opendirSync=(f,o)=>f===fs.realpathSync.native(s)?{readSync(){return n++<count?{name:'.git',isDirectory:()=>true}:null;},closeSync(){}}:orig(f,o);
      await go(count===10000?0:2,apply);a.equal(n,10001);
    }
  }finally{fs.opendirSync=orig;}
  a.deepEqual(ls(d),[]);
});
test('permission and identity changes give incomplete preflight',async t=>{
  const {go,d}=fixture(t,{a:'x'});
  for(const beforeProbe of [()=>{throw new Error('EACCES');},f=>{f.st.ino+=1n;}]){
    const x=await go(2,apply,{beforeProbe});a.deepEqual(x.findings,[{fileId:1,ruleId:'FC-003'}]);
  }
  a.deepEqual(ls(d),[]);
});
test('incomplete apply writes only explicit report, preflight deadline independent of streaming',async t=>{
  const {go,s,d,r}=fixture(t,{a:'abc'});let time=0;
  const limits={preflight:5,streamTimeout:1};
  const x=await go(2,[...apply,...report(r)],{limits,now:()=>time,beforeProbe(){time=5;}});
  a.deepEqual(JSON.parse(read(r)),x);a.deepEqual(ls(d),[]);
  await go(0,apply,{limits,now:()=>time,beforeWrite(){time+=500;}});a.deepEqual(tree(s),tree(d));
});
test('one second timeout aborts throttled stream, closes handles, preserves original',async t=>{
  const {go,s,d}=fixture(t,{a:Buffer.alloc(2*M,3)}),old=tree(s);
  let stream,cancelled=false;
  const x=await go(1,apply,{limits:{streamTimeout:1},beforeWrite(chunk,signal,input){
    stream=input;return new Promise(resolve=>signal.addEventListener('abort',()=>{cancelled=true;resolve();},{once:true}));
  }});
  a.equal(x.error,'STREAM_TIMEOUT');a.ok(cancelled && stream.destroyed);a.equal(x.counts.completed,0);
  a.deepEqual(tree(s),old);a.equal(fs.statSync(join(d,'a')).size,0);
});
test('deadline shared across files and finalization',async t=>{
  const {go,s,d}=fixture(t,{a:'x',b:'y',c:'z'}),old=tree(s);let n=0;
  const x=await go(1,apply,{limits:{streamTimeout:1},now:()=>n,beforeWrite(){n+=550;}});
  a.equal(x.counts.completed,1);a.deepEqual(ls(d).sort(),['a','b']);a.deepEqual(tree(s),old);
});
test('mid-write failure stops, counts only finished outputs, releases both handles',async t=>{
  const {go,s,d}=fixture(t,{a:'a',b:Buffer.alloc(2*M),c:'c'}),old=tree(s);
  const open=fs.promises.open,handles=[];let n=0;
  try{
    fs.promises.open=async(...args)=>{
      const fh=await open(...args);handles.push(fh);
      if(args[1]==='wx'){
        const send=fh.write.bind(fh);fh.write=(...args)=>{if(++n===3)throw new Error('private');return send(...args);};
      }
      return fh;
    };
    const x=await go(1,apply);a.equal(x.counts.completed,1);
  }finally{fs.promises.open=open;}
  a.ok(handles.every(h=>h.fd===-1));a.deepEqual(tree(s),old);a.equal(fs.statSync(join(d,'b')).size,M);a.ok(!fs.existsSync(join(d,'c')));
});
test('payload changes during copy fail closed',async t=>{
  const {go,s}=fixture(t,{a:'xyz'});
  const x=await go(1,apply,{beforeWrite(){fs.appendFileSync(join(s,'a'),'!');}});
  a.equal(x.error,'CHANGED');a.equal(x.counts.completed,0);a.equal(read(join(s,'a'),'utf8'),'xyz!');
});
test('failed report closes descriptor, overrides incomplete and hides exceptions',async t=>{
  const {go,r}=fixture(t,{a:'abc'});let fd;const orig=fs.writeFileSync;
  try{
    fs.writeFileSync=f=>{fd=f;throw new Error('hidden_detail');};
    const x=await go(1,report(r),{limits:{maxFile:1}});
    a.equal(x.error,'EXPORT_FAILED');a.equal(x.counts.findings,1);a.ok(!JSON.stringify(x).includes('hidden_detail'));
  }finally{fs.writeFileSync=orig;}
  a.throws(()=>fs.fstatSync(fd),{code:'EBADF'});
});
test('credential fragments never appear in stdout stderr or JSON report',t=>{
  const marker='QA-MARKER-7f3k9x2p', {s,d,base}=fixture(t,{[marker]:marker});
  const r=join(base,marker);
  for(const [extra,code] of [[[],0],[['--json','--output',r],0],[['--output',r],1]]){
    const x=cp.spawnSync(process.execPath,[join(__dirname,'mc0de-file-commander.cjs'),s,'--dest',d,...extra],{encoding:'utf8'});
    a.equal(x.status,code);
    for(const text of [x.stdout,x.stderr,fs.existsSync(r)?read(r,'utf8'):'']){
      for(let i=0;i<=marker.length-8;i++)a.ok(!text.includes(marker.slice(i,i+8)));
      a.ok(!text.includes(base));
    }
  }
});
test('injected link metadata blocks root and report, skips input before open',async t=>{
  const {s,d,go,r}=fixture(t,{linked:'sentinel'});
  const orig=fs.lstatSync;
  const link={isDirectory:()=>false,isSymbolicLink:()=>true};
  let probes=0;
  try{
    for(const [name,code,extra] of [['src',1,apply],['report',1,report(r)],['linked',2,apply]]){
      fs.lstatSync=(f,o)=>p.basename(f)===name?link:orig(f,o);
      const x=await go(code,extra,{beforeProbe(){probes++;}});
      if(code===2)a.equal(x.findings[0].ruleId,'FC-003');
    }
  }finally{fs.lstatSync=orig;}
  a.equal(probes,0);a.deepEqual(ls(d),[]);a.equal(read(join(s,'linked'),'utf8'),'sentinel');
});
test('exclusive destination open protects a late arrival',async t=>{
  const {s,d,go}=fixture(t,{a:'original'});const open=fs.promises.open;
  try{
    fs.promises.open=async(f,flags,...rest)=>{
      if(flags==='wx')write(f,'arrival');
      return open(f,flags,...rest);
    };
    a.equal((await go(1,apply)).counts.completed,0);
  }finally{fs.promises.open=open;}
  a.equal(read(join(d,'a'),'utf8'),'arrival');a.equal(read(join(s,'a'),'utf8'),'original');
});
test('preflight opens for identity only and never streams payloads',async t=>{
  const {go}=fixture(t,{a:'x'});const open=fs.promises.open,readSync=fs.readSync;
  let accesses=0;
  try{
    fs.promises.open=fs.readSync=()=>{accesses++;throw new Error();};await go(0);
  }finally{fs.promises.open=open;fs.readSync=readSync;}
  a.equal(accesses,0);
});
