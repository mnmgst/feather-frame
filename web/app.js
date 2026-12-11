const SUPABASE_URL = "https://hyffhlusnbagcyhsvlpp.supabase.co";
const SUPABASE_KEY = "sb_publishable_XmPPsBMA8NhdKZXUsRCtyA_QQbybDSy"; // publishable: safe in the browser
// auth.js (window.ffAuth) owns the client and the login dialog
const sb = window.ffAuth?.sb || supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const imgUrl = (path) => `${SUPABASE_URL}/storage/v1/object/public/snaps/${path}`;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const RARITY = { common: "Common", uncommon: "Uncommon", rare: "Rare", vagrant: "Vagrant" };
const BEHAVIOR = {
  back_turned: "Back turned", perched: "Perched", facing_camera: "Facing camera", flight: "In flight",
  singing: "Singing", feeding: "Feeding", bathing: "Bathing", nesting: "Nesting", display: "Display", other_action: "In action",
};

// ---------- player (from auth) ----------
let player = null;
function setPlayer(name) {
  player = name;
  $("playerBtn").textContent = name ? `🧑‍🌾 ${name}` : "Log in";
}
setPlayer(null);
window.ffAuth?.ready.then(({ username }) => setPlayer(username));
window.ffAuth?.onChange(({ username }) => {
  setPlayer(username || null);
  if ($("tab-mine").classList.contains("active")) loadMine();
});
async function login() {
  const r = await window.ffAuth?.requireLogin?.().catch(() => null);
  if (r?.username) setPlayer(r.username);
  return !!r?.username;
}
// logged-out visitors can browse; the camera asks them to join first
document.querySelectorAll(".shutter, .link-btn:has(#fileInput2)").forEach((el) =>
  el.addEventListener("click", (e) => { if (!player) { e.preventDefault(); login(); } }));

$("playerBtn").addEventListener("click", () => {
  if (!player) { login(); return; }
  navTo("#/settings");
});

// ---------- tabs ----------
function go(tab) {
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.id === `tab-${tab}`));
  const navTab = { species: "dex", detail: null, player: "leaders", settings: null }[tab] ?? tab;
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.goto === navTab));
  if (tab === "dex") loadDex();
  if (tab === "leaders") loadLeaders();
  if (tab === "mine") loadMine();
  window.scrollTo(0, 0);
  if (tab === "map") window.ffMap ? window.ffMap.show($("mapWrap")) : ($("mapWrap").innerHTML = `<p class="muted">The map couldn't load. Check your connection.</p>`);
}

// ---------- routes: every page has a URL, so refresh, back and shared links work ----------
// #/  #/dex  #/leaders  #/species/<name>  #/snap/<id>  #/player/<name>
const TAB_ROUTE = { snap: "#/", dex: "#/dex", mine: "#/mine", map: "#/map", leaders: "#/leaders" };
function navTo(hash) {
  if (location.hash === hash || (hash === "#/" && !location.hash)) route();
  else location.hash = hash;
}
function route() {
  const [, page = "", ...rest] = (location.hash || "#/").slice(1).split("/");
  const arg = decodeURIComponent(rest.join("/"));
  if (page === "species" && arg) return openSpecies(arg);
  if (page === "snap" && arg) return openSnap(arg);
  if (page === "player" && arg) return openPlayer(arg);
  if (page === "settings") {
    go("settings");
    if (window.ffProfile) window.ffProfile.open($("settingsDetail"));
    else $("settingsDetail").innerHTML = `<p class="muted">Settings are coming soon.</p>`;
    return;
  }
  if (page === "dex" || page === "leaders" || page === "mine" || page === "map") return go(page);
  go("snap");
}
window.addEventListener("hashchange", route);

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-goto]");
  if (b) { navTo(TAB_ROUTE[b.dataset.goto] || "#/"); return; }
  const sp = e.target.closest("[data-species]");
  if (sp) { navTo(`#/species/${encodeURIComponent(sp.dataset.species)}`); return; }
  const pl = e.target.closest("[data-player]");
  if (pl) { navTo(`#/player/${encodeURIComponent(pl.dataset.player)}`); return; }
  const del = e.target.closest("[data-delete]");
  if (del) { e.stopPropagation(); deleteSnap(del); return; }
  const sn = e.target.closest("[data-snap]");
  if (sn) { navTo(`#/snap/${sn.dataset.snap}`); return; }
  if (e.target.closest("[data-goto-settings]")) { navTo("#/settings"); return; }
  if (e.target.closest("[data-back]")) {
    // back within the app if we navigated here; otherwise fall back to the Fielddex (e.g. after a refresh or shared link)
    if (navCount > 0) history.back(); else navTo("#/dex");
    return;
  }
  if (e.target.closest("#againBtn")) resetSnap();
});
let navCount = 0;
window.addEventListener("hashchange", () => navCount++);

