/* ============================================================
   Wake on Time — educational PK/PD simulator
   Vanilla JS. No dependencies. Abstract, dimensionless units.
   NOT for clinical use.
   ============================================================ */
(function () {
  "use strict";

  const $  = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---- deterministic pseudo-random (per patient seed) ---- */
  function makeRng(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  const fmtTime = (t) => {
    t = Math.max(0, Math.floor(t));
    const m = Math.floor(t / 60);
    const s = t % 60;
    return m + ":" + String(s).padStart(2, "0");
  };

  /* ============================================================
     Model parameters — dimensionless & educational
     ============================================================ */
  const MAX_RATE   = 6;    // infusion units/sec at 100%
  const BOLUS      = 10;   // instant units added to central pool
  const CONC_SCALE = 10;   // display scale for Cp/Ce on the 0–100 timeline
  const DURATION   = 180;  // simulated seconds
  const TIME_ACCEL = 1.5;  // simulated seconds per real second

  const PHASES = [
    { name: "Induction", start: 0,   end: 30,  instruction: "Bring the patient into the target range." },
    { name: "Procedure", start: 30,  end: 120, instruction: "Keep the response stable during the procedure." },
    { name: "Recovery",  start: 120, end: 180, instruction: "Stop the infusion and wake the patient on time." }
  ];

  const POP_EC50 = 3.2; // population estimate

  // hidden patient presets (labels revealed only at the end)
  const PATIENTS = [
    { // Patient 01 — typical, close to population
      key: "typical", label: "Close to the population estimate", seed: 101,
      V1: 6.0, k10: 0.12, k12: 0.13, k21: 0.09, k13: 0.035, k31: 0.006, ke0: 0.16, EC50: 3.2, gamma: 1.9
    },
    { // Patient 02 — sensitive, slow to equilibrate & recover
      key: "sensitive", label: "High sensitivity, delayed recovery", seed: 202,
      V1: 5.2, k10: 0.085, k12: 0.13, k21: 0.08, k13: 0.035, k31: 0.005, ke0: 0.12, EC50: 2.2, gamma: 2.0
    },
    { // Patient 03 — less sensitive, fast recovery
      key: "resistant", label: "Weaker response, faster recovery", seed: 303,
      V1: 6.6, k10: 0.17, k12: 0.13, k21: 0.10, k13: 0.035, k31: 0.007, ke0: 0.20, EC50: 4.6, gamma: 1.8
    }
  ];

  /* ---- one integration step of the 3-compartment + effect model ---- */
  function step(state, p, input, dt) {
    const { A1, A2, A3, Ce } = state;
    const dA1 = input - (p.k10 + p.k12 + p.k13) * A1 + p.k21 * A2 + p.k31 * A3;
    const dA2 = p.k12 * A1 - p.k21 * A2;
    const dA3 = p.k13 * A1 - p.k31 * A3;
    const nA1 = Math.max(0, A1 + dA1 * dt);
    const nA2 = Math.max(0, A2 + dA2 * dt);
    const nA3 = Math.max(0, A3 + dA3 * dt);
    const Cp  = nA1 / p.V1;
    const nCe = Math.max(0, Ce + p.ke0 * (Cp - Ce) * dt);
    return { A1: nA1, A2: nA2, A3: nA3, Ce: nCe, Cp };
  }

  const effectOf = (Ce, EC50, gamma) => {
    const c = Math.pow(Ce, gamma);
    return c / (Math.pow(EC50, gamma) + c);
  };
  const indexOf = (Ce, EC50, gamma) => 100 * (1 - effectOf(Ce, EC50, gamma));

  // stimulus arousal bump (procedure), decays; increases displayed index
  function stimulusArousal(t) {
    const peak = 74;              // stimulus centred here
    if (t < 66 || t > 96) return 0;
    const d = t - peak;
    return 16 * Math.exp(-(d * d) / 90);
  }

  /* ---- offline forward simulation (for prediction + compare) ---- */
  function simulate(p, protocol, duration, dt, withNoise) {
    let st = { A1: 0, A2: 0, A3: 0, Ce: 0, Cp: 0 };
    const rng = withNoise ? makeRng(p.seed) : null;
    const out = [];
    const n = Math.round(duration / dt);
    for (let i = 0; i <= n; i++) {
      const t = i * dt;
      const inf = clamp(protocol(t), 0, 100);
      st = step(st, p, (inf / 100) * MAX_RATE, dt);
      let idx = indexOf(st.Ce, p.EC50, p.gamma) + stimulusArousal(t);
      if (rng) idx += (rng() - 0.5) * 2.2; // small deterministic observation error
      idx = clamp(idx, 0, 100);
      out.push({ t, inf, cp: st.Cp, ce: st.Ce, index: idx });
    }
    return out;
  }

  /* ============================================================
     Screen router
     ============================================================ */
  const screens = {};
  $$(".screen").forEach((el) => (screens[el.dataset.screen] = el));
  let currentScreen = "intro";

  function goto(name) {
    if (!screens[name]) return;
    if (name === currentScreen && !screens[name].hidden) return;
    Object.values(screens).forEach((el) => {
      el.hidden = true;
      el.classList.remove("is-active");
    });
    const el = screens[name];
    el.hidden = false;
    void el.offsetWidth;
    el.classList.add("is-active");
    currentScreen = name;
    window.scrollTo(0, 0);

    if (name === "or") enterOR();
    if (name === "compare") enterCompare();
    if (name === "outcome") renderOutcome();
    // move focus to the new screen for keyboard/AT users
    const h = el.querySelector("h1, h2, .panel__title");
    if (h) { h.setAttribute("tabindex", "-1"); h.focus({ preventScroll: true }); }
  }

  $$("[data-goto]").forEach((b) => b.addEventListener("click", () => goto(b.dataset.goto)));

  /* ============================================================
     Patient selection
     ============================================================ */
  let chosenPatientIdx = 0;
  const cards = $$(".patient-card");
  cards.forEach((card) => {
    card.addEventListener("click", () => selectPatient(+card.dataset.patient));
  });
  $("[data-random-patient]").addEventListener("click", () => {
    selectPatient(Math.floor(Math.random() * PATIENTS.length));
  });
  function selectPatient(idx) {
    chosenPatientIdx = idx;
    cards.forEach((c) => c.setAttribute("aria-checked", String(+c.dataset.patient === idx)));
    setTimeout(() => goto("or"), 180);
  }

  /* ============================================================
     Live simulation state
     ============================================================ */
  const sim = {
    patient: PATIENTS[0],
    state: { A1: 0, A2: 0, A3: 0, Ce: 0, Cp: 0 },
    t: 0,
    running: false,
    infusion: 0,
    bolusQueue: 0,
    index: 100,
    history: [],       // sampled { t, inf, cp, ce, index }
    observations: [],  // { ce, index } collected for MAP
    lastObsT: -999,
    lastSampleT: -1,
    rng: makeRng(101),
    prediction: { mode: "population", ec50: POP_EC50, band: 15, curve: null },
    events: [],        // user decisions / sim events { t, label }
    changedDoseEarly: false,
    finished: false
  };

  function resetSim() {
    sim.patient = PATIENTS[chosenPatientIdx];
    sim.state = { A1: 0, A2: 0, A3: 0, Ce: 0, Cp: 0 };
    sim.t = 0;
    sim.running = false;
    sim.infusion = 0;
    sim.bolusQueue = 0;
    sim.index = 100;
    sim.history = [];
    sim.observations = [];
    sim.lastObsT = -999;
    sim.lastSampleT = -1;
    sim.rng = makeRng(sim.patient.seed);
    sim.prediction = { mode: "population", ec50: POP_EC50, band: 15, curve: null };
    sim.events = [];
    sim.changedDoseEarly = false;
    sim.finished = false;
  }

  /* ---- OR DOM refs ---- */
  const el = {
    phaseName: $("[data-phase-name]"), instruction: $("[data-instruction]"),
    phaseDot: $("[data-phase-dot]"), clock: $("[data-clock]"),
    cp: $("[data-cp]"), ce: $("[data-ce]"), flowNote: $("[data-flow-note]"),
    infuseFill: $("[data-infuse-fill]"), bloodOrb: $("[data-blood-orb]"), brainOrb: $("[data-brain-orb]"),
    particles: $("[data-particles]"),
    index: $("[data-index]"), stateTag: $("[data-state-tag]"), monitor: $(".panel--monitor"),
    wave: $("[data-wave]"),
    infusionSlider: $("[data-infusion]"), infusionOut: $("[data-infusion-out]"),
    toggleRun: $("[data-toggle-run]"), stopInfusion: $("[data-stop-infusion]"), bolus: $("[data-bolus]"),
    askPop: $("[data-ask-population]"), updatePatient: $("[data-update-patient]"), obsHint: $("[data-obs-hint]"),
    timeline: $("[data-timeline]"), predBadge: $("[data-pred-badge]"), predDesc: $("[data-pred-desc]"),
    restart: $("[data-restart]"), finish: $("[data-finish]")
  };

  const waveCtx = el.wave.getContext("2d");
  const tlCtx = el.timeline.getContext("2d");

  /* ---- state classification ---- */
  function classify(idx) {
    if (idx >= 80) return { key: "awake",   tag: "Awake / recovering", cls: "" };
    if (idx >= 60) return { key: "light",   tag: "Light",              cls: "is-light" };
    if (idx >= 40) return { key: "target",  tag: "In target range",    cls: "is-target" };
    if (idx >= 25) return { key: "deep",    tag: "Deep",               cls: "is-deep" };
    return           { key: "toodeep", tag: "Excessively deep",   cls: "is-toodeep" };
  }

  function currentPhase(t) {
    return PHASES.find((p) => t >= p.start && t < p.end) || PHASES[PHASES.length - 1];
  }

  /* ============================================================
     Controls
     ============================================================ */
  el.infusionSlider.addEventListener("input", () => {
    const prev = sim.infusion;
    sim.infusion = +el.infusionSlider.value;
    el.infusionOut.textContent = sim.infusion + "%";
    updateSyringe();
    // "changed dose before previous effect arrived" — Cp still well ahead of Ce
    if (sim.running && sim.infusion > prev + 4 && (sim.state.Cp - sim.state.Ce) > 0.6) {
      flash("You changed the dose before the previous effect arrived.");
      sim.changedDoseEarly = true;
      logEvent("dose ↑ early");
    }
  });

  el.toggleRun.addEventListener("click", () => {
    if (sim.finished) return;
    sim.running = !sim.running;
    el.toggleRun.setAttribute("aria-pressed", String(sim.running));
    el.toggleRun.textContent = sim.running ? "Pause" : (sim.t > 0 ? "Resume" : "Start");
    if (sim.running) lastTs = performance.now();
  });

  el.stopInfusion.addEventListener("click", () => {
    sim.infusion = 0;
    el.infusionSlider.value = 0;
    el.infusionOut.textContent = "0%";
    updateSyringe();
    logEvent("infusion stopped");
    flash("Infusion stopped. Watch how slowly the effect site follows.");
  });

  el.bolus.addEventListener("click", () => {
    sim.bolusQueue += BOLUS;
    logEvent("bolus");
    pulseOrb(el.bloodOrb);
    flash("Small bolus given — plasma rises quickly, the effect site lags behind.");
  });

  el.askPop.addEventListener("click", () => {
    sim.prediction.mode = "population";
    computePrediction();
    setPredictionUI();
    flash("The population model projects a likely path — but with wide uncertainty.");
  });

  el.updatePatient.addEventListener("click", () => {
    if (sim.observations.length < 3) return;
    runMAP();
    sim.prediction.mode = "patient";
    computePrediction();
    setPredictionUI();
  });

  el.restart.addEventListener("click", () => { resetSim(); syncControls(); enterOR(); });
  el.finish.addEventListener("click", () => finishProcedure(true));

  function updateSyringe() {
    const full = 58, top = 26;
    const h = (sim.infusion / 100) * full;
    el.infuseFill.setAttribute("height", h.toFixed(1));
    el.infuseFill.setAttribute("y", (top + (full - h)).toFixed(1));
  }

  function syncControls() {
    el.infusionSlider.value = sim.infusion;
    el.infusionOut.textContent = sim.infusion + "%";
    el.toggleRun.setAttribute("aria-pressed", "false");
    el.toggleRun.textContent = "Start";
    el.updatePatient.disabled = true;
    el.obsHint.textContent = "Observations collected: 0 / 3";
    updateSyringe();
  }

  let flashTimer = null;
  function flash(msg) {
    el.flowNote.textContent = msg;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { if (el.flowNote.textContent === msg) el.flowNote.textContent = ""; }, 4200);
  }
  function logEvent(label) { sim.events.push({ t: sim.t, label }); }

  function pulseOrb(orb) {
    if (reduceMotion) return;
    orb.animate(
      [{ transform: "scale(1)" }, { transform: "scale(1.12)" }, { transform: "scale(1)" }],
      { duration: 700, easing: "ease-out", transformOrigin: "center" }
    );
  }

  /* ============================================================
     Enter operating room
     ============================================================ */
  function enterOR() {
    resetSim();
    syncControls();
    buildParticles();
    computePrediction();
    setPredictionUI();
    el.flowNote.textContent = "";
    renderMonitor(true);
    renderTimeline();
    updatePhaseUI();
  }

  function updatePhaseUI() {
    const ph = currentPhase(sim.t);
    el.phaseName.textContent = ph.name;
    el.instruction.textContent = ph.instruction;
    const c = ph.name === "Recovery" ? "var(--amber)" : "var(--cyan)";
    el.phaseDot.style.background = c;
    el.phaseDot.style.boxShadow = "0 0 14px " + c;
  }

  /* ---- observations & MAP ---- */
  function maybeObserve() {
    if (sim.t - sim.lastObsT >= 14 && sim.state.Ce > 0.25 && sim.running) {
      sim.lastObsT = sim.t;
      const noisy = clamp(sim.index + (sim.rng() - 0.5) * 2.4, 0, 100);
      sim.observations.push({ ce: sim.state.Ce, index: noisy });
      el.obsHint.textContent = "Observations collected: " + Math.min(sim.observations.length, 9) + " / 3";
      if (sim.observations.length >= 3 && el.updatePatient.disabled) {
        el.updatePatient.disabled = false;
        el.obsHint.textContent = "Enough observations — you can personalize the model.";
        pulseOrb(el.brainOrb);
      }
    }
  }

  function runMAP() {
    const obs = sim.observations;
    const g = sim.patient.gamma; // use nominal gamma for the concentration→effect mapping
    const lambda = 2.6;          // soft penalty toward population EC50
    let best = { ec50: POP_EC50, err: Infinity };
    for (let ec = 1.5; ec <= 6.0; ec += 0.1) {
      let err = 0;
      for (const o of obs) {
        const pred = indexOf(o.ce, ec, g);
        err += (pred - o.index) * (pred - o.index);
      }
      err += lambda * (ec - POP_EC50) * (ec - POP_EC50);
      if (err < best.err) best = { ec50: ec, err };
    }
    sim.prediction.ec50 = best.ec50;
    // narrow band with more (and more informative) observations
    sim.prediction.band = clamp(14 - sim.observations.length * 1.7, 4, 14);
  }

  /* ---- forward prediction from the current state ---- */
  function computePrediction() {
    const p = sim.patient;
    const ec50 = sim.prediction.ec50;
    const g = p.gamma;
    let st = Object.assign({}, sim.state);
    const dt = 0.5;
    const hold = sim.infusion;
    const curve = [];
    for (let t = sim.t; t <= DURATION; t += dt) {
      st = step(st, p, (hold / 100) * MAX_RATE, dt);
      let idx = indexOf(st.Ce, ec50, g) + stimulusArousal(t);
      curve.push({ t, index: clamp(idx, 0, 100) });
    }
    sim.prediction.curve = curve;
  }

  function setPredictionUI() {
    const isPatient = sim.prediction.mode === "patient";
    el.predBadge.textContent = isPatient ? "Patient-specific prediction" : "Population prediction";
    el.predBadge.classList.toggle("is-patient", isPatient);
    if (isPatient) {
      const dir = sim.prediction.ec50 < POP_EC50 - 0.15 ? "more sensitive than the population average"
                : sim.prediction.ec50 > POP_EC50 + 0.15 ? "less sensitive than the population average"
                : "close to the population average";
      el.predDesc.textContent = "The model has updated its estimate of patient sensitivity — this patient appears " + dir + ". The band is narrower, but not guaranteed correct.";
    } else {
      el.predDesc.textContent = "A population model starts the prediction. Its uncertainty is wide until this patient is observed.";
    }
  }

  /* ============================================================
     Rendering — patient monitor waveform
     ============================================================ */
  let wavePhase = 0;
  function renderMonitor(force) {
    const cls = classify(sim.index);
    el.index.textContent = Math.round(sim.index);
    el.stateTag.textContent = cls.tag;
    el.monitor.className = "panel panel--monitor monitor " + cls.cls;

    const w = el.wave.width, h = el.wave.height;
    waveCtx.clearRect(0, 0, w, h);

    // deeper (lower index) -> flatter, slower line; lighter -> livelier
    const depth = clamp(sim.index / 100, 0, 1);
    const amp = lerp(6, h * 0.32, depth);
    const freq = lerp(0.02, 0.06, depth);
    const color = cls.key === "toodeep" ? "#e0603f"
                : cls.key === "deep" ? "#e0864f"
                : cls.key === "target" ? "#5fd0d8"
                : cls.key === "light" ? "#e8c24f" : "#8fe3ea";

    waveCtx.lineWidth = 1.6;
    waveCtx.strokeStyle = color;
    waveCtx.shadowColor = color;
    waveCtx.shadowBlur = reduceMotion ? 0 : 8;
    waveCtx.beginPath();
    for (let x = 0; x <= w; x += 2) {
      const n = Math.sin(x * freq + wavePhase) * 0.7
              + Math.sin(x * freq * 2.3 + wavePhase * 1.7) * 0.3;
      const spike = (Math.sin(x * 0.5 + wavePhase * 3) > 0.985) ? -amp * 0.5 * depth : 0;
      const y = h / 2 + n * amp + spike;
      x === 0 ? waveCtx.moveTo(x, y) : waveCtx.lineTo(x, y);
    }
    waveCtx.stroke();
    waveCtx.shadowBlur = 0;
  }

  /* ---- flow particles (blood -> brain) ---- */
  const particles = [];
  function buildParticles() {
    el.particles.innerHTML = "";
    particles.length = 0;
    const N = 7;
    for (let i = 0; i < N; i++) {
      const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("class", "flow__particle");
      c.setAttribute("r", "3");
      el.particles.appendChild(c);
      particles.push({ node: c, pos: i / N });
    }
  }
  function renderParticles(dtReal) {
    const x0 = 142, x1 = 238, y = 150;
    const speed = 0.12 + (sim.infusion / 100) * 0.5;
    const alpha = clamp(sim.infusion / 100, 0.08, 1);
    for (const pt of particles) {
      if (!reduceMotion) pt.pos += speed * dtReal;
      if (pt.pos > 1) pt.pos -= 1;
      pt.node.setAttribute("cx", lerp(x0, x1, pt.pos).toFixed(1));
      pt.node.setAttribute("cy", (y + Math.sin(pt.pos * Math.PI) * -2).toFixed(1));
      pt.node.setAttribute("opacity", (alpha * (0.4 + 0.6 * Math.sin(pt.pos * Math.PI))).toFixed(2));
    }
    // orb intensity reflects concentration
    el.bloodOrb.setAttribute("fill-opacity", clamp(0.3 + sim.state.Cp / 8, 0.3, 1).toFixed(2));
    el.brainOrb.setAttribute("fill-opacity", clamp(0.3 + sim.state.Ce / 8, 0.3, 1).toFixed(2));
  }

  /* ============================================================
     Timeline chart
     ============================================================ */
  function renderTimeline() {
    const c = el.timeline, ctx = tlCtx;
    const W = c.width, H = c.height;
    const padL = 44, padR = 16, padT = 16, padB = 28;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    ctx.clearRect(0, 0, W, H);

    const X = (t) => padL + (t / DURATION) * plotW;
    const Y = (v) => padT + (1 - v / 100) * plotH; // 0–100 axis

    // target band 40–60
    ctx.fillStyle = "rgba(95, 208, 216, 0.10)";
    ctx.fillRect(padL, Y(60), plotW, Y(40) - Y(60));
    ctx.strokeStyle = "rgba(95, 208, 216, 0.35)";
    ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, Y(60)); ctx.lineTo(W - padR, Y(60)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(padL, Y(40)); ctx.lineTo(W - padR, Y(40)); ctx.stroke();
    ctx.setLineDash([]);

    // axis labels
    ctx.fillStyle = "rgba(242,237,227,0.4)";
    ctx.font = "11px 'IBM Plex Mono', monospace";
    ctx.textAlign = "right";
    [0, 25, 50, 75, 100].forEach((v) => { ctx.fillText(v, padL - 8, Y(v) + 4); });
    ctx.textAlign = "center";

    // phase boundaries
    PHASES.forEach((ph) => {
      const x = X(ph.start);
      ctx.strokeStyle = "rgba(180,210,220,0.14)";
      ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + plotH); ctx.stroke();
      ctx.fillStyle = "rgba(242,237,227,0.4)";
      ctx.fillText(ph.name, X((ph.start + ph.end) / 2), padT + plotH + 20);
    });
    // procedure window shading
    ctx.fillStyle = "rgba(255,255,255,0.02)";
    ctx.fillRect(X(30), padT, X(120) - X(30), plotH);

    const hist = sim.history;

    // prediction band (future) — drawn behind traces
    if (sim.prediction.curve && sim.prediction.curve.length) {
      const band = sim.prediction.band;
      const isPat = sim.prediction.mode === "patient";
      const col = isPat ? "232,194,79" : "95,208,216";
      ctx.fillStyle = "rgba(" + col + ",0.14)";
      ctx.beginPath();
      const cv = sim.prediction.curve;
      cv.forEach((pt, i) => { const x = X(pt.t), y = Y(clamp(pt.index + band, 0, 100)); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      for (let i = cv.length - 1; i >= 0; i--) { const pt = cv[i]; ctx.lineTo(X(pt.t), Y(clamp(pt.index - band, 0, 100))); }
      ctx.closePath(); ctx.fill();
      // centre dashed line
      ctx.strokeStyle = "rgba(" + col + ",0.7)";
      ctx.setLineDash([5, 5]); ctx.lineWidth = 1.5;
      ctx.beginPath();
      cv.forEach((pt, i) => { const x = X(pt.t), y = Y(pt.index); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.stroke(); ctx.setLineDash([]);
    }

    if (hist.length > 1) {
      const trace = (key, color, scale) => {
        ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath();
        hist.forEach((pt, i) => {
          const v = scale ? clamp(pt[key] * CONC_SCALE, 0, 100) : pt[key];
          const x = X(pt.t), y = Y(v);
          i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        });
        ctx.stroke();
      };
      // infusion (faint fill)
      ctx.fillStyle = "rgba(180,210,220,0.07)"; ctx.beginPath();
      ctx.moveTo(X(hist[0].t), Y(0));
      hist.forEach((pt) => ctx.lineTo(X(pt.t), Y(pt.inf)));
      ctx.lineTo(X(hist[hist.length - 1].t), Y(0)); ctx.closePath(); ctx.fill();

      trace("cp", "rgba(200,90,80,0.9)", true);     // plasma
      trace("ce", "rgba(95,208,216,0.95)", true);   // effect site
      trace("index", "rgba(232,194,79,0.95)", false); // hypnosis index

      // now marker
      const nx = X(sim.t);
      ctx.strokeStyle = "rgba(242,237,227,0.5)"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(nx, padT); ctx.lineTo(nx, padT + plotH); ctx.stroke();
    }

    // event markers
    sim.events.forEach((ev) => {
      const x = X(ev.t);
      ctx.fillStyle = "rgba(232,194,79,0.9)";
      ctx.beginPath(); ctx.arc(x, padT + 4, 3, 0, Math.PI * 2); ctx.fill();
    });
  }

  /* ============================================================
     Main loop
     ============================================================ */
  let lastTs = performance.now();
  let stimulusShown = false, delayNoteShown = false;

  function frame(ts) {
    const dtReal = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;

    if (currentScreen === "or") {
      if (sim.running && !sim.finished) advance(dtReal);
      renderParticles(dtReal);
      if (!reduceMotion) { wavePhase += dtReal * (2 + sim.index / 40); renderMonitor(); }
    }
    requestAnimationFrame(frame);
  }

  function advance(dtReal) {
    const simDt = dtReal * TIME_ACCEL;
    const subN = Math.max(1, Math.ceil(simDt / 0.05));
    const dt = simDt / subN;

    for (let i = 0; i < subN; i++) {
      let input = (sim.infusion / 100) * MAX_RATE;
      if (sim.bolusQueue > 0) { sim.state.A1 += sim.bolusQueue; sim.bolusQueue = 0; }
      sim.state = step(sim.state, sim.patient, input, dt);
      sim.t += dt;
      if (sim.t >= DURATION) { sim.t = DURATION; break; }
    }

    const arousal = stimulusArousal(sim.t);
    sim.index = clamp(indexOf(sim.state.Ce, sim.patient.EC50, sim.patient.gamma) + arousal, 0, 100);

    // readouts
    el.cp.textContent = sim.state.Cp.toFixed(2);
    el.ce.textContent = sim.state.Ce.toFixed(2);
    el.clock.textContent = fmtTime(sim.t);

    // phase
    updatePhaseUI();

    // sampling for the timeline
    if (sim.t - sim.lastSampleT >= 0.5) {
      sim.lastSampleT = sim.t;
      sim.history.push({ t: sim.t, inf: sim.infusion, cp: sim.state.Cp, ce: sim.state.Ce, index: sim.index });
      computePrediction();
      renderTimeline();
    }

    // contextual notes
    if (!delayNoteShown && sim.state.Cp - sim.state.Ce > 1.0 && sim.state.Ce < sim.state.Cp * 0.6) {
      flash("The drug is already in the blood. The effect is still developing.");
      delayNoteShown = true;
    }
    if (!stimulusShown && sim.t >= 66 && sim.t <= 96) {
      flash("Simulation event: surgical stimulus — the patient lightens briefly.");
      logEvent("surgical stimulus");
      stimulusShown = true;
    }

    maybeObserve();

    if (sim.t >= DURATION) finishProcedure(false);
  }

  /* ============================================================
     Outcome
     ============================================================ */
  function finishProcedure(early) {
    if (sim.finished) { goto("outcome"); return; }
    sim.finished = true;
    sim.running = false;
    el.toggleRun.setAttribute("aria-pressed", "false");
    el.toggleRun.textContent = "Start";
    computeStats();
    goto("outcome");
  }

  const stats = {};
  function computeStats() {
    const h = sim.history.filter((p) => p.t >= 30 && p.t <= 120); // procedure window
    const sample = 0.5;
    let inTarget = 0, tooLight = 0, tooDeep = 0, exposure = 0;
    sim.history.forEach((p) => { exposure += (p.inf / 100) * MAX_RATE * sample; });
    h.forEach((p) => {
      if (p.index >= 40 && p.index <= 60) inTarget += sample;
      if (p.index > 70) tooLight += sample;
      if (p.index < 25) tooDeep += sample;
    });
    const procDur = h.length * sample || 1;
    // recovery: first time after t=120 index climbs back above 80
    let recovery = null;
    for (const p of sim.history) {
      if (p.t >= 120 && p.index >= 80) { recovery = p.t - 120; break; }
    }
    stats.pctTarget = Math.round((inTarget / procDur) * 100);
    stats.tooLight = tooLight;
    stats.tooDeep = tooDeep;
    stats.recovery = recovery;
    stats.exposure = Math.round(exposure);
    stats.deepAtEnd = sim.index < 40;
  }

  function narrative() {
    const s = stats;
    if (s.pctTarget >= 70 && (s.recovery !== null && s.recovery <= 40))
      return "You held the effect site inside the target range and let it fall in time. Notice how you had to anticipate the delay rather than react to the plasma level.";
    if (sim.changedDoseEarly && s.tooDeep > 6)
      return "You reacted to the blood concentration, but the effect site was still rising. The delayed effect produced an overshoot, and the patient went deeper than intended.";
    if (s.recovery === null)
      return "The effect site was still elevated at the end. Plasma concentration was falling, but the brain effect had not yet caught up — recovery was slow.";
    if (s.tooLight > 30)
      return "The patient spent much of the procedure lighter than the target range. On this patient the same infusion produced a weaker effect than a population average would suggest.";
    if (s.tooDeep > 10)
      return "The effect site drifted deep. Once concentration accumulates, it takes time to clear — the response lags the dose in both directions.";
    return "A workable balance. The gap between plasma and effect-site concentration is the whole challenge: what you dose now is felt later.";
  }

  function renderOutcome() {
    if (!stats.pctTarget && stats.pctTarget !== 0) computeStats();
    $("[data-out-target]").textContent = stats.pctTarget;
    const bar = $("[data-out-target-bar]");
    requestAnimationFrame(() => { bar.style.width = stats.pctTarget + "%"; });
    $("[data-out-light]").textContent = fmtTime(stats.tooLight);
    $("[data-out-deep]").textContent = fmtTime(stats.tooDeep);
    $("[data-out-recovery]").textContent = stats.recovery === null ? "not yet" : fmtTime(stats.recovery);
    $("[data-out-exposure]").textContent = stats.exposure + " units";
    $("[data-out-narrative]").textContent = narrative();
  }

  /* ============================================================
     Compare screen — same protocol, three patients
     ============================================================ */
  let compareDone = false;
  function scriptedProtocol(t) {
    if (t < 22) return 78;      // induction push
    if (t < 120) return 44;     // maintenance
    return 0;                   // stop for recovery
  }

  function enterCompare() {
    const cards = $$("[data-compare-card]");
    const results = PATIENTS.map((p) => simulate(p, scriptedProtocol, DURATION, 0.5, true));
    // population reference (typical params, no noise)
    const ref = simulate(PATIENTS[0], scriptedProtocol, DURATION, 0.5, false);

    cards.forEach((card, i) => {
      const cv = card.querySelector("canvas");
      drawCompare(cv, results[i], ref, i);
    });

    // reveal lines
    const l1 = $("[data-reveal-1]"), l2 = $("[data-reveal-2]");
    l1.classList.remove("is-in"); l2.classList.remove("is-in");
    setTimeout(() => l1.classList.add("is-in"), reduceMotion ? 0 : 900);
    setTimeout(() => l2.classList.add("is-in"), reduceMotion ? 0 : 1500);

    // animated draw
    if (!reduceMotion) {
      let prog = 0;
      const anim = () => {
        prog += 0.02;
        cards.forEach((card, i) => drawCompare(card.querySelector("canvas"), results[i], ref, i, prog));
        if (prog < 1 && currentScreen === "compare") requestAnimationFrame(anim);
      };
      anim();
    }
  }

  function drawCompare(cv, data, ref, idx, prog) {
    const ctx = cv.getContext("2d");
    const W = cv.width, H = cv.height;
    const padL = 30, padR = 12, padT = 12, padB = 22;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    ctx.clearRect(0, 0, W, H);
    const X = (t) => padL + (t / DURATION) * plotW;
    const Y = (v) => padT + (1 - v / 100) * plotH;

    // target band
    ctx.fillStyle = "rgba(95,208,216,0.10)";
    ctx.fillRect(padL, Y(60), plotW, Y(40) - Y(60));

    // phase ticks
    ctx.fillStyle = "rgba(242,237,227,0.35)";
    ctx.font = "10px 'IBM Plex Mono', monospace"; ctx.textAlign = "center";
    ["Induction", "Procedure", "Recovery"].forEach((n, i) => {
      const mid = [15, 75, 150][i];
      ctx.fillText(n, X(mid), H - 6);
    });

    // reference (population) — faint
    ctx.strokeStyle = "rgba(242,237,227,0.28)"; ctx.setLineDash([4, 4]); ctx.lineWidth = 1.4;
    ctx.beginPath();
    ref.forEach((p, i) => { const x = X(p.t), y = Y(p.index); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke(); ctx.setLineDash([]);

    // patient index
    const colors = ["#5fd0d8", "#e0603f", "#e8c24f"];
    const p = prog == null ? 1 : clamp(prog, 0, 1);
    const cut = Math.floor(data.length * p);
    ctx.strokeStyle = colors[idx]; ctx.lineWidth = 2.4; ctx.shadowColor = colors[idx]; ctx.shadowBlur = 6;
    ctx.beginPath();
    for (let i = 0; i <= cut && i < data.length; i++) {
      const x = X(data[i].t), y = Y(data[i].index);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke(); ctx.shadowBlur = 0;
  }

  /* ============================================================
     Tab visibility — pause loop-driven advance
     ============================================================ */
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      sim._wasRunning = sim.running;
      sim.running = false;
    } else {
      lastTs = performance.now();
      if (sim._wasRunning && !sim.finished) {
        sim.running = true;
        el.toggleRun.setAttribute("aria-pressed", "true");
        el.toggleRun.textContent = "Pause";
      }
    }
  });

  /* keyboard: space toggles run when in OR and not typing in a control */
  document.addEventListener("keydown", (e) => {
    if (currentScreen !== "or") return;
    if (e.code === "Space" && e.target === document.body) {
      e.preventDefault(); el.toggleRun.click();
    }
  });

  /* ---- boot ---- */
  updateSyringe();
  requestAnimationFrame(frame);
})();
