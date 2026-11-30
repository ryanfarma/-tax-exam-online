"use strict";

(() => {
 const byId = id => document.getElementById(id);
 const config = window.TAX_EXAM_CONFIG || {};
 const status = text => { byId("sync-status").textContent = text; };
 const loginMessage = text => { byId("login-message").textContent = text; };
 const submit = byId("login-submit");
 const form = byId("login-form");
 let client, owner, revision, currentWrite;
 let draft, running, retry, conflict=false;
 let applyRecords, canPull, canLogout;

 function readDraft() {
  try { return JSON.parse(localStorage.getItem("tax-exam-online:"+owner.id) || "null"); }
  catch { return null; }
 }
 function keepDraft() {
  try {
   if (draft) localStorage.setItem("tax-exam-online:"+owner.id, JSON.stringify(draft));
   else localStorage.removeItem("tax-exam-online:"+owner.id);
   return true;
  } catch { return false; }
 }
 async function readCloud() {
  const {data,error} = await client.from("tax_exam_progress").select("records,revision,write_id").eq("owner_id",owner.id).single();
  if (error) throw error;
  return data;
 }
 function setConflict() {
  conflict=true;
  byId("adopt-cloud").hidden=false;
  status("다른 기기에서 기록이 바뀌었어요. 이 기기의 기록을 내보낸 뒤 서버 기록을 불러올 수 있습니다.");
 }
 function setCloud(data) {
  revision=data.revision;
  currentWrite=data.write_id;
  applyRecords(data.records);
 }
 async function flush() {
  if (conflict) return false;
  if (running) return running;
  running=(async()=>{
   try {
    while (draft) {
     const pending=draft;
     status("저장 중…");
     const {data,error} = await client.from("tax_exam_progress")
      .update({records:pending.records,revision:pending.revision+1,write_id:pending.id})
      .eq("owner_id",owner.id).eq("revision",pending.revision).select("revision,write_id").maybeSingle();
     if (error) throw error;
     const stored = data || await readCloud();
     if (stored.write_id!==pending.id) { setConflict(); return false; }
     revision=stored.revision;
     currentWrite=stored.write_id;
     if (draft.id===pending.id) draft=null;
     else draft={...draft,revision,baseWrite:currentWrite};
     keepDraft();
    }
    status("동기화 완료");
    return true;
   } catch {
    status("동기화 실패 · 연결이 돌아오면 다시 시도합니다.");
    clearTimeout(retry);
    retry=setTimeout(()=>void flush(),15000);
    return false;
   }
  })();
  try { return await running; }
  finally { running=null; }
 }
 async function refresh() {
  if (draft || running || conflict || !canPull?.()) return;
  try {
   const data=await readCloud();
   if (!draft && !running && !conflict && canPull() && data.revision>revision) setCloud(data);
  } catch { if (!draft) status("서버 기록 확인 실패 · 다시 시도할 수 있습니다."); }
 }
 function stage(records) {
  draft={records:structuredClone(records),revision,baseWrite:currentWrite,id:crypto.randomUUID()};
  if (!keepDraft()) status("브라우저에 임시 저장할 수 없습니다. 창을 닫기 전에 동기화를 확인하세요.");
  void flush();
 }
 function loadApp() {
  return new Promise((resolve,reject)=>{
   const script=document.createElement("script");
   script.src="app.js?v=exam-recommendation";
   script.onload=resolve;
   script.onerror=reject;
   document.head.append(script);
  });
 }
 async function unlock(user) {
  owner=user;
  const [bank,cloud] = await Promise.all([
   client.storage.from("tax-exam-private").download("questions.json",{cache:"no-store"}),
   readCloud()
  ]);
  if (bank.error) throw bank.error;
  const questions=JSON.parse(await bank.data.text());
  if (!Array.isArray(questions) || !questions.length) throw new Error("Invalid question bank");
  revision=cloud.revision;
  currentWrite=cloud.write_id;
  draft=readDraft();
  if (draft?.id===currentWrite) { draft=null; keepDraft(); }
  if (draft && (draft.revision!==revision || draft.baseWrite!==currentWrite)) setConflict();
  window.QUESTIONS=questions;
  const examKey="tax-exam-online:exam:"+user.id;
  window.taxExamSync={
   initialRecords:draft?.records || cloud.records,
   save:stage,
   readExam() {
    try { return JSON.parse(localStorage.getItem(examKey) || "null"); }
    catch { return null; }
   },
   writeExam(exam,expectedId) {
    try {
     const current=this.readExam();
     if ((current?.examId ?? null)!==expectedId) return false;
     if (exam) localStorage.setItem(examKey,JSON.stringify(exam));
     else localStorage.removeItem(examKey);
     return true;
    } catch { return false; }
   },
   connect(callback,isHome,isFinished) { applyRecords=callback; canPull=isHome; canLogout=isFinished; },
   refresh
  };
  await loadApp();
  if (!applyRecords) throw new Error("App did not initialize");
  byId("lock-screen").hidden=true;
  byId("app-shell").hidden=false;
  if (!conflict) await flush();
 }

 function start() {
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(config.url || "") ||
      !config.publishableKey?.startsWith("sb_publishable_") || !window.supabase) {
   loginMessage("서버 설정을 연결한 뒤 로그인할 수 있습니다.");
   submit.disabled=true;
   return;
  }
  client=window.supabase.createClient(config.url,config.publishableKey,{auth:{detectSessionInUrl:false}});
  form.addEventListener("submit",async event=>{
   event.preventDefault();
   submit.disabled=true;
   loginMessage("로그인 중…");
   try {
    const {data,error}=await client.auth.signInWithPassword({email:byId("login-email").value.trim(),password:byId("login-password").value});
    if (error) { loginMessage("이메일과 비밀번호를 확인하세요."); return; }
    byId("login-password").value="";
    await unlock(data.user);
   } catch { loginMessage("문제 또는 기록을 불러오지 못했습니다. 연결과 서버 설정을 확인하세요."); }
   finally { submit.disabled=false; }
  });
  byId("sync-now").onclick=()=>draft?flush():refresh();
  byId("adopt-cloud").onclick=async()=>{
   if (!canPull?.() || !confirm("이 기기에서 아직 동기화되지 않은 변경을 지우고 서버 기록을 불러올까요?")) return;
   try {
    const data=await readCloud();
    if (!canPull()) return;
    draft=null;
    keepDraft();
    conflict=false;
    setCloud(data);
    byId("adopt-cloud").hidden=true;
    status("서버 기록을 불러왔습니다.");
   } catch { status("서버 기록을 불러오지 못했습니다."); }
  };
  byId("logout").onclick=async()=>{
   if (!canLogout?.()) { status("학습을 마치거나 학습 홈으로 돌아간 뒤 로그아웃하세요."); return; }
   if (draft && !await flush()) return;
   const {error}=await client.auth.signOut({scope:"local"});
   if (error) { status("로그아웃에 실패했습니다. 다시 시도하세요."); return; }
   location.reload();
  };
  window.addEventListener("focus",()=>{ if (draft) void flush(); else void refresh(); });
  window.addEventListener("online",()=>{ if (draft) void flush(); else void refresh(); });
  client.auth.getSession().then(async({data})=>{
   if (!data.session) return;
   submit.disabled=true;
   loginMessage("저장된 로그인 확인 중…");
   try { await unlock(data.session.user); }
   catch { loginMessage("서버에 연결할 수 없습니다. 다시 로그인해 주세요."); }
   finally { submit.disabled=false; }
  }).catch(()=>loginMessage("저장된 로그인을 확인하지 못했습니다."));
 }
 start();
})();

