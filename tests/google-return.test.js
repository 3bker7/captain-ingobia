'use strict';
const test=require('node:test'); const assert=require('node:assert/strict'); const fs=require('node:fs'); const path=require('node:path'); const vm=require('node:vm');
const app=fs.readFileSync(path.join(__dirname,'..','public/app.js'),'utf8');
function storage(initial={}){const m=new Map(Object.entries(initial));return{map:m,getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)}}
async function run({search='',local={},session={},redirectToken='firebase-token',authResult,authStatus=200}={}){
 const appEl={innerHTML:'',classList:{add(){},remove(){}},style:{},dataset:{},focus(){}};
 const toastEl={textContent:'',classList:{add(){},remove(){}}};
 const localStorage=storage(local),sessionStorage=storage(session); const calls=[];
 const document={getElementById:id=>id==='app'?appEl:id==='toast'?toastEl:null,querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){},documentElement:{dataset:{theme:'light'},style:{}},activeElement:null,body:{},hidden:false};
 const location={pathname:'/',search,hostname:'ingobia.pages.dev',protocol:'https:',href:`https://ingobia.pages.dev/${search}`,reload(){}};
 const window={location,matchMedia:()=>({matches:false,addEventListener(){}}),addEventListener(){},scrollTo(){},CAPTAIN_INGOBIA_API_BASE:'https://api.example',ingobiaGoogleRedirectToken:async()=>redirectToken};
 const history={pushState(){},replaceState(_s,_t,url){const u=new URL(url,'https://ingobia.pages.dev');location.pathname=u.pathname;location.search=u.search;location.href=u.href;}};
 const fetch=async(url,options={})=>{calls.push({url,options});let data={};let status=200;
  if(url.endsWith('/api/config'))data={feeTiers:[]};
  else if(url.endsWith('/api/auth/google')){status=authStatus;data=authResult||{token:'session-token',user:{id:'u1',name:'احمد',role:'customer',baseRole:'customer',activeRole:'customer',multiRoleEnabled:true,grantedRoles:['customer','captain','admin','support','developer'],needsPhone:false,needsGender:false,phone:'0100',gender:'male',verificationStatus:'not_required',trust:{level:'جديد',badges:[]}},points:null};}
  else if(url.endsWith('/api/me'))data={user:authResult?.user,points:null,notifications:[],unreadNotifications:0};
  else if(url.includes('/api/orders/mine'))data={orders:[]};
  else if(url.includes('/api/me/passengers'))data={passengers:[]};
  else if(url.includes('/api/me/addresses'))data={addresses:[]};
  else if(url.includes('/api/me/recent-places'))data={places:[]};
  else if(url.includes('/api/me/complaints'))data={complaints:[]};
  else if(url.includes('/api/rankings'))data={captains:[]};
  return{ok:status<300,status,headers:{get:h=>h.toLowerCase()==='content-type'?'application/json':null},json:async()=>data};}
 const context={console,document,window,location,navigator:{onLine:true,userAgent:'Android Mobile',maxTouchPoints:5},localStorage,sessionStorage,history,fetch,URL,URLSearchParams,FormData:class{},CSS:{escape:s=>String(s)},crypto:require('node:crypto').webcrypto,AbortController,setTimeout,clearTimeout,setInterval:()=>1,clearInterval(){},confirm:()=>false};
 context.globalThis=context; vm.runInNewContext(app,context,{filename:'app.js'});
 await new Promise(r=>setTimeout(r,80));
 return{appEl,toastEl,localStorage,sessionStorage,calls,location};
}
test('Google redirect return recovers from URL marker when sessionStorage was lost and lands in account',async()=>{
 const startedAt=Date.now();
 const r=await run({search:`?googleAuth=${startedAt}-abc&googleRole=customer`});
 assert.ok(r.calls.some(c=>c.url.endsWith('/api/auth/google')),'exchange must run even if pending storage was lost');
 assert.equal(r.localStorage.map.get('ingobia_token'),'session-token');
 assert.match(r.appEl.innerHTML,/حسابي|وضع الحساب/);
 assert.match(r.appEl.innerHTML,/احمد/);
 assert.doesNotMatch(r.location.search,/googleAuth/);
});
test('Google redirect failure stays on auth with persistent Arabic retry, not guest home',async()=>{
 const startedAt=Date.now();
 const r=await run({search:`?googleAuth=${startedAt}-abc&googleRole=captain`,redirectToken:null});
 assert.match(r.appEl.innerHTML,/أهلًا بيك في انجوبيا/);
 assert.match(r.appEl.innerHTML,/محاولة الدخول لم تكتمل/);
 assert.match(r.appEl.innerHTML,/المتابعة باستخدام Google/);
 assert.equal(r.localStorage.map.get('ingobia_token'),undefined);
});
test('malformed auth success is not treated as signed-in guest home',async()=>{
 const startedAt=Date.now();
 const r=await run({search:`?googleAuth=${startedAt}-abc&googleRole=customer`,authResult:{}});
 assert.match(r.appEl.innerHTML,/أهلًا بيك في انجوبيا/);
 assert.match(r.appEl.innerHTML,/تعذر إكمال الدخول/);
 assert.equal(r.localStorage.map.get('ingobia_token'),undefined);
});
test('pending attempt is mirrored to localStorage for tab/context changes',()=>{
 assert.match(app,/writeGooglePending[\s\S]*localStorage[\s\S]*sessionStorage/);
 assert.match(app,/readGooglePending[\s\S]*localStorage[\s\S]*sessionStorage/);
});
