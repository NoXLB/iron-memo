'use strict';


const assert = require('node:assert/strict');
const { DEFAULT_LIMITS } = require('../scf/lib/config');
const { createMemoryCos } = require('../scf/lib/cos');
const { createApp } = require('../scf/lib/app');

const { createMemoryIpLimiter } = require('../scf/lib/http');
const { inspectBackupJson, inspectV1BackupJson } = require('../scf/lib/validation');

const ORIGIN = 'https://noxlb.github.io';

function makeHarness() {
  let currentNow = Date.parse('2026-12-21T10:00:00+08:00');
  const sentMails = [];
  const cos = createMemoryCos({ now: () => currentNow });
  const config = {
    cosBucket: 'iron-test-1250000000',
    cosRegion: 'ap-shanghai',
    allowedOrigins: [ORIGIN],
    invitedUsers: new Map([
      ['alice@qq.com', 'u_backup_test'],
      ['bob@qq.com', 'u_bob'],
    ]),
    authSecret: '0123456789abcdef0123456789abcdef0123456789abcdef',
    cookieName: 'im_session',
    cookieSecure: true,
    cookiePartitioned: true,
    limits: { ...DEFAULT_LIMITS },
  };
  const mailer = {
    async sendMail({ to, text }) {
      const m = /(\d{6})/.exec(text);
      sentMails.push({ to, code: m ? m[1] : null });
      return { elapsedMs: 1 };
    },
  };
  const ipLimiter = createMemoryIpLimiter();
  const app = createApp({ config, cos, mailer, now: () => currentNow, ipLimiter });

  async function call(method, path, { body, cookie = '', csrf = '' } = {}) {
    const headers = { 'x-scf-remote-addr': '1.2.3.4', origin: ORIGIN };
    if (cookie) headers.cookie = cookie;
    if (csrf) headers['x-csrf-token'] = csrf;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await app.handleRequest({
      httpMethod: method,
      path,
      headers,
      body: body !== undefined ? JSON.stringify(body) : '',
      isBase64Encoded: false,
    });
    let json = null;
    try {
      json = JSON.parse(res.body);
    } catch {
      json = null;
    }
    const setCookie = res.headers['Set-Cookie'] || '';
    return {
      status: res.statusCode,
      headers: res.headers,
      body: res.body,
      json,
      cookiePair: setCookie ? setCookie.split(';')[0] : '',
    };
  }

  async function loginAs(email) {
    await call('POST', '/v1/auth/request-code', { body: { email } });
    const mail = sentMails[sentMails.length - 1];
    const ver = await call('POST', '/v1/auth/verify-code', { body: { email, code: mail.code } });
    assert.equal(ver.status, 200);
    return { cookie: ver.cookiePair, csrf: ver.json.csrfToken };
  }

  return {
    cos,
    call,
    loginAs,
    advance(ms) {
      currentNow += ms;
    },
  };
}


function samples() {
  const weight = {calcType:'machine',unit:'kg',totalWeight:60};
  const exercise = {id:'bench',name:'验收卧推',bodyPart:'胸',defaultCalcType:'machine',defaultUnit:'kg',createdAt:'2026-12-01',
    logs:[{id:'day',date:'2026-12-13',...weight,entries:[{id:'set',...weight,feeling:'good',reps:8}]}]};
  const one = {version:1,settings:{maintainAlertThreshold:4,inactivityThresholdDays:30},bodyParts:['胸'],exercises:[exercise]};
  const two = {...one,version:2,bodyRecords:[{date:'2026-12-13',weightKg:73.2,waistCm:84.7}]};
  const goal = {id:'goal',trainingType:'weighted',status:'active',setCount:3,minValue:8,maxValue:12,
    startDate:'2026-12-01',pausedPeriods:[{start:'2026-12-16',end:'2026-12-18'}],weight:60,calcType:'machine',unit:'kg'};
  const three = {...two,version:3,settings:{...one.settings,restTimerEnabled:true},exercises:[{...exercise,goals:[goal]}]};
  for(const trainingType of ['assisted','bodyweight','timed']){
    const fields = {trainingType,...(trainingType==='assisted'?{...weight,totalWeight:25}:{})};
    const entry = {id:'set_'+trainingType,...fields,feeling:'good',...(trainingType==='timed'?{durationSec:65}:{reps:8})};
    three.exercises.push({...exercise,id:trainingType,name:'验收'+trainingType,trainingType,
      logs:[{id:'day_'+trainingType,date:'2026-12-14',...fields,entries:[entry]}]});
  }
  return [one,two,three];
}

