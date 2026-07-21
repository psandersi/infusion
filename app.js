/* =========================================================================
   Wake on Time — упрощённая безразмерная PK/PD-демонстрация
   Только vanilla JS. Все значения условны.
   ========================================================================= */

/* Легко заменяемая ссылка на описание research proposal: */
const RESEARCH_PROPOSAL_URL = "https://example.org/robust-personalization-pkpd";

/* ------------------------- Параметры симуляции ------------------------- */
const DT = 0.1;                 // фиксированный шаг интегрирования, с
const TOTAL = 180;              // длительность игры, с
const STAGE = { induction: 35, maintenance: 145 }; // границы этапов
const TARGET_LO = 40, TARGET_HI = 60;
const NOISE_SEED = 20240521;    // воспроизводимый наблюдательный шум

/* Три воспроизводимых профиля (пациент 01→A, 02→B, 03→C).
   Стационарная Ce ≈ (kin/kel)·u. Индекс = 100 − 100·Ce^g/(EC50^g+Ce^g). */
const PATIENTS = [
  { id:"01", key:"A", name:"Пациент 01", age:45, mass:80,
    kin:0.05, kel:0.050, ke0:0.100, ec50:45, g:2,
    reveal:"Близок к популяционным параметрам: средняя чувствительность, средняя задержка, среднее восстановление.",
    verdict:"ответ был близок к популяционному ожиданию." },
  { id:"02", key:"B", name:"Пациент 02", age:68, mass:62,
    kin:0.05, kel:0.037, ke0:0.075, ec50:35, g:2,
    reveal:"Более выраженный и продолжительный ответ: ниже EC50, более медленное снижение концентрации, более позднее восстановление.",
    verdict:"более высокая чувствительность усилила накопленный эффект и замедлила восстановление." },
  { id:"03", key:"C", name:"Пациент 03", age:34, mass:95,
    kin:0.05, kel:0.075, ke0:0.140, ec50:58, g:2,
    reveal:"Менее выраженный и более короткий ответ: выше EC50, более быстрое снижение концентрации, более раннее восстановление.",
    verdict:"менее выраженный ответ затруднил удержание целевого диапазона во время стимуляции." },
];
const COLORS = { A:"#3ee0b0", B:"#ffb454", C:"#8ab4ff" };

/* Хирургическая стимуляция — внешнее возмущение наблюдаемого индекса (не боль). */
const STIM_KF = [
  [0,0],[45,0],[48,12],[62,12],[68,4],[83,4],[86,20],[98,20],
  [101,0],[116,0],[120,12],[132,12],[136,0],[TOTAL,0],
];
/* Дискретные события (сообщения + метки на графике) */
const EVENTS = [
  { t:45,  msg:"Начало хирургической стимуляции", mark:true },
  { t:65,  msg:"Хирургическая стимуляция ослабла", mark:true },
  { t:85,  msg:"Интенсивность хирургической стимуляции возросла", mark:true },
  { t:100, msg:"Хирургическая стимуляция завершена", mark:true },
  { t:118, msg:"Начало хирургической стимуляции", mark:true },
  { t:135, msg:"Хирургическая стимуляция завершена", mark:true },
  { t:STAGE.maintenance-15, msg:"Процедура скоро завершится. Начните снижать инфузию заранее.", mark:false, warn:true },
];

