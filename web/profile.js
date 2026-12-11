// Feather Frame settings: birder name, email, password, stats, log out.
// Exposes window.ffProfile = { open(container) }; app.js calls it on each visit to #/settings.
(() => {
  const NAME_RE = /^[A-Za-z0-9_.-]{2,24}$/;
  const NAME_HINT = "2–24 characters: letters, numbers, _ . or -";
  let current = null; // container last rendered into
  let renderedFor; // user id the current render is for (undefined = not rendered)

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—");

  async function sessionUser() {
    const { data } = await ffAuth.sb.auth.getSession();
    return data.session?.user ?? null;
  }

  async function open(container) {
    current = container;
    container.innerHTML = `<p class="muted pf-loading">Loading your settings…</p>`;
    const user = await sessionUser();
    if (container !== current) return;
    renderedFor = user?.id ?? null;
    if (!user) return renderLoggedOut(container);
    return renderSettings(container, user);
  }

  function renderLoggedOut(container) {
    container.innerHTML = `
      <div class="card pad pf-card pf-out">
        <div class="pf-feather">🪶</div>
        <h2>Your birder settings</h2>
        <p class="muted">Log in to change your birder name, password, and more.</p>
        <button class="primary" id="pfLogin">Log in</button>
      </div>`;
    container.querySelector("#pfLogin").addEventListener("click", async () => {
      const res = await ffAuth.requireLogin("login");
      if (res) open(container);
    });
  }

  async function renderSettings(container, user) {
    const sb = ffAuth.sb;
    const [{ data: prof }, { count }] = await Promise.all([
      sb.from("profiles").select("username, created_at").eq("id", user.id).maybeSingle(),
      sb.from("snaps").select("id", { count: "exact", head: true }).eq("user_id", user.id),
    ]);
    if (container !== current) return;
    const name = prof?.username ?? ffAuth.getUsername() ?? "";
    const snaps = count ?? 0;

    container.innerHTML = `
      <div class="card pad pf-card">
        <div class="pf-head">
          <div class="pf-avatar" aria-hidden="true">${esc(name.slice(0, 1).toUpperCase() || "🪶")}</div>
          <div>
            <h2 class="pf-name" id="pfName">${esc(name)}</h2>
            <p class="muted pf-stats">Joined ${esc(fmtDate(prof?.created_at || user.created_at))} · ${snaps} snap${snaps === 1 ? "" : "s"}</p>
          </div>
        </div>
        <a class="pf-view" id="pfView" href="#/player/${encodeURIComponent(name)}">View my profile →</a>
      </div>

      <form class="card pad pf-card" id="pfNameForm" novalidate>
        <h3>Birder name</h3>
        <div class="pf-row">
          <input id="pfNameInput" maxlength="24" autocomplete="username" autocapitalize="off" spellcheck="false" value="${esc(name)}" aria-label="Birder name" />
          <button class="primary" id="pfNameSave" type="submit" disabled>Save</button>
        </div>
        <small class="pf-hint">${NAME_HINT}. Your snaps and leaderboard spots move with you.</small>
        <p class="pf-msg" id="pfNameMsg" role="status"></p>
      </form>

      <div class="card pad pf-card">
        <h3>Email</h3>
        <input class="pf-readonly" value="${esc(user.email || "")}" readonly aria-label="Email" />
      </div>

      <form class="card pad pf-card" id="pfPassForm" novalidate>
        <h3>Change password</h3>
        <input id="pfPass1" type="password" autocomplete="new-password" placeholder="New password (6+ characters)" aria-label="New password" />
        <input id="pfPass2" type="password" autocomplete="new-password" placeholder="Confirm new password" aria-label="Confirm new password" />
        <button class="primary" id="pfPassSave" type="submit">Update password</button>
        <p class="pf-msg" id="pfPassMsg" role="status"></p>
      </form>

      <button class="ghost pf-logout" id="pfLogout">Log out</button>`;

    const $ = (id) => container.querySelector("#" + id);
    let saved = name;

    // ----- birder name -----
    const input = $("pfNameInput"), save = $("pfNameSave"), nameMsg = $("pfNameMsg");
    const msg = (el, text, kind) => { el.textContent = text || ""; el.className = "pf-msg" + (kind ? " " + kind : ""); };
    const validate = () => {
      const v = input.value.trim();
      const changed = v !== saved;
      save.disabled = !changed || !NAME_RE.test(v);
      if (changed && v && !NAME_RE.test(v)) msg(nameMsg, `Birder names are ${NAME_HINT}.`, "err");
      else if (nameMsg.classList.contains("err")) msg(nameMsg, "");
      return v;
    };
    input.addEventListener("input", validate);
    $("pfNameForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = validate();
      if (v === saved) return;
      if (!NAME_RE.test(v)) return msg(nameMsg, `Birder names are ${NAME_HINT}.`, "err");
      save.disabled = true; save.textContent = "Saving…"; msg(nameMsg, "");
      const { data, error } = await sb.rpc("change_username", { new_username: v });
      save.textContent = "Save";
      if (error) { msg(nameMsg, error.message || "Couldn't save that name.", "err"); save.disabled = false; return; }
      saved = data || v;
      input.value = saved;
      $("pfName").textContent = saved;
      container.querySelector(".pf-avatar").textContent = saved.slice(0, 1).toUpperCase();
      $("pfView").href = "#/player/" + encodeURIComponent(saved);
      ffAuth.setUsername?.(saved);
      msg(nameMsg, `Saved. You're now ${saved}.`, "ok");
      validate();
    });

    // ----- password -----
    const p1 = $("pfPass1"), p2 = $("pfPass2"), passBtn = $("pfPassSave"), passMsg = $("pfPassMsg");
    $("pfPassForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (p1.value.length < 6) return msg(passMsg, "Passwords need at least 6 characters.", "err");
      if (p1.value !== p2.value) return msg(passMsg, "Those passwords don't match.", "err");
      passBtn.disabled = true; passBtn.textContent = "Updating…"; msg(passMsg, "");
      const { error } = await sb.auth.updateUser({ password: p1.value });
      passBtn.disabled = false; passBtn.textContent = "Update password";
      if (error) return msg(passMsg, error.message || "Couldn't update your password.", "err");
      p1.value = p2.value = "";
      msg(passMsg, "Password updated.", "ok");
    });

    // ----- log out -----
    $("pfLogout").addEventListener("click", async () => {
      $("pfLogout").disabled = true;
      await ffAuth.signOut();
    });
  }

  // Re-render if the account changes (log in / log out) while settings are on screen
  ffAuth.onChange(({ user }) => {
    if (!current || renderedFor === undefined || (user?.id ?? null) === renderedFor) return;
    if (current.isConnected && current.offsetParent !== null) open(current);
  });

  window.ffProfile = { open };
})();
