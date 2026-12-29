/* POS13 cloud: login + sync the POS data to Supabase schema pos13 (project 13store-sales).
   Loaded first in <head>. The publishable key is public by design; access is guarded by login + RLS. */
(function(){
  'use strict';
  var URL_='https://ssrjrxyriogzbhlpnoyz.supabase.co';
  var KEY='sb_publishable_UrMeJhAzJ7SoIUDy1_h5WA_74wHUMiw';
  var SCHEMA='pos13', SESSION='pos13-session', EMPTY_BASE='pos13-empty-base';
  var DB='dji13-demo-smartpos-v1', SYS='dji13-demo-smartpos-system-v1', ACC='dji13-demo-smartpos-accounts-v1',
      OPS='dji13-demo-smartpos-branch-operations-v1', ROLE='dji13-demo-smartpos-demo-role';
  var STATE_KEYS={}; STATE_KEYS[SYS]='system'; STATE_KEYS[ACC]='accounts'; STATE_KEYS[OPS]='branchOperations';
  var TABLES={stock:'products',sales:'sales',quotes:'quotes',invoices:'invoices',customers30:'customers',vendors:'vendors',
    orders:'purchase_orders',branchMoves:'branch_moves',stockEvents:'stock_events',stockCounts:'stock_counts',posShifts:'shifts',
    returns:'returns',creditNotes:'credit_notes',reservations:'reservations',services:'services',audit:'audit_log'};
  /* Empty start: no demo products or bills; the flags stop the app from loading its sample sets. */
  var EMPTY_DB={stock:[],sales:[],purchases:[],transfers:[],quotes:[],executiveSamples:true,workspaceDemoCatalogV2:true};

  var proto=Storage.prototype, rawGet=proto.getItem, rawSet=proto.setItem, rawRemove=proto.removeItem;
  const workspaceCache=new Map();
  function synced(k){return k===DB||Object.hasOwn(STATE_KEYS,k)}
  function lsGet(k){return synced(k)?workspaceCache.get(k)??null:rawGet.call(localStorage,k)}
  function lsSet(k,v){if(synced(k))workspaceCache.set(k,String(v));else rawSet.call(localStorage,k,v)}
  function lsDel(k){if(synced(k))workspaceCache.delete(k);else rawRemove.call(localStorage,k)}
  function session(){try{return JSON.parse(lsGet(SESSION)||'null')}catch(e){return null}}
  function setSession(s){if(s)lsSet(SESSION,JSON.stringify(s));else lsDel(SESSION)}

  /* ---------- HTTP ---------- */
  function ApiError(status,body){this.status=status;this.body=body;this.message='HTTP '+status+' '+body}
  async function auth(grant,body){
    var r=await fetch(URL_+'/auth/v1/token?grant_type='+grant,{method:'POST',
      headers:{apikey:KEY,'Content-Type':'application/json'},body:JSON.stringify(body)});
    var j=await r.json().catch(function(){return {}});
    if(!r.ok)throw new ApiError(r.status,j.error_description||j.msg||j.message||'login failed');
    var old=session()||{};
    var s={access_token:j.access_token,refresh_token:j.refresh_token,expires_at:Math.floor(Date.now()/1000)+(j.expires_in||3600),
      user:{id:j.user.id,email:j.user.email},member:old.user&&old.user.id===j.user.id?old.member:null};
    setSession(s);return s;
  }
  async function token(){
    var s=session();if(!s)throw new ApiError(401,'no session');
    if(s.expires_at-90<Date.now()/1000)s=await auth('refresh_token',{refresh_token:s.refresh_token});
    return s.access_token;
  }
  var vendorBucket='pos13-vendor-documents';
  var vendorPDFLimit=150000000;
  function requireVendorPdfAdmin(){
    if(session()?.member?.role!=='admin')throw new Error('Vendor PDF access denied');
  }
  async function vendorPdfUpload(file){
    requireVendorPdfAdmin();
    if(file.type!=='application/pdf'||!file.size||file.size>vendorPDFLimit)
      throw new Error('Unsupported vendor PDF');
    var path=crypto.randomUUID()+'.pdf';
    var storageOrigin=URL_.replace('.supabase.co','.storage.supabase.co');
    var tusEndpoint=storageOrigin+'/storage/v1/upload/resumable';
    var metadata=Object.entries({bucketName:vendorBucket,objectName:path,contentType:'application/pdf'})
      .map(([key,value])=>key+' '+btoa(value)).join(',');
    var create=await fetch(tusEndpoint,{
      method:'POST',headers:{Authorization:'Bearer '+await token(),apikey:KEY,'Tus-Resumable':'1.0.0',
        'Upload-Length':String(file.size),'Upload-Metadata':metadata}
    });
    var locationHeader=create.headers.get('Location');
    if(!create.ok||!locationHeader)throw new ApiError(create.status,'Could not start vendor PDF upload');
    var uploadURL=new URL(locationHeader,tusEndpoint);
    if(uploadURL.origin!==storageOrigin||!uploadURL.pathname.startsWith('/storage/v1/upload/resumable/'))
      throw new Error('Unexpected upload URL');
    var chunkSize=6*1024*1024;
    for(var offset=0;offset<file.size;){
      var end=Math.min(offset+chunkSize,file.size);
      var chunk=await fetch(uploadURL,{
        method:'PATCH',headers:{Authorization:'Bearer '+await token(),apikey:KEY,'Tus-Resumable':'1.0.0',
          'Content-Type':'application/offset+octet-stream','Upload-Offset':String(offset)},
        body:file.slice(offset,end)
      });
      if(!chunk.ok||chunk.headers.get('Upload-Offset')!==String(end))
        throw new ApiError(chunk.status,'Vendor PDF upload interrupted');
      offset=end;
    }
    return path;
  }
  async function vendorPdfDownload(path){
    requireVendorPdfAdmin();
    if(!/^[0-9a-f-]{36}\.pdf$/.test(path))throw new Error('Invalid vendor PDF path');
    var response=await fetch(URL_+'/storage/v1/object/authenticated/'+vendorBucket+'/'+path,{
      headers:{apikey:KEY,Authorization:'Bearer '+await token()}
    });
    if(!response.ok)throw new ApiError(response.status,'Vendor PDF download failed');
    return response.blob();
  }
  window.pos13VendorPDF={
    available:()=>session()?.member?.role==='admin',
    maxBytes:vendorPDFLimit,
    upload:vendorPdfUpload,
    download:vendorPdfDownload
  };

  async function rest(method,path,body,extra,retried){
    var h={apikey:KEY,Authorization:'Bearer '+await token(),'Accept-Profile':SCHEMA,'Content-Profile':SCHEMA};
    if(body!==undefined)h['Content-Type']='application/json';
    for(var k in extra||{})h[k]=extra[k];
    var r=await fetch(URL_+'/rest/v1/'+path,{method:method,headers:h,body:body===undefined?undefined:JSON.stringify(body)});
    if(r.status===401&&!retried){var s=session();if(s){s.expires_at=0;setSession(s)}return rest(method,path,body,extra,true)}
    var text=await r.text();
    if(!r.ok)throw new ApiError(r.status,text);
    return text?JSON.parse(text):null;
  }
  // app_state.key is unique. A reservation survives browser refresh and prevents
  // two sessions from issuing the same number while their invoice syncs lag.
  window.pos13ReserveInvoiceSequence=async function(prefix,minimum){
    if(!/^INV-(13S|DNN)-[0-9]{6}-$/.test(prefix)||!Number.isSafeInteger(minimum)||minimum<1)
      throw new Error('Invalid invoice series');
    const series='invoice-number.'+prefix;
    for(let attempt=0;attempt<12;attempt++){
      const latest=await rest('GET','app_state?select=key&key=like.'+series+'*&order=key.desc&limit=1');
      const last=latest.length?Number(latest[0].key.slice(series.length)):0;
      const sequence=Math.max(minimum,last+1);
      const key=series+String(sequence).padStart(12,'0');
      const inserted=await rest('POST','app_state?on_conflict=key&select=key',
        [{key,value:{issuedAt:new Date().toISOString()}}],
        {Prefer:'resolution=ignore-duplicates,return=representation'});
      if(inserted?.some(row=>row.key===key))return sequence;
    }
    throw new Error('Could not reserve an invoice number');
  };
  const documentRegistryPrefix='document-registry.';
  async function currentDocumentRegistry(){
    const latest=await rest('GET','app_state?select=key,value&key=like.'+documentRegistryPrefix+'*&order=key.desc&limit=1');
    return latest[0]?.value||{revision:0,mapping:[]};
  }
  async function appendDocumentRegistry(mapping,previous){
    const revision=previous+1,key=documentRegistryPrefix+String(revision).padStart(12,'0');
    const rows=await rest('POST','app_state?on_conflict=key&select=key',
      [{key,value:{revision,mapping}}],
      {Prefer:'resolution=ignore-duplicates,return=representation'});
    return rows?.some(row=>row.key===key)?{revision,mapping}:null;
  }
  async function syncDocumentNumbers(source){
    for(let attempt=0;attempt<12;attempt++){
      const current=await currentDocumentRegistry();
      if(!current.revision&&session()?.member?.role!=='admin')return false;
      const {mapping}=posDocumentNumbers.planDocumentNumbers(source,current.mapping);
      const result=current.revision&&mapping.length===current.mapping.length?current:
        await appendDocumentRegistry(mapping,current.revision);
      if(!result)continue;
      if(result.revision){
        const latest=JSON.parse(lsGet(DB)||'{}');
        latest.documentNumberRegistry=result;
        lsSet(DB,JSON.stringify(latest));
        window.pos13AcceptDocumentRegistry?.(result);
      }
      return Boolean(result.revision);
    }
    throw new Error('Could not allocate document numbers. Retrying.');
  }
  async function getAll(table,select,filter=''){
    var out=[],from=0,size=1000;
    for(;;){
      var rows=await rest('GET',table+'?select='+select+'&order=key'+filter,undefined,{Range:from+'-'+(from+size-1),'Range-Unit':'items'});
      out=out.concat(rows);if(rows.length<size)return out;from+=size;
    }
  }
  function friendly(e){
    var b=String(e&&e.body||e&&e.message||e);
    if(b.indexOf('PGRST106')>=0||b.indexOf('Invalid schema')>=0)
      return 'ยังไม่ได้เปิด schema pos13 ใน Supabase (Settings → Data API → Exposed schemas)';
    if(e&&e.status===400&&/invalid/i.test(b))return 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง';
    if(e instanceof TypeError)return 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจอินเทอร์เน็ต';
    return 'เกิดข้อผิดพลาด: '+b.slice(0,160);
  }

  /* ---------- record mapping ---------- */
  function rowsOf(name,list){
    var seen={},out=[];
    list.forEach(function(item,i){
      var o=item&&typeof item==='object'?item:{};
      var k=name==='vendors'&&o.storageKey?o.storageKey:o.id!=null?o.id:o.code!=null?o.code:o.sku!=null?o.sku:o.number!=null?o.number:'#'+i;
      k=String(k);var base=k,n=1;while(seen[k])k=base+'#'+(++n);seen[k]=1;
      out.push({key:k,json:JSON.stringify(item)});
    });
    return out;
  }
  function snapshot(dbText,stateTexts){
    var snap={arrays:{},state:{}},db;
    try{db=JSON.parse(dbText||'null')}catch(e){db=null}
    if(db&&typeof db==='object'){
      var arrays=[];
      Object.keys(db).forEach(function(name){
        if(name==='documentNumberRegistry')return;
        if(Array.isArray(db[name])){
          arrays.push(name);var rows=rowsOf(name,db[name]),m={};
          rows.forEach(function(r){m[r.key]=r.json});
          snap.arrays[name]=m;snap.state['order.'+name]=JSON.stringify(rows.map(function(r){return r.key}));
        }else snap.state['db.'+name]=JSON.stringify(db[name]===undefined?null:db[name]);
      });
      snap.state['db.__arrays']=JSON.stringify(arrays.sort());
    }
    for(var k in stateTexts)if(stateTexts[k]!=null)snap.state[k]=stateTexts[k];
    return snap;
  }
  function currentSnapshot(){
    var st={};for(var k in STATE_KEYS){var v=lsGet(k);if(v!=null){try{st[STATE_KEYS[k]]=JSON.stringify(JSON.parse(v))}catch(e){}}}
    return snapshot(lsGet(DB),st);
  }
  function tableFor(name){return TABLES[name]||'other_records'}

  /* ---------- pull (server → this browser) ---------- */
  async function pull(){
    var state=await getAll('app_state','key,value','&key=not.like.'+documentRegistryPrefix+'*'),S={};
    state.forEach(function(r){S[r.key]=r.value});
    if(!S['db.__arrays']){
      /* Server is empty: start clean, keep templates/settings that live in code. */
      [DB,SYS,ACC,OPS].forEach(lsDel);
      lsSet(DB,JSON.stringify(EMPTY_DB));sessionStorage.setItem(EMPTY_BASE,'1');
      return;
    }
    sessionStorage.removeItem(EMPTY_BASE);
    var db={},byTable={};
    S['db.__arrays'].forEach(function(name){(byTable[tableFor(name)]=byTable[tableFor(name)]||[]).push(name)});
    for(var table in byTable){
      var rows=await getAll(table,table==='other_records'?'collection,key,data':'key,data');
      byTable[table].forEach(function(name){
        var map={};rows.forEach(function(r){if(table!=='other_records'||r.collection===name)map[r.key]=r.data});
        var order=S['order.'+name]||[],list=[];
        order.forEach(function(k){if(k in map){list.push(map[k]);delete map[k]}});
        for(var k in map)list.push(map[k]);
        db[name]=list;
      });
    }
    for(var key in S)if(key.indexOf('db.')===0&&key!=='db.__arrays')db[key.slice(3)]=S[key];
    const registry=await currentDocumentRegistry();
    if(registry.revision)db.documentNumberRegistry=registry;
    lsSet(DB,JSON.stringify(db));
    for(var lk in STATE_KEYS){var v=S[STATE_KEYS[lk]];if(v!=null)lsSet(lk,JSON.stringify(v));else lsDel(lk)}
  }
  async function loadMember(){
    var s=session(),rows=await rest('GET','members?select=role,display_name,active&user_id=eq.'+s.user.id);
    var m=rows[0];if(!m||!m.active)throw new ApiError(403,'NOT_MEMBER');
    s=session();s.member={role:m.role,name:m.display_name||loginName(s.user.email)};setSession(s);return s;
  }

  /* ---------- push (this browser → server) ---------- */
  var base=null,timer=null,busy=false,dirty=false,lastError='';
  function chunks(rows,limit){
    var out=[],cur=[],size=0;
    rows.forEach(function(r){var n=JSON.stringify(r).length;if(cur.length&&(size+n>limit||cur.length>=500)){out.push(cur);cur=[];size=0}cur.push(r);size+=n});
    if(cur.length)out.push(cur);return out;
  }
  function inList(keys){return 'in.('+keys.map(function(k){return '"'+k.replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"'}).join(',')+')'}
  let numberingReady=false,activeFlush=null;
  function flush(){
    clearTimeout(timer);timer=null;
    if(activeFlush)return activeFlush;
    activeFlush=flushChanges().finally(()=>{activeFlush=null});
    return activeFlush;
  }
  window.pos13EnsureDocumentNumbers=async function(){
    if(!base||!session()?.member)return false;
    clearTimeout(timer);
    await flush();
    if(dirty){clearTimeout(timer);await flush()}
    return numberingReady&&!lastError;
  };
  async function flushChanges(){
    busy=true;dirty=false;
    try{
      var now=currentSnapshot(),upserts={},deletes={},state=[];
      const source=JSON.parse(lsGet(DB)||'{}');
      Array.from(new Set(Object.keys(now.arrays).concat(Object.keys(base.arrays)))).forEach(function(name){
        var a=now.arrays[name]||{},b=base.arrays[name]||{},t=tableFor(name);
        for(var k in a)if(a[k]!==b[k]){var row={key:k,data:JSON.parse(a[k])};if(t==='other_records')row.collection=name;(upserts[t]=upserts[t]||[]).push(row)}
        for(var d in b)if(!(d in a))((deletes[t]=deletes[t]||{})[name]=deletes[t][name]||[]).push(d);
      });
      for(var sk in now.state)if(now.state[sk]!==base.state[sk])state.push({key:sk,value:JSON.parse(now.state[sk])});
      for(var t in upserts){
        var conflict=t==='other_records'?'collection,key':'key';
        for(var part of chunks(upserts[t],900000))
          await rest('POST',t+'?on_conflict='+conflict,part,{Prefer:'resolution=merge-duplicates,return=minimal'});
      }
      for(var dt in deletes)for(var name in deletes[dt]){
        var keys=deletes[dt][name];
        for(var i=0;i<keys.length;i+=50)
          await rest('DELETE',dt+'?key='+encodeURIComponent(inList(keys.slice(i,i+50)))+(dt==='other_records'?'&collection=eq.'+encodeURIComponent(name):''),undefined,{Prefer:'return=minimal'});
      }
      if(state.length)for(var sp of chunks(state,900000))
        await rest('POST','app_state?on_conflict=key',sp,{Prefer:'resolution=merge-duplicates,return=minimal'});
      base=now;sessionStorage.removeItem(EMPTY_BASE);
      const registry=source.documentNumberRegistry;
      const needsNumbers=!registry?.revision||
        posDocumentNumbers.planDocumentNumbers(source,registry.mapping).mapping.length>registry.mapping.length;
      numberingReady=needsNumbers?await syncDocumentNumbers(source):true;
      lastError='';
    }catch(e){
      numberingReady=false;lastError=friendly(e);console.error('[pos13] sync failed',e);
      clearTimeout(timer);timer=setTimeout(flush,15000);
    }finally{
      busy=false;if(dirty)schedule();
    }
  }
  function schedule(){if(busy){dirty=true;return}clearTimeout(timer);timer=setTimeout(flush,700)}
  function pending(){return busy||dirty||timer!==null||lastError!==''}

  /* ---------- UI ---------- */
  var css='#pos13Gate{position:fixed;inset:0;z-index:2147483000;background:#f3f5f8;display:flex;align-items:center;justify-content:center;font:15px system-ui,sans-serif}'+
    '#pos13Gate form{background:#fff;border:1px solid #e1e6ee;border-radius:14px;padding:28px;width:min(360px,92vw);display:grid;gap:12px;box-shadow:0 10px 30px #0001}'+
    '#pos13Gate h2{margin:0;font-size:22px;color:#142238}#pos13Gate p{margin:0;color:#5b6b82;font-size:14px}'+
    '#pos13Gate input{padding:11px;border:1px solid #cfd8e3;border-radius:8px;font:inherit}'+
    '#pos13Gate button{padding:11px;border:0;border-radius:8px;background:#2563eb;color:#fff;font:inherit;font-weight:600;cursor:pointer}'+
    '#pos13Gate .err{color:#b42318;min-height:1.2em}'+
    '#demoRole{display:none!important}';
  function addCss(){var st=document.createElement('style');st.textContent=css;(document.head||document.documentElement).appendChild(st)}
  function gate(html){
    var g=document.getElementById('pos13Gate');
    if(!g){g=document.createElement('div');g.id='pos13Gate';document.body.appendChild(g)}
    g.innerHTML=html;return g;
  }
  function esc(s){return String(s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
  function showLogin(msg){
    var g=gate('<form autocomplete="on"><h2>13 Store POS</h2><p>เข้าสู่ระบบเพื่อใช้งานหน้าขาย</p>'+
      '<input name="email" type="text" autocomplete="username" autocapitalize="none" placeholder="ชื่อผู้ใช้ หรืออีเมล" required>'+
      '<input name="password" type="password" autocomplete="current-password" placeholder="รหัสผ่าน" required>'+
      '<button type="submit">เข้าสู่ระบบ</button><div class="err">'+esc(msg||'')+'</div></form>');
    var f=g.querySelector('form');
    f.onsubmit=async function(ev){
      ev.preventDefault();var btn=f.querySelector('button'),err=f.querySelector('.err');
      btn.disabled=true;btn.textContent='กำลังเข้าสู่ระบบ…';err.textContent='';
      try{await auth('password',{email:toEmail(f.email.value),password:f.password.value});await openApp()}
      catch(e){showLogin(e.body==='NOT_MEMBER'?'บัญชีนี้ยังไม่มีสิทธิ์ใช้ POS':friendly(e))}
    };
  }
  /* Password reset: Supabase recovery links land here with #access_token=…&type=recovery. */
  function showReset(tok,msg){
    var g=gate('<form><h2>ตั้งรหัสผ่านใหม่</h2><p>ใส่รหัสผ่านใหม่อย่างน้อย 8 ตัว</p>'+
      '<input name="p1" type="password" autocomplete="new-password" placeholder="รหัสผ่านใหม่" minlength="8" required>'+
      '<input name="p2" type="password" autocomplete="new-password" placeholder="พิมพ์รหัสผ่านอีกครั้ง" minlength="8" required>'+
      '<button type="submit">บันทึกรหัสผ่าน</button><div class="err">'+esc(msg||'')+'</div></form>');
    var f=g.querySelector('form');
    f.onsubmit=async function(ev){
      ev.preventDefault();
      if(f.p1.value!==f.p2.value){f.querySelector('.err').textContent='รหัสผ่านสองช่องไม่ตรงกัน';return}
      f.querySelector('button').disabled=true;
      try{
        var r=await fetch(URL_+'/auth/v1/user',{method:'PUT',
          headers:{apikey:KEY,Authorization:'Bearer '+tok,'Content-Type':'application/json'},body:JSON.stringify({password:f.p1.value})});
        var j=await r.json().catch(function(){return {}});
        if(!r.ok)throw new ApiError(r.status,j.msg||j.error_description||j.message||'');
        showLogin('ตั้งรหัสผ่านแล้ว เข้าสู่ระบบด้วยรหัสใหม่ได้เลย');
      }catch(e){showReset(tok,e.status===401||e.status===403?'ลิงก์หมดอายุแล้ว ขอลิงก์ใหม่จากผู้ดูแล':friendly(e))}
    };
  }
  async function openApp({silent=false}={}){
    if(!silent)gate('<form><h2>13 Store POS</h2><p>กำลังโหลดข้อมูลล่าสุด…</p></form>');
    try{await loadMember()}catch(e){if(e.body==='NOT_MEMBER'){setSession(null);throw e}throw e}
    await pull();
    startLiveWorkspace(session());
    document.getElementById('pos13Gate')?.remove();
    workspaceHide.remove();
  }
  var signingOut=false;
  function signOut(){
    var message=typeof t17==='function'?
      t17('ยืนยันออกจากระบบหรือไม่?','Are you sure you want to log out?'):
      'ยืนยันออกจากระบบหรือไม่?';
    if(pending()||lastError){
      message+='\n'+(typeof t17==='function'?
        t17('ข้อมูลที่ยังไม่ได้บันทึกขึ้นเซิร์ฟเวอร์อาจสูญหาย','Unsaved changes may be lost.'):
        'ข้อมูลที่ยังไม่ได้บันทึกขึ้นเซิร์ฟเวอร์อาจสูญหาย');
    }
    if(!confirm(message))return;
    signingOut=true;
    setSession(null);
    [DB,SYS,ACC,OPS].forEach(lsDel);
    sessionStorage.removeItem(ROLE);
    sessionStorage.removeItem('dji13-workspace-view');
    location.reload();
  }
  /* Users: the app's own "จัดการผู้ใช้" page, backed by pos13.members (the database checks the admin right again).
     Sign-in, role and on/off live on the server; page rights, branch and signature stay in the app's account list. */
  var LOCAL='@pos13.local',DEMO_IDS=['demo-admin','demo-branch-staff'],staffRights=[],staffBranch='All',savingUser=false;
  function loginName(email){email=String(email||'').toLowerCase();return email.slice(-LOCAL.length)===LOCAL?email.slice(0,-LOCAL.length):email}
  function toEmail(u){u=String(u||'').trim().toLowerCase();return u.indexOf('@')<0?u+LOCAL:u}
  var MEMBER_ERR={ALREADY_MEMBER:'ชื่อผู้ใช้นี้มีอยู่แล้ว',BAD_EMAIL:'ชื่อผู้ใช้ไม่ถูกต้อง',
    SHORT_PASSWORD:'รหัสผ่านต้องยาวอย่างน้อย 8 ตัว',NOT_ADMIN:'ต้องเป็นแอดมินจึงจัดการผู้ใช้ได้',BAD_ROLE:'สิทธิ์ไม่ถูกต้อง'};
  function memberErr(e){var b=String(e&&e.body||'');for(var k in MEMBER_ERR)if(b.indexOf(k)>=0)return MEMBER_ERR[k];return friendly(e)}
  function mergeMembers(rows,all){
    var before=JSON.stringify(accounts);
    var list=rows.map(function(r){
      var a=accounts.find(function(x){return x.id===r.user_id})||
        {id:r.user_id,rights:r.role==='admin'?[]:staffRights.slice(),branch:r.role==='admin'?'All':staffBranch};
      a.name=r.display_name||loginName(r.email);a.user=loginName(r.email);a.role=r.role;a.enabled=!!r.active&&!a.archived;
      delete a.salt;delete a.hash;return a;
    });
    var others=all?[]:accounts.filter(function(a){
      return DEMO_IDS.indexOf(a.id)<0&&!rows.some(function(r){return r.user_id===a.id})});
    accounts=list.concat(others);
    if(JSON.stringify(accounts)!==before)saveAccounts();
  }
  function hookUsers(){
    var editor=userEditor;
    userEditor=function(i){
      editor.apply(this,arguments);if(i===undefined)i=-1;
      var u=document.getElementById('uLogin');if(!u)return;
      if(u.previousSibling&&u.previousSibling.nodeType===3)u.previousSibling.textContent='ชื่อผู้ใช้ (ใช้เข้าสู่ระบบ)';
      if(i>=0){u.readOnly=true;u.title='เปลี่ยนชื่อผู้ใช้ไม่ได้'}else u.placeholder='เช่น somchai (a-z 0-9 . _ -)';
      if(typeof translate16==='function')translate16(modal);
      if(accounts[i]&&accounts[i].id===activeId)['uRole','uStatus'].forEach(function(id){var el=document.getElementById(id);if(el)el.disabled=true});
    };
    commitUser=async function(e){
      e.preventDefault();if(!allowed('admin')||savingUser)return;
      var v=function(id){var el=document.getElementById(id);return el?el.value:''};
      var old=accounts[editUserIndex],name=v('uName').trim(),user=v('uLogin').trim().toLowerCase(),pw=v('uPassword'),
        role=v('uRole'),enabled=v('uStatus')==='Active',branch=v('userBranch')||'All',
        rights=Array.from(modal.querySelectorAll('[data-right]:checked'),function(x){return x.dataset.right});
      if(old&&old.archived)return toast('กู้คืนบัญชีก่อนแก้ไข');
      if(!name)return toast('ใส่ชื่อพนักงาน');
      if(!old&&!/^[a-z0-9_.-]{3,40}$/.test(user))return toast('ชื่อผู้ใช้ใช้ได้เฉพาะ a-z 0-9 . _ - ยาว 3–40 ตัว');
      if((!old||pw)&&pw.length<8)return toast('รหัสผ่านต้องยาวอย่างน้อย 8 ตัว');
      if(old&&old.id===activeId&&(!enabled||role!=='admin'))return toast('ปิดหรือลดสิทธิ์บัญชีที่กำลังใช้งานไม่ได้');
      savingUser=true;var btn=modal.querySelector('form button.primary');if(btn)btn.disabled=true;
      try{
        var id,note='บันทึกผู้ใช้แล้ว';
        if(old){
          id=old.id;
          await rest('PATCH','members?user_id=eq.'+encodeURIComponent(id),{display_name:name,role:role,active:enabled});
          if(pw)await rest('POST','rpc/admin_set_password',{p_user_id:id,p_password:pw});
        }else{
          var r=await rest('POST','rpc/admin_add_member',{p_email:user+LOCAL,p_name:name,p_role:role,p_password:pw});
          id=r.user_id;note=r.new_account?'สร้างผู้ใช้แล้ว เข้าสู่ระบบด้วยชื่อผู้ใช้ '+user:'เพิ่มสิทธิ์แล้ว บัญชีนี้มีอยู่ก่อน ใช้รหัสผ่านเดิม';
        }
        var a=accounts.find(function(x){return x.id===id});if(!a){a={id:id};accounts.push(a)}
        a.name=name;a.user=old?old.user:user;a.role=role;a.enabled=enabled;a.rights=rights;a.branch=branch;
        if(typeof signatureDraft28!=='undefined')a.signature28=signatureDraft28;
        delete a.salt;delete a.hash;
        saveAccounts();closeModal();render();toast(note);
      }catch(err){toast(memberErr(err));if(btn)btn.disabled=false}
      finally{savingUser=false}
    };
  }
  async function loadUsers(){
    try{
      mergeMembers(await rest('GET','members?select=user_id,email,display_name,role,active&order=created_at'),true);
      if(page==='admin')render();
    }catch(e){console.error('[pos13] users',e)}
  }
  function onReady(fn){if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',fn);else fn()}

  function startLiveWorkspace(s){
    // These old cache keys are obsolete after a successful server pull.
    for(const key of [DB,SYS,ACC,OPS])rawRemove.call(localStorage,key);
    sessionStorage.removeItem('pos13-ready');
    window.pos13SignOut=signOut;
    window.pos13DisableUser=async function(id){
      var account=accounts.find(function(entry){return entry.id===id});
      if(!mayArchiveUser(account))throw new Error('ไม่มีสิทธิ์ลบบัญชีนี้');
      var rows=await rest('PATCH','members?user_id=eq.'+encodeURIComponent(id),{active:false},
        {Prefer:'return=representation'});
      if(!rows||!rows.some(function(row){return row.user_id===id&&row.active===false}))
        throw new Error('เซิร์ฟเวอร์ไม่ได้ยืนยันการปิดบัญชี');
    };
    sessionStorage.setItem(ROLE,s.member.role==='admin'?'demo-admin':'demo-branch-staff');
    base=sessionStorage.getItem(EMPTY_BASE)?snapshot(null,{}):currentSnapshot();
    const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('pos13-workspace-'+s.user.id):null;
    if(channel)channel.onmessage=({data})=>{
      if(!synced(data?.key))return;
      if(data.value===null)lsDel(data.key);else lsSet(data.key,data.value);
      window.dispatchEvent(new StorageEvent('storage',{key:data.key,newValue:data.value,storageArea:localStorage}));
    };
    proto.getItem=function(key){return this===localStorage&&synced(key)?lsGet(key):rawGet.call(this,key)};
    proto.setItem=function(key,value){
      if(this!==localStorage||!synced(key))return rawSet.call(this,key,value);
      lsSet(key,value);
      channel?.postMessage({key,value:String(value)});
      schedule();
    };
    proto.removeItem=function(key){
      if(this!==localStorage||!synced(key))return rawRemove.call(this,key);
      lsDel(key);
      channel?.postMessage({key,value:null});
      schedule();
    };
    window.pos13StartWorkspace();
    if(typeof demoBranchStaff!=='undefined'){staffRights=demoBranchStaff.rights.slice();staffBranch=demoBranchStaff.branch||'All'}
    mergeMembers([{user_id:s.user.id,email:s.user.email,display_name:s.member.name,role:s.member.role,active:true}],false);
    activeId=s.user.id;posOwner=activeId;
    hookUsers();
    if(typeof restoreWorkspaceOnRefresh==='function')restoreWorkspaceOnRefresh();
    window.pos13WorkspaceLoading=false;
    render();
    if(s.member.role==='admin')loadUsers();
    schedule();
    addEventListener('beforeunload',function(ev){if(!signingOut&&pending()){ev.preventDefault();ev.returnValue=''}});
  }

  /* ---------- start ---------- */
  window.pos13WorkspaceLoading=true;
  addCss();
  const workspaceHide=document.createElement('style');
  workspaceHide.textContent='body>*:not(#pos13Gate){visibility:hidden!important}';
  document.head.appendChild(workspaceHide);
  const hp=new URLSearchParams(location.hash.slice(1));
  const recovery=hp.get('type')==='recovery'&&hp.get('access_token'),linkError=hp.get('error_description');
  if(recovery||linkError)history.replaceState(null,'',location.pathname+location.search);
  onReady(function(){
    if(recovery)showReset(recovery,'');
    else if(linkError)showLogin('ลิงก์ตั้งรหัสผ่านใช้ไม่ได้หรือหมดอายุ ขอลิงก์ใหม่จากผู้ดูแล');
    else if(session())openApp({silent:true}).catch(e=>showLogin(
      e.body==='NOT_MEMBER'||e.status===401||e.status===400?'':friendly(e)));
    else showLogin('');
  });
})();