async function check(request, data, approve, inspect) {
  const session = await request('/v1/auth/session');
  if(session.userId!=='u_backup_test'||!session.csrfToken) throw Error('仅允许专用 u_backup_test 账号');
  const meta = () => request('/v1/backups/latest-meta');
  if((await meta()).latest!==null) throw Error('账号已有快照，停止写入');
  if(!approve()) throw Error('已取消');
  let baseVersion=null;
  const receipts=[];
  for(const sample of data){
    const raw=JSON.stringify(sample);
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw));
    const contentSha256=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
    const kind=sample.version===3?'manual':'auto';
    const {receipt}=await request('/v1/backups',{commitId:crypto.randomUUID(),contentSha256,baseVersion,kind,data:raw},session.csrfToken);
    if(receipt.formatVersion!==sample.version||receipt.contentSha256!==contentSha256||receipt.kind!==kind||
       !/^\d{4}-\d\d-\d\d\/\d\d$/.test(receipt.version)) throw Error('回执不匹配 v'+sample.version);
    baseVersion=receipt.version;
    receipts.push({version:baseVersion,raw,kind});
  }
  if((await meta()).latest?.version!==baseVersion) throw Error('最新快照不匹配');
  const report=[];
  for(const {version,raw,kind} of receipts){
    const text=await request('/v1/backups/'+version,null,null,true);
    if(text!==raw) throw Error('恢复内容有差异 '+version);
    inspect?.(text);
    report.push({format:JSON.parse(text).version,version,kind,identical:true});
  }
  console.table(report);
  return report;
}

async function browser(){
  if(location.origin!=='https://noxlb.github.io') throw Error('请在 Iron Memo 正式站点运行');
  const url=new URL(prompt('输入部署配置中的 VITE_BACKUP_API_URL'));
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash) throw Error('仅允许 HTTPS 服务地址');
  const base=url.href.replace(/\/$/,'');
  async function request(path,body,csrf,raw){
    const res=await fetch(base+path,{credentials:'include',redirect:'error',cache:'no-store',
      ...(body?{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(body)}:{})});
    if(!res.ok) throw Error(path+' HTTP '+res.status);
    return raw?res.text():res.json();
  }
  return check(request,samples(),()=>confirm('确认在 '+base+' 的空账号 u_backup_test 写入 3 份合成备份并恢复 3 次？'));
}

async function local(){
  const h=makeHarness();
  const auth=await h.loginAs('alice@qq.com');
  async function request(path,body,csrf,raw){
    const res=await h.call(body?'POST':'GET',path,{cookie:auth.cookie,csrf,body:body||undefined});
    assert.ok(res.status>=200&&res.status<300,path+' '+res.status+' '+res.body.slice(0,120));
    return raw?res.body:res.json;
  }
  const bundled=require('esbuild').buildSync({entryPoints:['src/utils/storage.ts'],bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text;
  const mod={exports:{}};
  new Function('module','require',bundled)(mod,require);
  await check(request,samples(),()=>true,text=>{const result=mod.exports.parseBackupText(text,{today:'2026-12-30'});assert.ok(result.ok, JSON.stringify(result.errors||result))});
  await assert.rejects(check(request,samples(),()=>true),/已有快照/);
  console.log('本地前端解析和非空账号保护通过');
  const fs=require('node:fs');
  fs.mkdirSync('.artifacts',{recursive:true});
  fs.writeFileSync('.artifacts/cloud-check.js','(async()=>{\n'+[samples,check,browser].join('\n')+'\nreturn browser();\n})()');
}
local().catch(error=>{console.error(error);process.exitCode=1});