/* ------------------------- Утилиты ------------------------- */
const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));
const lerp = (a,b,t)=>a+(b-a)*t;
function mulberry32(seed){let a=seed>>>0;return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
function stimAt(t){
  for(let i=0;i<STIM_KF.length-1;i++){
    const [t0,v0]=STIM_KF[i],[t1,v1]=STIM_KF[i+1];
    if(t>=t0&&t<=t1) return lerp(v0,v1,(t-t0)/(t1-t0||1));
  }
  return 0;
}
function stageAt(t){
  if(t<STAGE.induction) return {name:"Индукция", goal:"Достигните целевого диапазона"};
  if(t<STAGE.maintenance) return {name:"Поддержание", goal:"Удерживайте индекс в диапазоне 40–60"};
  return {name:"Пробуждение", goal:"Остановите инфузию и добейтесь восстановления индекса выше 80"};
}
function stateFor(idx){
  if(idx>=80) return {text:"Бодрствование / восстановление", color:"var(--accent)"};
  if(idx>=61) return {text:"Недостаточная глубина гипнотического эффекта", color:"var(--warn)"};
  if(idx>=40) return {text:"Целевой диапазон", color:"var(--accent)"};
  if(idx>=25) return {text:"Избыточная глубина гипнотического эффекта", color:"var(--deep)"};
  return {text:"Чрезмерное углубление гипнотического эффекта", color:"var(--deep)"};
}
function baseIndex(ce,p){
  const e = 100 * Math.pow(ce,p.g) / (Math.pow(p.ec50,p.g)+Math.pow(ce,p.g));
  return 100 - e;
}
function fmtTime(s){s=Math.max(0,Math.round(s));return Math.floor(s/60)+":"+String(s%60).padStart(2,"0");}

/* =========================================================================
   ЯДРО СИМУЛЯЦИИ (пошаговый интегратор)
   ========================================================================= */
function stepState(st,p,u,rng){
  st.cp += DT*(p.kin*u - p.kel*st.cp);
  st.ce += DT*(p.ke0*(st.cp - st.ce));
  st.cp = Math.max(0,st.cp);
  st.ce = Math.max(0,st.ce);
  st.t += DT;
  const noise = (rng()-0.5)*3;           // ±1.5 усл. ед.
  const obs = clamp(baseIndex(st.ce,p) + stimAt(st.t) + noise, 0, 100);
  return obs;
}

/* Прогон записанной истории инфузии по любому пациенту (для сравнения) */
function uAt(history,t){
  let u=0;
  for(const h of history){ if(h.t<=t) u=h.u; else break; }
  return u;
}
function replay(history,p){
  const st={cp:0,ce:0,t:0};
  const rng=mulberry32(NOISE_SEED);
  const series=[];
  const steps=Math.round(TOTAL/DT);
  for(let i=0;i<steps;i++){
    const u=uAt(history,st.t);
    const obs=stepState(st,p,u,rng);
    series.push({t:st.t,obs});
  }
  return series;
}

/* Метрики по серии наблюдаемого индекса */
function metrics(series){
  let inRange=0,mCount=0,above60=0,below40=0,below25=0,minIdx=100,recovery=null;
  for(const s of series){
    if(s.t>=STAGE.induction && s.t<STAGE.maintenance){
      mCount++;
      if(s.obs>=TARGET_LO && s.obs<=TARGET_HI) inRange++;
      if(s.obs>60) above60+=DT;
      if(s.obs<40) below40+=DT;
      if(s.obs<25) below25+=DT;
    }
    if(s.obs<minIdx) minIdx=s.obs;
    if(recovery===null && s.t>=STAGE.maintenance && s.obs>80) recovery=s.t-STAGE.maintenance;
  }
  return {
    inRangePct: mCount? Math.round(100*inRange/mCount):0,
    above60:Math.round(above60), below40:Math.round(below40), below25:Math.round(below25),
    minIdx:Math.round(minIdx), recovery: recovery,
  };
}

/* =========================================================================
   СОСТОЯНИЕ ИГРЫ / DOM
   ========================================================================= */
const $ = s=>document.querySelector(s);
const $$ = s=>document.querySelectorAll(s);

let game = null;   // активная партия
let raf = null, lastFrame = 0, acc = 0;

function newGame(patient){
  return {
    patient,
    st:{cp:0,ce:0,t:0},
    rng:mulberry32(NOISE_SEED),
    u:0,
    running:true, paused:false, finished:false,
    obs:100,
    history:[{t:0,u:0}],           // полная запись интенсивности инфузии
    graph:[],                      // {t,obs} для окна 30 с
    full:[],                       // {t,obs} вся партия (метрики)
    exposure:0,                    // суммарная условная экспозиция ∑u·dt
    changes:0,                     // число изменений инфузии
    firedEvents:new Set(),
    marks:[],                      // {t,type} метки для графика
    stopped:false,
    reducedBeforeEmergence:false,
    inductionIncreases:0,
    lastHint:"", hintT:0,
    postStimDip:false,
  };
}

/* ------------------------- Навигация по экранам ------------------------- */
function showScreen(id){
  $$(".screen").forEach(s=>s.classList.remove("is-active"));
  $("#"+id).classList.add("is-active");
  window.scrollTo({top:0,behavior:"instant"in window?"instant":"auto"});
}

/* ------------------------- Модаль ------------------------- */
function openModal(){const m=$("#model-modal");m.hidden=false;m.querySelector(".modal-close").focus();}
function closeModal(){$("#model-modal").hidden=true;}

/* ------------------------- Экран 2: карточки ------------------------- */
function buildPatientCards(){
  const grid=$("#patient-grid");
  grid.innerHTML="";
  PATIENTS.forEach(p=>{
    const card=document.createElement("article");
    card.className="patient-card";
    card.innerHTML=`
      <h3>${p.name}</h3>
      <dl>
        <dt>Возраст</dt><dd>${p.age} лет</dd>
        <dt>Масса</dt><dd>${p.mass} кг</dd>
        <dt>Длительность</dt><dd>≈ 3 мин</dd>
      </dl>
      <button class="btn btn-primary" data-pick="${p.id}">Выбрать пациента</button>`;
    grid.appendChild(card);
  });
  grid.querySelectorAll("[data-pick]").forEach(b=>{
    b.addEventListener("click",()=>startGame(PATIENTS.find(p=>p.id===b.dataset.pick)));
  });
}

/* ------------------------- Запуск игры ------------------------- */
function startGame(patient){
  game=newGame(patient);
  $("#infusion").value=0;
  $("#infusion-value").textContent="Инфузия: 0 усл. ед.";
  $("#btn-pause").textContent="Пауза";
  $("#game-hint").textContent="";
  showScreen("screen-game");
  render();
  lastFrame=performance.now(); acc=0;
  cancelAnimationFrame(raf);
  raf=requestAnimationFrame(loop);
}

function restartGame(){ if(game) startGame(game.patient); }

/* ------------------------- Основной цикл ------------------------- */
function loop(now){
  const dtReal=Math.min(0.25,(now-lastFrame)/1000);
  lastFrame=now;
  if(game && game.running && !game.paused && !game.finished){
    acc+=dtReal;
    while(acc>=DT){ tick(); acc-=DT; }
  }
  render();
  raf=requestAnimationFrame(loop);
}

function tick(){
  const g=game, prevT=g.st.t;
  g.obs=stepState(g.st,g.patient,g.u,g.rng);
  g.exposure+=g.u*DT;
  g.full.push({t:g.st.t,obs:g.obs});
  g.graph.push({t:g.st.t,obs:g.obs});
  while(g.graph.length && g.graph[0].t < g.st.t-30) g.graph.shift();

  // события
  for(const ev of EVENTS){
    if(!g.firedEvents.has(ev.t) && prevT<ev.t && g.st.t>=ev.t){
      g.firedEvents.add(ev.t);
      setHint(ev.msg, ev.warn?"var(--warn)":"var(--accent)");
      if(ev.mark) g.marks.push({t:ev.t,type:"stim"});
    }
  }

  // контекстные подсказки (мягкие, с задержкой)
  contextualHint();

  if(g.st.t>=TOTAL){ endGame(); }
}

/* Контекстные подсказки о задержке эффекта */
function contextualHint(){
  const g=game;
  if(g.st.t - g.hintT < 6) return;         // не чаще раза в 6 с
  const trend=indexTrend();
  const gap=g.st.cp-g.st.ce;               // «нераскрытый» эффект
  let msg=null;
  if(g.st.t<STAGE.induction && Math.abs(gap)>4){
    msg="Эффект предыдущего изменения ещё развивается.";
  } else if(g.stopped && trend<-0.3){
    msg="Инфузия остановлена, но её предыдущее действие ещё сохраняется.";
  } else if(gap<-3 && trend<-0.3){
    msg="Индекс продолжает снижаться, хотя инфузия уже уменьшена.";
  } else if(g.st.t>STAGE.induction && g.st.t<STAGE.maintenance && Math.abs(trend)>0.6 && Math.abs(gap)<3){
    msg="Краткое изменение индекса не всегда требует немедленной коррекции.";
  }
  if(msg && msg!==g.lastHint){ setHint(msg,"var(--muted)"); }
}
function setHint(msg,color){
  const el=$("#game-hint");
  el.textContent=msg; el.style.color=color||"var(--warn)";
  game.lastHint=msg; game.hintT=game.st.t;
}

/* Тренд индекса за ~1 с */
function indexTrend(){
  const g=game.graph;
  if(g.length<12) return 0;
  const a=g[g.length-1], b=g[g.length-11];
  return (a.obs-b.obs)/(a.t-b.t||1);
}

/* ------------------------- Рендер игрового экрана ------------------------- */
function render(){
  if(!game) return;
  const g=game, s=stageAt(g.st.t);
  $("#game-stage").textContent=s.name;
  $("#game-goal").textContent=s.goal;
  $("#game-time").textContent=fmtTime(TOTAL-g.st.t);

  const idx=Math.round(g.obs);
  $("#index-value").textContent=idx;
  const stt=stateFor(idx);
  $("#index-value").style.color=stt.color;
  $("#state-text").textContent=stt.text;
  $("#state-dot").style.background=stt.color;

  // тренд/скорость
  const tr=indexTrend();
  let arrow="→ стабильно", speed="";
  if(tr>0.3) arrow="↑ повышается"; else if(tr<-0.3) arrow="↓ снижается";
  const spd=Math.abs(tr);
  if(spd>=0.05){ speed = spd<0.5?" · медленно": spd<1.5?" · умеренно":" · быстро"; }
  $("#state-trend").textContent=arrow+speed;

  // коридор
  $("#corridor-marker").style.left=clamp(idx,0,100)+"%";
  $("#corridor-marker").style.background=stt.color;

  drawHistory();
}

/* ------------------------- График истории (canvas) ------------------------- */
function drawHistory(){
  const cv=$("#history-canvas");
  const ctx=cv.getContext("2d");
  const W=cv.width, H=cv.height, padL=34, padB=18, padT=10;
  const g=game;
  ctx.clearRect(0,0,W,H);
  const t1=Math.max(30,g.st.t), t0=t1-30;
  const x=t=>padL+(t-t0)/30*(W-padL-6);
  const y=v=>padT+(100-v)/100*(H-padT-padB);

  // полоса 40–60
  ctx.fillStyle="rgba(231,238,246,0.10)";
  ctx.fillRect(padL,y(TARGET_HI),W-padL-6,y(TARGET_LO)-y(TARGET_HI));
  ctx.strokeStyle="rgba(231,238,246,0.28)";ctx.lineWidth=1;
  ctx.beginPath();ctx.moveTo(padL,y(60));ctx.lineTo(W-6,y(60));ctx.moveTo(padL,y(40));ctx.lineTo(W-6,y(40));ctx.stroke();

  // оси/подписи
  ctx.fillStyle="#8fa4ba";ctx.font="11px system-ui";ctx.textAlign="right";
  [0,40,60,100].forEach(v=>ctx.fillText(v,padL-6,y(v)+4));

  // метки событий и изменений инфузии
  g.marks.forEach(m=>{
    if(m.t<t0) return;
    ctx.strokeStyle = m.type==="stim" ? "rgba(255,180,84,0.55)" : "rgba(138,180,255,0.5)";
    ctx.setLineDash(m.type==="stim"?[]:[3,3]);
    ctx.beginPath();ctx.moveTo(x(m.t),padT);ctx.lineTo(x(m.t),H-padB);ctx.stroke();
    ctx.setLineDash([]);
  });

  // траектория
  const pts=g.graph.filter(p=>p.t>=t0);
  if(pts.length>1){
    ctx.strokeStyle=COLORS[g.patient.key];ctx.lineWidth=2.5;ctx.lineJoin="round";
    ctx.beginPath();
    pts.forEach((p,i)=> i?ctx.lineTo(x(p.t),y(p.obs)):ctx.moveTo(x(p.t),y(p.obs)));
    ctx.stroke();
    const last=pts[pts.length-1];
    ctx.fillStyle=COLORS[g.patient.key];
    ctx.beginPath();ctx.arc(x(last.t),y(last.obs),4,0,7);ctx.fill();
  }
}

/* ------------------------- Управление ------------------------- */
function onSlider(e){
  const v=+e.target.value;
  $("#infusion-value").textContent="Инфузия: "+v+" усл. ед.";
  if(!game) return;
  if(v>game.u && game.st.t<STAGE.induction) game.inductionIncreases++;
  if(v<game.u && game.st.t<STAGE.maintenance) game.reducedBeforeEmergence=true;
  game.u=v;
  game.stopped=(v===0);
  recordInfusion(v);
}
function recordInfusion(v){
  const last=game.history[game.history.length-1];
  if(last.u!==v){ game.history.push({t:game.st.t,u:v}); game.changes++; game.marks.push({t:game.st.t,type:"inf"}); }
}
function stopInfusion(){
  const sl=$("#infusion"); sl.value=0;
  $("#infusion-value").textContent="Инфузия: 0 усл. ед.";
  if(!game) return;
  if(game.st.t<STAGE.maintenance) game.reducedBeforeEmergence=true;
  game.u=0; game.stopped=true;
  recordInfusion(0);
  setHint("Инфузия остановлена. Гипнотический эффект сохраняется и изменяется с задержкой.","var(--warn)");
}
function togglePause(){
  if(!game||game.finished) return;
  game.paused=!game.paused;
  $("#btn-pause").textContent=game.paused?"Продолжить":"Пауза";
}

/* ------------------------- Завершение / разбор ------------------------- */
function endGame(){
  const g=game; g.finished=true; g.running=false;
  const m=metrics(g.full);
  g.metrics=m;

  // раскрытие пациента
  $("#summary-reveal").innerHTML =
    `<span class="tag">${g.patient.name}</span> — ${g.patient.reveal}`;

  // метрики
  const rec = m.recovery===null ? "не достигнуто" : (Math.round(m.recovery)+" с");
  const cards=[
    ["Время в диапазоне 40–60", m.inRangePct+"%","доля этапа поддержания"],
    ["Недостаточная глубина", m.above60+" с","индекс выше 60 (поддержание)"],
    ["Избыточная глубина", m.below40+" с","индекс ниже 40 (поддержание)"],
    ["Чрезмерное углубление", m.below25+" с","индекс ниже 25 (поддержание)"],
    ["Время до восстановления", rec,"до индекса выше 80"],
    ["Изменений инфузии", g.changes,"число корректировок ползунка"],
    ["Суммарная условная экспозиция", Math.round(g.exposure),"∑ инфузии · время (усл. ед.·с)"],
  ];
  $("#metric-grid").innerHTML = cards.map(c=>
    `<div class="metric"><div class="val">${c[1]}</div><div class="lbl"><strong>${c[0]}</strong><br>${c[2]}</div></div>`).join("");

  // персональное объяснение
  $("#summary-explain").innerHTML = buildExplanation(g,m).map(p=>`<p>${p}</p>`).join("");

  showScreen("screen-summary");
}

function buildExplanation(g,m){
  const out=[];
  if(g.inductionIncreases>=2){
    out.push("В начале вы несколько раз увеличили инфузию, пока эффект первого изменения ещё продолжал развиваться. Это ускорило достижение целевого диапазона, но позднее могло привести к избыточному углублению гипнотического эффекта.");
  }
  if(m.below40>6){
    out.push("Во время усиления хирургической стимуляции наблюдаемый индекс повышался. После окончания стимуляции её влияние исчезало, но действие увеличенной инфузии продолжало нарастать — и индекс затем опускался ниже целевого диапазона.");
  }
  if(g.reducedBeforeEmergence){
    out.push("Вы начали снижать инфузию ещё до завершения процедуры, поэтому индекс быстрее вернулся к уровню восстановления.");
  } else {
    out.push("Снижение инфузии началось поздно, поэтому к концу симуляции гипнотический эффект ещё сохранялся, а восстановление было отложено.");
  }
  if(g.changes>=12){
    out.push("Вы часто реагировали на кратковременные изменения индекса. Не каждое такое изменение было вызвано изменением концентрации препарата — часть из них связана с наблюдательным шумом или хирургической стимуляцией.");
  }
  if(m.inRangePct>=60 && out.length<2){
    out.push("Большую часть этапа поддержания индекс оставался в целевом диапазоне: изменения инфузии в целом опережали задержку эффекта.");
  }
  return out.slice(0,4);
}

/* ------------------------- Экран 5: три пациента ------------------------- */
function buildCompare(){
  const g=game;
  const results = PATIENTS.map(p=>({p, series:replay(g.history,p), m:null}));
  results.forEach(r=> r.m=metrics(r.series));

  drawCompare(results);

  // легенда
  $("#compare-legend").innerHTML = results.map(r=>
    `<span class="item"><span class="swatch" style="background:${COLORS[r.p.key]}"></span>${r.p.name}</span>`).join("")
    + `<span class="item"><span class="swatch" style="background:rgba(231,238,246,.3)"></span>Целевой диапазон 40–60</span>`;

  // карточки
  $("#compare-grid").innerHTML = results.map(r=>{
    const rec = r.m.recovery===null?"не достигнуто":Math.round(r.m.recovery)+" с";
    return `<div class="compare-card" style="border-top-color:${COLORS[r.p.key]}">
      <h3 style="color:${COLORS[r.p.key]}">${r.p.name}</h3>
      <dl class="mini-metrics">
        <dt>В диапазоне 40–60</dt><dd>${r.m.inRangePct}%</dd>
        <dt>Минимальный индекс</dt><dd>${r.m.minIdx}</dd>
        <dt>Время до восстановления</dt><dd>${rec}</dd>
      </dl>
      <p>${r.p.name}: ${r.p.verdict}</p>
    </div>`;
  }).join("");

  $("#btn-proposal").href=RESEARCH_PROPOSAL_URL;
  showScreen("screen-compare");
}

function drawCompare(results){
  const cv=$("#compare-canvas");
  const ctx=cv.getContext("2d");
  const W=cv.width,H=cv.height,padL=34,padB=26,padT=12;
  ctx.clearRect(0,0,W,H);
  const x=t=>padL+t/TOTAL*(W-padL-8);
  const y=v=>padT+(100-v)/100*(H-padT-padB);

  ctx.fillStyle="rgba(231,238,246,0.10)";
  ctx.fillRect(padL,y(TARGET_HI),W-padL-8,y(TARGET_LO)-y(TARGET_HI));
  ctx.strokeStyle="rgba(231,238,246,0.25)";ctx.lineWidth=1;
  [40,60].forEach(v=>{ctx.beginPath();ctx.moveTo(padL,y(v));ctx.lineTo(W-8,y(v));ctx.stroke();});

  // границы этапов
  ctx.strokeStyle="rgba(255,255,255,0.12)";ctx.setLineDash([4,4]);
  [STAGE.induction,STAGE.maintenance].forEach(t=>{ctx.beginPath();ctx.moveTo(x(t),padT);ctx.lineTo(x(t),H-padB);ctx.stroke();});
  ctx.setLineDash([]);

  ctx.fillStyle="#8fa4ba";ctx.font="11px system-ui";ctx.textAlign="right";
  [0,40,60,100].forEach(v=>ctx.fillText(v,padL-6,y(v)+4));
  ctx.textAlign="center";
  ctx.fillText("Индукция",x(17),H-8);
  ctx.fillText("Поддержание",x(90),H-8);
  ctx.fillText("Пробуждение",x(162),H-8);

  results.forEach(r=>{
    ctx.strokeStyle=COLORS[r.p.key];ctx.lineWidth=2.4;ctx.lineJoin="round";
    ctx.beginPath();
    r.series.forEach((s,i)=> i%2? ctx.lineTo(x(s.t),y(s.obs)) : (i===0?ctx.moveTo(x(s.t),y(s.obs)):ctx.lineTo(x(s.t),y(s.obs))));
    ctx.stroke();
  });
}

/* ------------------------- Инициализация ------------------------- */
function init(){
  buildPatientCards();

  $("#btn-start").addEventListener("click",()=>{ buildPatientCards(); showScreen("screen-select"); });
  $("#btn-random").addEventListener("click",()=> startGame(PATIENTS[Math.floor(Math.random()*PATIENTS.length)]));
  $("#infusion").addEventListener("input",onSlider);
  $("#btn-pause").addEventListener("click",togglePause);
  $("#btn-stop").addEventListener("click",stopInfusion);
  $("#btn-finish").addEventListener("click",()=>{ if(game && !game.finished) endGame(); });
  $("#btn-restart").addEventListener("click",restartGame);
  $("#btn-to-compare").addEventListener("click",buildCompare);
  $("#btn-replay-again").addEventListener("click",()=>{ cancelAnimationFrame(raf); game=null; showScreen("screen-intro"); });

  $$("[data-open-model]").forEach(b=>b.addEventListener("click",openModal));
  $$("[data-close-model]").forEach(b=>b.addEventListener("click",closeModal));
  document.addEventListener("keydown",e=>{ if(e.key==="Escape") closeModal(); });
}

document.addEventListener("DOMContentLoaded",init);