// ---------- snapping ----------
async function resize(file, max = 1280) {
  const bmp = await createImageBitmap(file).catch(() => null);
  const src = bmp || await new Promise((res, rej) => {
    const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file);
  });
  const w = src.width, h = src.height, s = Math.min(1, max / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.round(w * s); c.height = Math.round(h * s);
  c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
  const dataUrl = c.toDataURL("image/jpeg", 0.85);
  return { dataUrl, base64: dataUrl.split(",")[1] };
}

// ---------- where & when the photo was taken ----------
// Resolve to fallback after ms, so a slow or stuck lookup can never block grading
const within = (p, ms, fallback = null) => Promise.race([Promise.resolve(p).catch(() => fallback), new Promise((r) => setTimeout(() => r(fallback), ms))]);
const round2 = (n) => Math.round(n * 100) / 100; // ~1 km: never send precise coordinates

// EXIF GPS and taken date from the original file (the canvas resize strips metadata). Works for JPEG and HEIC.
async function photoMeta(file) {
  if (!window.exifr) return {};
  const [gps, dates] = await Promise.all([
    within(exifr.gps(file), 3000),
    within(exifr.parse(file, ["DateTimeOriginal", "CreateDate"]), 3000),
  ]);
  const ok = gps && Number.isFinite(gps.latitude) && Number.isFinite(gps.longitude) && !(gps.latitude === 0 && gps.longitude === 0);
  const d = dates?.DateTimeOriginal || dates?.CreateDate;
  return {
    coords: ok ? { lat: round2(gps.latitude), lng: round2(gps.longitude) } : null,
    taken: d instanceof Date && !isNaN(d) ? d : null,
  };
}

// The phone's location, only for live camera captures. Denied, unavailable or slow -> null.
function deviceLocation() {
  if (!navigator.geolocation) return Promise.resolve(null);
  return within(new Promise((res) => navigator.geolocation.getCurrentPosition(
    (p) => res({ lat: round2(p.coords.latitude), lng: round2(p.coords.longitude) }),
    () => res(null),
    { timeout: 4000, maximumAge: 60000, enableHighAccuracy: false },
  )), 4500);
}

function resetSnap() {
  $("snapIntro").classList.remove("hidden");
  $("grading").classList.add("hidden");
  $("result").classList.add("hidden");
  $("fileInput").value = ""; $("fileInput2").value = "";
}

