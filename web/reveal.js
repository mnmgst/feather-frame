/* Feather Frame: the snap reveal.
   app.js calls:
     window.ffReveal.waiting(gradingEl)   when grading starts (quips + aperture under the photo)
     window.ffReveal.stopWaiting()        when grading ends (success or failure)
     window.ffReveal.play(resultEl, snap, { record, newSpecies, firstForPlayer, dexNo })
   play() owns the scorecard animation: rows tick in, rarity slam, total count-up, critique, celebrations.
   Rule #1: never break the scorecard. Any error jumps to the finished card. */
(() => {
  "use strict";

  const RARITY = { common: "Common", uncommon: "Uncommon", rare: "Rare", vagrant: "Vagrant" };
  const reduced = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };
  const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
  const fmtMult = (m) => String(+num(m, 1).toFixed(2)); // 1.25, 1.5, 2
  const ease = (p) => 1 - Math.pow(1 - p, 3);
  const cssVar = (name, fallback) => {
    try { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback; } catch { return fallback; }
  };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  // Chrome refuses (and logs) vibrate before the first tap; iOS has no vibrate at all
  const buzz = (pattern) => {
    try {
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
      navigator.vibrate?.(pattern);
    } catch { /* no buzz, no fuss */ }
  };
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

  // ---------------------------------------------------------------- waiting
  const QUIPS = [
    "Professor Wren is squinting at your photo…",
    "Squinting… is that a beak or a twig?",
    "Pro tip: birds in flight score up to 25 for pose.",
    "Rarity multipliers go up to ×2. Vagrants are gold dust!",
    "Consulting the field guide. And the other field guide.",
    "Tip: fill the frame. Framing is worth up to 25.",
    "Counting feathers… 1, 2, 3… oh bother, start again.",
    "Tip: a flock of the same species earns up to 15 bonus points.",
    "Polishing the monocle for a closer look…",
    "Tip: golden-hour light and natural habitat earn Style points.",
    "Cameos count! A photobombing squirrel is worth up to 15.",
    "Hmm. Hmmm. Hmmmmmmm. Fascinating.",
    "Tip: score 150 or more for a ✨ Golden Snap.",
    "Tip: photos of screens or zoo birds get ×0.5. Go outside!",
    "Checking for sharp eyes. The bird's, and yours.",
    "Your score is your best snap of each species. Collect them all!",
  ];

  let wait = null;

  function waiting(gradingEl) {
    try {
      stopWaiting();
      if (!gradingEl) return;
      const box = el("div", "ffr-wait");
      const bar = el("div", "ffr-progress"); bar.appendChild(el("i"));
      const rowEl = el("div", "ffr-quip-row");
      const iris = el("span", "ffr-iris"); iris.setAttribute("aria-hidden", "true");
      const quip = el("p", "ffr-quip"); quip.setAttribute("aria-live", "polite");
      rowEl.append(iris, quip); box.append(bar, rowEl);
      gradingEl.appendChild(box);
      gradingEl.classList.add("ffr-waiting");

      const list = [QUIPS[0], ...shuffle(QUIPS.slice(1))];
      let i = 0;
      quip.textContent = list[0];

      // the scan line sweeps the photo, not the text under it
      const img = gradingEl.querySelector("img");
      const measure = () => {
        try { const h = img?.getBoundingClientRect().height; if (h > 40) gradingEl.style.setProperty("--ffr-imgh", `${h}px`); } catch { /* keep default */ }
      };
      img?.addEventListener("load", measure);
      measure();
      requestAnimationFrame(() => requestAnimationFrame(() => box.classList.add("ffr-go"))); // start the progress fill

      const timer = setInterval(() => {
        measure();
        const next = () => { quip.textContent = list[++i % list.length]; };
        if (reduced()) return next();
        quip.classList.add("ffr-out");
        setTimeout(() => { next(); quip.classList.remove("ffr-out"); }, 220);
      }, 1600);
      wait = { gradingEl, box, timer, img, measure };
    } catch (e) {
      console.warn("ffReveal.waiting", e);
    }
  }

  function stopWaiting() {
    const w = wait; wait = null;
    if (!w) return;
    try {
      clearInterval(w.timer);
      w.img?.removeEventListener("load", w.measure);
      w.box.remove();
      w.gradingEl.classList.remove("ffr-waiting");
    } catch (e) { console.warn("ffReveal.stopWaiting", e); }
  }

  // ---------------------------------------------------------------- reveal
  let current = null; // the reveal in progress, so a new one can cancel it

  function play(root, snap, opts) {
    try { current?.cancel(); } catch { /* ignore */ }
    const s = snap || {};
    const o = opts || {};
    const card = root?.querySelector?.(".scorecard") || root?.querySelector?.(".card") || root;
    const r = { timers: [], rafs: [], done: false, celebrated: false };
    r.cancel = () => { r.timers.forEach(clearTimeout); r.rafs.forEach(cancelAnimationFrame); r.timers = []; r.rafs = []; };
    const ctx = { card, s, o, r, stamps: [], photoStamp: null };
    current = r;
    if (!card) return;
    try {
      prep(ctx);
      if (reduced()) return finish(ctx, true);
      ctx.onTap = () => finish(ctx, true);
      card.addEventListener("click", ctx.onTap);
      sequence(ctx);
      later(ctx, 8000, () => finish(ctx, true)); // watchdog: never leave a half-revealed card
    } catch (e) {
      console.warn("ffReveal.play", e);
      finish(ctx, true);
    }
  }

  // timers that die with the reveal and fall back to the end state if they throw
  function later(ctx, ms, fn) {
    ctx.r.timers.push(setTimeout(() => {
      try { fn(); } catch (e) { console.warn("ffReveal step", e); finish(ctx, true); }
    }, ms));
  }

  function tween(ctx, ms, onFrame, onDone) {
    const t0 = performance.now();
    const tick = (t) => {
      try {
        const p = Math.min(1, (t - t0) / ms);
        onFrame(ease(p));
        if (p < 1) ctx.r.rafs.push(requestAnimationFrame(tick));
        else onDone?.();
      } catch (e) { console.warn("ffReveal tween", e); finish(ctx, true); }
    };
    ctx.r.rafs.push(requestAnimationFrame(tick));
  }

  const rowNum = (row) => { const n = row.querySelector(".row-top b")?.firstChild; return n && n.nodeType === 3 ? n : null; };

  function prep(ctx) {
    const { card, s } = ctx;
    card.classList.add("ffr-card", "ffr-run");

    // show the photo instantly: the fresh upload may still be loading from storage, the local preview is already here
    const hero = card.querySelector(".hero");
    const preview = document.getElementById("previewImg");
    try { if (hero && !hero.complete && preview?.src?.startsWith("data:")) hero.src = preview.src; } catch { /* keep remote */ }

    // rows start at 0 (remember the real value for the end state)
    card.querySelectorAll(".row").forEach((row) => {
      const n = rowNum(row);
      if (n) { row.dataset.ffrVal = n.nodeValue.trim(); n.nodeValue = "0"; }
    });
    card.querySelectorAll(".row, .math, .total, .wren, .badges, .actions").forEach((e) => e.classList.add("ffr-h"));

    // stamps for the total row: rarity slam, penalty mini-stamp
    const total = card.querySelector(".total");
    if (s.is_bird && total) {
      const mult = num(s.rarity_multiplier, 1), pen = num(s.penalty_multiplier, 1);
      const box = el("div", "ffr-stamps");
      if (mult > 1) {
        const name = (RARITY[s.rarity] || "Rare").toUpperCase();
        ctx.stamps.push(box.appendChild(el("span", `ffr-stamp ffr-r-${s.rarity || "rare"}`, `×${fmtMult(mult)} ${name}!`)));
      }
      if (pen !== 1) {
        const f = s.flags || [];
        const icon = f.includes("screen") ? "📺" : f.includes("captive") ? "🔒" : f.includes("fake") ? "🎨" : "⚠️";
        ctx.stamps.push(box.appendChild(el("span", "ffr-stamp ffr-small", `${icon} ×${fmtMult(pen)}`)));
      }
      if (ctx.stamps.length) total.appendChild(box);
    }

    // stamp on the photo: golden snap, or the no-bird shrug
    const photoText = s.is_bird ? (s.golden ? "✨ Golden Snap" : null)
      : ["🤷 No bird?", "🧐 Bird?? Where?", "🪺 0 birds found"][Math.floor(Math.random() * 3)];
    if (photoText && hero) {
      const wrap = el("div", "ffr-hero-wrap");
      hero.before(wrap); wrap.appendChild(hero);
      ctx.photoStamp = wrap.appendChild(el("span", `ffr-stamp ffr-photo-stamp ${s.is_bird ? "ffr-gold" : "ffr-nobird"}`, photoText));
    }
  }

  function sequence(ctx) {
    const { card, s } = ctx;
    later(ctx, 250, () => scrollToScore(ctx));
    let t = 150;
    if (s.is_bird) {
      card.querySelectorAll(".row").forEach((row) => { later(ctx, t, () => revealRow(ctx, row)); t += 270; });
      t += 30;
      later(ctx, t, () => {
        card.querySelector(".math")?.classList.remove("ffr-h");
        card.querySelector(".total")?.classList.remove("ffr-h");
      });
      t += 250;
      ctx.stamps.forEach((st, i) => { later(ctx, t, () => slam(ctx, st, i === 0 ? 40 : 20)); t += i === 0 ? 420 : 300; });
      later(ctx, t, () => countTotal(ctx, 650));
      t += 680;
    } else {
      // the short, funny version: shrug stamp, a sad zero, the critique
      if (ctx.photoStamp) { later(ctx, t, () => slam(ctx, ctx.photoStamp, [20, 60, 20])); t += 450; }
      later(ctx, t, () => {
        const total = card.querySelector(".total");
        total?.classList.remove("ffr-h");
        const b = total?.querySelector("[data-count]");
        if (b) { b.textContent = String(num(b.dataset.count, 0)); b.classList.add("ffr-womp"); }
      });
      t += 450;
    }
    later(ctx, t, () => land(ctx));
    t += 250;
    later(ctx, t, () => card.querySelectorAll(".wren, .actions").forEach((e) => e.classList.remove("ffr-h")));
    t += 450;
    later(ctx, t, () => finish(ctx, false));
  }

  function scrollToScore({ card }) {
    const total = card.querySelector(".total");
    if (!total) return;
    const nav = document.querySelector(".tabs")?.offsetHeight || 0;
    const overflow = total.getBoundingClientRect().bottom + 16 - (window.innerHeight - nav);
    if (overflow > 0) window.scrollBy({ top: overflow, behavior: "smooth" });
  }

  function revealRow(ctx, row) {
    row.classList.remove("ffr-h");
    row.querySelector(".bar i")?.classList.add("go");
    const node = rowNum(row);
    const target = num(row.dataset.ffrVal, NaN);
    if (node && Number.isFinite(target)) {
      tween(ctx, 450, (p) => { node.nodeValue = String(Math.round(target * p)); });
      const max = num(row.querySelector(".row-top small")?.textContent?.replace("/", ""), 0);
      if (max && target / max >= 0.9) row.classList.add("ffr-hot");
    }
    buzz(15);
  }

  function slam(ctx, stamp, buzzPattern) {
    stamp.classList.add("ffr-slam");
    later(ctx, 190, () => {
      stamp.classList.add("ffr-on");
      const c = ctx.card;
      c.classList.remove("ffr-shake"); void c.offsetWidth; c.classList.add("ffr-shake");
      buzz(buzzPattern);
    });
  }

  function countTotal(ctx, ms) {
    const b = ctx.card.querySelector("[data-count]");
    if (!b) return;
    const target = num(b.dataset.count, num(ctx.s.total, 0));
    tween(ctx, ms, (p) => { b.textContent = String(Math.round(target * p)); }, () => {
      b.textContent = String(target);
      b.classList.add("ffr-pop");
    });
  }

  // the total has landed: badges, golden stamp, celebrations
  function land(ctx) {
    const { card, s } = ctx;
    card.querySelector(".badges")?.classList.remove("ffr-h");
    if (s.golden) {
      card.classList.add("ffr-golden");
      if (ctx.photoStamp) slam(ctx, ctx.photoStamp, [30, 40, 30]);
    }
    celebrate(ctx);
  }

  // end state: everything visible, bars full, numbers final. Safe to call any time, any number of times.
  function finish(ctx, instant) {
    const { r, card, s } = ctx;
    if (r.done) return;
    r.done = true;
    try { r.cancel(); } catch { /* ignore */ }
    if (card) {
      const each = (sel, fn) => { try { card.querySelectorAll(sel).forEach(fn); } catch (e) { console.warn("ffReveal end", e); } };
      try {
        if (instant) card.classList.add("ffr-instant");
        card.classList.remove("ffr-run", "ffr-shake");
        if (s.golden) card.classList.add("ffr-golden");
        if (ctx.onTap) card.removeEventListener("click", ctx.onTap);
      } catch (e) { console.warn("ffReveal end", e); }
      each(".ffr-h", (e) => e.classList.remove("ffr-h"));
      each(".bar i", (i) => i.classList.add("go"));
      each(".row", (row) => { const n = rowNum(row); if (n && row.dataset.ffrVal != null) n.nodeValue = row.dataset.ffrVal; });
      each("[data-count]", (b) => { b.textContent = String(b.dataset.count ?? s.total ?? 0); });
      each(".ffr-stamp", (st) => st.classList.add("ffr-on"));
    }
    try { celebrate(ctx); } catch (e) { console.warn("ffReveal celebrate", e); }
  }

  // ---------------------------------------------------------------- celebrations
  function celebrate(ctx) {
    const { r, s, o, card } = ctx;
    if (r.celebrated) return;
    r.celebrated = true;
    const bird = s.is_bird !== false;
    const golden = !!s.golden;
    if (bird && o.newSpecies) newSpeciesOverlay(ctx, golden);
    else {
      if (bird && o.firstForPlayer) toast("📖 Added to your Fielddex!");
      if (golden) confetti(GOLD(), { count: 130 });
    }
    if (o.record) card?.querySelector(".badge.rec")?.classList.add("ffr-pulse");
  }

  const THEME = () => [cssVar("--forest", "#1f3a2e"), cssVar("--moss", "#4f7a5a"), cssVar("--sage", "#a8c3a0"),
    cssVar("--amber", "#e0a030"), cssVar("--rust", "#c2552d"), cssVar("--sky", "#4a86b4"), cssVar("--cream", "#f7f2e7")];
  const GOLD = () => [cssVar("--amber", "#e0a030"), "#f6d365", "#fff1b8", "#c99a2e", "#ffe08a", cssVar("--cream", "#f7f2e7")];

  function newSpeciesOverlay(ctx, golden) {
    document.querySelector(".ffr-overlay")?.remove();
    const ov = el("div", `ffr-overlay${golden ? " ffr-gold" : ""}`);
    ov.setAttribute("role", "dialog");
    ov.setAttribute("aria-label", "New species");
    const rays = el("div", "ffr-rays"); rays.setAttribute("aria-hidden", "true");
    const box = el("div", "ffr-ns");
    box.appendChild(el("div", "ffr-ns-kicker", "🆕 NEW SPECIES!"));
    const src = ctx.card?.querySelector(".hero")?.src;
    if (src) { const im = el("img", "ffr-ns-img"); im.alt = ""; im.src = src; box.appendChild(im); }
    const no = num(ctx.o.dexNo, 0);
    if (no > 0) box.appendChild(el("div", "ffr-ns-no", `Fielddex #${String(no).padStart(3, "0")}`));
    box.appendChild(el("div", "ffr-ns-name", ctx.s.species_common || "A brand-new bird"));
    box.appendChild(el("div", "ffr-ns-sub", "First ever snapped in Feather Frame!"));
    box.appendChild(el("div", "ffr-ns-tap", "tap to continue"));
    ov.append(rays, box);
    document.body.appendChild(ov);
    const close = () => {
      if (!ov.isConnected || ov.classList.contains("ffr-bye")) return;
      ov.classList.add("ffr-bye");
      setTimeout(() => ov.remove(), reduced() ? 0 : 300);
    };
    ov.addEventListener("click", close);
    setTimeout(close, 2600);
    confetti(golden ? [...GOLD(), ...THEME()] : THEME(), { count: 170 });
    buzz([30, 50, 30, 50, 60]);
  }

  function toast(text) {
    document.querySelector(".ffr-toast")?.remove();
    const t = el("div", "ffr-toast", text);
    t.setAttribute("role", "status");
    document.body.appendChild(t);
    setTimeout(() => { t.classList.add("ffr-bye"); setTimeout(() => t.remove(), 320); }, 2400);
  }

  // Confetti: one canvas, two cannons from the bottom corners, removed when done
  let confettiStop = null;
  function confetti(colors, { count = 140, duration = 2600 } = {}) {
    if (reduced()) return;
    try {
      confettiStop?.();
      const W = window.innerWidth, H = window.innerHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const c = el("canvas", "ffr-confetti");
      c.setAttribute("aria-hidden", "true");
      c.width = W * dpr; c.height = H * dpr;
      c.style.width = `${W}px`; c.style.height = `${H}px`;
      document.body.appendChild(c);
      const g = c.getContext("2d");
      g.scale(dpr, dpr);
      const power = Math.max(0.8, Math.min(1.4, H / 900));
      const parts = Array.from({ length: count }, (_, i) => {
        const left = i % 2 === 0;
        const ang = ((left ? -62 : -118) + (Math.random() * 36 - 18)) * Math.PI / 180;
        const sp = (11 + Math.random() * 9) * power;
        return {
          x: left ? -8 : W + 8, y: H * 0.78, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
          w: 6 + Math.random() * 6, h: 8 + Math.random() * 8, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.35,
          flip: Math.random() * 6.28, vf: 0.08 + Math.random() * 0.12, round: Math.random() < 0.25,
          color: colors[i % colors.length], delay: Math.random() * 180,
        };
      });
      const t0 = performance.now();
      let last = t0, raf = 0;
      const stop = () => { cancelAnimationFrame(raf); c.remove(); if (confettiStop === stop) confettiStop = null; };
      confettiStop = stop;
      const frame = (t) => {
        const el2 = t - t0;
        const dt = Math.min(3, (t - last) / 16.67); last = t;
        if (el2 > duration) return stop();
        g.clearRect(0, 0, W, H);
        g.globalAlpha = el2 > duration - 500 ? Math.max(0, (duration - el2) / 500) : 1;
        for (const p of parts) {
          if (el2 < p.delay) continue;
          p.vx *= Math.pow(0.985, dt);
          p.vy = Math.min(p.vy * Math.pow(0.985, dt) + 0.38 * dt, 3.6);
          p.x += p.vx * dt; p.y += p.vy * dt;
          p.rot += p.vr * dt; p.flip += p.vf * dt;
          g.save();
          g.translate(p.x, p.y); g.rotate(p.rot); g.scale(1, Math.cos(p.flip));
          g.fillStyle = p.color;
          if (p.round) { g.beginPath(); g.arc(0, 0, p.w / 2, 0, 6.28); g.fill(); }
          else g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
          g.restore();
        }
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    } catch (e) {
      console.warn("ffReveal confetti", e);
      document.querySelectorAll(".ffr-confetti").forEach((x) => x.remove());
    }
  }

  window.ffReveal = { waiting, stopWaiting, play, confetti };
})();
