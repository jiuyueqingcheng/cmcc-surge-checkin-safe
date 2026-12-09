'use strict';
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const source = fs.readFileSync(__dirname + '/cmcc-checkin.js', 'utf8');
const BASE = 'https://wx.10086.cn/qwhdhub/api/mark/mark31/';
const AUTH = 'cmcc31.auth.v1', LOCK = 'cmcc31.lock.v1';
const T = Date.parse('2026-12-08T15:58:00Z'), DATE = '20261208';
const H = {'cookie':'fixture=one; second=two','login-check':'fixture-login','user-agent':'fixture-agent','referer':'https://wx.10086.cn/fixture?fake=fixture'};
const status = (s, d=DATE) => ({success:true,code:'SUCCESS',data:{markstatus:[{date:d,status:s}],userinfo:{accumulateTimes:s==='0'?3:4}}});
const ok = x => ({status:200,body:JSON.stringify(x)});
const marked = {success:true,code:'SUCCESS',status:'PRIZE_NO_CONFIG',data:{taskAwardChance:[{taskType:'accumulate',num:'4',prizeType:'1'}]}};
const store = () => ({[AUTH]:JSON.stringify({headers:H,capturedAt:T,invalid:false})});
async function run(o={}) {
  const mem=o.mem || store(), calls=[], notes=[], replies=[...(o.replies || [])];
  let done=0, writes=0, clock=o.time===undefined?T:o.time;
  class Clock extends Date { constructor(...a){super(...(a.length?a:[clock]));} static now(){return clock;} }
  const context={Date:Clock,setTimeout,Math,JSON,Promise,
    $persistentStore:{read:k=>{if(o.throwRead===k)throw new Error('fixture-login');return mem[k] || null;},write:(v,k)=>{writes++;if(o.throwWrite===k)throw new Error('fixture-login');if(o.failStore || o.failWrite===k)return false;mem[k]=v;return true;}},
    $notification:{post:(a,b,c)=>notes.push(c)},$done:()=>done++,
    $httpClient:{post:(req,cb)=>{
      assert(req.url===BASE+'markstatus' || req.url===BASE+'domark');
      assert.strictEqual(req['auto-redirect'],false); assert.strictEqual(req.timeout,12);
      if(req.url.endsWith('markstatus'))assert.strictEqual(req.body,'{}');
      calls.push(req); const r=replies.shift();
      if(!r)throw new Error('Unplanned mock request');
      if(r.time!==undefined)clock=r.time;
      setTimeout(()=>cb(r.error || null,{status:r.status || 200},r.body || ''),o.delay || 0);
    }}
  };
  if(o.argument!==null) context.$argument=o.argument || 'checkin';
  if(o.capture){context.$request=o.capture.request;context.$response=o.capture.response;}
  await vm.runInNewContext(source,context);
  assert.strictEqual(done,1); assert.strictEqual(replies.length,0);
  for(const n of notes) for(const secret of ['fixture-login','fixture-agent','fixture=one','fake=fixture']) assert(!n.includes(secret));
  assert(calls.filter(r=>r.url.endsWith('/domark')).length<=1);
  return {mem,calls,notes,writes};
}
const cases=[];const test=(name,fn)=>cases.push([name,fn]);
test('no credentials -> zero requests',async()=>assert.equal((await run({mem:{}})).calls.length,0));
test('credentials older than 24h can sign after fresh server validation',async()=>{
 const mem=store();const capturedAt=T-30*86400000;mem[AUTH]=JSON.stringify({headers:H,capturedAt,invalid:false});
 const r=await run({mem,replies:[ok(status('0')),ok(marked),ok(status('1'))]});
 assert.equal(r.calls.length,3);assert.equal(JSON.parse(r.mem[AUTH]).capturedAt,capturedAt);
});
test('future timestamp -> zero requests',async()=>assert.equal((await run({time:T-1})).calls.length,0));
test('already signed -> only status',async()=>assert.equal((await run({replies:[ok(status('1'))]})).calls.length,1));
test('special state2 -> no signup',async()=>assert.equal((await run({replies:[ok(status('2'))]})).calls.length,1));
test('missing explicit opt-in -> query only',async()=>assert.equal((await run({argument:null,replies:[ok(status('0'))]})).calls.length,1));
test('PRIZE_NO_CONFIG still verifies signed',async()=>{
 const r=await run({replies:[ok(status('0')),ok(marked),ok(status('1'))]});
 assert.equal(r.calls.length,3); assert.deepEqual(JSON.parse(r.calls[1].body),{date:DATE});
 assert.equal(JSON.parse(r.mem['cmcc31.attempt.'+DATE]).state,'verified');
});
test('ambiguous timeout -> verify once, never resend',async()=>{
 const r=await run({replies:[ok(status('0')),{error:'fixture-network'},ok(status('0'))]});
 assert.equal(JSON.parse(r.mem['cmcc31.attempt.'+DATE]).state,'attempted');
 const r2=await run({mem:r.mem,replies:[ok(status('0'))]}); assert.equal(r2.calls.length,1);
});
test('failed verification preserves attempt',async()=>{
 const r=await run({replies:[ok(status('0')),ok(marked),{error:'fixture-network'}]});
 assert.equal(JSON.parse(r.mem['cmcc31.attempt.'+DATE]).state,'attempted');
});
test('corrupt attempt blocks signup',async()=>{const m=store();m['cmcc31.attempt.'+DATE]='corrupt';assert.equal((await run({mem:m,replies:[ok(status('0'))]})).calls.length,1);});
test('HTTP401 invalidates credentials',async()=>{const r=await run({replies:[{status:401,body:'{}'}]});assert(JSON.parse(r.mem[AUTH]).invalid);});
test('redirect does not get followed',async()=>assert.equal((await run({replies:[{status:302,body:'{}'}]})).calls.length,1));
test('malformed response stops signup',async()=>assert.equal((await run({replies:[{status:200,body:'<html>login</html>'}]})).calls.length,1));
test('missing today stops signup',async()=>assert.equal((await run({replies:[ok(status('0','20261207'))]})).calls.length,1));
test('unknown today status stops signup',async()=>assert.equal((await run({replies:[ok(status('9'))]})).calls.length,1));
test('duplicate today stops signup',async()=>{const x=status('0');x.data.markstatus.push({date:DATE,status:'1'});assert.equal((await run({replies:[ok(x)]})).calls.length,1);});
test('store failure -> zero requests',async()=>assert.equal((await run({failStore:true})).calls.length,0));
test('existing lock -> zero requests',async()=>{const m=store();m[LOCK]=JSON.stringify({owner:'other',until:T+1000});assert.equal((await run({mem:m})).calls.length,0);});
test('concurrent runs share lock',async()=>{
 const mem=store();const a=run({mem,replies:[ok(status('0')),ok(marked),ok(status('1'))],delay:5});
 const b=run({mem});const [x,y]=await Promise.all([a,b]);assert.equal(x.calls.length+y.calls.length,3);
});
test('China date rollover aborts before domark',async()=>{
 const r=await run({replies:[Object.assign(ok(status('0')),{time:Date.parse('2026-12-08T16:00:00Z')})]});assert.equal(r.calls.length,1);
});
function capture(h,response=ok(status('1')),url=BASE+'markstatus') {return {request:{url,method:'POST',headers:h},response};}
test('valid capture merges duplicate cookie lines without outbound',async()=>{
 const h=Object.entries(H).filter(([k])=>k!=='cookie').map(([field,value])=>({field,value}));
 h.push({field:'Cookie',value:'fixture=one'},{field:'cookie',value:'second=two'},{field:'Authorization',value:'discard-fixture'});
 const r=await run({mem:{},capture:capture(h)});assert.equal(r.calls.length,0);const a=JSON.parse(r.mem[AUTH]);assert.equal(a.headers.cookie,H.cookie);assert(!('authorization' in a.headers));
});
test('failed capture retains previous credentials',async()=>{
 const mem=store(),before=mem[AUTH]; await run({mem,capture:capture(H,ok({success:false,code:'EXPIRED'}))});assert.equal(mem[AUTH],before);
});
test('partial header capture retains previous credentials',async()=>{
 const mem=store(),before=mem[AUTH]; await run({mem,capture:capture({'cookie':'incomplete'})});assert.equal(mem[AUTH],before);
});
test('query-bearing URL capture ignored',async()=>{
 const mem=store(),before=mem[AUTH];await run({mem,capture:capture(H,ok(status('1')),BASE+'markstatus?unexpected=1')});assert.equal(mem[AUTH],before);
});
test('scripted request cannot refresh capture expiry while locked',async()=>{
 const mem=store(),before=mem[AUTH];mem[LOCK]=JSON.stringify({owner:'run',until:T+1000});await run({mem,capture:capture(H)});assert.equal(mem[AUTH],before);
});
test('exactly 24 hours old with default cap still queries',async()=>{const mem=store();mem[AUTH]=JSON.stringify({headers:H,capturedAt:T-86400000,invalid:false});const r=await run({mem,argument:'mode=query',replies:[ok(status('0'))]});assert.equal(r.calls.length,1);});
test('HTTP403 invalidates credentials',async()=>{const r=await run({replies:[{status:403,body:'{}'}]});assert(JSON.parse(r.mem[AUTH]).invalid);});
test('numeric string capture status accepted',async()=>{const r=await run({mem:{},capture:capture(H,{status:'200',body:JSON.stringify(status('0'))})});assert(r.mem[AUTH]);});
test('HTTP status line rejected conservatively',async()=>{const r=await run({mem:{},capture:capture(H,{status:'HTTP/1.1 200 OK',body:JSON.stringify(status('0'))})});assert(!r.mem[AUTH]);});
test('header CRLF rejected',async()=>{const r=await run({mem:{},capture:capture(Object.assign({},H,{'login-check':'fake\r\ninjected: true'}))});assert(!r.mem[AUTH]);});
test('foreign Referer rejected',async()=>{const r=await run({mem:{},capture:capture(Object.assign({},H,{referer:'https://example.invalid/'}))});assert(!r.mem[AUTH]);});
test('duplicate login-check rejected',async()=>{const h=Object.entries(H).map(([field,value])=>({field,value}));h.push({field:'Login-Check',value:'fixture-two'});const r=await run({mem:{},capture:capture(h)});assert(!r.mem[AUTH]);});
test('five-day fixture verifies without claiming rewards',async()=>{const pre=status('0'),post=status('1');pre.data.userinfo.accumulateTimes=4;post.data.userinfo.accumulateTimes=5;const r=await run({replies:[ok(pre),ok(marked),ok(post)]});assert.equal(r.calls.length,3);assert.equal(JSON.parse(r.mem['cmcc31.attempt.'+DATE]).state,'verified');});
test('capture disabled -> zero writes, requests and notices',async()=>{const r=await run({argument:'capture=false',capture:capture(H)});assert.equal(r.writes,0);assert.equal(r.calls.length,0);assert.equal(r.notes.length,0);});
test('capture enabled -> success notice even with existing credentials',async()=>{const r=await run({argument:'capture=true&capture_notify=true',capture:capture(H)});assert.equal(r.writes,1);assert(r.notes[0].includes('捕获成功'));});
test('capture notice disabled still saves',async()=>{const r=await run({argument:'capture=true&capture_notify=false',capture:capture(H)});assert.equal(r.writes,1);assert.equal(r.notes.length,0);});
test('capture notices debounce then resume at 60 seconds',async()=>{const a=await run({argument:'capture=true',capture:capture(H)});const b=await run({mem:a.mem,argument:'capture=true',capture:capture(H),time:T+59999});assert.equal(b.notes.length,0);const c=await run({mem:b.mem,argument:'capture=true',capture:capture(H),time:T+60000});assert.equal(c.notes.length,1);});
test('disabled cron -> zero writes and requests',async()=>{const r=await run({argument:'mode=checkin&auto_checkin=false'});assert.equal(r.writes,0);assert.equal(r.calls.length,0);assert.equal(r.notes.length,0);});
test('enabled cron routes to verified signup',async()=>{const r=await run({argument:'mode=checkin&auto_checkin=true',replies:[ok(status('0')),ok(marked),ok(status('1'))]});assert.equal(r.calls.length,3);});
test('auto flag alone cannot sign up',async()=>{const r=await run({argument:'auto_checkin=true',replies:[ok(status('0'))]});assert.equal(r.calls.length,1);});
test('invalid and duplicate options fail closed',async()=>{for(const argument of ['capture=TRUE','auto_checkin=yes','capture=false&capture=true','unknown=true','mode=signup','capture','capture=true=bad']){const r=await run({argument,capture:capture(H)});assert.equal(r.writes,0);assert.equal(r.calls.length,0);}});
test('module size gate admits synthetic 78000-byte capture without outbound',async()=>{
 const m=fs.readFileSync(__dirname+'/cmcc-checkin.sgmodule','utf8');
 const hook=m.split('\n').find(l=>l.startsWith('CMCC31-Capture ='));
 assert(hook.includes('type=http-response'));assert(hook.includes('requires-body=true'));
 const limit=Number(hook.match(/(?:^|,)max-size=(\d+)(?:,|$)/)[1]);
 assert.strictEqual(limit,262144);
 // Entirely synthetic JSON: no captured response bodies or real credentials.
 const data=status('1');data.syntheticPadding='';
 const targetBytes=78000;
 data.syntheticPadding='x'.repeat(targetBytes-Buffer.byteLength(JSON.stringify(data),'utf8'));
 const body=JSON.stringify(data),size=Buffer.byteLength(body,'utf8');
 assert.strictEqual(size,targetBytes);assert(size>65536);assert(size<=limit);
 // Model only the documented size gate, not the actual Surge runtime.
 const passesGate=(n,max)=>n<=max;
 assert(!passesGate(size,65536));assert(passesGate(size,limit));
 assert(passesGate(limit,limit));assert(!passesGate(limit+1,limit));
 const r=await run({mem:{},argument:'capture=true&capture_notify=true',capture:capture(H,{status:200,body})});
 assert.equal(r.writes,1);assert.equal(r.calls.length,0);
 assert.equal(JSON.parse(r.mem[AUTH]).headers.cookie,H.cookie);
 assert.equal(r.notes.length,1);assert(r.notes[0].includes('捕获成功'));
});
test('module defaults and substituted cron routing',async()=>{
 const m=fs.readFileSync(__dirname+'/cmcc-checkin.sgmodule','utf8');
 const params=Object.fromEntries(m.match(/^#!arguments=(.+)$/m)[1].split(',').map(p=>p.split(':')));
 assert.deepEqual(params,{capture:'true',capture_notify:'true',auto_checkin:'false',cron:'15 9 * * *',credential_max_days:'0'});
 const render=p=>m.replace(/\{\{\{(\w+)\}\}\}/g,(_,k)=>p[k]);
 const cron=render(params).split('\n').find(l=>l.startsWith('CMCC31-Checkin ='));
 assert(cron.includes('cronexp="15 9 * * *"'));
 const argument=cron.match(/argument="([^"]+)"/)[1];assert.equal(argument,'mode=checkin&auto_checkin=false&credential_max_days=0');
 const r=await run({argument});assert.equal(r.calls.length,0);assert.equal(r.writes,0);
 assert(render({...params,cron:'30 20 * * *'}).includes('cronexp="30 20 * * *"'));
});
test('optional cap rejects exactly at boundary without changing auth',async()=>{
 const mem=store();mem[AUTH]=JSON.stringify({headers:H,capturedAt:T-86400000,invalid:false});const before=mem[AUTH];
 const r=await run({mem,argument:'mode=checkin&auto_checkin=true&credential_max_days=1'});assert.equal(r.calls.length,0);assert.equal(r.writes,0);assert.equal(mem[AUTH],before);
});
test('optional cap permits just before boundary',async()=>{
 const mem=store();mem[AUTH]=JSON.stringify({headers:H,capturedAt:T-86400000+1,invalid:false});
 assert.equal((await run({mem,argument:'credential_max_days=1',replies:[ok(status('0'))]})).calls.length,1);
});
test('zero cap permits very old credentials without modifying capture time',async()=>{
 const mem=store();mem[AUTH]=JSON.stringify({headers:H,capturedAt:T-1000*86400000,invalid:false});const before=mem[AUTH];
 const r=await run({mem,argument:'credential_max_days=0',replies:[ok(status('1'))]});assert.equal(r.calls.length,1);assert.equal(mem[AUTH],before);
});
test('invalid cap values fail closed',async()=>{
 for(const value of ['-1','1.5','01','+1','1e2','NaN','Infinity','36501','9007199254740992','', ' 1']) {
 const r=await run({argument:'mode=checkin&auto_checkin=true&credential_max_days='+value});assert.equal(r.calls.length,0);assert.equal(r.writes,0);}
 const r=await run({argument:'credential_max_days=0&credential_max_days=1'});assert.equal(r.calls.length,0);
});
test('old auth HTTP401/403 retained invalid and future runs make no requests',async()=>{
 for(const code of [401,403]) {const mem=store();mem[AUTH]=JSON.stringify({headers:H,capturedAt:T-99*86400000,invalid:false});
 const r=await run({mem,replies:[{status:code,body:'fixture-login'}]});assert.equal(r.calls.length,1);
 const a=JSON.parse(mem[AUTH]);assert(a.invalid);assert.equal(a.capturedAt,T-99*86400000);assert.deepEqual(a.headers,H);
 assert(r.notes.some(n=>n.includes('capture=true')&&n.includes('401/403')));assert.equal((await run({mem})).calls.length,0);}
});
test('unknown and expired business responses stop without invalidating auth',async()=>{
 for(const x of [{success:false,code:'EXPIRED',message:'fixture-login'},{success:false,code:'LOGIN_EXPIRED'},{success:true,code:'UNKNOWN'},null]) {
 const mem=store(),before=mem[AUTH];const r=await run({mem,replies:[ok(x)]});assert.equal(r.calls.length,1);assert.equal(mem[AUTH],before);assert(!mem['cmcc31.attempt.'+DATE]);}
});
test('transient network and HTTP errors do not expire auth and later run works',async()=>{
 for(const reply of [{error:'fixture-login'},{status:429,body:'{}'},{status:500,body:'{}'},{status:200,body:'not-json'}]) {
 const mem=store(),before=mem[AUTH];const r=await run({mem,replies:[reply]});assert.equal(r.calls.length,1);assert.equal(mem[AUTH],before);
 assert.equal((await run({mem,replies:[ok(status('0')),ok(marked),ok(status('1'))]})).calls.length,3);}
});
test('domark authentication failure stops further requests and keeps durable attempt',async()=>{
 const r=await run({replies:[ok(status('0')),{status:401,body:'{}'}]});assert.equal(r.calls.length,2);assert(JSON.parse(r.mem[AUTH]).invalid);assert.equal(JSON.parse(r.mem['cmcc31.attempt.'+DATE]).state,'attempted');
});
test('next day revalidates server before signing with same captured credentials',async()=>{
 const first=await run({replies:[ok(status('0')),ok(marked),ok(status('1'))]});const before=first.mem[AUTH];
 const next=await run({mem:first.mem,time:T+86400000,replies:[ok(status('0','20261209')),ok(marked),ok(status('1','20261209'))]});
 assert.equal(next.calls.length,3);assert(next.calls[0].url.endsWith('markstatus'));assert.deepEqual(JSON.parse(next.calls[1].body),{date:'20261209'});assert.equal(next.mem[AUTH],before);
});
test('manual validated capture restores invalid auth without resetting attempt',async()=>{
 const mem=store();mem[AUTH]=JSON.stringify({headers:H,capturedAt:T-86400000,invalid:true});mem['cmcc31.attempt.'+DATE]='keep';
 await run({mem,capture:capture(H)});const a=JSON.parse(mem[AUTH]);assert(!a.invalid);assert.equal(a.capturedAt,T);assert.equal(mem['cmcc31.attempt.'+DATE],'keep');
});
const hasCode=(r,c)=>assert(r.notes.some(n=>n.includes('['+c+']')),c);
test('precheck diagnostics distinguish network HTTP JSON business and schema',async()=>{
 for(const [reply,code] of [[{error:'fixture-login'},'NETWORK'],[{status:302,body:'fixture-login'},'HTTP:302'],[{status:429,body:'fixture-login'},'HTTP:429'],[{status:500,body:'fixture-login'},'HTTP:500'],[{body:'fixture-login'},'JSON'],[ok({success:false,code:'fixture-login',message:'fixture-agent'}),'BUSINESS'],[ok(status('9')),'SCHEMA']]){
 const r=await run({replies:[reply]});hasCode(r,'PRECHECK/'+code);assert.equal(r.calls.length,1);assert(!r.mem['cmcc31.attempt.'+DATE]);assert(!JSON.parse(r.mem[AUTH]).invalid);
 }
});
test('auth HTTP diagnostics keep exact finite status and stage',async()=>{
 for(const status of [401,403]){const r=await run({replies:[{status,body:'fixture-login'}]});hasCode(r,'PRECHECK/AUTH_HTTP:'+status);assert.equal(r.notes.length,1);}
});
test('local options headers and store diagnostics make zero requests',async()=>{
 hasCode(await run({argument:'unknown=fixture-login'}),'OPTIONS/OPTIONS');
 const m=store();m[AUTH]=JSON.stringify({capturedAt:T,headers:{cookie:'fixture-login'}});hasCode(await run({mem:m}),'LOCAL_AUTH/HEADERS');
 hasCode(await run({throwRead:AUTH}),'LOCAL_AUTH/STORE_READ');
 hasCode(await run({mem:{[AUTH]:'fixture-login'}}),'LOCAL_AUTH/STORE_JSON');
 hasCode(await run({failStore:true}),'LOCK/STORE_WRITE');
 hasCode(await run({throwWrite:LOCK}),'LOCK/STORE_WRITE');
});
test('corrupt lock fails closed without replacing it',async()=>{
 const mem=store();mem[LOCK]='fixture-login';const r=await run({mem});hasCode(r,'LOCK/STORE_JSON');assert.equal(r.calls.length,0);assert.equal(mem[LOCK],'fixture-login');
});
test('intent store failure never sends signup',async()=>{
 const r=await run({failWrite:'cmcc31.attempt.'+DATE,replies:[ok(status('0'))]});hasCode(r,'INTENT/STORE_WRITE');assert.equal(r.calls.length,1);
});
test('domark and verification failures preserve both codes and no retry',async()=>{
 const r=await run({replies:[ok(status('0')),{error:'fixture-login'},{body:'fixture-agent'}]});hasCode(r,'DOMARK/NETWORK');hasCode(r,'VERIFY/JSON');assert.equal(r.calls.length,3);assert.equal(JSON.parse(r.mem['cmcc31.attempt.'+DATE]).state,'attempted');
 const next=await run({mem:r.mem,replies:[ok(status('0'))]});assert.equal(next.calls.length,1);
});
test('successful verification retains ambiguous submission diagnostic',async()=>{
 const r=await run({replies:[ok(status('0')),{status:503,body:'fixture-login'},ok(status('1'))]});hasCode(r,'DOMARK/HTTP:503');assert(r.notes.some(n=>n.includes('今日签到已由状态接口确认')));
});
test('verification auth failure is specific and emitted once',async()=>{
 const r=await run({replies:[ok(status('0')),ok(marked),{status:403,body:'fixture-login'}]});hasCode(r,'VERIFY/AUTH_HTTP:403');assert.equal(r.notes.length,1);assert.equal(JSON.parse(r.mem['cmcc31.attempt.'+DATE]).state,'attempted');
});
test('capture parse failure is specific and preserves credentials',async()=>{
 const mem=store(),before=mem[AUTH];const r=await run({mem,capture:capture(H,{status:200,body:'fixture-login'})});hasCode(r,'CAPTURE/JSON');assert.equal(mem[AUTH],before);assert.equal(r.calls.length,0);
});
(async()=>{for(const [name,fn]of cases){await fn();console.log('PASS '+name);}console.log(`\n${cases.length}/${cases.length} offline tests passed; all HTTP calls mocked; no live CMCC requests.`);})().catch(e=>{console.error(e);process.exitCode=1;});
