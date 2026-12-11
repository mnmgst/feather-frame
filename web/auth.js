// Feather Frame auth: email + password accounts with a birder name.
// Exposes window.ffAuth = { sb, ready, getToken, getUsername, signOut, onChange }.
(() => {
  const SUPABASE_URL = "https://hyffhlusnbagcyhsvlpp.supabase.co";
  const SUPABASE_KEY = "sb_publishable_XmPPsBMA8NhdKZXUsRCtyA_QQbybDSy";
  const NAME_RE = /^[A-Za-z0-9_.-]{2,24}$/;

  const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

  let user = null;
  let username = null;
  const listeners = [];
  let resolveReady;
  const ready = new Promise((r) => (resolveReady = r));

  async function lookupUsername(u) {
    const { data } = await sb.from("profiles").select("username").eq("id", u.id).maybeSingle();
    return data?.username ?? u.user_metadata?.username ?? null;
  }

  async function setUser(u) {
    if ((u?.id ?? null) === (user?.id ?? null) && (!u || username)) return;
    user = u;
    username = u ? await lookupUsername(u) : null;
    const state = { user, username };
    if (u) {
      closeDialog();
      resolveReady(state);
    } else {
      openDialog();
    }
    listeners.forEach((fn) => { try { fn(state); } catch (e) { console.error(e); } });
  }

  // ---------- dialog ----------
  let dlg, form, mode = "signup";
  const el = (id) => dlg.querySelector(`#${id}`);

  function buildDialog() {
    dlg = document.createElement("dialog");
    dlg.id = "ffAuth";
    dlg.innerHTML = `
      <form id="ffAuthForm" novalidate>
        <div class="ffa-feather">🪶</div>
        <h2 id="ffaTitle">Join the flock</h2>
        <p class="ffa-sub" id="ffaSub">Make a birder account to snap, score, and climb the leaderboard.</p>
        <label class="ffa-field" id="ffaNameRow">
          <span>Birder name</span>
          <input id="ffaName" maxlength="24" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="e.g. KestrelKate" />
          <small class="ffa-hint">2–24 letters, numbers, _ . or -</small>
        </label>
        <label class="ffa-field">
          <span>Email</span>
          <input id="ffaEmail" type="email" autocomplete="email" inputmode="email" autocapitalize="off" placeholder="you@example.com" />
        </label>
        <label class="ffa-field">
          <span>Password</span>
          <input id="ffaPass" type="password" autocomplete="new-password" placeholder="At least 6 characters" />
        </label>
        <p class="ffa-err" id="ffaErr" role="alert"></p>
        <button class="ffa-submit" id="ffaSubmit" type="submit">Create account</button>
        <p class="ffa-switch"><span id="ffaSwitchText">Already a birder?</span> <a href="#" id="ffaSwitch">Log in</a></p>
      </form>`;
    document.body.appendChild(dlg);
    form = el("ffAuthForm");

    // Not dismissable while logged out
    dlg.addEventListener("cancel", (e) => { if (!user) e.preventDefault(); });
    dlg.addEventListener("close", () => { if (!user) setTimeout(openDialog, 0); });

    el("ffaSwitch").addEventListener("click", (e) => { e.preventDefault(); setMode(mode === "signup" ? "login" : "signup"); });
    form.addEventListener("submit", onSubmit);
    setMode("signup");
  }

  function setMode(m) {
    mode = m;
    const signup = m === "signup";
    el("ffaTitle").textContent = signup ? "Join the flock" : "Welcome back, birder";
    el("ffaSub").textContent = signup
      ? "Make a birder account to snap, score, and climb the leaderboard."
      : "Log in to keep snapping.";
    el("ffaNameRow").classList.toggle("ffa-hidden", !signup);
    el("ffaPass").autocomplete = signup ? "new-password" : "current-password";
    el("ffaSubmit").textContent = signup ? "Create account" : "Log in";
    el("ffaSwitchText").textContent = signup ? "Already a birder?" : "New here?";
    el("ffaSwitch").textContent = signup ? "Log in" : "Sign up";
    showError("");
    (signup ? el("ffaName") : el("ffaEmail")).focus?.();
  }

  function showError(msg) { el("ffaErr").textContent = msg || ""; }

  function busy(on) {
    el("ffaSubmit").disabled = on;
    el("ffaSubmit").textContent = on ? "One moment…" : mode === "signup" ? "Create account" : "Log in";
  }

  async function onSubmit(e) {
    e.preventDefault();
    showError("");
    const email = el("ffaEmail").value.trim();
    const password = el("ffaPass").value;
    const name = el("ffaName").value.trim();

    if (mode === "signup") {
      if (!name) return showError("Pick a birder name.");
      if (!NAME_RE.test(name)) return showError("Birder names are 2–24 characters: letters, numbers, _ . or -");
    }
    if (!/^\S+@\S+\.\S+$/.test(email)) return showError("That email doesn't look right.");
    if (password.length < 6) return showError("Passwords need at least 6 characters.");

    busy(true);
    try {
      if (mode === "signup") {
        const pattern = name.replace(/[\\%_]/g, (c) => "\\" + c); // exact, case-insensitive match
        const { data: taken, error: takenErr } = await sb.from("profiles").select("id").ilike("username", pattern).limit(1);
        if (takenErr) throw takenErr;
        if (taken?.length) return showError(`"${name}" is already taken. Try another birder name.`);

        const { data, error } = await sb.auth.signUp({ email, password, options: { data: { username: name } } });
        if (error) {
          if (/database error/i.test(error.message)) return showError(`"${name}" is already taken. Try another birder name.`);
          throw error;
        }
        if (!data.session) return showError("Check your email to confirm your account, then log in.");
        await setUser(data.session.user);
      } else {
        const { data, error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
        await setUser(data.session.user);
      }
    } catch (err) {
      showError(err?.message || String(err));
    } finally {
      busy(false);
    }
  }

  function openDialog() {
    if (!dlg) buildDialog();
    if (!dlg.open) dlg.showModal();
  }
  function closeDialog() {
    if (dlg?.open) dlg.close();
  }

  // ---------- boot ----------
  async function boot() {
    const { data } = await sb.auth.getSession();
    if (data.session?.user) await setUser(data.session.user);
    else openDialog();

    sb.auth.onAuthStateChange((event, session) => {
      // Defer: don't call other supabase methods inside this callback
      setTimeout(() => {
        if (event === "SIGNED_OUT") setUser(null);
        else if (session?.user) setUser(session.user);
      }, 0);
    });
  }

  window.ffAuth = {
    sb,
    ready,
    getToken: async () => (await sb.auth.getSession()).data.session?.access_token ?? "",
    getUsername: () => username,
    signOut: async () => { await sb.auth.signOut(); location.reload(); },
    onChange: (fn) => { listeners.push(fn); },
  };

  if (document.body) boot();
  else document.addEventListener("DOMContentLoaded", boot);
})();
