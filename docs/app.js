"use strict";
const $ = id => document.getElementById(id);
const subjects = ["재정학", "세법학개론", "행정소송법", "회계학개론"];
const periods = [subjects.slice(0,2), subjects.slice(2)];
const modes = {
 scan:["1회독 분류","먼저 풀고 해설 확인 · 오답과 이해가 어려운 문제는 △로"],
 review:["빠른 회독","기본·○ 문항의 정답과 해설 확인"],
 expand:["△ 재평가","보류 문제를 ○로 편입하거나 손절"],
 dropped:["손절 문항","손절한 문제를 다시 보고 △로 복구"],
 wx:["WX 회독","선지별 기억 체크 · 1-2-7 복습"],
 exam:["80분 실전","30분 + 50분, 마킹과 교시별 채점"]
};
const letters = "①②③④⑤";
const ids = new Set(QUESTIONS.map(q=>q.id));
let records;
let mode = "scan";
let session;
let audio;

function clean(value) {
 if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("기록 형식 오류");
 const result = {};
 for (const [id, item] of Object.entries(value)) {
  if (!ids.has(id) || !item || !["new","base","hold","circle","drop"].includes(item.status)) continue;
  const num = key => Number.isFinite(item[key]) && item[key] >= 0 ? item[key] : 0;
  result[id] = {status:item.status, views:num("views"), seconds:num("seconds"), attempts:num("attempts"), correct:num("correct")};
  if (Array.isArray(item.wx)) {
   result[id].wx = Array.from({length:5}, (_, index) => cleanWx(item.wx[index]));
  }
 }
 return result;
}
function notify(message) { $("notice").textContent = message; }
function save() { window.taxExamSync.save(records); }
function element(tag, value, cls) {
 const node = document.createElement(tag);
 if (value !== undefined) node.textContent=value;
 if (cls) node.className=cls;
 return node;
}
function button(label, action, cls) {
 const node=element("button",label,cls);
 node.onclick=action;
 return node;
}
function setOptions(select, entries) {
 const previous = select.value;
 select.replaceChildren(...entries.map(([value,label])=>new Option(label,value)));
 if (entries.some(([value])=>String(value)===previous)) select.value=previous;
}
function status(q) { return records[q.id]?.status || "new"; }
function filtered(ignoreYear=false) {
 const pool = QUESTIONS.filter(q=>mode==="exam"
  ? periods[+$("period").value].includes(q.subject)
  : q.subject===$("subject").value && (q.subject!==subjects[3] || !$("part").value || q.part===$("part").value));
 return ignoreYear ? pool : pool.filter(q=>!$("year").value || q.year===+$("year").value);
}
function eligible(q) {
 const s = status(q);
 return mode==="exam" || (mode==="scan" && s==="new") ||
  (mode==="review" && ["base","circle"].includes(s)) || (mode==="expand" && s==="hold") || (mode==="dropped" && s==="drop");
}
const wxPhases = {
 first:"1순환 · 1일 차", second:"1순환 · 2일 차", seventh:"1순환 · 7일 차",
 cycle2:"2순환 · 1일 차", cycle3:"3순환 · 1일 차", cycle4:"4순환 · 재점검",
 nextDay:"2·3순환 · 2일 차", final:"시험 직전 · ✓✓", excluded:"X · 제외 선지"
};
const wxMarks=["무표시","✓","✓✓"];
const wxInterval=20;
function cleanWx(entry) {
 if (!entry || !wxMarks[entry.mark] || !Number.isInteger(entry.mark) ||
     !["second","seventh","cycle2","cycle3","cycle4","nextDay"].includes(entry.phase) ||
     !Number.isInteger(entry.due) || !Number.isInteger(entry.first) ||
     (entry.phase==="nextDay" && !["cycle3","cycle4"].includes(entry.after))) return null;
 return {
  mark:entry.mark, phase:entry.phase, due:entry.due, first:entry.first,
  after:entry.phase==="nextDay"?entry.after:undefined,
  excluded:entry.excluded===true, unseen:entry.excluded===true && entry.unseen===true
 };
}
function wxToday() {
 const date=new Date(Date.now());
 return Date.UTC(date.getFullYear(),date.getMonth(),date.getDate())/86400000;
}
function wxEntry(q,index) { return records[q.id]?.wx?.[index]; }
function wxQueues(pool, today=wxToday()) {
 const queues=Object.fromEntries(Object.keys(wxPhases).map(phase=>[phase,[]]));
 for (const q of pool) {
  q.choices.forEach((_,index)=>{
   const entry=wxEntry(q,index);
   const ticket={q,index};
   if (entry?.excluded) {
    queues.excluded.push(ticket);
   } else if (!entry) {
    queues.first.push(ticket);
   } else {
    if (entry.due<=today) queues[entry.phase].push(ticket);
    if (entry.mark===2) queues.final.push(ticket);
   }
  });
 }
 return queues;
}
function wxTransition(entry, phase, knows, today) {
 if (phase==="first") return {mark:knows?0:1,phase:knows?"cycle4":"second",first:today,due:today+(knows?wxInterval:1)};
 if (phase==="second") return {...entry,phase:"seventh",due:entry.first+6};
 if (phase==="seventh") return {...entry,mark:knows?1:2,phase:knows?"cycle3":"cycle2",due:today};
 if (phase==="nextDay") return {...entry,phase:entry.after,due:entry.due+wxInterval-1};
 if (phase==="cycle2" && knows) return {...entry,mark:0,phase:"cycle4",due:today+wxInterval};
 if (phase==="cycle4") return {...entry,mark:knows?0:2,phase:knows?"cycle4":"cycle3",due:today+wxInterval};
 if (knows) return {...entry,mark:1,phase:"cycle3",due:today+wxInterval};
 return {...entry,mark:2,phase:"nextDay",after:phase==="cycle2"?"cycle3":"cycle4",due:today+1};
}
function setupWx(pool) {
 const select=$("wx-phase");
 const today=wxToday();
 const queues=wxQueues(pool,today);
 setOptions(select,Object.entries(wxPhases).map(([phase,label])=>[phase,label+" ("+queues[phase].length+")"]));
 const pending=pool.flatMap(q=>q.choices.map((_,i)=>wxEntry(q,i)))
  .filter(entry=>entry && !entry.excluded && entry.due>today);
 const next=pending.reduce((earliest,entry)=>Math.min(earliest,entry.due),Infinity);
 $("scope").textContent=queues[select.value].length+"선지 · "+pool.length+"문항 범위"+
  (Number.isFinite(next)?" · 다음 예약 "+new Date(next*86400000).toISOString().slice(0,10):"");
 $("start").disabled=!queues[select.value].length;
}
function setup(refreshYears=true) {
 const exam=mode==="exam";
 $("subject-field").hidden=exam;
 $("part-field").hidden=exam || $("subject").value!==subjects[3];
 $("period-field").hidden=!exam;
 $("blind-field").hidden=!["review","expand","dropped"].includes(mode);
 $("wx-field").hidden=mode!=="wx";
 $("stats").hidden=mode==="wx";
 if (refreshYears) {
  const years=[...new Set(filtered(true).map(q=>q.year).filter(Boolean))].sort((a,b)=>b-a);
  setOptions($("year"),[...(!exam?[["","전체 연도"]]:[]),...years.map(y=>[y,y+"년"])]);
 }
 for (const node of $("modes").children) node.setAttribute("aria-pressed",String(node.dataset.mode===mode));
 const pool=filtered(), count=pool.filter(eligible).length;
 renderWeakness(pool);
 if (mode==="wx") {
  $("export-questions").hidden=true;
  setupWx(pool);
  return;
 }
 const parts=exam?periods[+$("period").value]:[];
 const counts=parts.map(s=>pool.filter(q=>q.subject===s).length);
 const hasBoth=counts.every(Boolean);
 const officialOrder=exam && parts.every(s=> {
  const numbers=pool.filter(q=>q.subject===s).map(q=>q.official);
  return numbers.length===40 && numbers.every(Boolean) && new Set(numbers).size===40;
 });
 $("scope").textContent=exam
  ? parts.map((s,i)=>s+" "+counts[i]+"문항").join(" · ") + (officialOrder
    ? " · 원본 표기 번호순"
    : counts.some(n=>n!==40) ? " · 제공 자료로 구성한 실전 연습 세트" : " · 일부 과목은 교재 수록순")
  : "출제 가능 "+count+"문항 / 선택 범위 "+pool.length+"문항" +
    ($("subject").value===subjects[3] ? " · 중급재무회계는 계산문제 수록" : "");
 $("start").disabled=!count || !hasBoth;
 $("export-questions").hidden=!["expand","dropped"].includes(mode);
 $("export-questions").disabled=!count;
 const labels={base:"기본",hold:"△ 보류",circle:"○ 편입",drop:"손절"};
 $("stats").replaceChildren(...Object.entries(labels).map(([key,label])=>{
  const item=element("div",label);
  item.prepend(element("strong",filtered().filter(q=>status(q)===key).length.toLocaleString()));
  return item;
 }));
}
function weaknessGroups(pool) {
 const chapters=new Map();
 for (const q of pool) {
  const key=[q.part,q.chapter].filter(Boolean).join(" · ") || q.subject;
  if (!chapters.has(key)) chapters.set(key,{key,classified:0,hold:[],drop:0,topics:new Map()});
  const group=chapters.get(key), state=status(q);
  if (state!=="new") group.classified++;
  if (state==="drop") group.drop++;
  if (state==="hold") {
   group.hold.push(q);
   const topic=q.topic.replace(/^\s*(?:\d+\.\s*|\[)|\]\s*$/g,"").trim();
   if (topic) group.topics.set(topic,(group.topics.get(topic)||0)+1);
  }
 }
 return [...chapters.values()].filter(group=>group.hold.length || group.drop)
  .sort((a,b)=>(b.hold.length+b.drop)-(a.hold.length+a.drop) || b.hold.length-a.hold.length || a.key.localeCompare(b.key,"ko"));
}
function renderWeakness(pool) {
 const panel=$("weakness");
 panel.hidden=mode!=="expand";
 if (panel.hidden) return;
 const groups=weaknessGroups(pool);
 const classified=pool.filter(q=>status(q)!=="new").length;
 panel.replaceChildren(element("h2","단원별 복습 우선순위"),
  element("p","선택 범위 "+pool.length+"문항 중 분류 기록 "+classified+"문항 · △ 보류와 손절이 많이 남은 단원부터 표시합니다.","hint"));
 if (!groups.length) {
  panel.append(element("p","이 범위에 △ 보류나 손절 기록이 없습니다."));
  return;
 }
 const list=element("div",undefined,"weakness-list");
 for (const group of groups) {
  const row=element("div",undefined,"weakness-row");
  const detail=element("div");
  detail.append(element("strong",group.key),
   element("div","분류 "+group.classified+"문항 · △ "+group.hold.length+" · 손절 "+group.drop,"hint"));
  const topics=[...group.topics].sort((a,b)=>b[1]-a[1]).slice(0,3).map(([topic,count])=>topic+" ("+count+"문항)");
  if (topics.length) detail.append(element("div","먼저 복습할 주제 · "+topics.join(" / "),"hint"));
  else if (group.hold.length) detail.append(element("div","이 단원의 △ 문항을 다시 풀고 정답 근거를 해설에서 확인하세요.","hint"));
  row.append(detail);
  if (group.hold.length) row.append(button("이 단원 재평가",()=>start(group.hold)));
  list.append(row);
 }
 panel.append(list);
}
function showHome() {
 if (session && !session.done && !confirm("진행 중인 학습을 끝내고 홈으로 돌아갈까요?")) return;
 session=null;
 $("session").hidden=true;
 $("setup").hidden=false;
 $("home").hidden=true;
 notify("");
 setup(false);
 void window.taxExamSync.refresh();
}
function start(selected) {
 if (mode==="wx") {
  const phase=$("wx-phase").value;
  const tickets=wxQueues(filtered())[phase];
  if (!tickets.length) return;
  const questions=new Map();
  for (const {q,index} of tickets) {
   if (!questions.has(q.id)) questions.set(q.id,{q,targets:new Set()});
   questions.get(q.id).targets.add(index);
  }
  session={mode,phase,questions:[...questions.values()],index:0,revealed:false,resolved:new Set()};
  $("setup").hidden=true;
  $("session").hidden=false;
  $("home").hidden=false;
  notify("");
  renderWx();
  return;
 }
 const pool=(selected || filtered()).filter(eligible);
 if (!pool.length) return;
 const exam=mode==="exam";
 const parts=exam?periods[+$("period").value]:[];
 const groups=parts.map(subject=>{
  const group=pool.filter(q=>q.subject===subject);
  if (group.every(q=>q.official) && new Set(group.map(q=>q.official)).size===group.length) {
   group.sort((a,b)=>a.official-b.official);
  }
  return group;
 });
 if (exam && groups.some(g=>!g.length)) return;
 session={mode,exam,parts,questions:exam?groups.flat():pool,split:groups[0]?.length,
  start:Date.now(),opened:Date.now(),index:0,picks:{},marks:{},notes:{},times:{},seen:new Set(),alerts:new Set(),revealed:false,checked:false,blind:$("blind").checked};
 if (exam) {
  try { audio ||= new AudioContext(); void audio.resume().catch(()=>{}); } catch {}
 }
 $("setup").hidden=true;
 $("session").hidden=false;
 $("home").hidden=false;
 notify("");
 render();
 tick();
}
function current() { return session.questions[session.index]; }
function visit(index) {
 const q=current();
 session.times[q.id]=(session.times[q.id]||0)+(Date.now()-session.opened)/1000;
 session.index=index;
 session.opened=Date.now();
 session.revealed=false;
 session.checked=false;
 render();
}
function updateRecord(q, statusValue, seconds, pick) {
 const row=records[q.id] ||= {status:"new", views:0, seconds:0, attempts:0, correct:0};
 if (statusValue) row.status=statusValue;
 row.views++;
 row.seconds+=seconds;
 if (pick !== undefined) {
  row.attempts++;
  if (q.answer.includes(pick)) row.correct++;
 }
}
function advance(nextStatus) {
 const q=current();
 if (session.mode==="scan") {
  if (!session.checked) return;
  const correct=q.answer.includes(session.picks[q.id]);
  nextStatus=correct && nextStatus!=="hold" ? "base" : "hold";
 }
 session.seen.add(q.id);
 updateRecord(q,nextStatus,(Date.now()-session.opened)/1000,session.picks[q.id]);
 save();
 if (session.index+1===session.questions.length) {
  session.done=true;
  $("progress").replaceChildren();
  $("side").replaceChildren();
  $("side").hidden=true;
  $("question").replaceChildren(element("h2","학습 완료"),element("p",session.seen.size+"문항을 학습했습니다."),button("학습 홈",showHome,"primary"));
 } else visit(session.index+1);
}
function choose(value) {
 if (session.checked) return;
 session.picks[current().id]=value;
 if (!session.exam) session.checked=true;
 render();
}
function markAnswer() {
 const id=current().id;
 if (session.picks[id]===undefined) return;
 session.marks[id]=session.picks[id];
 render();
}
function decorated(node,text) {
 const pieces=text.split(/(옳지\s*않은|옳은\s*것|해당하지\s*않는|할 수 있다|하여야 한다|제척기간|기산일)/g);
 pieces.forEach((s,i)=>node.append(i%2?element("mark",s):document.createTextNode(s)));
}
function markWx(index,action) {
 const {q,targets}=session.questions[session.index];
 if (!targets.has(index) || session.resolved.has(index)) return;
 const previous=wxEntry(q,index);
 const row=records[q.id] ||= {status:"new",views:0,seconds:0,attempts:0,correct:0};
 row.wx ||= Array(5).fill(null);
 if (action==="exclude") {
  row.wx[index]={...(previous || wxTransition(null,"first",true,wxToday())),excluded:true,unseen:!previous};
 } else if (action==="restore") {
  row.wx[index]=previous.unseen?null:{...previous,excluded:false};
 } else {
  row.wx[index]=wxTransition(previous,session.phase,action==="known",wxToday());
 }
 save();
 session.resolved.add(index);
 renderWx();
}
function advanceWx() {
 session.index++;
 session.resolved.clear();
 session.revealed=false;
 if (session.index===session.questions.length) {
  session.done=true;
  $("progress").replaceChildren();
  $("question").replaceChildren(element("h2","WX 학습 완료"),button("학습 홈",showHome,"primary"));
  return;
 }
 renderWx();
}
function renderWx() {
 const {q,targets}=session.questions[session.index];
 const excluded=session.phase==="excluded";
 const final=session.phase==="final";
 $("side").hidden=true;
 $("progress").replaceChildren(element("div",(session.index+1)+" / "+session.questions.length+"문항 · "+wxPhases[session.phase],"pace"));
 const panel=$("question");
 panel.replaceChildren(element("div",[q.subject,q.year && q.year+"년",q.chapter].filter(Boolean).join(" · "),"meta"),
  element("p",q.stem,"stem"));
 const choices=element("ol",undefined,"wx-choices");
 q.choices.forEach((choice,index)=>{
  const entry=wxEntry(q,index);
  const target=targets.has(index);
  const item=element("li",undefined,"wx-choice"+(target?" wx-target":""));
  const mark=element("span",entry?.excluded?"X":entry ? wxMarks[entry.mark] : "미학습","wx-mark");
  const detail=element("div",undefined,"wx-detail");
  const correct=session.revealed && q.answer.includes(index);
  detail.append(element("div",letters[index]+" "+choice,correct?"wx-text correct":"wx-text"));
  if (target) {
   const controls=element("div",undefined,"wx-controls");
   const add=(label,action)=>{
    const control=button(label,()=>markWx(index,action));
    control.setAttribute("aria-label",letters[index]+" "+label);
    controls.append(control);
   };
   if (session.resolved.has(index)) controls.append(element("span","기록됨","hint"));
   else if (excluded) add("X 해제","restore");
   else if (final) controls.append(element("span","시험 직전 복습 대상","hint"));
   else {
    if (["second","nextDay"].includes(session.phase)) add("복습 완료","known");
    else {
     add("기억남","known");
     add("모름","unknown");
    }
    add("중복 X","exclude");
   }
   detail.append(controls);
  }
  item.append(mark,detail);
  choices.append(item);
 });
 panel.append(choices);
 if (session.revealed) {
  panel.append(element("strong","문항 정답 "+q.answer.map(i=>letters[i]).join(", ")),
   element("div",q.explanation || "수록된 해설이 없습니다.","explanation"));
 }
 const actions=element("div",undefined,"actions");
 actions.append(button(session.revealed?"정답·해설 접기":"정답·해설 보기",()=>{
  session.revealed=!session.revealed;
  renderWx();
 }));
 const last=session.index+1===session.questions.length;
 actions.append(button(last?"학습 마치기":"다음 문항",advanceWx,"primary"));
 panel.append(actions);
}
function render() {
 const q=current(), exam=session.exam, review=session.mode==="review", phase=session.index<session.split?0:1;
 const scan=session.mode==="scan";
 const showAnswer=!exam && (review || session.checked);
 const scanWrong=scan && session.checked && !q.answer.includes(session.picks[q.id]);
 const meta=[q.subject,q.part,(q.year?q.year+"년":"연도 미상"),q.chapter,q.topic,q.official?q.official+"번":"교재 "+q.number+"번"].filter(Boolean);
 const panel=$("question"), side=$("side");
 side.hidden=false;
 panel.replaceChildren(element("div",meta.join(" · "),"meta"));
 const stem=element("p",undefined,"stem");
 if (review) decorated(stem,q.stem); else stem.textContent=q.stem;
 panel.append(stem);
 const choices=element("ol",undefined,"choices");
 q.choices.forEach((c,i)=>{
  const item=element("li");
  const correct=showAnswer && q.answer.includes(i);
  const picked=session.picks[q.id]===i;
  const option=button("",()=>choose(i),correct?"correct":picked?(scanWrong?"incorrect":"selected"):"");
  option.setAttribute("aria-pressed",String(picked));
  if (review) decorated(option,letters[i]+" "+c); else option.textContent=letters[i]+" "+c;
  item.style.padding="0";
  item.append(option);
  choices.append(item);
 });
 panel.append(choices);
 if (showAnswer) {
  const answer=q.answer.map(i=>letters[i]).join(", ");
  const result=scan ? (scanWrong?"오답":"정답입니다")+" · 선택 "+letters[session.picks[q.id]]+" · " : "";
  panel.append(element("strong",result+"정답 "+answer));
 }
 if ((scan && session.checked) || (!exam && !scan && session.revealed && !session.blind)) {
  panel.append(element("div",q.explanation || "수록된 해설이 없습니다.","explanation"));
 }
 const actions=element("div",undefined,"actions");
 if (exam) {
  const mark=button("마킹 (M)",markAnswer,"primary");
  mark.disabled=session.picks[q.id]===undefined;
  actions.append(button("이전",()=>go(-1)),button("다음",()=>go(1)),mark);
  if (session.marks[q.id]!==undefined) actions.append(button("마킹 지우기",()=>{delete session.marks[q.id];render();}));
  actions.append(element("span",session.marks[q.id]===undefined?"미마킹":"마킹 "+letters[session.marks[q.id]],"hint"));
 } else if (session.mode==="dropped") {
  actions.append(button("△로 복구 (T)",()=>advance("hold"),"primary"),button("손절 유지 (Space)",()=>advance("drop")));
 } else if (session.mode==="expand") {
  actions.append(button("○ 편입 (C)",()=>advance("circle"),"primary"),button("△ 유지",()=>advance("hold")),button("손절 (D)",()=>advance("drop")));
 } else if (scan) {
  if (!session.checked) actions.append(element("span","보기 클릭 또는 숫자 1~5로 답을 선택하세요.","hint"));
  else if (scanWrong) actions.append(button("△ 보류하고 다음 (Space)",()=>advance("hold"),"primary"));
  else actions.append(button("이해함 · 기본 등록 (Space)",()=>advance("base"),"primary"),
   button("이해 안 됨 · △ 보류 (T)",()=>advance("hold")));
 } else {
  actions.append(button("다음 (Space)",()=>advance(),"primary"),
   button("△ 보류 (R)",()=>advance("hold")));
 }
 if (!exam && session.mode!=="scan" && !session.blind) actions.append(button(session.revealed?"해설 접기 (H)":"해설 보기 (H)",toggleExplanation));
 panel.append(actions);
 if (exam) {
  side.replaceChildren();
  const marks=element("div",undefined,"marks");
  const offset=phase?session.split:0;
  const end=phase?session.questions.length:session.split;
  for(let i=offset;i<end;i++){
   const item=session.questions[i], mark=session.marks[item.id];
   const b=button(String(i-offset+1)+(mark===undefined?"":" "+letters[mark]),()=>visit(i),
    (i===session.index?"current ":"")+(mark===undefined?"":"marked"));
   marks.append(b);
  }
  side.append(element("h2",session.parts[phase]+" 마킹표"),marks);
  const other=phase?0:session.split;
  side.append(button(session.parts[phase?0:1]+" 이동",()=>visit(other)),button("제출",()=>{if(confirm("교시를 채점할까요?")) finishExam();}));
  if ([subjects[0],subjects[3]].includes(q.subject)) {
   const memo=element("textarea");
   memo.placeholder="이 문제의 계산 메모";
   memo.value=session.notes[q.id]||"";
   memo.oninput=()=>{session.notes[q.id]=memo.value;};
   side.append(element("h2","계산 연습장"),memo);
  }
  if (!$("clock")) {
   $("progress").innerHTML='<div class="pace"><div class="pace-head"><div id="paceLabel"></div><strong id="clock" class="clock"></strong></div><div class="bar"><progress id="firstBar" max="1800"></progress><progress id="secondBar" max="3000"></progress></div></div>';
  }
 } else {
  $("progress").replaceChildren(element("div",(session.index+1)+" / "+session.questions.length+" · "+modes[session.mode][0],"pace"));
  const r=records[q.id];
  side.replaceChildren(element("h2","문항 기록"),
   element("p","회독 "+(r?.views||0)+"회"+(r?.views?" · 평균 "+Math.round(r.seconds/r.views)+"초":"")),
   element("p","정답률 "+(r?.attempts?Math.round(r.correct/r.attempts*100)+"%":"기록 없음")));
 }
}
function go(delta) {
 const i=session.index+delta;
 if (i>=0 && i<session.questions.length) visit(i);
}
function toggleExplanation() {
 if (session.exam || session.blind || session.mode==="scan") return;
 session.revealed=!session.revealed;
 if (["expand","dropped"].includes(session.mode) && session.revealed && !session.checked) {
  session.checked=true;
 }
 render();
}
function clock(seconds) {
 return Math.floor(seconds/60)+":"+String(seconds%60).padStart(2,"0");
}
function beep() {
 if (!audio || audio.state!=="running") return;
 const oscillator=audio.createOscillator(), gain=audio.createGain();
 oscillator.frequency.value=740;
 gain.gain.value=.12;
 oscillator.connect(gain).connect(audio.destination);
 oscillator.start();
 oscillator.stop(audio.currentTime+.24);
}
function alertAt(key,text) {
 if (session.alerts.has(key)) return false;
 session.alerts.add(key);
 notify(text);
 beep();
 return true;
}
function tick() {
 if (!session?.exam || session.done) return;
 const elapsed=Math.floor((Date.now()-session.start)/1000);
 if (elapsed>=4800) { finishExam();notify("80분이 지나 자동 제출했습니다.");return; }
 const phase=elapsed<1800?0:1;
 if (elapsed>=4500) alertAt(4500,"교시 종료 5분 전입니다. 마킹을 확인하세요.");
 else if (elapsed>=1800) {
  if (alertAt(1800,session.parts[1]+" 목표 구간입니다. 첫 과목에 마킹한 답은 유지됩니다.") && session.index<session.split) visit(session.split);
 } else if (elapsed>=1500) alertAt(1500,"첫 과목 목표 시간 5분 전입니다. 마킹을 확인하세요.");
 $("clock").textContent=clock(4800-elapsed);
 const goal=phase?4800:1800;
 const groupSize=phase?session.questions.length-session.split:session.split;
 const groupStart=phase?session.split:0;
 const count=session.questions.slice(groupStart,groupStart+groupSize).filter(q=>session.marks[q.id]!==undefined).length;
 $("paceLabel").textContent=session.parts[phase]+" 구간 "+clock(goal-elapsed)+" · 마킹 "+count+"/"+groupSize+" · 목표 평균 "+Math.round((phase?3000:1800)/groupSize)+"초";
 $("firstBar").value=Math.min(elapsed,1800);
 $("secondBar").value=Math.max(0,elapsed-1800);
}
function finishExam() {
 if (session.done) return;
 const q=current();
 session.times[q.id]=(session.times[q.id]||0)+(Date.now()-session.opened)/1000;
 session.done=true;
 const wrong=element("ol",undefined,"review-results");
 const panel=$("question");
 $("progress").replaceChildren();
 $("side").hidden=true;
 panel.replaceChildren(element("h2","교시 채점 결과"));
 for (const subject of session.parts) {
  const group=session.questions.filter(item=>item.subject===subject);
  const correct=group.filter(item=>item.answer.includes(session.marks[item.id])).length;
  const unmarked=group.filter(item=>session.marks[item.id]===undefined).length;
  panel.append(element("p",subject+" · "+correct+"/"+group.length+" 정답 · 미마킹 "+unmarked+"문항"));
 }
 for (const item of session.questions) {
  const answer=session.marks[item.id];
  if (answer!==undefined || session.times[item.id]) updateRecord(item,undefined,session.times[item.id]||0,answer);
  if (item.answer.includes(answer)) continue;
  const li=element("li"), details=element("details");
  details.append(element("summary",item.subject+" · "+(item.year?item.year+"년":"연도 미상")+" · "+(item.official||item.number)+"번 · "+(answer===undefined?"미마킹":"마킹 "+letters[answer])),
   element("p",item.stem,"stem"),element("div",item.choices.map((c,i)=>letters[i]+" "+c).join("\n"),"explanation"),
   element("strong","정답 "+item.answer.map(i=>letters[i]).join(", ")),element("p",item.explanation,"explanation"));
  li.append(details);
  wrong.append(li);
 }
 save();
 if (wrong.children.length) panel.append(element("h2","오답과 미마킹"),wrong);
 panel.append(button("학습 홈",showHome,"primary"));
}

