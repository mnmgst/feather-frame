// Sightings map: every snap with a location, as a round photo marker ringed in its bird-group color.
// Uses app.js globals (sb, imgUrl, esc, GROUP, RARITY). Leaflet comes from a CDN (global L).
(() => {
  const AUSTIN = [30.27, -97.74];
  const state = { map: null, layer: null, rows: [], types: {}, filter: null, root: null };

  function ensureMap(root) {
    if (state.map && state.root === root) return;
    root.innerHTML = `
      <div id="mapFilters" class="dex-filters map-filters"></div>
      <div class="map-box"><div id="sightingsMap"></div><div id="mapNote" class="map-note hidden"></div></div>
      <p id="mapCount" class="muted small-note"></p>`;
    state.root = root;
    state.map = L.map("sightingsMap", { zoomControl: true, worldCopyJump: true }).setView(AUSTIN, 10);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(state.map);
    state.layer = L.featureGroup().addTo(state.map);
    root.addEventListener("click", (e) => {
      const f = e.target.closest("[data-map-filter]");
      if (!f) return;
      state.filter = state.filter === f.dataset.mapFilter ? null : f.dataset.mapFilter;
      render(true);
    });
  }

  const groupOf = (s) => state.types[s.species_common]?.bird_group || "other";

  function render(fit) {
    const groups = [...new Set(state.rows.map(groupOf))];
    document.getElementById("mapFilters").innerHTML = groups.length > 1 ? groups.map((g) => {
      const [e, l, c] = GROUP[g] || GROUP.other;
      return `<button class="fchip ${state.filter === g ? "on" : ""}" data-map-filter="${g}" style="--c:${c}">${e} ${l}</button>`;
    }).join("") : "";
    const rows = state.rows.filter((s) => !state.filter || groupOf(s) === state.filter);
    state.layer.clearLayers();
    // spread out snaps that share the same rounded (~1 km) point so they don't stack exactly
    const seen = {};
    for (const s of rows) {
      const key = `${s.lat},${s.lng}`, n = (seen[key] = (seen[key] || 0) + 1) - 1;
      const a = n * 2.4, r = n ? 0.004 * Math.sqrt(n) : 0;
      const pos = [s.lat + r * Math.sin(a), s.lng + r * Math.cos(a)];
      const color = (GROUP[groupOf(s)] || GROUP.other)[2];
      const icon = L.divIcon({
        className: s.location_source === "visual_guess" ? "snap-pin approx" : "snap-pin",
        html: `<span style="--c:${color}"><img src="${imgUrl(s.image_path)}" alt="" loading="lazy" /></span>`,
        iconSize: [40, 40], iconAnchor: [20, 20], popupAnchor: [0, -18],
      });
      const t = new Date(s.taken_at || s.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
      L.marker(pos, { icon, title: s.species_common || "Snap" }).addTo(state.layer).bindPopup(`
        <a class="map-pop" href="#/snap/${s.id}">
          <img src="${imgUrl(s.image_path)}" alt="" />
          <b>${esc(s.species_common || "No bird")}</b>
          <span><b class="pts">${s.total}</b> pts · 🧑‍🌾 ${esc(s.player)}</span>
          <small>${s.photo_location ? `📍 ${s.location_source === "visual_guess" ? "≈ " : ""}${esc(s.photo_location)} · ` : ""}📅 ${t}</small>
          ${s.location_source === "visual_guess" ? `<small class="muted">Approximate: guessed from the photo</small>` : ""}
          <em>View snap →</em>
        </a>`, { minWidth: 160, maxWidth: 200 });
    }
    const note = document.getElementById("mapNote");
    note.classList.toggle("hidden", rows.length > 0);
    note.textContent = state.rows.length ? "No sightings in this group yet." : "No mapped sightings yet: snap with location on! 📍";
    document.getElementById("mapCount").textContent = rows.length
      ? `${rows.length} mapped sighting${rows.length === 1 ? "" : "s"} · locations are approximate (~1 km)` : "";
    if (fit) {
      if (rows.length) state.map.fitBounds(state.layer.getBounds(), { padding: [36, 36], maxZoom: 13 });
      else if (!state.rows.length) state.map.setView(AUSTIN, 10);
    }
  }

  async function show(root) {
    if (typeof L === "undefined") { root.innerHTML = `<p class="muted">The map couldn't load. Check your connection.</p>`; return; }
    const first = !state.map;
    ensureMap(root);
    // the tab was display:none until now: let Leaflet measure its container
    requestAnimationFrame(() => state.map.invalidateSize());
    setTimeout(() => state.map.invalidateSize(), 300);
    const [{ data, error }, { data: infos }] = await Promise.all([
      sb.from("snaps").select("id,lat,lng,species_common,player,total,image_path,is_bird,photo_location,location_source,taken_at,created_at")
        .not("lat", "is", null).not("lng", "is", null).order("created_at", { ascending: false }).limit(1000),
      sb.from("species_info").select("species_common,bird_group"),
    ]);
    if (error) { document.getElementById("mapCount").textContent = error.message; return; }
    const before = state.rows.length;
    state.rows = data || [];
    state.types = Object.fromEntries((infos || []).map((i) => [i.species_common, i]));
    state.map.invalidateSize();
    render(first || state.rows.length !== before);
  }

  window.ffMap = { show };
  // app.js routes before this file loads: if the page opened on #/map, draw it now
  const tab = document.getElementById("tab-map");
  if (tab?.classList.contains("active")) show(document.getElementById("mapWrap"));
})();
