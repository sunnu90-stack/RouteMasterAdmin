/* RouteMaster Admin console (NavGati internal).
 * Plain JavaScript, no build step. Talks to /api (Cloud Run behind Hosting).
 * All text from the database is escaped before it is shown.
 */
(() => {
  "use strict";

  // ── tiny helpers ──────────────────────────────────────────────
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) =>
    ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  const fmtDate = (v) => {
    if (!v) return "—";
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? esc(v) :
      d.toLocaleString("en-IN", {dateStyle: "medium", timeStyle: "short"});
  };
  const num = (v) => (v === null || v === undefined ? "—" : Number(v).toLocaleString("en-IN"));
  const money = (v) => "₹" + Number(v || 0).toLocaleString("en-IN");
  const toLocalInput = (v) => {
    if (!v) return "";
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return "";
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  const pill = (text, kind = "") => `<span class="pill ${kind}">${esc(text)}</span>`;

  let ME = null;
  const can = (p) => !!ME && ME.permissions.includes(p);

  function toast(msg, bad = false) {
    const t = $("#toast");
    t.textContent = msg;
    t.className = "toast" + (bad ? " bad" : "");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.add("hidden"), 3500);
  }

  async function token() {
    const u = firebase.auth().currentUser;
    if (!u) throw new Error("Please sign in.");
    return u.getIdToken();
  }

  async function api(method, path, body) {
    const res = await fetch("/api" + path, {
      method,
      headers: {"Authorization": "Bearer " + await token(),
        ...(body ? {"Content-Type": "application/json"} : {})},
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  async function download(path, fallbackName) {
    const res = await fetch("/api" + path, {headers: {Authorization: "Bearer " + await token()}});
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      throw new Error(d.error || "Download failed");
    }
    const blob = await res.blob();
    const cd = res.headers.get("content-disposition") || "";
    const m = cd.match(/filename="([^"]+)"/);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = m ? m[1] : fallbackName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // Run an async action from a button, with feedback.
  async function act(btn, fn, okMsg) {
    if (btn) btn.disabled = true;
    try {
      const r = await fn();
      if (okMsg) toast(okMsg);
      return r;
    } catch (e) {
      toast(e.message, true);
      return null;
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function modal(html) {
    $("#modal-card").innerHTML = html;
    $("#modal").classList.remove("hidden");
    return $("#modal-card");
  }
  function closeModal() {
    $("#modal").classList.add("hidden");
    $("#modal-card").innerHTML = "";
  }
  $("#modal").addEventListener("click", (e) => {
    if (e.target.id === "modal" || e.target.dataset.close !== undefined) closeModal();
  });

  function table(cols, rows, onClick) {
    if (!rows.length) return `<div class="table-wrap"><div class="empty">Nothing here yet.</div></div>`;
    const head = cols.map((c) => `<th>${esc(c.label)}</th>`).join("");
    const body = rows.map((r, i) => `<tr class="${onClick ? "click" : ""}" data-i="${i}">${
      cols.map((c) => `<td>${c.html ? c.html(r) : esc(r[c.key] ?? "")}</td>`).join("")}</tr>`).join("");
    const tid = "t" + Math.random().toString(36).slice(2, 9);
    const html = `<div class="table-wrap"><table id="${tid}"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
    if (onClick) {
      setTimeout(() => document.querySelectorAll(`#${tid} tr.click`).forEach((tr) =>
        tr.addEventListener("click", () => onClick(rows[Number(tr.dataset.i)]))));
    }
    return html;
  }

  const page = $("#page");
  const setPage = (html) => { page.innerHTML = html; };
  const loading = () => setPage(`<div class="empty">Loading…</div>`);

  // ── navigation ────────────────────────────────────────────────
  const PAGES = [
    {group: "Overview"},
    {id: "overview", title: "Overview", perm: "reports.view", render: renderOverview},
    {group: "App"},
    {id: "control", title: "App control", perm: "control.view", render: renderControl},
    {id: "broadcasts", title: "Broadcasts", perm: "broadcast.view", render: renderBroadcasts},
    {group: "Business"},
    {id: "companies", title: "Companies & plans", perm: "users.view", render: renderCompanies},
    {id: "operations", title: "Operations", perm: "ops.view", render: renderOperations},
    {id: "fleet", title: "Fleet & tracking", perm: "fleet.view", render: renderFleet},
    {id: "ai", title: "AI usage", perm: "ai.view", render: renderAi},
    {group: "Compliance"},
    {id: "compliance", title: "DPDP compliance", perm: "compliance.view", render: renderCompliance},
    {id: "audit", title: "Audit log", perm: "audit.view", render: renderAudit},
    {group: "Admin"},
    {id: "reports", title: "Reports & exports", perm: "reports.view", render: renderReports},
    {id: "staff", title: "Staff & roles", perm: "staff.manage", render: renderStaff},
  ];

  function buildNav() {
    const nav = $("#nav");
    let html = "";
    let pendingGroup = null;
    for (const p of PAGES) {
      if (p.group) { pendingGroup = p.group; continue; }
      if (!can(p.perm)) continue;
      if (pendingGroup) { html += `<div class="group">${esc(pendingGroup)}</div>`; pendingGroup = null; }
      html += `<a href="#${p.id}" data-id="${p.id}">${esc(p.title)}</a>`;
    }
    nav.innerHTML = html;
  }

  function route() {
    const id = (location.hash || "#overview").slice(1).split("/")[0];
    const p = PAGES.find((x) => x.id === id && can(x.perm)) ||
      PAGES.find((x) => x.id && can(x.perm));
    document.querySelectorAll("#nav a").forEach((a) =>
      a.classList.toggle("active", a.dataset.id === p.id));
    $("#page-title").textContent = p.title;
    document.title = p.title + " · RouteMaster Admin";
    $(".side").classList.remove("open");
    loading();
    p.render().catch((e) => setPage(`<div class="note warn">${esc(e.message)}</div>`));
  }
  window.addEventListener("hashchange", route);
  $("#menu").addEventListener("click", () => $(".side").classList.toggle("open"));

  // ── Overview ──────────────────────────────────────────────────
  async function renderOverview() {
    const d = await api("GET", "/dashboard");
    const tiers = ME.catalog.tiers;
    const k = (n, l, cls = "") => `<div class="card kpi ${cls}"><div class="n">${num(n)}</div><div class="l">${esc(l)}</div></div>`;
    const ret = d.lastRetention;
    const retOk = ret && (Date.now() - new Date(ret.at).getTime()) < 36 * 3600e3;
    setPage(`
      <div class="grid">
        ${k(d.users, "Companies (accounts)")}
        ${k(d.trips, "Trips recorded")}
        ${k(d.vehicles, "Vehicles")}
        ${k(d.drivers, "Drivers")}
        ${k(d.openLoads, "Open loads on board")}
        ${k(d.liveSharing, "Vehicles sharing live")}
        ${k(d.aiUsersToday, "Accounts using AI today")}
        ${k(d.broadcasts30, "Broadcasts (30 days)")}
      </div>
      <div class="section"><h2>Needs attention</h2><div class="grid">
        ${k(d.pendingComplaints, "Complaints to review", d.pendingComplaints ? "warn" : "")}
        ${k(d.kredxPending, "KredX to review", d.kredxPending ? "warn" : "")}
        ${k(d.onHold, "Accounts on hold")}
        ${k(d.openIncidents, "Open incidents", d.openIncidents ? "bad" : "")}
        ${k(d.openRequests, "Open data requests", d.openRequests ? "warn" : "")}
        ${k(d.openGrievances, "Open grievances", d.openGrievances ? "warn" : "")}
      </div></div>
      <div class="section grid two">
        <div class="card"><h2>Plans</h2><p class="sub">Accounts per plan</p>
          ${table([{label: "Plan", key: "name"}, {label: "Accounts", html: (r) => num(r.n)}],
              tiers.map((t, i) => ({name: t, n: d.tiers[i]})))}</div>
        <div class="card"><h2>Automatic data deletion</h2><p class="sub">DPDP retention job, every night 2:30 AM</p>
          ${ret ? `<p>${pill(retOk ? "Running" : "Check", retOk ? "ok" : "warn")} Last run ${fmtDate(ret.at)}</p>
            <dl class="kv">${Object.entries(ret.details).map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)} deleted</dd>`).join("")}</dl>` :
            `<p>${pill("No run recorded yet", "warn")}</p>`}</div>
      </div>
      <p class="fine">Updated ${fmtDate(d.generatedAt)} · “—” means the number couldn't be read.</p>`);
  }

  // ── App control ───────────────────────────────────────────────
  async function renderControl() {
    const d = await api("GET", "/control");
    const edit = can("control.edit");
    const dis = edit ? "" : "disabled";
    const groups = {};
    d.features.forEach((f) => (groups[f.group] = groups[f.group] || []).push(f));
    const a = d.android || {};
    const an = d.announcement || {};
    const lg = d.legal || {};
    setPage(`
      ${edit ? "" : `<div class="note">View only for your role.</div>`}
      <div class="grid two">
        <div class="card"><h2>Features in the app</h2>
          <p class="sub">Switched-off features show “switched off” in the app straight away, for everyone. ${d.featuresUpdated ? `Last change ${fmtDate(d.featuresUpdated.at)} by ${esc(d.featuresUpdated.by)}.` : ""}</p>
          ${Object.entries(groups).map(([g, list]) => `<h3 class="sub" style="margin-top:12px">${esc(g)}</h3>` +
            list.map((f) => `<div class="switch-row"><span>${esc(f.name)}</span>
              <label class="switch"><input type="checkbox" data-flag="${esc(f.key)}" ${f.on ? "checked" : ""} ${dis}><span></span></label></div>`).join("")).join("")}
          ${edit ? `<div class="actions"><button class="btn primary" id="save-flags">Save switches</button></div>` : ""}
        </div>
        <div>
          <div class="card"><h2>Updates & maintenance</h2>
            <p class="sub">Phones below the minimum build must update. Maintenance shows a full-screen message to everyone except NavGati admins.</p>
            <div class="row"><label>Minimum build (force update)<input id="a-min" type="number" min="0" value="${esc(a.minBuild ?? "")}" ${dis}></label>
            <label>Latest build (suggest update)<input id="a-latest" type="number" min="0" value="${esc(a.latestBuild ?? "")}" ${dis}></label></div>
            <label>Update link<input id="a-url" placeholder="https://play.google.com/store/apps/details?id=com.liquid_logistics" value="${esc(a.updateUrl || "")}" ${dis}></label>
            <label>Update message<input id="a-msg" maxlength="300" value="${esc(a.message || "")}" ${dis}></label>
            <div class="switch-row"><span><b>Maintenance mode</b></span><label class="switch"><input type="checkbox" id="a-maint" ${a.maintenance ? "checked" : ""} ${dis}><span></span></label></div>
            <label>Maintenance message<input id="a-mmsg" maxlength="300" value="${esc(a.maintenanceMessage || "")}" ${dis}></label>
            ${edit ? `<div class="actions"><button class="btn primary" id="save-android">Save</button></div>` : ""}
          </div>
          <div class="card section"><h2>Announcement banner</h2>
            <p class="sub">A thin banner at the top of the app.</p>
            <div class="switch-row"><span><b>Show banner</b></span><label class="switch"><input type="checkbox" id="b-on" ${an.active ? "checked" : ""} ${dis}><span></span></label></div>
            <label>Title<input id="b-title" maxlength="80" value="${esc(an.title || "")}" ${dis}></label>
            <label>Message<input id="b-body" maxlength="240" value="${esc(an.body || "")}" ${dis}></label>
            <label>Style<select id="b-level" ${dis}><option value="info">Information (blue)</option><option value="warning" ${an.level === "warning" ? "selected" : ""}>Warning (orange)</option></select></label>
            ${edit ? `<div class="actions"><button class="btn primary" id="save-banner">Save</button></div>` : ""}
          </div>
          <div class="card section"><h2>Grievance Officer (shown in the app)</h2>
            <label>Name<input id="g-name" value="${esc(lg.grievanceName || "")}" ${dis}></label>
            <label>Email<input id="g-email" type="email" value="${esc(lg.grievanceEmail || "")}" ${dis}></label>
            <label>Address<input id="g-addr" value="${esc(lg.grievanceAddress || "")}" ${dis}></label>
            ${edit ? `<div class="actions"><button class="btn primary" id="save-legal">Save</button></div>` : ""}
          </div>
        </div>
      </div>`);
    if (!edit) return;
    $("#save-flags").onclick = (e) => {
      const flags = {};
      document.querySelectorAll("[data-flag]").forEach((i) => (flags[i.dataset.flag] = i.checked));
      const off = Object.entries(flags).filter(([, v]) => !v).map(([k]) => k);
      if (off.length && !confirm(`Switch off for everyone: ${off.join(", ")}?`)) return;
      act(e.target, () => api("PUT", "/control/features", {flags}), "Saved. Phones update within seconds.");
    };
    $("#save-android").onclick = (e) => {
      const body = {minBuild: $("#a-min").value, latestBuild: $("#a-latest").value,
        updateUrl: $("#a-url").value, message: $("#a-msg").value,
        maintenance: $("#a-maint").checked, maintenanceMessage: $("#a-mmsg").value};
      if (body.maintenance && !confirm("Turn ON maintenance? Users can't use the app until you turn it off.")) return;
      act(e.target, () => api("PUT", "/control/android", body), "Saved.");
    };
    $("#save-banner").onclick = (e) => act(e.target, () => api("PUT", "/control/announcement", {
      active: $("#b-on").checked, title: $("#b-title").value, body: $("#b-body").value,
      level: $("#b-level").value}), "Saved.");
    $("#save-legal").onclick = (e) => act(e.target, () => api("PUT", "/control/legal", {
      grievanceName: $("#g-name").value, grievanceEmail: $("#g-email").value,
      grievanceAddress: $("#g-addr").value}), "Saved.");
  }

  // ── Broadcasts ────────────────────────────────────────────────
  async function renderBroadcasts() {
    const list = await api("GET", "/broadcasts");
    const send = can("broadcast.send");
    setPage(`
      ${send ? `<div class="card"><h2>New broadcast</h2><p class="sub">Goes as a push notification to every NavGati phone and appears in the in-app inbox.</p>
        <label>Title (max 65)<input id="bc-title" maxlength="65"></label>
        <label>Message (max 240)<textarea id="bc-body" maxlength="240"></textarea></label>
        <div class="actions"><button class="btn primary" id="bc-send">Send to all users</button></div></div>` : ""}
      <div class="section"><h2>Recent broadcasts</h2>
      ${table([
        {label: "Sent", html: (r) => fmtDate(r.sentAt)},
        {label: "Title", key: "title"}, {label: "Message", key: "body"},
        {label: "By", key: "sentByEmail"},
        {label: "Push", html: (r) => r.pushStatus ? pill(r.pushStatus, r.pushStatus === "sent" ? "ok" : r.pushStatus === "failed" || r.pushStatus === "rejected" ? "bad" : "") : "—"},
      ], list)}</div>`);
    if (send) {
      $("#bc-send").onclick = async (e) => {
        const title = $("#bc-title").value.trim();
        const body = $("#bc-body").value.trim();
        if (!title) return toast("Please write a title.", true);
        if (!confirm("Send this to every NavGati user now?")) return;
        const r = await act(e.target, () => api("POST", "/broadcasts", {title, body}));
        if (r) { toast(r.ok ? "Sent." : "Saved, but the push failed: " + r.pushError, !r.ok); renderBroadcasts(); }
      };
    }
  }

  // ── Companies ─────────────────────────────────────────────────
  async function renderCompanies() {
    setPage(`<div class="toolbar">
        <input id="c-q" placeholder="Search company, phone, email, GSTIN, id">
        <select id="c-tier"><option value="">All plans</option>${ME.catalog.tiers.map((t, i) => `<option value="${i}">${esc(t)}</option>`).join("")}</select>
        <select id="c-status"><option value="">Any status</option><option value="active">Active</option><option value="suspended">On hold</option></select>
        <button class="btn" id="c-go">Search</button></div><div id="c-list" class="empty">Loading…</div>`);
    const load = async () => {
      const qs = new URLSearchParams({q: $("#c-q").value, tier: $("#c-tier").value, status: $("#c-status").value});
      const d = await api("GET", "/users?" + qs);
      $("#c-list").outerHTML = `<div id="c-list"><p class="fine">${num(d.total)} found${d.total > 500 ? " (first 500 shown)" : ""}</p>${table([
        {label: "Company", html: (r) => esc(r.companyName || "(no name)")},
        {label: "Phone", key: "phone"}, {label: "GSTIN", key: "gstin"},
        {label: "Plan", html: (r) => pill(r.tierName, r.tier ? "info" : "")},
        {label: "Status", html: (r) => r.status === "suspended" ? pill("On hold", "bad") : pill("Active", "ok")},
        {label: "Features off", html: (r) => r.featuresOff.length ? esc(r.featuresOff.join(", ")) : "—"},
        {label: "Last update", html: (r) => fmtDate(r.updatedAt)},
      ], d.rows, (r) => openCompany(r.uid))}</div>`;
    };
    $("#c-go").onclick = () => load().catch((e) => toast(e.message, true));
    $("#c-q").addEventListener("keydown", (e) => e.key === "Enter" && $("#c-go").click());
    await load();
  }

  async function openCompany(uid) {
    const m = modal(`<div class="empty">Loading…</div>`);
    let d;
    try { d = await api("GET", "/users/" + encodeURIComponent(uid)); } catch (e) { m.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    const edit = can("users.edit");
    const p = d.profile;
    const feats = ME.catalog.features;
    m.innerHTML = `
      <h2>${esc(p.companyName || "(no company name)")}</h2>
      <p class="sub">${esc(uid)}</p>
      <dl class="kv">
        <dt>Phone</dt><dd>${esc(p.phone || "—")}</dd><dt>Email</dt><dd>${esc(p.email || "—")}</dd>
        <dt>GSTIN</dt><dd>${esc(p.gstin || "—")}</dd><dt>Address</dt><dd>${esc(p.address || "—")}</dd>
        <dt>Bank / PAN</dt><dd>${esc(p.bankAccount || "—")} / ${esc(p.panNumber || "—")}</dd>
        <dt>Signed up</dt><dd>${fmtDate(d.auth.created)}</dd><dt>Last sign-in</dt><dd>${fmtDate(d.auth.lastSignIn)}</dd>
        <dt>Data</dt><dd>${num(d.counts.trips)} trips · ${num(d.counts.vehicles)} vehicles · ${num(d.counts.drivers)} drivers · ${num(d.counts.loads)} loads · ${num(d.counts.kredx)} KredX</dd>
        <dt>Consents</dt><dd>${d.consents.length ? d.consents.map((c) => `${esc(c.version)}: ${Object.entries(c.purposes).map(([k, v]) => `${esc(k)} ${v ? "✔" : "✘"}`).join(", ")}`).join("<br>") : "—"}</dd>
      </dl>
      <div class="section card"><h2>Plan</h2>
        <div class="row"><label>Plan<select id="u-tier" ${edit ? "" : "disabled"}>${ME.catalog.tiers.map((t, i) => `<option value="${i}" ${d.subscription.tier === i ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
        <label>Valid until<input id="u-exp" type="date" value="${esc(d.subscription.expiryDate)}" ${edit ? "" : "disabled"}></label></div>
        ${edit ? `<div class="actions"><button class="btn primary" id="u-plan">Save plan</button></div>` : ""}</div>
      <div class="section card"><h2>Account control</h2>
        <p class="sub">Applies to this company and its staff. ${d.control.updatedBy ? `Last change by ${esc(d.control.updatedBy)} ${fmtDate(d.control.updatedAt)}.` : ""}</p>
        <div class="switch-row"><span><b>Put account on hold</b></span><label class="switch"><input type="checkbox" id="u-hold" ${d.control.status === "suspended" ? "checked" : ""} ${edit ? "" : "disabled"}><span></span></label></div>
        <label>Reason (shown to the user)<input id="u-reason" maxlength="300" value="${esc(d.control.reason)}" ${edit ? "" : "disabled"}></label>
        <h3 class="sub" style="margin-top:12px">Features for this company</h3>
        ${feats.map((f) => `<div class="switch-row"><span>${esc(f.name)}</span><label class="switch"><input type="checkbox" data-uf="${esc(f.key)}" ${d.control.features[f.key] === false ? "" : "checked"} ${edit ? "" : "disabled"}><span></span></label></div>`).join("")}
        ${edit ? `<div class="actions"><button class="btn primary" id="u-ctl">Save account control</button></div>` : ""}</div>
      ${can("account.delete") ? `<div class="section card"><h2>Delete account</h2>
        <div class="note warn">Only for a <b>verified</b> deletion request. Deletes the login; the app's clean-up function then removes the account's data (financial records the law requires are kept). This can't be undone.</div>
        <label>Type the account id to confirm<input id="u-del-confirm" placeholder="${esc(uid)}"></label>
        <label>Data request id (optional, marks it completed)<input id="u-del-req"></label>
        <div class="actions"><button class="btn danger" id="u-del">Delete this account</button></div></div>` : ""}
      <div class="actions"><button class="btn" data-close>Close</button></div>`;
    if (edit) {
      $("#u-plan").onclick = (e) => act(e.target, () => api("PUT", `/users/${encodeURIComponent(uid)}/plan`,
        {tier: Number($("#u-tier").value), expiryDate: $("#u-exp").value}), "Plan saved. The app updates instantly.");
      $("#u-ctl").onclick = (e) => {
        const features = {};
        document.querySelectorAll("[data-uf]").forEach((i) => { if (!i.checked) features[i.dataset.uf] = false; });
        act(e.target, () => api("PUT", `/users/${encodeURIComponent(uid)}/control`, {
          status: $("#u-hold").checked ? "suspended" : "active", reason: $("#u-reason").value, features}), "Saved.");
      };
    }
    if (can("account.delete")) {
      $("#u-del").onclick = async (e) => {
        if (!confirm("Permanently delete this account?")) return;
        const r = await act(e.target, () => api("POST", `/users/${encodeURIComponent(uid)}/delete`, {
          confirm: $("#u-del-confirm").value.trim(), requestId: $("#u-del-req").value.trim()}), "Account deleted.");
        if (r) { closeModal(); renderCompanies(); }
      };
    }
  }

  // ── Operations ────────────────────────────────────────────────
  async function renderOperations() {
    const tab = (location.hash.split("/")[1]) || "complaints";
    const tabs = [["complaints", "Complaints"], ["kredx", "KredX"], ["loads", "Load board"], ["trust", "Party trust"]];
    setPage(`<div class="tabs">${tabs.map(([k, l]) => `<button data-t="${k}" class="${k === tab ? "on" : ""}">${l}</button>`).join("")}</div><div id="ops"><div class="empty">Loading…</div></div>`);
    document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => (location.hash = "operations/" + b.dataset.t)));
    const box = $("#ops");
    const edit = can("ops.edit");
    if (tab === "complaints") {
      const rows = await api("GET", "/ops/complaints");
      box.innerHTML = table([
        {label: "Submitted", html: (r) => fmtDate(r.submittedAt)}, {label: "By", key: "reporterName"},
        {label: "Against", html: (r) => `${esc(r.targetName)} <span class="fine">(${esc(r.targetType)})</span>`},
        {label: "Reason", key: "reason"}, {label: "Points", key: "suggestedPoints"},
        {label: "Status", html: (r) => pill(r.status, r.status === "approved" ? "ok" : r.status === "rejected" ? "bad" : "warn")},
      ], rows, (r) => {
        const m = modal(`<h2>Complaint against ${esc(r.targetName)}</h2>
          <dl class="kv"><dt>Reporter</dt><dd>${esc(r.reporterName)}</dd><dt>Reason</dt><dd>${esc(r.reason)}</dd>
          <dt>Trip / vehicle</dt><dd>${esc(r.tripId || "—")} / ${esc(r.vehicleNo || "—")}</dd><dt>Suggested points</dt><dd>${esc(r.suggestedPoints)}</dd>
          <dt>Status</dt><dd>${esc(r.status)}</dd></dl>
          ${edit ? `<label>Admin note<textarea id="cp-note">${esc(r.adminNote)}</textarea></label>
          <div class="actions"><button class="btn danger" id="cp-rej">Reject</button><button class="btn primary" id="cp-app">Approve</button></div>` : ""}
          <div class="actions"><button class="btn" data-close>Close</button></div>`);
        if (!edit) return;
        const decide = (status) => async (e) => {
          const ok = await act(e.target, () => api("PUT", "/ops/complaints/" + encodeURIComponent(r.id), {status, adminNote: $("#cp-note", m).value}), "Saved.");
          if (ok) { closeModal(); renderOperations(); }
        };
        $("#cp-app", m).onclick = decide("approved");
        $("#cp-rej", m).onclick = decide("rejected");
      });
    } else if (tab === "kredx") {
      const rows = await api("GET", "/ops/kredx");
      const st = ME.catalog.kredxStatus;
      box.innerHTML = table([
        {label: "Updated", html: (r) => fmtDate(r.updatedAt)}, {label: "Party", key: "partyName"},
        {label: "Invoice", html: (r) => money(r.invoiceAmount)}, {label: "Requested", html: (r) => money(r.requestedAmount)},
        {label: "Approved", html: (r) => money(r.approvedAmount)}, {label: "Tenure", html: (r) => esc(r.tenureDays) + " d"},
        {label: "Status", html: (r) => pill(r.statusName, r.status === 5 ? "bad" : r.status >= 3 ? "ok" : "warn") + (r.deletedAccount ? " " + pill("deleted account") : "")},
      ], rows, (r) => {
        if (!edit) return;
        const m = modal(`<h2>KredX — ${esc(r.partyName)}</h2>
          <dl class="kv"><dt>Invoice</dt><dd>${money(r.invoiceAmount)}</dd><dt>Requested</dt><dd>${money(r.requestedAmount)}</dd><dt>Applied</dt><dd>${esc(r.appliedDate)}</dd></dl>
          <div class="row"><label>Status<select id="kx-st">${st.map((s, i) => `<option value="${i}" ${i === r.status ? "selected" : ""}>${esc(s)}</option>`).join("")}</select></label>
          <label>Approved amount ₹<input id="kx-amt" type="number" min="0" value="${esc(r.approvedAmount)}"></label></div>
          <div class="actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="kx-save">Save</button></div>`);
        $("#kx-save", m).onclick = async (e) => {
          const ok = await act(e.target, () => api("PUT", "/ops/kredx/" + encodeURIComponent(r.id), {status: Number($("#kx-st", m).value), approvedAmount: Number($("#kx-amt", m).value)}), "Saved. The user sees it in the app.");
          if (ok) { closeModal(); renderOperations(); }
        };
      });
    } else if (tab === "loads") {
      const rows = await api("GET", "/ops/loads");
      box.innerHTML = table([
        {label: "Posted", key: "postedDate"}, {label: "Route", key: "route"}, {label: "Material", key: "material"},
        {label: "Vehicle", key: "vehicleType"}, {label: "Tons", key: "weightTons"}, {label: "Target", html: (r) => money(r.targetPrice)},
        {label: "Bids", key: "bids"}, {label: "Status", html: (r) => pill(r.statusName, r.status === 0 ? "info" : "")}, {label: "By", key: "postedBy"},
      ], rows, (r) => {
        if (!edit) return;
        const m = modal(`<h2>Remove load ${esc(r.route)}?</h2><p class="sub">For spam or fake loads. The poster sees it disappear.</p>
          <label>Reason<input id="ld-reason" maxlength="200"></label>
          <div class="actions"><button class="btn" data-close>Cancel</button><button class="btn danger" id="ld-del">Remove</button></div>`);
        $("#ld-del", m).onclick = async (e) => {
          const ok = await act(e.target, () => api("DELETE", "/ops/loads/" + encodeURIComponent(r.id), {reason: $("#ld-reason", m).value}), "Removed.");
          if (ok) { closeModal(); renderOperations(); }
        };
      });
    } else {
      const rows = await api("GET", "/ops/trust");
      box.innerHTML = table([
        {label: "Party", key: "partyName"}, {label: "GSTIN", key: "gstin"}, {label: "Points", key: "trustPoints"},
        {label: "Blacklisted", html: (r) => r.isBlacklisted ? pill("Yes", "bad") : "—"}, {label: "Reason", key: "blacklistReason"},
        {label: "Verified", html: (r) => r.isVerified ? pill("Verified", "ok") : "—"}, {label: "Updated", html: (r) => fmtDate(r.updatedAt)},
      ], rows, (r) => {
        if (!edit) return;
        const m = modal(`<h2>${esc(r.partyName)}</h2>
          <div class="switch-row"><span>Verified party</span><label class="switch"><input type="checkbox" id="tr-ver" ${r.isVerified ? "checked" : ""}><span></span></label></div>
          <div class="switch-row"><span>Blacklisted</span><label class="switch"><input type="checkbox" id="tr-bl" ${r.isBlacklisted ? "checked" : ""}><span></span></label></div>
          <label>Blacklist reason<input id="tr-reason" maxlength="300" value="${esc(r.blacklistReason)}"></label>
          <div class="actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="tr-save">Save</button></div>`);
        $("#tr-save", m).onclick = async (e) => {
          const ok = await act(e.target, () => api("PUT", "/ops/trust/" + encodeURIComponent(r.id), {isVerified: $("#tr-ver", m).checked, isBlacklisted: $("#tr-bl", m).checked, blacklistReason: $("#tr-reason", m).value}), "Saved.");
          if (ok) { closeModal(); renderOperations(); }
        };
      });
    }
  }

  // ── Fleet ─────────────────────────────────────────────────────
  async function renderFleet() {
    const d = await api("GET", "/fleet");
    setPage(`<div class="grid">
        <div class="card kpi"><div class="n">${num(d.liveSharing.length)}</div><div class="l">Vehicles sharing live now</div></div>
        <div class="card kpi"><div class="n">${num(d.alerts.length)}</div><div class="l">Tracker alerts (7 days)</div></div>
        <div class="card kpi"><div class="n">${num(d.trackers)}</div><div class="l">GPS trackers registered</div></div>
        <div class="card kpi"><div class="n">${num(d.vehicleStatus.length)}</div><div class="l">Vehicle status records</div></div></div>
      <div class="section"><h2>Live sharing</h2>${table([{label: "Vehicle", key: "vehicleNo"}, {label: "Route", key: "route"},
        {label: "Speed", key: "speed"}, {label: "Updated", html: (r) => fmtDate(r.updatedAt)}], d.liveSharing)}</div>
      <div class="section"><h2>Recent tracker alerts</h2>${table([{label: "When", html: (r) => fmtDate(r.createdAt)},
        {label: "Type", key: "type"}, {label: "Vehicle", key: "vehicleNo"}, {label: "Message", key: "message"}], d.alerts)}</div>
      <div class="section"><h2>Vehicle status</h2>${table([{label: "Vehicle", key: "vehicleNo"}, {label: "Status", key: "status"},
        {label: "Driver", key: "driverName"}, {label: "Updated", html: (r) => fmtDate(r.updatedAt)}], d.vehicleStatus)}</div>`);
  }

  // ── AI usage ──────────────────────────────────────────────────
  async function renderAi() {
    const d = await api("GET", "/ai?days=14");
    const max = Math.max(1, ...d.perDay.map((x) => x.count));
    setPage(`<div class="grid"><div class="card kpi"><div class="n">${num(d.total)}</div><div class="l">AI requests, last ${d.days} days</div></div>
        <div class="card kpi"><div class="n">${num(d.dailyCapPerUser)}</div><div class="l">Daily limit per account</div></div></div>
      <div class="card section"><h2>Requests per day</h2><div class="bars" style="margin-bottom:22px">${d.perDay.map((x) =>
        `<div style="height:${Math.round(x.count / max * 100)}%" title="${esc(x.day)}: ${x.count}"><span>${esc(x.day.slice(5))}</span></div>`).join("") || `<p class="empty">No usage yet.</p>`}</div></div>
      <div class="section"><h2>Top accounts</h2>${table([{label: "Company", html: (r) => esc(r.companyName || r.uid)}, {label: "Requests", key: "count"}], d.topUsers)}</div>`);
  }

  // ── Compliance ────────────────────────────────────────────────
  const REG = {
    incidents: {title: "Incident register", add: "Record an incident",
      cols: [{label: "Detected", html: (r) => fmtDate(r.detectedAt)}, {label: "Title", key: "title"},
        {label: "Severity", html: (r) => pill(r.severity, r.severity === "critical" || r.severity === "high" ? "bad" : "warn")},
        {label: "CERT-In (6 h)", html: (r) => r.certInReportedAt ? pill("Reported", "ok") : r.personalData === false && !r.certInDue ? "—" : due(r.certInDue)},
        {label: "Status", html: (r) => pill(r.status, r.status === "closed" ? "ok" : "warn")}],
      form: (r) => `<label>Title<input name="title" maxlength="150" value="${esc(r.title)}"></label>
        <div class="row"><label>Severity<select name="severity">${["low", "medium", "high", "critical"].map((s) => `<option ${(r.severity || "medium") === s ? "selected" : ""}>${s}</option>`).join("")}</select></label>
        <label>Detected at<input name="detectedAt" type="datetime-local" value="${toLocalInput(r.detectedAt)}"></label></div>
        <label>What happened<textarea name="description">${esc(r.description)}</textarea></label>
        <div class="switch-row"><span>Personal data involved</span><label class="switch"><input type="checkbox" name="personalData" ${r.personalData ? "checked" : ""}><span></span></label></div>
        <div class="row"><label>Data affected<input name="dataAffected" value="${esc(r.dataAffected)}"></label>
        <label>Users affected<input name="usersAffected" type="number" min="0" value="${esc(r.usersAffected ?? "")}"></label></div>
        <div class="row"><label>Reported to CERT-In at<input name="certInReportedAt" type="datetime-local" value="${toLocalInput(r.certInReportedAt)}"></label>
        <label>Reported to Data Protection Board at<input name="dpbReportedAt" type="datetime-local" value="${toLocalInput(r.dpbReportedAt)}"></label></div>
        <label>Affected users informed at<input name="usersInformedAt" type="datetime-local" value="${toLocalInput(r.usersInformedAt)}"></label>
        <label>Actions taken<textarea name="actions">${esc(r.actions)}</textarea></label>`,
      statuses: ["open", "contained", "closed"],
      tip: "CERT-In: report cyber incidents within 6 hours to incident@cert-in.org.in. Personal-data breach: tell the Data Protection Board and affected users without delay; full report to the Board within 72 hours."},
    requests: {title: "Data requests", add: "Log a request",
      cols: [{label: "Received", html: (r) => fmtDate(r.receivedAt)}, {label: "Type", key: "type"}, {label: "From", key: "requesterContact"},
        {label: "Due", html: (r) => ["completed", "rejected"].includes(r.status) ? "—" : due(r.dueAt)},
        {label: "Status", html: (r) => pill(r.status, r.status === "completed" ? "ok" : r.status === "rejected" ? "bad" : "warn")}],
      form: (r) => `<div class="row"><label>Type<select name="type">${["access", "correction", "deletion", "withdraw_consent", "nominate", "other"].map((s) => `<option ${r.type === s ? "selected" : ""}>${s}</option>`).join("")}</select></label>
        <label>Came by<select name="channel">${["email", "phone", "letter", "in_app", "other"].map((s) => `<option ${r.channel === s ? "selected" : ""}>${s}</option>`).join("")}</select></label></div>
        <div class="row"><label>Requester email/phone<input name="requesterContact" value="${esc(r.requesterContact)}"></label>
        <label>Received at<input name="receivedAt" type="datetime-local" value="${toLocalInput(r.receivedAt) || toLocalInput(new Date())}"></label></div>
        <label>Account id (if found)<input name="accountUid" value="${esc(r.accountUid)}"></label>
        <div class="switch-row"><span>Identity verified (registered mobile number matches)</span><label class="switch"><input type="checkbox" name="identityVerified" ${r.identityVerified ? "checked" : ""}><span></span></label></div>
        <label>Notes<textarea name="notes">${esc(r.notes)}</textarea></label>
        <label>Outcome<input name="outcome" value="${esc(r.outcome)}"></label>`,
      statuses: ["received", "in_progress", "completed", "rejected"],
      tip: "Deletion requests: complete within 7 days (as promised on the delete-account page). Verify the registered mobile number first, then use Companies → Delete account and enter this request's id."},
    grievances: {title: "Grievances", add: "Log a grievance",
      cols: [{label: "Received", html: (r) => fmtDate(r.receivedAt)}, {label: "Subject", key: "subject"}, {label: "From", key: "contact"},
        {label: "Ack (24 h)", html: (r) => r.acknowledgedAt ? pill("Done", "ok") : due(r.ackDue)},
        {label: "Resolve (15 d)", html: (r) => r.resolvedAt ? pill("Done", "ok") : due(r.resolveDue)},
        {label: "Status", html: (r) => pill(r.status, r.status === "resolved" ? "ok" : "warn")}],
      form: (r) => `<label>Subject<input name="subject" maxlength="200" value="${esc(r.subject)}"></label>
        <div class="row"><label>From (email/phone)<input name="contact" value="${esc(r.contact)}"></label>
        <label>Received at<input name="receivedAt" type="datetime-local" value="${toLocalInput(r.receivedAt) || toLocalInput(new Date())}"></label></div>
        <label>Account id (if known)<input name="accountUid" value="${esc(r.accountUid)}"></label>
        <label>Details<textarea name="details">${esc(r.details)}</textarea></label>
        <label>Our response<textarea name="response">${esc(r.response)}</textarea></label>`,
      statuses: ["received", "acknowledged", "resolved", "escalated"],
      tip: "Acknowledge within 24 hours and resolve within 15 days, as stated in the Privacy Policy."},
  };

  function due(v) {
    if (!v) return "—";
    const ms = new Date(v).getTime() - Date.now();
    if (ms < 0) return pill("Overdue", "bad");
    const h = Math.round(ms / 3600e3);
    return pill(h < 48 ? `${h} h left` : `${Math.round(h / 24)} d left`, h < 24 ? "warn" : "info");
  }

  async function renderCompliance() {
    const tab = (location.hash.split("/")[1]) || "summary";
    const tabs = [["summary", "Summary"], ["incidents", "Incidents"], ["requests", "Data requests"],
      ["grievances", "Grievances"], ["retention", "Retention"], ["consents", "Consents"]];
    setPage(`<div class="tabs">${tabs.map(([k, l]) => `<button data-t="${k}" class="${k === tab ? "on" : ""}">${l}</button>`).join("")}</div><div id="cmp"><div class="empty">Loading…</div></div>`);
    document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => (location.hash = "compliance/" + b.dataset.t)));
    const box = $("#cmp");
    if (tab === "summary") {
      const s = await api("GET", "/compliance/summary");
      const ret = await api("GET", "/compliance/retention");
      const row = (ok, text, fix) => `<div class="switch-row"><span>${pill(ok ? "OK" : "Action", ok ? "ok" : "warn")} ${esc(text)}</span><span class="fine">${ok ? "" : esc(fix)}</span></div>`;
      box.innerHTML = `<div class="card"><h2>Status</h2>
        ${row(s.grievanceOfficerSet, "Grievance Officer published in the app", "App control → Grievance Officer")}
        ${row(ret.healthy, "Automatic data deletion ran in the last 36 hours", "Check the dailyRetentionCleanup function")}
        ${row(!s.incidentsCertInPending, `${s.openIncidents} open incident(s); ${s.incidentsCertInPending} not yet reported to CERT-In`, "Incidents tab")}
        ${row(!s.overdueRequests, `${s.openRequests} open data request(s); ${s.overdueRequests} overdue`, "Data requests tab")}
        ${row(!s.grievancesUnacknowledged24h, `${s.openGrievances} open grievance(s); ${s.grievancesUnacknowledged24h} not acknowledged within 24 h`, "Grievances tab")}
        </div>`;
    } else if (REG[tab]) {
      const reg = REG[tab];
      const rows = await api("GET", "/compliance/" + tab);
      const edit = can("compliance.edit");
      box.innerHTML = `<div class="note">${esc(reg.tip)}</div>
        ${edit ? `<div class="toolbar" style="margin-top:12px"><button class="btn primary" id="reg-add">${esc(reg.add)}</button></div>` : ""}
        ${table(reg.cols, rows, (r) => openReg(tab, r))}`;
      if (edit) $("#reg-add").onclick = () => openReg(tab, {});
    } else if (tab === "retention") {
      const d = await api("GET", "/compliance/retention");
      box.innerHTML = `<div class="card"><h2>${pill(d.healthy ? "Running" : "Check", d.healthy ? "ok" : "warn")} Automatic deletion</h2><p class="sub">${esc(d.schedule)}</p>
        <dl class="kv">${Object.entries(d.periods).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl></div>
        <div class="section"><h2>Recent runs</h2>${table([{label: "When", html: (r) => fmtDate(r.at)},
          {label: "Deleted", html: (r) => esc(Object.entries(r.details).map(([k, v]) => `${k}: ${v}`).join(" · "))}], d.runs)}</div>`;
    } else if (tab === "consents") {
      const d = await api("GET", "/compliance/consents");
      box.innerHTML = `<div class="grid"><div class="card kpi"><div class="n">${num(d.total)}</div><div class="l">Consent records</div></div>
        ${Object.entries(d.purposes).map(([k, v]) => `<div class="card kpi"><div class="n">${num(v)}</div><div class="l">Agreed to ${esc(k)}</div></div>`).join("")}</div>
        <div class="section"><h2>By policy version</h2>${table([{label: "Version", key: "v"}, {label: "Records", key: "n"}],
          Object.entries(d.byVersion).map(([v, n]) => ({v, n})))}</div>`;
    }
  }

  function openReg(name, r) {
    const reg = REG[name];
    const edit = can("compliance.edit");
    const m = modal(`<h2>${esc(r.id ? reg.title : reg.add)}</h2>
      <form id="reg-form">${reg.form(r)}
      ${r.id ? `<label>Status<select name="status">${reg.statuses.map((s) => `<option ${r.status === s ? "selected" : ""}>${s}</option>`).join("")}</select></label>` : ""}
      </form>
      <div class="actions"><button class="btn" data-close>Close</button>${edit ? `<button class="btn primary" id="reg-save">Save</button>` : ""}</div>`);
    if (!edit) { m.querySelectorAll("input,select,textarea").forEach((i) => (i.disabled = true)); return; }
    $("#reg-save", m).onclick = async (e) => {
      const body = {};
      m.querySelectorAll("#reg-form [name]").forEach((i) => {
        if (i.type === "checkbox") body[i.name] = i.checked;
        else if (i.type === "datetime-local") body[i.name] = i.value ? new Date(i.value).toISOString() : "";
        else body[i.name] = i.value;
      });
      const ok = await act(e.target, () => r.id ?
        api("PUT", `/compliance/${name}/${encodeURIComponent(r.id)}`, body) :
        api("POST", `/compliance/${name}`, body), "Saved.");
      if (ok) { closeModal(); renderCompliance(); }
    };
  }

  // ── Audit log ─────────────────────────────────────────────────
  async function renderAudit() {
    setPage(`<div class="toolbar"><input id="au-q" placeholder="Filter by action, e.g. broadcast"><button class="btn" id="au-go">Filter</button></div><div id="au"></div>`);
    const load = async () => {
      const rows = await api("GET", "/compliance/audit?limit=500&action=" + encodeURIComponent($("#au-q").value.trim()));
      $("#au").innerHTML = table([{label: "When", html: (r) => fmtDate(r.at)}, {label: "Action", key: "action"},
        {label: "Source", key: "source"}, {label: "By", key: "by"}, {label: "Details", html: (r) => `<span class="fine">${esc(r.details)}</span>`}], rows);
    };
    $("#au-go").onclick = () => load().catch((e) => toast(e.message, true));
    await load();
  }

  // ── Reports ───────────────────────────────────────────────────
  async function renderReports() {
    const list = await api("GET", "/reports");
    const ex = can("reports.export");
    setPage(`<div class="note">Downloads are recorded in the audit log. Contact details are masked unless your role allows them.</div>
      <div class="section">${table([{label: "Report", key: "title"},
        {label: "Download", html: (r) => ex ? `<button class="btn small" data-r="${esc(r.key)}" data-f="csv">CSV</button> <button class="btn small" data-r="${esc(r.key)}" data-f="xlsx">Excel</button>` : "—"}], list)}</div>`);
    document.querySelectorAll("[data-r]").forEach((b) => (b.onclick = (e) =>
      act(e.target, () => download(`/reports/${b.dataset.r}?format=${b.dataset.f}`, `${b.dataset.r}.${b.dataset.f}`))));
  }

  // ── Staff ─────────────────────────────────────────────────────
  const ROLE_NAMES = {superadmin: "Super admin", developer: "Developer", pm: "Project manager", management: "Management (view-only)"};
  async function renderStaff() {
    const rows = await api("GET", "/staff");
    setPage(`<div class="toolbar"><button class="btn primary" id="st-add">Add staff member</button></div>
      <div class="note">Roles — <b>Super admin</b>: everything incl. staff & deletions · <b>Developer</b>: app control, broadcasts, tech views · <b>Project manager</b>: companies, plans, operations, compliance registers · <b>Management</b>: view-only + reports.</div>
      <div class="section">${table([{label: "Name", key: "name"}, {label: "Email", key: "email"},
        {label: "Role", html: (r) => esc(r.roleLabel || r.role)},
        {label: "Status", html: (r) => r.active ? pill("Active", "ok") : pill("Disabled", "bad")}], rows, openStaff)}</div>`);
    $("#st-add").onclick = () => {
      const m = modal(`<h2>Add staff member</h2>
        <label>Name<input id="sa-name"></label><label>Email<input id="sa-email" type="email"></label>
        <label>Role<select id="sa-role">${Object.entries(ROLE_NAMES).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("")}</select></label>
        <div class="actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="sa-save">Add</button></div>`);
      $("#sa-save", m).onclick = async (e) => {
        const r = await act(e.target, () => api("POST", "/staff", {name: $("#sa-name", m).value, email: $("#sa-email", m).value, role: $("#sa-role", m).value}));
        if (r) showLink(r.setPasswordLink, "Staff member added");
      };
    };
  }

  function showLink(link, title) {
    modal(`<h2>${esc(title)}</h2><p>Send this one-time link privately (WhatsApp/email). They open it, set a password, then sign in here.</p>
      <div class="copybox">${esc(link)}</div>
      <div class="actions"><button class="btn" id="cp-link">Copy link</button><button class="btn primary" data-close>Done</button></div>`);
    $("#cp-link").onclick = () => navigator.clipboard.writeText(link).then(() => toast("Copied."));
    if (location.hash.startsWith("#staff")) renderStaff();
  }

  function openStaff(r) {
    const m = modal(`<h2>${esc(r.name || r.email)}</h2><p class="sub">${esc(r.email)}</p>
      <label>Role<select id="se-role">${Object.entries(ROLE_NAMES).map(([k, v]) => `<option value="${k}" ${r.role === k ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></label>
      <div class="switch-row"><span>Active</span><label class="switch"><input type="checkbox" id="se-active" ${r.active ? "checked" : ""}><span></span></label></div>
      <div class="actions"><button class="btn" id="se-link">New password link</button><button class="btn" data-close>Cancel</button><button class="btn primary" id="se-save">Save</button></div>`);
    $("#se-save", m).onclick = async (e) => {
      const ok = await act(e.target, () => api("PUT", "/staff/" + encodeURIComponent(r.uid), {role: $("#se-role", m).value, active: $("#se-active", m).checked}), "Saved.");
      if (ok) { closeModal(); renderStaff(); }
    };
    $("#se-link", m).onclick = async (e) => {
      const d = await act(e.target, () => api("POST", `/staff/${encodeURIComponent(r.uid)}/password-link`));
      if (d) showLink(d.setPasswordLink, "New password link");
    };
  }

  // ── sign-in ───────────────────────────────────────────────────
  function showLogin(msg = "") {
    $("#shell").classList.add("hidden");
    $("#login").classList.remove("hidden");
    $("#login-err").textContent = msg;
  }

  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.submitter;
    btn.disabled = true;
    $("#login-err").textContent = "";
    try {
      await firebase.auth().signInWithEmailAndPassword($("#login-email").value.trim(), $("#login-pass").value);
    } catch (err) {
      $("#login-err").textContent = ["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found", "auth/invalid-login-credentials"].includes(err.code) ?
        "Email or password is wrong." : err.code === "auth/too-many-requests" ? "Too many attempts. Try again later." : "Couldn't sign in. Please try again.";
    } finally {
      btn.disabled = false;
    }
  });

  $("#forgot").onclick = async () => {
    const email = $("#login-email").value.trim();
    if (!email) return ($("#login-err").textContent = "Type your email first.");
    try { await firebase.auth().sendPasswordResetEmail(email); } catch (_) { /* same message either way */ }
    $("#login-err").textContent = "If this email has access, a reset link is on its way.";
  };

  $("#logout").onclick = () => firebase.auth().signOut();

  firebase.auth().onAuthStateChanged(async (user) => {
    if (!user) { ME = null; return showLogin(); }
    try {
      ME = await api("GET", "/me");
    } catch (e) {
      await firebase.auth().signOut();
      return showLogin(e.message);
    }
    $("#login").classList.add("hidden");
    $("#shell").classList.remove("hidden");
    $("#me-name").textContent = ME.name || ME.email;
    $("#me-role").textContent = ME.roleLabel;
    buildNav();
    route();
  });
})();