function downloadFile(content,filename,type) {
 const link=element("a");
 const url=URL.createObjectURL(new Blob([content],{type}));
 link.href=url;
 link.download=filename;
 link.click();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function questionsMarkdown(questions,label,scope) {
 const sections=questions.map((q,index)=>{
  const year=q.year?q.year+"년":"연도 미상";
  const number=q.official?q.official+"번":"교재 "+q.number+"번";
  const category=[q.subject,q.part,q.chapter,q.topic].filter(Boolean).join(" · ");
  const choices=q.choices.map((choice,i)=>letters[i]+" "+choice).join("\n\n");
  return ["## "+(index+1)+". "+year+" · "+number,category,
   "### 문제",q.stem,choices,"### 정답",q.answer.map(i=>letters[i]).join(", "),
   "### 해설",q.explanation || "수록된 해설이 없습니다."].join("\n\n");
 });
 return ["# 세무사 1차 "+label,scope+" · "+questions.length+"문항",...sections].join("\n\n---\n\n")+"\n";
}
function exportQuestions() {
 if (!["expand","dropped"].includes(mode)) return;
 const questions=filtered().filter(eligible);
 if (!questions.length) return;
 const label=mode==="expand"?"△ 재평가":"손절 문항";
 const subject=$("subject").value;
 const part=subject===subjects[3]?$("part").value:"";
 const year=$("year").value?$("year").value+"년":"전체 연도";
 const filters=[subject,part,year].filter(Boolean);
 const fileLabel=mode==="expand"?"재평가":"손절";
 downloadFile(questionsMarkdown(questions,label,filters.join(" · ")),
  ["세무사",fileLabel,...filters].join("-").replaceAll(" ","-")+".md","text/markdown;charset=utf-8");
}

for (const [key,[title,desc]] of Object.entries(modes)) {
 const node=button(title,()=>{mode=key;setup();});
 node.dataset.mode=key;
 node.append(element("small",desc));
 $("modes").append(node);
}
setOptions($("subject"),subjects.map(s=>[s,s]));
for (const id of ["subject","part","period"]) $(id).onchange=()=>setup();
$("year").onchange=()=>setup(false);
$("wx-phase").onchange=()=>setup(false);
$("total").textContent=QUESTIONS.length.toLocaleString();
$("start").onclick=()=>start();
$("home").onclick=showHome;
$("export-questions").onclick=exportQuestions;
$("backup").onclick=()=>downloadFile(JSON.stringify({version:1,records},null,2),
 "세무사-학습기록.json","application/json");
$("restore").onchange=async event=>{
 const input=event.currentTarget, file=input.files[0];
 if (!file) return;
 try {
  const parsed=JSON.parse(await file.text());
  if (parsed.version!==1) throw new Error("백업 버전 오류");
  const restored=clean(parsed.records);
  if (Object.keys(records).length && !confirm("현재 학습 기록을 백업 파일의 기록으로 바꿀까요?")) return;
  records=restored;
  notify(Object.keys(restored).length+"문항의 기록을 불러왔습니다.");
  save();
  if (!session) setup(false);
 } catch { notify("학습 기록 백업 파일을 읽을 수 없습니다."); }
 finally { input.value=""; }
};
document.addEventListener("keydown",event=>{
 if (!session || session.done || event.repeat || event.ctrlKey || event.metaKey || event.altKey ||
     event.target.closest("input, textarea, select, summary, [contenteditable]")) return;
 if (session.mode==="wx") return;
 const key=event.key.toLowerCase();
 let action;
 if (/^[1-5]$/.test(key)) action=()=>choose(+key-1);
 if (session.exam) {
  if (key==="m") action=markAnswer;
  if (key==="arrowleft") action=()=>go(-1);
  if (key==="arrowright") action=()=>go(1);
 } else {
  if (key==="h") action=toggleExplanation;
  if (session.mode==="expand") {
   if (key==="c") action=()=>advance("circle");
   if (key==="d") action=()=>advance("drop");
  } else if (session.mode==="dropped") {
   if (key==="t") action=()=>advance("hold");
   if (key===" " && !event.target.closest("button")) action=()=>advance("drop");
  } else {
   if ((key===" " || key==="enter") && !event.target.closest("button")) action=()=>advance(session.mode==="scan"?"base":undefined);
   if (["t","arrowdown","r"].includes(key)) action=()=>advance("hold");
  }
 }
 if (action) {event.preventDefault();action();}
});
records=clean(window.taxExamSync.initialRecords);
window.taxExamSync.connect(incoming=>{
 records=clean(incoming);
 setup(false);
},()=>!session,()=>!session || session.done);
setup();
setInterval(tick,250);