async function handleFile(file, { live = false } = {}) {
  if (!file) return;
  const devicePos = live ? deviceLocation() : Promise.resolve(null); // start right away, in parallel
  if (!player && !(await login())) return resetSnap();
  $("snapIntro").classList.add("hidden");
  $("result").classList.add("hidden");
  $("grading").classList.remove("hidden");
  window.ffReveal?.waiting?.($("grading")); // reveal.js: fun stuff during the ~5s wait
  try {
    const [meta, { dataUrl, base64 }] = await Promise.all([within(photoMeta(file), 3500, {}), resize(file)]);
    $("previewImg").src = dataUrl;
    let where = meta.coords ? { ...meta.coords, location_source: "photo_gps" } : null;
    if (!where) { const d = await devicePos; if (d) where = { ...d, location_source: "device" }; }
    const taken = meta.taken || (live ? new Date() : null);
    const res = await fetch(`${SUPABASE_URL}/functions/v1/grade`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${await window.ffAuth.getToken()}`,
      },
      body: JSON.stringify({
        image_base64: base64, media_type: "image/jpeg",
        lat: where?.lat ?? null, lng: where?.lng ?? null, location_source: where?.location_source ?? null,
        taken_at: taken ? taken.toISOString() : null,
      }),
    });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error || `HTTP ${res.status}`);
    window.ffReveal?.stopWaiting?.();
    showResult(out.snap, out.species_record, out);
  } catch (e) {
    window.ffReveal?.stopWaiting?.();
    $("grading").classList.add("hidden");
    $("result").innerHTML = `<div class="card err"><h3>Snap failed</h3><p>${esc(e.message)}</p><button id="againBtn" class="primary">Try again</button></div>`;
    $("result").classList.remove("hidden");
  }
}
$("fileInput").addEventListener("change", (e) => handleFile(e.target.files[0], { live: true }));
$("fileInput2").addEventListener("change", (e) => handleFile(e.target.files[0]));

function row(label, val, max, note = "") {
  const pct = max ? Math.round((val / max) * 100) : 0;
  return `<div class="row"><div class="row-top"><span>${label}${note ? ` <em>${esc(note)}</em>` : ""}</span><b>${val}<small>/${max}</small></b></div>
    <div class="bar"><i style="--w:${pct}%"></i></div></div>`;
}

function badges(s, record) {
  const b = [];
  if (s.golden) b.push(`<span class="badge gold">✨ Golden Snap</span>`);
  if (record) b.push(`<span class="badge rec">🏆 Species record!</span>`);
  if (s.rarity && s.rarity !== "common") b.push(`<span class="badge r-${s.rarity}">${RARITY[s.rarity]}</span>`);
  if (s.flags?.includes("screen")) b.push(`<span class="badge warn">📺 Screen snap ×0.5</span>`);
  if (s.flags?.includes("captive")) b.push(`<span class="badge warn">🔒 Captive ×0.5</span>`);
  if (s.flags?.includes("fake")) b.push(`<span class="badge warn">🎨 Not a real bird ×0.1</span>`);
  return b.join("");
}

// When the photo was taken (EXIF / camera), falling back to when it was uploaded
const snapTime = (s) => s.taken_at || s.created_at;
const shortDate = (ts) => {
  const d = new Date(ts);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
};
function takenHTML(s) {
  const t = new Date(snapTime(s));
  const full = `${t.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}, ${t.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
  if (!s.taken_at) return `📅 ${when(s.created_at)}`;
  const gap = Math.abs(new Date(s.created_at) - t) > 3600000;
  return `📅 Taken ${full}${gap ? ` <small class="muted">· uploaded ${when(s.created_at).split(" · ")[0]}</small>` : ""}`;
}
function placeHTML(s) {
  if (!s.photo_location) return `📍 ${esc(s.region || "Central Texas")} <small class="muted">(assumed)</small>`;
  const src = { photo_gps: "from photo GPS", device: "from your phone" }[s.location_source];
  return `📍 ${esc(s.photo_location)} <small class="muted">${src ? `· ${src}` : "(guessed from the photo)"}</small>`;
}

function when(ts) {
  const d = new Date(ts), mins = Math.round((Date.now() - d) / 60000);
  const rel = mins < 1 ? "just now" : mins < 60 ? `${mins} min ago` : mins < 1440 ? `${Math.round(mins / 60)} hr ago` : `${Math.round(mins / 1440)} days ago`;
  return `${rel} · ${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

// Shared scorecard: used for the fresh result and for the snap detail page
function scorecardHTML(s, { record = false, meta = false, actions = "" } = {}) {
  const title = s.is_bird ? esc(s.species_common) : "No bird found";
  const cameos = s.cameo_animals?.length ? s.cameo_animals.join(", ") : "";
  const conf = s.id_confidence && s.id_confidence !== "high" ? ` <span class="conf">(${esc(s.id_confidence)} confidence ID)</span>` : "";
  return `
    <div class="card scorecard">
      <img class="hero" src="${imgUrl(s.image_path)}" alt="${title}" />
      <div class="pad">
        <div class="species"><h2>${title}</h2>${s.species_scientific ? `<i>${esc(s.species_scientific)}</i>${conf}` : ""}</div>
        ${meta ? `<div class="meta">
          <div>🧑‍🌾 <button class="inline-link" data-player="${esc(s.player)}">${esc(s.player)}</button></div>
          <div>${takenHTML(s)}</div>
          <div>${placeHTML(s)}</div>
        </div>` : s.photo_location ? `<div class="loc">${placeHTML(s)}</div>` : ""}
        ${s.is_bird && s.species_common ? `<div class="types-slot" data-types-for="${esc(s.species_common)}"></div>` : ""}
        <div class="badges">${badges(s, record)}</div>
        ${s.is_bird ? `
        ${row("Framing", s.framing, 25)}
        ${row("Clarity", s.clarity, 20)}
        ${row("Pose", s.pose, 25, BEHAVIOR[s.behavior] || "")}
        ${row("Flock", s.flock, 15, s.bird_count > 1 ? `${s.bird_count} birds` : "")}
        ${row("Cameos", s.cameo, 15, cameos)}
        ${row("Style", s.style, 10, [s.flags?.includes("golden_hour") && "golden hour", s.flags?.includes("natural_habitat") && "natural habitat"].filter(Boolean).join(", "))}
        <div class="math">
          <span>Base <b>${s.base_score}</b></span>
          <span>× ${RARITY[s.rarity] || "Rarity"} <b>${Number(s.rarity_multiplier)}</b></span>
          ${Number(s.penalty_multiplier) !== 1 ? `<span>× Penalty <b>${Number(s.penalty_multiplier)}</b></span>` : ""}
        </div>` : ""}
        <div class="total"><span>Score</span><b data-count="${s.total}">0</b></div>
        <div class="wren"><div class="avatar">🐦</div><p><b>Professor Wren:</b> ${esc(s.critique)}</p></div>
        ${actions ? `<div class="actions">${actions}</div>` : ""}
      </div>
    </div>`;
}

// Fill in bird-type chips on a scorecard. Cached entries come straight from the table;
// a brand-new species gets its entry written by the species-info function (a few seconds).
async function fillTypes(root) {
  const slot = root.querySelector("[data-types-for]");
  if (!slot) return;
  const name = slot.dataset.typesFor;
  let { data: info } = await sb.from("species_info").select("species_common,bird_group,habitats").eq("species_common", name).maybeSingle();
  if (!info?.bird_group) {
    slot.innerHTML = `<span class="muted small-note">📖 Looking up bird type…</span>`;
    const res = await fetch(`${SUPABASE_URL}/functions/v1/species-info`, {
      method: "POST", headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY }, body: JSON.stringify({ name }),
    }).catch(() => null);
    info = res?.ok ? (await res.json()).info : null;
  }
  if (slot.isConnected) slot.innerHTML = typeChips(info);
}

function animateCard(root) {
  fillTypes(root);
  requestAnimationFrame(() => root.querySelectorAll(".bar i").forEach((i) => i.classList.add("go")));
  const el = root.querySelector("[data-count]"); if (!el) return;
  const target = +el.dataset.count, t0 = performance.now();
  const tick = (t) => { const p = Math.min(1, (t - t0) / 1200); el.textContent = Math.round(target * (1 - Math.pow(1 - p, 3))); if (p < 1) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}

function showResult(s, record, meta = {}) {
  $("grading").classList.add("hidden");
  $("result").innerHTML = scorecardHTML(s, {
    record,
    actions: `<button id="againBtn" class="primary">📷 Snap another</button>
      ${s.is_bird ? `<button class="ghost" data-species="${esc(s.species_common)}">Species leaderboard →</button>` : ""}`,
  });
  $("result").classList.remove("hidden");
  // reveal.js takes over the animation if loaded; otherwise the plain animation runs
  if (window.ffReveal?.play) {
    fillTypes($("result"));
    window.ffReveal.play($("result"), s, { record, newSpecies: !!meta.new_species, firstForPlayer: !!meta.first_for_player, dexNo: meta.dex_no ?? null });
  } else animateCard($("result"));
}

async function openSnap(id) {
  go("detail");
  $("snapDetail").innerHTML = `<p class="muted">Loading…</p>`;
  const { data: s, error } = await sb.from("snaps").select("*").eq("id", id).single();
  if (error) return ($("snapDetail").innerHTML = `<p class="err">${esc(error.message)}</p>`);
  // rank within species
  const { count } = s.species_common
    ? await sb.from("snaps").select("id", { count: "exact", head: true }).eq("species_common", s.species_common).gt("total", s.total)
    : { count: null };
  $("snapDetail").innerHTML = scorecardHTML(s, {
    record: count === 0,
    meta: true,
    actions: (s.is_bird ? `<button class="ghost" data-species="${esc(s.species_common)}">#${(count ?? 0) + 1} for ${esc(s.species_common)} · leaderboard →</button>` : "")
      + (s.user_id && s.user_id === window.ffAuth?.getUser?.()?.id ? `<button class="ghost danger" data-delete="${s.id}">🗑️ Delete this snap</button>` : ""),
  });
  animateCard($("snapDetail"));
}

// ---------- fielddex ----------
// Fielddex: load once per visit, then search/filter instantly in the browser
const dex = { rows: [], types: {}, podium: {}, mine: new Set(), q: "", filter: null, mineOnly: false };

async function loadDex() {
  if (!dex.rows.length) $("dexList").innerHTML = `<p class="muted">Loading…</p>`;
  const [{ data, error }, { data: infos }, { data: all }] = await Promise.all([
    sb.from("species_summary").select("*").order("dex_no", { ascending: true }),
    sb.from("species_info").select("species_common,bird_group,habitats"),
    // podium per species: each birder's best snap, top 3 birders
    sb.from("snaps").select("species_common,player,total").eq("is_bird", true).order("total", { ascending: false }).limit(2000),
  ]);
  if (error) return ($("dexList").innerHTML = `<p class="err">${esc(error.message)}</p>`);
  dex.podium = {};
  for (const r of all || []) {
    const p = (dex.podium[r.species_common] ||= []);
    if (p.length < 3 && !p.some((x) => x.player === r.player)) p.push(r);
  }
  dex.types = Object.fromEntries((infos || []).map((i) => [i.species_common, i]));
  dex.mine = new Set((all || []).filter((r) => r.player === player).map((r) => r.species_common));
  dex.rows = data || [];
  renderDexFilters();
  renderDex();
}

// what a species can be found by: names, scientific name, type labels, birders on its podium
function dexHaystack(s) {
  const t = dex.types[s.species_common];
  return [
    s.species_common, s.species_scientific, RARITY[s.rarity], dexNo(s.dex_no),
    t && GROUP[t.bird_group]?.[1], ...(t?.habitats || []).map((h) => HABITAT[h]?.[1]),
    ...(dex.podium[s.species_common] || []).map((r) => r.player),
  ].filter(Boolean).join(" ").toLowerCase();
}

function dexMatches(s) {
  const t = dex.types[s.species_common];
  if (dex.mineOnly && !dex.mine.has(s.species_common)) return false;
  if (dex.filter) {
    const [kind, key] = dex.filter.split(":");
    if (kind === "g" && t?.bird_group !== key) return false;
    if (kind === "h" && !(t?.habitats || []).includes(key)) return false;
  }
  const terms = dex.q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const hay = dexHaystack(s);
  return terms.every((w) => hay.includes(w));
}

function renderDexFilters() {
  const groups = new Set(), habs = new Set();
  for (const t of Object.values(dex.types)) { if (t.bird_group) groups.add(t.bird_group); (t.habitats || []).forEach((h) => habs.add(h)); }
  const chip = (key, label, color) =>
    `<button class="fchip ${dex.filter === key ? "on" : ""}" data-dex-filter="${key}" ${color ? `style="--c:${color}"` : ""}>${label}</button>`;
  $("dexFilters").innerHTML =
    (player ? `<button class="fchip mine ${dex.mineOnly ? "on" : ""}" data-dex-mine>✓ Caught by me</button>` : "") +
    [...groups].map((g) => chip(`g:${g}`, `${GROUP[g][0]} ${GROUP[g][1]}`, GROUP[g][2])).join("") +
    [...habs].map((h) => chip(`h:${h}`, `${HABITAT[h][0]} ${HABITAT[h][1]}`)).join("");
}

function renderDex() {
  const rows = dex.rows.filter(dexMatches);
  const filtered = dex.q || dex.filter || dex.mineOnly;
  $("dexCount").textContent = filtered ? `${rows.length} of ${dex.rows.length} species` : `${dex.rows.length} species discovered`;
  $("dexList").innerHTML = rows.length ? rows.map((s) => `
    <button class="dex-card ${dex.mine.has(s.species_common) ? "caught" : ""}" data-species="${esc(s.species_common)}">
      <img src="${imgUrl(s.top_image)}" alt="" loading="lazy" />
      <div><small class="dexno">${dexNo(s.dex_no)} ${typeChips(dex.types[s.species_common], { compact: true })}</small><b>${esc(s.species_common)}</b><small>${RARITY[s.rarity] || ""} · ${s.snap_count} snap${s.snap_count === 1 ? "" : "s"}</small>
      <span class="podium">${(dex.podium[s.species_common] || [{ player: s.top_player, total: s.top_score }]).map((r, i) =>
        `<span class="p${i + 1}">${["🥇", "🥈", "🥉"][i]} ${r.total} <em>${esc(r.player)}</em></span>`).join("")}</span></div>
      ${dex.mine.has(s.species_common) ? `<span class="tick">✓</span>` : ""}
    </button>`).join("")
    : dex.rows.length ? `<div class="card pad center"><p>No birds match${dex.q ? ` "<b>${esc(dex.q)}</b>"` : ""}. 🔭</p>
        <p class="muted">Nobody has caught it yet. Go be the first!</p><button class="ghost small" data-dex-clear>Clear search</button></div>`
    : `<p class="muted">No birds yet. Be the first!</p>`;
}

$("dexSearch").addEventListener("input", (e) => { dex.q = e.target.value.trim(); renderDex(); });
document.addEventListener("click", (e) => {
  const f = e.target.closest("[data-dex-filter]");
  if (f) { dex.filter = dex.filter === f.dataset.dexFilter ? null : f.dataset.dexFilter; renderDexFilters(); renderDex(); }
  if (e.target.closest("[data-dex-mine]")) { dex.mineOnly = !dex.mineOnly; renderDexFilters(); renderDex(); }
  if (e.target.closest("[data-dex-clear]")) { dex.q = ""; dex.filter = null; dex.mineOnly = false; $("dexSearch").value = ""; renderDexFilters(); renderDex(); }
});

// Bird types: group (one per species) and habitats (1-3)
const GROUP = {
  songbird: ["🎶", "Songbird", "#e0a030"], raptor: ["🦅", "Raptor", "#8a4b2a"], owl: ["🦉", "Owl", "#6b5a8e"],
  waterfowl: ["🦆", "Waterfowl", "#2f7d8a"], wader: ["🦩", "Wader", "#d0607a"], shorebird: ["🐚", "Shorebird", "#c29a5b"],
  seabird: ["🌊", "Seabird", "#3b6fa8"], woodpecker: ["🪵", "Woodpecker", "#a5452f"], hummingbird: ["🌺", "Hummingbird", "#c2408f"],
  gamebird: ["🦃", "Gamebird", "#8b6b3a"], dove: ["🕊️", "Dove", "#8e9aa6"], corvid: ["🐦‍⬛", "Corvid", "#2b2d33"],
  aerialist: ["💨", "Aerialist", "#4aa3c7"], parrot: ["🦜", "Parrot", "#3f9a4a"], other: ["🐦", "Bird", "#6b746e"],
};
const HABITAT = {
  forest: ["🌲", "Forest"], grassland: ["🌾", "Grassland"], wetland: ["💧", "Wetland"], coast: ["🏖️", "Coast"],
  desert: ["🌵", "Desert"], urban: ["🏙️", "Urban"], mountain: ["⛰️", "Mountain"],
};
function typeChips(i, { compact = false } = {}) {
  if (!i?.bird_group) return "";
  const [ge, gl, gc] = GROUP[i.bird_group] || GROUP.other;
  if (compact) return `<span class="type-icons"><span class="ti" style="--c:${gc}" data-tip="Bird type: ${gl}" aria-label="Bird type: ${gl}">${ge}</span>${(i.habitats || []).map((h) =>
    `<span class="ti hab" data-tip="Habitat: ${HABITAT[h]?.[1] || esc(h)}" aria-label="Habitat: ${HABITAT[h]?.[1] || esc(h)}">${HABITAT[h]?.[0] || ""}</span>`).join("")}</span>`;
  return `<div class="types"><span class="type" style="--c:${gc}">${ge} ${gl}</span>${(i.habitats || []).map((h) => `<span class="type hab">${HABITAT[h]?.[0] || ""} ${HABITAT[h]?.[1] || esc(h)}</span>`).join("")}</div>`;
}

const dexNo = (n) => (n ? `#${String(n).padStart(3, "0")}` : "");

async function openSpecies(name) {
  go("species");
  $("speciesDetail").innerHTML = `<p class="muted">Loading…</p>`;
  const [{ data: sum }, { data: snaps }, { data: info }] = await Promise.all([
    sb.from("species_summary").select("*").eq("species_common", name).maybeSingle(),
    sb.from("snaps").select("*").eq("species_common", name).order("total", { ascending: false }).limit(10),
    sb.from("species_info").select("*").eq("species_common", name).maybeSingle(),
  ]);
  const sci = sum?.species_scientific || snaps?.[0]?.species_scientific;
  $("speciesDetail").innerHTML = `
    <div class="card dex-entry">
      <div class="dex-hero">
        ${sum?.top_image ? `<img src="${imgUrl(sum.top_image)}" alt="${esc(name)}" />` : ""}
        <span class="dex-no">${dexNo(sum?.dex_no)}</span>
      </div>
      <div class="pad">
        <h2>${esc(name)}</h2>
        <p class="sci">${sci ? `<i>${esc(sci)}</i>` : ""}<span id="dexFamily">${info?.family ? ` · ${esc(info.family)}` : ""}</span></p>
        <div id="dexInfo">${info ? infoHTML(info, sum) : `<div class="dex-loading"><span class="pulse">📖 Professor Wren is looking this one up…</span></div>`}</div>
        ${sum ? `<p class="discovered">🔭 Discovered by <b>${esc(sum.first_player)}</b> · ${new Date(sum.first_seen).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })} · ${sum.snap_count} snap${sum.snap_count === 1 ? "" : "s"}</p>` : ""}
      </div>
    </div>
    <h3 class="section-h">🏆 Top snaps</h3>
    <ol class="board photos">${(snaps || []).map((s, i) => `
      <li class="tappable ${s.player === player ? "me" : ""}" data-snap="${s.id}"><span class="rank">${i + 1}</span><img src="${imgUrl(s.image_path)}" loading="lazy" alt="" />
      <div><b>${esc(s.player)}</b><small>${BEHAVIOR[s.behavior] || ""}${s.golden ? " · ✨" : ""}</small></div><span class="pts">${s.total}</span></li>`).join("")}
    </ol>`;

  if (!info) {
    // first visit for this species: have Claude write the entry, then cache it
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/species-info`, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY },
        body: JSON.stringify({ name }),
      });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error);
      if ($("dexInfo")) {
        $("dexInfo").innerHTML = infoHTML(out.info, sum);
        if (out.info.family) $("dexFamily").textContent = ` · ${out.info.family}`;
      }
    } catch (e) {
      if ($("dexInfo")) $("dexInfo").innerHTML = `<p class="muted">No field guide entry yet.</p>`;
    }
  }
}

function infoHTML(i, sum) {
  const facts = (i.fun_facts || []).map((f) => `<li>${esc(f)}</li>`).join("");
  return `
    ${typeChips(i)}
    <div class="stats">
      ${i.size ? `<div><span>📏 Size</span><b>${esc(i.size)}</b></div>` : ""}
      ${i.diet ? `<div><span>🍽️ Diet</span><b>${esc(i.diet)}</b></div>` : ""}
      ${i.conservation ? `<div><span>🛡️ Status</span><b>${esc(i.conservation)}</b></div>` : ""}
      ${sum?.rarity ? `<div><span>💎 Rarity here</span><b>${RARITY[sum.rarity] || esc(sum.rarity)}</b></div>` : ""}
    </div>
    ${i.habitat ? `<div class="fact-block"><h4>🌿 Commonly found in</h4><p>${esc(i.habitat)}</p></div>` : ""}
    ${i.range ? `<div class="fact-block"><h4>🗺️ Range</h4><p>${esc(i.range)}</p></div>` : ""}
    ${i.voice ? `<div class="fact-block"><h4>🎵 Listen for</h4><p>${esc(i.voice)}</p></div>` : ""}
    ${facts ? `<div class="fact-block"><h4>✨ Fun facts</h4><ul>${facts}</ul></div>` : ""}
    ${i.photo_tip ? `<div class="wren"><div class="avatar">📸</div><p><b>Professor Wren's tip:</b> ${esc(i.photo_tip)}</p></div>` : ""}`;
}

// ---------- my snaps ----------
async function loadMine() {
  // the saved session restores asynchronously on page load; give it a moment before showing "Log in"
  const me = window.ffAuth?.getUser?.() ||
    (await Promise.race([window.ffAuth?.ready?.then((r) => r?.user), new Promise((r) => setTimeout(() => r(null), 1500))]));
  if (!me) {
    $("mineList").innerHTML = `<div class="card pad center"><p>Log in to see and manage your snaps.</p>
      <button class="primary" id="mineLogin">Log in</button></div>`;
    $("mineLogin").onclick = () => window.ffAuth.requireLogin("login").then((r) => r && loadMine());
    return;
  }
  $("mineList").innerHTML = `<p class="muted">Loading…</p>`;
  const [{ data: snaps }, { data: infos }] = await Promise.all([
    sb.from("snaps").select("*").eq("user_id", me.id).order("created_at", { ascending: false }),
    sb.from("species_info").select("species_common,bird_group,habitats"),
  ]);
  const types = Object.fromEntries((infos || []).map((i) => [i.species_common, i]));
  // which snaps count toward the score (best per species)
  const best = {};
  for (const s of snaps || []) if (s.is_bird && s.species_common && (!best[s.species_common] || s.total > best[s.species_common].total)) best[s.species_common] = s;
  const counting = new Set(Object.values(best).map((s) => s.id));
  $("mineList").innerHTML = snaps?.length ? `
    <p class="muted">${snaps.length} snap${snaps.length === 1 ? "" : "s"} · ⭐ = counts toward your score</p>
    <ol class="board photos mine">${snaps.map((s) => `
      <li class="tappable" data-snap="${s.id}" id="mine-${s.id}"><img src="${imgUrl(s.image_path)}" loading="lazy" alt="" />
        <div><b>${counting.has(s.id) ? "⭐ " : ""}${esc(s.species_common || "No bird")}</b>
        <small>${typeChips(types[s.species_common], { compact: true })} <span class="row-date">${shortDate(s.taken_at || s.created_at)}</span></small></div>
        <span class="pts">${s.total}</span>
        <button class="trash" data-delete="${s.id}" aria-label="Delete snap">🗑️</button></li>`).join("")}
    </ol>` : `<div class="card pad center"><p>No snaps yet. Go find a bird! 🐦</p><button class="primary" data-goto="snap">📷 Take a snap</button></div>`;
}

async function deleteSnap(btn) {
  if (!btn.classList.contains("armed")) {
    btn.classList.add("armed"); btn.textContent = "Delete?";
    setTimeout(() => { if (btn.isConnected && !btn.classList.contains("busy")) { btn.classList.remove("armed"); btn.textContent = "🗑️"; } }, 3000);
    return;
  }
  btn.classList.add("busy"); btn.textContent = "…";
  const res = await fetch(`${SUPABASE_URL}/functions/v1/delete-snap`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY, Authorization: `Bearer ${await window.ffAuth.getToken()}` },
    body: JSON.stringify({ id: btn.dataset.delete }),
  });
  if (!res.ok) { btn.classList.remove("busy", "armed"); btn.textContent = "⚠️"; return; }
  if (location.hash.startsWith("#/snap/")) { navTo("#/mine"); return; }
  const li = btn.closest("li");
  li.classList.add("gone");
  setTimeout(loadMine, 300);
}

// ---------- birder profile ----------
async function openPlayer(name) {
  go("player");
  $("playerDetail").innerHTML = `<p class="muted">Loading…</p>`;
  const [{ data: snaps }, { data: board }, { data: infos }] = await Promise.all([
    sb.from("snaps").select("*").eq("player", name).order("created_at", { ascending: false }),
    sb.from("player_scores").select("player,score").order("score", { ascending: false }),
    sb.from("species_info").select("species_common,bird_group,habitats"),
  ]);
  const types = Object.fromEntries((infos || []).map((i) => [i.species_common, i]));
  const birds = (snaps || []).filter((s) => s.is_bird && s.species_common);
  const best = {};
  for (const s of birds) if (!best[s.species_common] || s.total > best[s.species_common].total) best[s.species_common] = s;
  const collection = Object.values(best).sort((a, b) => b.total - a.total);
  const rank = (board || []).findIndex((r) => r.player === name) + 1;
  const score = (board || []).find((r) => r.player === name)?.score ?? 0;
  const golden = birds.filter((s) => s.golden).length;
  const groups = new Set(collection.map((s) => types[s.species_common]?.bird_group).filter(Boolean));
  $("playerDetail").innerHTML = `
    <div class="card profile">
      <div class="profile-head">
        <div class="avatar-lg">🧑‍🌾</div>
        <div><h2>${esc(name)}${name === player ? ` <span class="you">you</span>` : ""}</h2>
        <p class="muted">${rank ? `${["🥇", "🥈", "🥉"][rank - 1] || `#${rank}`} of ${board.length} birders` : "Not ranked yet"}</p></div>
        ${name === player ? `<button class="ghost small edit-profile" data-goto-settings>✏️ Edit</button>` : ""}
      </div>
      <div class="stats four">
        <div><span>Score</span><b>${score}</b></div>
        <div><span>Species</span><b>${collection.length}</b></div>
        <div><span>Snaps</span><b>${birds.length}</b></div>
        <div><span>✨ Golden</span><b>${golden}</b></div>
      </div>
      ${groups.size ? `<div class="types">${[...groups].map((g) => `<span class="type" style="--c:${GROUP[g]?.[2]}">${GROUP[g]?.[0]} ${GROUP[g]?.[1]}</span>`).join("")}</div>` : ""}
    </div>
    <h3 class="section-h">📖 Collection <small class="muted">· best snap of each species counts toward score</small></h3>
    <ol class="board photos">${collection.map((s) => `
      <li class="tappable" data-snap="${s.id}"><img src="${imgUrl(s.image_path)}" loading="lazy" alt="" />
      <div><b>${esc(s.species_common)}</b><small>${typeChips(types[s.species_common], { compact: true })} ${RARITY[s.rarity] || ""}${s.golden ? " · ✨" : ""}</small></div><span class="pts">${s.total}</span></li>`).join("") || `<p class="muted">No birds yet.</p>`}
    </ol>
    <h3 class="section-h">🕒 All snaps</h3>
    <div class="feed">${(snaps || []).map((s) => `
      <button class="feed-item" data-snap="${s.id}"><img src="${imgUrl(s.image_path)}" loading="lazy" alt="" />
      <span><b>${s.total}</b> ${esc(s.species_common || "No bird")}<small>${shortDate(snapTime(s))}</small></span></button>`).join("")}
    </div>`;
}

// ---------- leaders ----------
async function loadLeaders() {
  $("playerList").innerHTML = `<p class="muted">Loading…</p>`;
  const [{ data: players }, { data: feed }] = await Promise.all([
    sb.from("player_scores").select("*").order("score", { ascending: false }).limit(25),
    sb.from("snaps").select("*").eq("is_bird", true).order("created_at", { ascending: false }).limit(12),
  ]);
  $("playerList").innerHTML = (players || []).map((p, i) => `
    <li class="tappable ${p.player === player ? "me" : ""}" data-player="${esc(p.player)}"><span class="rank">${["🥇", "🥈", "🥉"][i] || i + 1}</span>
    <div><b>${esc(p.player)}</b><small>${p.species_count} species · best snap ${p.top_snap}</small></div><span class="pts">${p.score}</span></li>`).join("") || `<p class="muted">No scores yet.</p>`;
  $("feed").innerHTML = (feed || []).map((s) => `
    <button class="feed-item" data-snap="${s.id}"><img src="${imgUrl(s.image_path)}" loading="lazy" alt="" />
    <span><b>${s.total}</b> ${esc(s.species_common)}<small>${esc(s.player)}</small></span></button>`).join("");
}

// live updates: refresh the leaders tab when anyone snaps
sb.channel("snaps").on("postgres_changes", { event: "INSERT", schema: "public", table: "snaps" }, () => {
  if ($("tab-leaders").classList.contains("active")) loadLeaders();
  if ($("tab-dex").classList.contains("active")) loadDex();
  if ($("tab-map")?.classList.contains("active")) window.ffMap?.show($("mapWrap"));
}).subscribe();

route();
