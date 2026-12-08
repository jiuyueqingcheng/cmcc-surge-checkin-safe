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
  let done=0, clock=o.time===undefined?T:o.time;
  class Clock extends Date { constructor(...a){super(...(a.length?a:[clock]));} static now(){return clock;} }
  const context={Date:Clock,setTimeout,Math,JSON,Promise,
    $persistentStore:{read:k=>mem[k] || null,write:(v,k)=>{if(o.failStore)return false;mem[k]=v;return true;}},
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
  return {mem,calls,notes};
}
const cases=[];const test=(name,fn)=>cases.push([name,fn]);
test('no credentials -> zero requests',async()=>assert.equal((await run({mem:{}})).calls.length,0));
test('expired credentials -> zero requests',async()=>assert.equal((await run({time:T+86400001})).calls.length,0));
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
test('exactly 24 hours old -> zero requests',async()=>assert.equal((await run({time:T+86400000})).calls.length,0));
test('HTTP403 invalidates credentials',async()=>{const r=await run({replies:[{status:403,body:'{}'}]});assert(JSON.parse(r.mem[AUTH]).invalid);});
test('numeric string capture status accepted',async()=>{const r=await run({mem:{},capture:capture(H,{status:'200',body:JSON.stringify(status('0'))})});assert(r.mem[AUTH]);});
test('HTTP status line rejected conservatively',async()=>{const r=await run({mem:{},capture:capture(H,{status:'HTTP/1.1 200 OK',body:JSON.stringify(status('0'))})});assert(!r.mem[AUTH]);});
test('header CRLF rejected',async()=>{const r=await run({mem:{},capture:capture(Object.assign({},H,{'login-check':'fake\r\ninjected: true'}))});assert(!r.mem[AUTH]);});
test('foreign Referer rejected',async()=>{const r=await run({mem:{},capture:capture(Object.assign({},H,{referer:'https://example.invalid/'}))});assert(!r.mem[AUTH]);});
test('duplicate login-check rejected',async()=>{const h=Object.entries(H).map(([field,value])=>({field,value}));h.push({field:'Login-Check',value:'fixture-two'});const r=await run({mem:{},capture:capture(h)});assert(!r.mem[AUTH]);});
test('five-day fixture verifies without claiming rewards',async()=>{const pre=status('0'),post=status('1');pre.data.userinfo.accumulateTimes=4;post.data.userinfo.accumulateTimes=5;const r=await run({replies:[ok(pre),ok(marked),ok(post)]});assert.equal(r.calls.length,3);assert.equal(JSON.parse(r.mem['cmcc31.attempt.'+DATE]).state,'verified');});
(async()=>{for(const [name,fn]of cases){await fn();console.log('PASS '+name);}console.log(`\n${cases.length}/${cases.length} offline tests passed; all HTTP calls mocked; no live CMCC requests.`);})().catch(e=>{console.error(e);process.exitCode=1;});
