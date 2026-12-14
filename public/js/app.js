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
    if (res.status === 401 && data.relogin) {
      await firebase.auth().signOut();
      showLogin(data.error);
      throw new Error(data.error);
    }
    if (res.status === 401 && data.needCode) {
      showCodeStep();
      throw new Error(data.error);
    }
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
    {group: "Monitor"},
    {id: "overview", title: "Overview", perm: "reports.view", render: renderOverview},
    {id: "activity", title: "Live activity", perm: "ops.view", render: renderActivity},
    {group: "App"},
    {id: "control", title: "App control", perm: "control.view", render: renderControl},
    {id: "broadcasts", title: "Broadcasts", perm: "broadcast.view", render: renderBroadcasts},
    {id: "notices", title: "Notification gallery", perm: "broadcast.view", render: renderNoticeGallery},
    {group: "Business"},
    {id: "companies", title: "Companies & plans", perm: "users.view", render: renderCompanies},
    {id: "payments", title: "Payments & revenue", perm: "payments.view", render: renderPayments, badge: "pay"},
    {id: "market", title: "Fleet Market", perm: "market.view", render: renderMarket, badge: "market"},
    {id: "languages", title: "App languages", perm: "i18n.view", render: renderLanguages},
    {id: "operations", title: "Operations", perm: "ops.view", render: renderOperations, badge: "ops"},
    {group: "Network"},
    {id: "intransit", title: "Loaded / in transit", perm: "network.view", render: renderInTransit},
    {id: "trips", title: "Trips", perm: "network.view", render: () => renderNetwork("trips")},
    {id: "drivers", title: "Drivers", perm: "network.view", render: () => renderNetwork("drivers")},
    {id: "vehicles", title: "Vehicles", perm: "network.view", render: () => renderNetwork("vehicles")},
    {id: "fleet", title: "Tracking & GPS hub", perm: "fleet.view", render: renderFleet},
    {group: "Governance"},
    {id: "verify", title: "Document checks", perm: "verify.view", render: renderVerify, badge: "verify"},
    {id: "safety", title: "Trust & safety", perm: "safety.view", render: renderSafety, badge: "safety"},
    {id: "compliance", title: "DPDP compliance", perm: "compliance.view", render: renderCompliance},
    {id: "audit", title: "Audit log", perm: "audit.view", render: renderAudit},
    {group: "Platform"},
    {id: "insights", title: "App insights", perm: "insights.view", render: renderInsights},
    {id: "ai", title: "AI usage", perm: "ai.view", render: renderAi},
    {id: "reports", title: "Reports & exports", perm: "reports.view", render: renderReports},
    {id: "health", title: "System health", perm: "health.view", render: renderHealth},
    {id: "staff", title: "Staff & roles", perm: "staff.manage", render: renderStaff},
  ];
  const BADGES = {};

  function buildNav() {
    const nav = $("#nav");
    let html = "";
    let pendingGroup = null;
    for (const p of PAGES) {
      if (p.group) { pendingGroup = p.group; continue; }
      if (!can(p.perm)) continue;
      if (pendingGroup) { html += `<div class="group">${esc(pendingGroup)}</div>`; pendingGroup = null; }
      const b = p.badge && BADGES[p.badge] ? `<span class="bdg">${esc(BADGES[p.badge])}</span>` : "";
      html += `<a href="#${p.id}" data-id="${p.id}">${esc(p.title)}${b}</a>`;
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
    const btn = $("#refresh");
    btn.classList.add("spin");
    btn.disabled = true;
    Promise.resolve().then(() => p.render())
        .then(() => { $("#stamp").textContent = "Loaded " + new Date().toLocaleTimeString("en-IN", {hour: "2-digit", minute: "2-digit"}); })
        .catch((e) => setPage(`<div class="note warn">${esc(e.message)}</div>`))
        .finally(() => { btn.classList.remove("spin"); btn.disabled = false; });
  }
  window.addEventListener("hashchange", route);
  // Nothing reloads by itself (keeps database reads and cost low).
  // Pages load when opened and when Refresh is pressed.
  $("#refresh").addEventListener("click", route);
  const themeLabel = () => { $("#theme").textContent = document.documentElement.getAttribute("data-theme") === "light" ? "Dark mode" : "Light mode"; };
  themeLabel();
  $("#theme").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("rm-theme", next); } catch (e) { /* private mode */ }
    themeLabel();
  });
  $("#menu").addEventListener("click", () => $(".side").classList.toggle("open"));

  // ── Overview ──────────────────────────────────────────────────
  async function renderOverview() {
    const d = await api("GET", "/dashboard");
    const tiers = ME.catalog.tiers;
    const k = (n, l, cls = "", sub = "") => `<div class="card kpi ${cls}"><div class="n">${typeof n === "string" ? esc(n) : num(n)}</div><div class="l">${esc(l)}</div>${sub ? `<div class="s">${esc(sub)}</div>` : ""}</div>`;
    const ret = d.lastRetention;
    const retOk = ret && (Date.now() - new Date(ret.at).getTime()) < 36 * 3600e3;
    BADGES.ops = (d.pendingComplaints || 0) + (d.kredxPending || 0) || "";
    BADGES.verify = d.verifyReview || "";
    BADGES.pay = d.upgradesPending || "";
    BADGES.safety = (d.fraudOpen || 0) + (d.loadsHeld || 0) || "";
    buildNav();
    document.querySelectorAll("#nav a").forEach((a) => a.classList.toggle("active", a.dataset.id === "overview"));
    const su = d.signups;
    const max = su ? Math.max(1, ...su.days.map((x) => x.count)) : 1;
    const totalUsers = d.users || 0;
    const rev = d.revenue;
    setPage(`
      <div class="grid">
        ${k(d.users, "Companies (accounts)", "", su ? `${num(su.days.reduce((a, b) => a + b.count, 0))} new in 14 days` : "")}
        ${k(d.paid, "Paid accounts", "tan", totalUsers ? Math.round((d.paid || 0) / totalUsers * 100) + "% conversion" : "")}
        ${rev ? k(money(rev.total), "Est. monthly revenue", "tan", `${money(rev.plans)} plans + ${money(rev.addOns)} add-ons`) : ""}
        ${k(d.openLoads, "Open loads on board", "blue")}
        ${k(d.trips, "Trips recorded")}
        ${k(d.vehicles, "Vehicles")}
        ${k(d.drivers, "Drivers")}
        ${k(d.liveSharing, "Vehicles sharing live", "blue")}
        ${k(d.inTransit, "Vehicles loaded / in transit", "blue")}
      </div>
      <div class="section"><h2>Needs attention</h2><div class="grid">
        ${k(d.pendingComplaints, "Complaints to review", d.pendingComplaints ? "bad" : "")}
        ${k(d.kredxPending, "KredX to decide", d.kredxPending ? "warn" : "")}
        ${k(d.verifyReview, "Document checks to review", d.verifyReview ? "warn" : "")}
        ${k(d.upgradesPending, "Upgrade requests to approve", d.upgradesPending ? "warn" : "")}
        ${k(d.loadsHeld, "Loads waiting for approval", d.loadsHeld ? "warn" : "")}
        ${k(d.fraudOpen, "Fraud / duplicate alerts", d.fraudOpen ? "bad" : "")}
        ${k(d.followUps, "Follow-ups due today", d.followUps ? "warn" : "")}
        ${k(d.onHold, "Accounts on hold")}
        ${k(d.openIncidents, "Open incidents", d.openIncidents ? "bad" : "")}
        ${k(d.openRequests, "Open data requests", d.openRequests ? "warn" : "")}
        ${k(d.openGrievances, "Open grievances", d.openGrievances ? "warn" : "")}
      </div></div>
      <div id="ov-fu"></div>
      <div class="section grid two">
        <div class="card"><h2>Sign-ups — last 14 days</h2><p class="sub">${su ? num(su.days.reduce((a, b) => a + b.count, 0)) + " new · " + num(su.total) + " logins in total" : "Not available"}</p>
          ${su ? `<div class="bars" style="margin-bottom:22px">${su.days.map((x) => `<div style="height:${Math.max(3, x.count / max * 100)}%" title="${esc(x.day)}: ${x.count}">${x.count ? `<em>${x.count}</em>` : ""}<span>${esc(x.day.slice(8))}</span></div>`).join("")}</div>` : ""}</div>
        <div class="card"><h2>Plan mix</h2><p class="sub">Accounts per plan</p>
          ${tiers.map((t, i) => { const n = d.tiers[i] || 0; const pct = totalUsers ? n / totalUsers * 100 : 0;
            return `<div class="mix"><div class="h"><span>${esc(t)}</span><span class="mono">${num(n)} · ${Math.round(pct)}%</span></div><div class="meter"><i style="width:${pct}%"></i></div></div>`; }).join("")}</div>
      </div>
      <div class="section grid two">
        <div><h2 style="font-size:15px;margin:0 0 10px">Newest accounts</h2>${su ? table([
          {label: "Company", html: (r) => esc(r.companyName || "(no name)")},
          {label: "Plan", html: (r) => pill(tiers[r.tier] || tiers[0], r.tier ? "tan" : "")},
          {label: "Joined", html: (r) => fmtDate(r.at)}], su.newest, (r) => openCompany(r.uid)) : ""}</div>
        <div class="card"><h2>Automatic data deletion</h2><p class="sub">DPDP retention job, every night 2:30 AM</p>
          ${ret ? `<p>${pill(retOk ? "Running" : "Check", retOk ? "ok" : "warn")} Last run ${fmtDate(ret.at)}</p>
            <dl class="kv">${Object.entries(ret.details).map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)} deleted</dd>`).join("")}</dl>` :
            `<p>${pill("No run recorded yet", "warn")}</p>`}</div>
      </div>
      <p class="fine">“—” means the number couldn't be read. Press Refresh for the latest numbers.</p>`);
    if (d.followUps) {
      const due = await api("GET", "/notes").catch(() => []);
      $("#ov-fu").innerHTML = `<div class="section"><h2>Follow-ups due</h2>${table([{label: "Due", key: "followUp"},
        {label: "Company", key: "companyName"}, {label: "Note", key: "text"}, {label: "By", key: "by"}], due, (r) => openCompany(r.uid))}</div>`;
    }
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
          <div class="card section"><h2>Test phone numbers (testing phase only)</h2>
            <p class="sub">Numbers you added in Firebase › Authentication › Phone › “Phone numbers for testing”. The app normally accepts only numbers starting with 6–9; these are let through so testers can sign in without a real SMS. <b>Clear this list before launch.</b></p>
            <label>One 10-digit number per line (without +91)<textarea id="t-phones" rows="3" ${dis}>${esc((d.testing && d.testing.phones || []).join("\n"))}</textarea></label>
            ${edit ? `<div class="actions"><button class="btn primary" id="save-testing">Save</button></div>` : ""}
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
    $("#save-testing").onclick = (e) => act(e.target, () => api("PUT", "/control/testing", {
      phones: $("#t-phones").value.split(/[\s,]+/).filter(Boolean)}), "Saved. The app picks it up on the next OTP attempt.");
    $("#save-legal").onclick = (e) => act(e.target, () => api("PUT", "/control/legal", {
      grievanceName: $("#g-name").value, grievanceEmail: $("#g-email").value,
      grievanceAddress: $("#g-addr").value}), "Saved.");
  }

  // ── Broadcasts ────────────────────────────────────────────────
  // ── Broadcasts: designer, tick-box audience, tap target, pop-ups,
  //    send now / schedule, filtered list with edit ──────────────
  const BC = {meta: null, companies: null, picked: new Set(), media: null};
  const kb = (n) => n >= 1024 * 1024 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
  // Promo pictures: longest side at most 1280 px, saved as JPEG (quality 82).
  // About 100–250 KB instead of 1–5 MB. GIFs are kept as they are (resizing
  // would lose the animation). Returns null when the original is already
  // smaller.
  async function shrinkPicture(file) {
    if (file.type === "image/gif" || !/^image\/(jpeg|png|webp)$/.test(file.type)) return null;
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale);
    const h = Math.round(bmp.height * scale);
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const g = c.getContext("2d");
    g.fillStyle = "#FFFFFF"; // transparent PNG areas become white, not black
    g.fillRect(0, 0, w, h);
    g.drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.82));
    return blob && blob.size < file.size ? {blob, w, h} : null;
  }
  const ICON = (name, size = 20) => `<span class="msi" style="font-size:${size}px">${esc(name)}</span>`;
  const txtStyle = (b, i, u) => `font-weight:${b ? 800 : 500};font-style:${i ? "italic" : "normal"};text-decoration:${u ? "underline" : "none"}`;
  const pad = (n) => String(n).padStart(2, "0");
  const localInput = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const todayLocal = () => localInput(Date.now()).slice(0, 10);
  const statusPill = (s) => pill({sent: "Sent", scheduled: "Scheduled", sending: "Sending", cancelled: "Cancelled", failed: "Failed"}[s] || s,
    {sent: "ok", scheduled: "info", sending: "info", cancelled: "", failed: "bad"}[s] || "");
  const typePill = (t) => pill(t || "info", {warning: "bad", promo: "tan", update: "info"}[t] || "");
  const actionName = (a) => !a || !a.kind ? "Nothing" : ((BC.meta && BC.meta.actions.find((x) => x.key === a.kind)) || {name: a.kind}).name;

  // The looks the phone shows: collapsed (banner / inbox row), expanded
  // (opened card / launch pop-up) and the phone's own notification tray.
  // The picture as just chosen on this computer (shows at once, GIFs animate),
  // else the uploaded copy.
  const picUrl = (m) => (m.media && (m.media.localUrl || m.media.url)) || "";
  const urlHost = (m) => m.action && m.action.kind === "url" ? (() => { try { return new URL(m.action.url).hostname; } catch (e) { return ""; } })() : "";
  function bcCollapsed(m, title) {
    const d = m.design;
    return `<div class="bcp-c" style="background:${d.bg};color:${d.fg}">
        <span class="bcp-ic" style="background:${d.accent}">${ICON(d.icon, 18)}</span>
        <div class="bcp-tx"><div style="${txtStyle(d.tb, d.ti, d.tu)}">${esc(title || m.title || "Title")}</div>
        <div class="bcp-one" style="${txtStyle(d.bb, d.bi, d.bu)}">${esc(m.body || "Message")}</div></div>
        ${m.media ? `<img class="bcp-thumb" alt="" src="${esc(picUrl(m))}">` : ""}</div>`;
  }
  function bcExpanded(m, title) {
    const d = m.design;
    const host = urlHost(m);
    return `<div class="bcp-e" style="background:${d.bg};color:${d.fg}">
        ${m.media ? `<img class="bcp-img" alt="" src="${esc(picUrl(m))}">` : ""}
        <div class="bcp-eh"><span class="bcp-ic" style="background:${d.accent}">${ICON(d.icon, 20)}</span>
        <div style="${txtStyle(d.tb, d.ti, d.tu)};font-size:16px">${esc(title || m.title || "Title")}</div></div>
        <div style="${txtStyle(d.bb, d.bi, d.bu)};white-space:pre-wrap;margin-top:6px">${esc(m.body || "Message")}</div>
        <div class="bcp-btns">${m.popup ? `<span class="bcp-btn ghost" style="color:${d.fg}">Close</span>` : ""}
        ${m.action && m.action.kind ? `<span class="bcp-btn" style="background:${d.accent}">${esc(m.action.label || "Open")}</span>` : ""}</div>
        ${host ? `<div class="fine" style="color:${d.fg};opacity:.7;margin-top:6px">Opens ${esc(host)} after the user confirms leaving NavGati</div>` : ""}</div>`;
  }
  const bcTray = (m) => `<div class="bcp-tray"><b>NavGati</b> · now<div><b>${esc(m.title || "Title")}</b></div><div>${esc(m.body || "Message")}</div>
        ${m.media ? `<img class="bcp-trayimg" alt="" src="${esc(picUrl(m))}">` : ""}</div>`;
  function bcPreviewHtml(m) {
    return `<h3 class="bcp-h">Collapsed · in-app banner & inbox row</h3>${bcCollapsed(m)}
      <h3 class="bcp-h">Expanded · opened card${m.popup ? " & launch pop-up" : ""}</h3>${bcExpanded(m)}
      <h3 class="bcp-h">Phone notification tray (plain) · expanded</h3>${bcTray(m)}
      <p class="fine">The phone's own tray shows plain text and the picture; the design shows inside the app. Android shows a small thumbnail until the user pulls the notification down. Wide pictures (about 2:1, e.g. 1024×512) look best there.</p>
      <p class="fine">Tap opens: <b>${esc(actionName(m.action))}</b>${m.action && m.action.loadLabel ? " · " + esc(m.action.loadLabel) : ""}${m.popup ? ` · Launch pop-up ${esc(m.popup.perDay)}× a day${m.popup.endDate ? " until " + esc(m.popup.endDate) : " until stopped"}` : ""}</p>`;
  }

  async function renderBroadcasts() {
    const send = can("broadcast.send");
    const [list, meta] = await Promise.all([api("GET", "/broadcasts"), BC.meta ? BC.meta : api("GET", "/broadcasts/meta")]);
    BC.meta = meta;
    BC.media = null;
    BC.picked = new Set();
    const toggles = (p) => ["b", "i", "u"].map((k) => `<button type="button" class="btn small fmt" data-f="${p}${k}" title="${{b: "Bold", i: "Italic", u: "Underline"}[k]}"><span style="${k === "b" ? "font-weight:800" : k === "i" ? "font-style:italic" : "text-decoration:underline"}">${k.toUpperCase()}</span></button>`).join("");
    setPage(`
      ${send ? `<div class="bc-grid"><div class="card"><h2>New broadcast</h2>
        <p class="sub">“Everyone” and “Paid plans only” go to the app's announcement inbox; other audiences go to each company's Notifications. All get a push.</p>
        <div class="row"><label>Type<select id="bc-type">${ME.catalog.broadcastTypes.map((t) => `<option value="${esc(t)}">${esc(t.charAt(0).toUpperCase() + t.slice(1))}</option>`).join("")}</select></label>
          <label>Icon<select id="bc-icon">${meta.icons.map((i) => `<option value="${esc(i)}">${esc(i.replace(/_/g, " "))}</option>`).join("")}</select></label></div>
        <label>Title (max 65)<div class="fmtrow"><input id="bc-title" maxlength="65">${toggles("t")}</div></label>
        <label>Message (max 240)<div class="fmtrow"><textarea id="bc-body" maxlength="240"></textarea><span class="fmtcol">${toggles("b")}</span></div></label>
        <div class="row"><label>Background<input type="color" id="bc-bg"></label><label>Text colour<input type="color" id="bc-fg"></label>
          <label>Accent (icon & button)<input type="color" id="bc-ac"></label></div>
        <div id="bc-promo" class="hidden section card"><h3>Promo picture</h3>
          <p class="fine">JPG, PNG or WebP (made smaller automatically to at most 1280 px, about 100–250 KB) · GIF up to 3 MB, kept as it is. Shown in the expanded card, the pop-up and the phone tray. Every phone that gets the push downloads the picture, so smaller pictures save data and cost.</p>
          <div class="actions" style="justify-content:flex-start"><input type="file" id="bc-file" accept="image/jpeg,image/png,image/webp,image/gif" style="width:auto"><button class="btn small hidden" id="bc-unpic">Remove picture</button></div>
          <h3 style="margin-top:12px">Launch pop-up</h3>
          <label class="chk"><input type="checkbox" id="bc-pop"> Show as a pop-up when the app opens</label>
          <div class="row" id="bc-popx"><label>Times a day (per user)<input type="number" id="bc-perday" min="1" max="100" step="1" placeholder="e.g. 2"></label>
          <label>Last day (blank = until you stop it)<input type="date" id="bc-end"></label></div></div>
        <div class="row"><label>When tapped, open<select id="bc-act">${meta.actions.map((a) => `<option value="${esc(a.key)}">${esc(a.name)}</option>`).join("")}</select></label>
          <label>Button text<input id="bc-actlabel" maxlength="24" placeholder="Open"></label></div>
        <div id="bc-actx"></div>
        <div class="row"><label>Audience<select id="bc-aud">${ME.catalog.audiences.map((a) => `<option value="${esc(a.key)}">${esc(a.name)}</option>`).join("")}</select></label></div>
        <div id="bc-extra"></div>
        <div class="section"><label class="chk"><input type="radio" name="bc-when" value="now" checked> Send now</label>
          <label class="chk"><input type="radio" name="bc-when" value="later"> Schedule for later</label>
          <div id="bc-whenx" class="hidden"><label>Date and time (India time)<input type="datetime-local" id="bc-at"></label>
          <p class="fine">Only future times can be picked (at least 5 minutes ahead, up to 180 days).</p></div></div>
        <div class="actions"><button class="btn" id="bc-preview">How many will get it?</button><button class="btn primary" id="bc-send">Send now</button></div>
        <p class="fine" id="bc-count"></p></div>
        <div class="card bc-prev"><h2>Preview</h2><div id="bc-pv"></div></div></div>` : ""}
      <div class="section"><h2>Pushed & scheduled</h2>
        <div class="toolbar"><input id="bf-q" placeholder="Search title or message">
          <select id="bf-status"><option value="">All statuses</option><option value="scheduled">Scheduled</option><option value="sent">Sent</option><option value="failed">Failed</option><option value="cancelled">Cancelled</option></select>
          <select id="bf-type"><option value="">All types</option>${ME.catalog.broadcastTypes.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join("")}</select>
          <select id="bf-aud"><option value="">All audiences</option><option value="all_users">Everyone</option><option value="paid_tier">Paid plans only</option><option value="targeted">Chosen / filtered companies</option></select>
          <label class="chk"><input type="checkbox" id="bf-pop"> Pop-ups running</label>
          <label class="fine">From<input type="date" id="bf-from" style="min-width:0"></label><label class="fine">To<input type="date" id="bf-to" style="min-width:0"></label></div>
        <div id="bf-list"></div></div>`);
    const drawList = () => {
      const q = $("#bf-q").value.trim().toLowerCase();
      const st = $("#bf-status").value;
      const ty = $("#bf-type").value;
      const au = $("#bf-aud").value;
      const po = $("#bf-pop").checked;
      const from = $("#bf-from").value;
      const to = $("#bf-to").value;
      const rows = list.filter((r) => (!q || `${r.title} ${r.body}`.toLowerCase().includes(q)) && (!st || r.status === st) &&
        (!ty || r.type === ty) && (!au || (au === "targeted" ? !["all_users", "paid_tier"].includes(r.target) : r.target === au)) &&
        (!po || (r.popup && r.popup.active)) && (!from || localInput(Date.parse(r.at)).slice(0, 10) >= from) &&
        (!to || localInput(Date.parse(r.at)).slice(0, 10) <= to));
      $("#bf-list").innerHTML = `<p class="fine">${num(rows.length)} shown · ${num(list.filter((r) => r.status === "scheduled").length)} scheduled</p>` + table([
        {label: "When", html: (r) => `${fmtDate(r.at)}${r.status === "scheduled" ? `<div class="fine">scheduled</div>` : r.scheduled ? `<div class="fine">was scheduled</div>` : ""}`},
        {label: "Title", html: (r) => `<b>${esc(r.title)}</b>${r.media ? " 🖼" : ""}<div class="fine">${esc((r.body || "").slice(0, 70))}</div>`},
        {label: "Audience", html: (r) => pill(r.audience || r.target, "info")},
        {label: "Type", html: (r) => typePill(r.type)},
        {label: "Tap opens", html: (r) => esc(actionName(r.action))},
        {label: "Status", html: (r) => `${statusPill(r.status)}${r.error ? `<div class="fine" title="${esc(r.error)}">${esc(r.error.slice(0, 50))}</div>` : ""}${r.popup ? `<div class="fine">pop-up ${r.popup.active ? `on · ${esc(r.popup.perDay)}×/day` : "off"}</div>` : ""}`},
        {label: "Push", html: (r) => esc(r.push || "—")},
        {label: "", html: (r) => `<button class="btn small" data-pv="${esc(r.id)}">Preview</button>${send && r.status === "scheduled" ? ` <button class="btn small primary" data-ed="${esc(r.id)}">Edit</button>` : ""}${send && r.popup && r.popup.active ? ` <button class="btn small" data-stop="${esc(r.id)}">Stop pop-up</button>` : ""}`},
      ], rows);
      const byId = (id) => list.find((r) => r.id === id);
      document.querySelectorAll("[data-pv]").forEach((b) => (b.onclick = () => {
        const r = byId(b.dataset.pv);
        modal(`<h2>${esc(r.title)}</h2><div class="bc-prev">${bcPreviewHtml({...r, design: r.design || {bg: "#FFFFFF", fg: "#0F172A", accent: "#16A34A", icon: "notifications_active", tb: true}, popup: r.popup})}</div>
          <div class="actions"><button class="btn" data-close>Close</button></div>`);
      }));
      document.querySelectorAll("[data-ed]").forEach((b) => (b.onclick = () => editScheduled(byId(b.dataset.ed))));
      document.querySelectorAll("[data-stop]").forEach((b) => (b.onclick = async (e) => {
        if (!confirm("Stop this pop-up now? Phones stop showing it at the next app launch.")) return;
        if (await act(e.target, () => api("PUT", `/broadcasts/popups/${encodeURIComponent(b.dataset.stop)}`, {active: false}), "Pop-up stopped.")) renderBroadcasts();
      }));
    };
    ["#bf-q", "#bf-status", "#bf-type", "#bf-aud", "#bf-pop", "#bf-from", "#bf-to"].forEach((s) => ($(s).oninput = $(s).onchange = drawList));
    drawList();
    if (!send) return;

    // ── the form ──
    const flags = {tb: true, ti: false, tu: false, bb: false, bi: false, bu: false};
    const applyLook = () => {
      const l = meta.looks[$("#bc-type").value];
      $("#bc-bg").value = l.bg; $("#bc-fg").value = l.fg; $("#bc-ac").value = l.accent; $("#bc-icon").value = l.icon;
    };
    const message = () => {
      const kind = $("#bc-act").value;
      const promo = $("#bc-type").value === "promo";
      const action = kind ? {kind, label: $("#bc-actlabel").value.trim(),
        ...(kind === "load" && $("#bx-load") ? {loadId: $("#bx-load").value, loadLabel: $("#bx-load").selectedOptions[0] ? $("#bx-load").selectedOptions[0].textContent : ""} : {}),
        ...(kind === "url" && $("#bx-url") ? {url: $("#bx-url").value.trim()} : {})} : {kind: ""};
      return {title: $("#bc-title").value.trim(), body: $("#bc-body").value.trim(), type: $("#bc-type").value,
        design: {bg: $("#bc-bg").value, fg: $("#bc-fg").value, accent: $("#bc-ac").value, icon: $("#bc-icon").value, ...flags},
        media: promo ? BC.media : null, action,
        popup: promo && $("#bc-pop").checked ? {enabled: true, perDay: Number($("#bc-perday").value), endDate: $("#bc-end").value} : null};
    };
    const drawPreview = () => { $("#bc-pv").innerHTML = bcPreviewHtml(message()); };
    document.querySelectorAll(".fmt").forEach((b) => (b.onclick = () => {
      flags[b.dataset.f] = !flags[b.dataset.f];
      b.classList.toggle("primary", flags[b.dataset.f]);
      drawPreview();
    }));
    document.querySelectorAll(".fmt").forEach((b) => b.classList.toggle("primary", flags[b.dataset.f]));
    const drawType = () => {
      applyLook();
      const promo = $("#bc-type").value === "promo";
      $("#bc-promo").classList.toggle("hidden", !promo);
      drawPreview();
    };
    $("#bc-type").onchange = drawType;
    ["#bc-title", "#bc-body", "#bc-bg", "#bc-fg", "#bc-ac", "#bc-icon", "#bc-actlabel", "#bc-perday", "#bc-end"].forEach((s) => ($(s).oninput = $(s).onchange = drawPreview));
    $("#bc-end").min = todayLocal();
    const drawPop = () => { $("#bc-popx").classList.toggle("hidden", !$("#bc-pop").checked); drawPreview(); };
    $("#bc-pop").onchange = drawPop;
    $("#bc-file").onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      if (f.type === "image/gif" ? f.size > meta.limits.gifBytes : f.size > 20 * 1024 * 1024) {
        e.target.value = "";
        return toast(f.type === "image/gif" ? "GIFs can be up to 3 MB." : "That picture is too large (over 20 MB).", true);
      }
      // Every phone that gets the push downloads this picture, so it is made
      // smaller first (saves users' data and NavGati's storage bill).
      const slim = await shrinkPicture(f).catch(() => null);
      const blob = slim ? slim.blob : f;
      if (blob.size > (f.type === "image/gif" ? meta.limits.gifBytes : meta.limits.imageBytes)) {
        e.target.value = "";
        return toast(f.type === "image/gif" ? "GIFs can be up to 3 MB." : "Pictures can be up to 1 MB, even after making them smaller.", true);
      }
      const b64 = await new Promise((ok, no) => { const rd = new FileReader(); rd.onload = () => ok(String(rd.result).split(",")[1]); rd.onerror = no; rd.readAsDataURL(blob); });
      const r = await act(e.target, () => api("POST", "/broadcasts/media", {b64}),
          slim ? `Picture uploaded (made smaller: ${kb(f.size)} → ${kb(blob.size)}).` : `Picture uploaded (${kb(blob.size)}).`);
      if (r) { BC.media = {url: r.url, kind: r.kind, localUrl: URL.createObjectURL(blob)}; $("#bc-unpic").classList.remove("hidden"); drawPreview(); } else e.target.value = "";
    };
    $("#bc-unpic").onclick = () => { BC.media = null; $("#bc-file").value = ""; $("#bc-unpic").classList.add("hidden"); drawPreview(); };
    const drawAct = () => {
      const k = $("#bc-act").value;
      $("#bc-actx").innerHTML = k === "load" ? (meta.loads.length ? `<label>Load to open<select id="bx-load">${meta.loads.map((l) => `<option value="${esc(l.id)}">${esc(l.label)}${l.postedDate ? " · " + esc(l.postedDate) : ""}</option>`).join("")}</select></label>` :
        `<div class="note warn">There are no open loads on the board right now.</div>`) :
        k === "url" ? `<label>Web page address<input id="bx-url" maxlength="500" placeholder="https://example.com/offer"></label>
          <p class="fine">Before leaving the app, users are asked to confirm (NavGati isn't responsible for outside websites).</p>` : "";
      ["#bx-load", "#bx-url"].forEach((s) => { if ($(s)) $(s).oninput = $(s).onchange = drawPreview; });
      drawPreview();
    };
    $("#bc-act").onchange = drawAct;

    // Audience: tick-box list of companies
    const drawPicker = () => {
      const q = ($("#cp-q") ? $("#cp-q").value : "").trim().toLowerCase();
      const tier = $("#cp-tier") ? $("#cp-tier").value : "";
      const shown = BC.companies.filter((c) => (!q || `${c.name} ${c.uid} ${c.phone4} ${c.state}`.toLowerCase().includes(q)) && (tier === "" || String(c.tier) === tier));
      $("#cp-n").textContent = `${BC.picked.size} selected · ${shown.length} shown of ${BC.companies.length}`;
      $("#cp-list").innerHTML = shown.slice(0, 1000).map((c) => `<label class="cp-row"><input type="checkbox" data-u="${esc(c.uid)}" ${BC.picked.has(c.uid) ? "checked" : ""}>
        <span><b>${esc(c.name)}</b> <span class="fine">${esc(ME.catalog.tiers[c.tier] || "")}${c.state ? " · " + esc(c.state) : ""}${c.phone4 ? " · ••" + esc(c.phone4) : ""}</span></span></label>`).join("") ||
        `<div class="empty">No companies match.</div>`;
      $("#cp-list").querySelectorAll("input[data-u]").forEach((i) => (i.onchange = () => {
        if (i.checked) BC.picked.add(i.dataset.u); else BC.picked.delete(i.dataset.u);
        $("#cp-n").textContent = `${BC.picked.size} selected · ${shown.length} shown of ${BC.companies.length}`;
      }));
      $("#cp-all").onclick = () => { shown.forEach((c) => BC.picked.add(c.uid)); drawPicker(); };
      $("#cp-none").onclick = () => { BC.picked.clear(); drawPicker(); };
    };
    const drawExtra = async () => {
      const t = $("#bc-aud").value;
      $("#bc-count").textContent = "";
      $("#bc-extra").innerHTML = t === "plan" ? `<label>Plan<select id="bx-tier">${ME.catalog.tiers.map((x, i) => `<option value="${i}">${esc(x)}</option>`).join("")}</select></label>` :
        t === "state" ? `<label>State (first 2 digits of the company's GSTIN)<select id="bx-state">${Object.entries(ME.catalog.gstStates).map(([c, n]) => `<option value="${c}">${esc(n)} (${c})</option>`).join("")}</select></label>` :
        t === "city" ? `<label>City or area (matched in the company address)<input id="bx-city" maxlength="60" placeholder="Surat"></label>` :
        t === "companies" ? `<div class="card cp"><div class="toolbar"><input id="cp-q" placeholder="Search company, state, last 4 digits of phone">
          <select id="cp-tier"><option value="">All plans</option>${ME.catalog.tiers.map((x, i) => `<option value="${i}">${esc(x)}</option>`).join("")}</select>
          <button class="btn small" id="cp-all">Tick all shown</button><button class="btn small" id="cp-none">Clear</button></div>
          <p class="fine" id="cp-n">Loading companies…</p><div id="cp-list" class="cp-list"></div></div>` : "";
      $("#bc-preview").classList.toggle("hidden", t === "all_users" || t === "paid_tier");
      if (t === "companies") {
        if (!BC.companies) BC.companies = await api("GET", "/broadcasts/companies").catch((e) => { toast(e.message, true); return []; });
        $("#cp-q").oninput = drawPicker;
        $("#cp-tier").onchange = drawPicker;
        drawPicker();
      }
    };
    const audience = () => {
      const v = (id) => ($(id) ? $(id).value : "");
      return {target: $("#bc-aud").value, tier: v("#bx-tier"), state: v("#bx-state"), city: v("#bx-city"), uids: [...BC.picked]};
    };
    $("#bc-aud").onchange = drawExtra;
    // Send now / schedule (future only)
    const setMin = () => { $("#bc-at").min = localInput(Date.now() + 5 * 60e3); $("#bc-at").max = localInput(Date.now() + 180 * 864e5); };
    document.querySelectorAll("[name=bc-when]").forEach((r) => (r.onchange = () => {
      const later = $("[name=bc-when]:checked").value === "later";
      $("#bc-whenx").classList.toggle("hidden", !later);
      $("#bc-send").textContent = later ? "Schedule" : "Send now";
      if (later) { setMin(); if (!$("#bc-at").value) $("#bc-at").value = localInput(Date.now() + 60 * 60e3); }
    }));
    $("#bc-preview").onclick = async (e) => {
      const r = await act(e.target, () => api("POST", "/broadcasts", {...message(), title: $("#bc-title").value.trim() || "preview", ...audience(), preview: true}));
      if (r) $("#bc-count").textContent = r.everyone ? `Goes to ${r.label}.` : `${r.companies} companies match (${r.label}).`;
    };
    $("#bc-send").onclick = async (e) => {
      const m = message();
      if (!m.title) return toast("Please write a title.", true);
      if (m.popup && !(Number.isInteger(m.popup.perDay) && m.popup.perDay >= 1)) return toast("Enter how many times a day the pop-up shows.", true);
      const later = $("[name=bc-when]:checked").value === "later";
      let sendAt = "";
      if (later) {
        const ms = new Date($("#bc-at").value).getTime();
        if (!$("#bc-at").value || Number.isNaN(ms) || ms < Date.now() + 2 * 60e3) return toast("Pick a date and time in the future.", true);
        sendAt = new Date(ms).toISOString();
      }
      const aud = audience();
      const pv = await act(e.target, () => api("POST", "/broadcasts", {...m, ...aud, preview: true}));
      if (!pv) return;
      const who = pv.everyone ? pv.label : `${pv.companies} companies (${pv.label})`;
      if (!confirm(later ? `Schedule this for ${who} on ${fmtDate(sendAt)}?` : `Send this to ${who} now?`)) return;
      const r = await act(e.target, () => api("POST", "/broadcasts", {...m, ...aud, when: later ? "later" : "now", sendAt}));
      if (!r) return;
      toast(r.scheduled ? `Scheduled for ${fmtDate(r.sendAt)}.` : r.kind === "targeted" ? `Sent to ${r.companies} companies · ${r.pushed} phones got the push.` :
        r.ok ? "Sent." : "Saved, but the push failed: " + r.pushError, r.ok === false);
      renderBroadcasts();
    };
    drawType();
    // Started from the Notification gallery ("Start a broadcast like this").
    const start = (() => { try { return JSON.parse(sessionStorage.getItem("bc-start") || "null"); } catch (e) { return null; } })();
    sessionStorage.removeItem("bc-start");
    if (start) {
      if (ME.catalog.broadcastTypes.includes(start.type)) { $("#bc-type").value = start.type; drawType(); }
      $("#bc-title").value = start.title || "";
      $("#bc-body").value = start.body || "";
      if (meta.actions.some((a) => a.key === start.act)) $("#bc-act").value = start.act;
      $("#bc-actlabel").value = start.label || "";
      toast("Sample filled in. Change the wording before sending.");
    }
    drawPop();
    drawAct();
    drawExtra();
  }

  // Edit a scheduled broadcast: new time, send now, or cancel.
  function editScheduled(r) {
    const m = modal(`<h2>Scheduled · ${esc(r.title)}</h2><p class="sub">${esc(r.audience)} · now set for ${fmtDate(r.sendAt)}</p>
      <label>New date and time (India time)<input type="datetime-local" id="es-at" value="${esc(localInput(Date.parse(r.sendAt)))}"></label>
      <p class="fine">Only future times (at least 5 minutes ahead).</p>
      <div class="actions"><button class="btn danger" id="es-cancel">Cancel broadcast</button><span class="sp"></span>
      <button class="btn" id="es-now">Send now</button><button class="btn primary" id="es-save">Save new time</button><button class="btn" data-close>Close</button></div>`);
    $("#es-at", m).min = localInput(Date.now() + 5 * 60e3);
    $("#es-at", m).max = localInput(Date.now() + 180 * 864e5);
    const done = (msg) => { closeModal(); toast(msg); renderBroadcasts(); };
    $("#es-save", m).onclick = async (e) => {
      const ms = new Date($("#es-at", m).value).getTime();
      if (Number.isNaN(ms) || ms < Date.now() + 2 * 60e3) return toast("Pick a date and time in the future.", true);
      const x = await act(e.target, () => api("PUT", `/broadcasts/scheduled/${encodeURIComponent(r.id)}`, {action: "reschedule", sendAt: new Date(ms).toISOString()}));
      if (x) done(`Moved to ${fmtDate(x.sendAt)}.`);
    };
    $("#es-now", m).onclick = async (e) => {
      if (!confirm("Send this broadcast now instead of at the scheduled time?")) return;
      const x = await act(e.target, () => api("PUT", `/broadcasts/scheduled/${encodeURIComponent(r.id)}`, {action: "send_now"}));
      if (x) done(x.failed ? "Couldn't send: " + x.error : "Sent.");
    };
    $("#es-cancel", m).onclick = async (e) => {
      if (!confirm("Cancel this scheduled broadcast? It will not be sent.")) return;
      const x = await act(e.target, () => api("PUT", `/broadcasts/scheduled/${encodeURIComponent(r.id)}`, {action: "cancel"}));
      if (x) done("Cancelled.");
    };
  }

  // ── Notification gallery ──────────────────────────────────────
  // Every kind of message NavGati sends, drawn the way phones show it.
  // Preview only (nothing is sent) and no database reads.
  const NG = {data: null};
  function ngPhone(inner, cls = "") { return `<div class="ng-phone ${cls}">${inner}</div>`; }
  function ngViews(n, view) {
    const tray = view !== "app";
    const inApp = view !== "tray";
    const out = [];
    if (n.kind === "notice") {
      const m = {...n, design: n.design};
      if (tray && n.channels.includes("Push")) out.push(["Phone tray", bcTray(m)]);
      if (inApp && (n.channels.includes("In-app banner") || n.channels.includes("Inbox"))) {
        out.push([n.channels.includes("In-app banner") ? "In-app banner & inbox row" : "Inbox row", bcCollapsed(m, n.inboxTitle)]);
      }
      if (inApp) out.push([n.popup ? "Opened card & launch pop-up" : "Opened card", bcExpanded(m, n.inboxTitle)]);
    } else if (n.kind === "alert") {
      if (tray && n.channels.includes("Push")) out.push(["Phone tray", bcTray(n)]);
      if (inApp) {
        const sev = {high: ["Serious", "bad"], medium: ["Medium", "tan"], info: ["Info", "info"]}[n.severity] || ["", ""];
        out.push(["GPS hub list", `<div class="ng-alert ng-${esc(n.severity)}"><div><b>${esc(n.name)}</b> ${pill(sev[0], sev[1])}</div>
          <div>${esc(n.body)}</div><div class="fine">just now · Acknowledge</div></div>`]);
      }
    } else if (n.kind === "local") {
      if (tray) out.push(["Phone tray", bcTray(n)]);
    } else if (inApp) {
      if (n.kind === "bar") {
        const warn = n.level === "warning";
        out.push(["Home screen bar", `<div class="ng-bar ${warn ? "warn" : ""}">${ICON(warn ? "warning" : "campaign", 18)}<span>${esc(n.title)} — ${esc(n.body)}</span></div>`]);
      } else if (n.kind === "dialog") {
        out.push(["Blocking box", ngPhone(`<div class="ng-dialog"><b>${esc(n.title)}</b><p>${esc(n.body)}</p><div class="ng-dbtn"><span>${esc(n.button)}</span></div></div>`, "dim")]);
      } else if (n.kind === "snack") {
        out.push(["Bottom of the screen", ngPhone(`<div class="ng-snack"><span>${esc(n.body)}</span><b>${esc(n.button)}</b></div>`, "low")]);
      } else if (n.kind === "screen") {
        out.push(["Full screen", ngPhone(`<div class="ng-screen">${ICON(n.icon || "build_circle", 44)}<b>${esc(n.title)}</b><p>${esc(n.body)}</p></div>`, "dark")]);
      }
    }
    return out;
  }
  async function renderNoticeGallery() {
    if (!NG.data) NG.data = await api("GET", "/broadcasts/catalog");
    const {groups, items} = NG.data;
    const send = can("broadcast.send");
    setPage(`<p class="sub">Every message NavGati sends, shown the way phones display it: the phone's notification tray, inside the app, or both.
        Sample wording; real messages fill in the company, vehicle, plan and dates. Nothing here is sent.</p>
      <div class="toolbar"><input id="ng-q" placeholder="Search messages">
        <select id="ng-g"><option value="">All groups</option>${groups.map((g) => `<option>${esc(g)}</option>`).join("")}</select>
        <select id="ng-v"><option value="all">Tray and in-app</option><option value="tray">Phone tray only</option><option value="app">In the app only</option></select></div>
      <p class="fine" id="ng-n"></p><div id="ng-list"></div>`);
    const draw = () => {
      const q = $("#ng-q").value.trim().toLowerCase();
      const g = $("#ng-g").value;
      const v = $("#ng-v").value;
      const shown = items.filter((n) => (!g || n.group === g) &&
        (!q || `${n.name} ${n.title} ${n.body} ${n.from} ${n.when}`.toLowerCase().includes(q)));
      $("#ng-n").textContent = `${shown.length} of ${items.length} message types`;
      let html = "";
      for (const grp of groups) {
        const list = shown.filter((n) => n.group === grp);
        if (!list.length) continue;
        html += `<h2 class="ng-gh">${esc(grp)}</h2><div class="ng-grid">` + list.map((n) => {
          const views = ngViews(n, v);
          return `<div class="card ng-card"><div class="ng-head"><b>${esc(n.name)}</b>
              ${n.channels.map((c) => pill(c, "info")).join(" ")}</div>
            <dl class="ng-meta"><dt>Sent by</dt><dd>${esc(n.from)}</dd><dt>When</dt><dd>${esc(n.when)}</dd>
              <dt>Who gets it</dt><dd>${esc(n.who)}</dd>${n.tapOpens ? `<dt>Tap opens</dt><dd>${esc(n.tapOpens)}</dd>` : ""}
              ${n.popup ? `<dt>Pop-up</dt><dd>${esc(n.popup.perDay)}× a day per user (set when sending)</dd>` : ""}</dl>
            ${views.length ? views.map(([label, h]) => `<h3 class="bcp-h">${esc(label)}</h3>${h}`).join("") : `<p class="fine">Not shown in this view.</p>`}
            ${n.media && n.media.sample ? `<p class="fine">Sample picture. Real promo pictures are made smaller before upload (see Broadcasts).</p>` : ""}
            ${send && n.editable ? `<div class="actions"><button class="btn small primary" data-use="${esc(n.key)}">Start a broadcast like this</button></div>` : ""}</div>`;
        }).join("") + `</div>`;
      }
      $("#ng-list").innerHTML = html || `<div class="empty">No messages match.</div>`;
      document.querySelectorAll("[data-use]").forEach((b) => (b.onclick = () => {
        const n = items.find((x) => x.key === b.dataset.use);
        sessionStorage.setItem("bc-start", JSON.stringify({type: n.type, title: n.title, body: n.body,
          act: (n.action && n.action.kind) || "", label: (n.action && n.action.label) || ""}));
        location.hash = "broadcasts";
      }));
    };
    ["#ng-q", "#ng-g", "#ng-v"].forEach((s) => ($(s).oninput = $(s).onchange = draw));
    draw();
  }

  // ── Companies ─────────────────────────────────────────────────
  async function renderCompanies() {
    const edit = can("users.edit");
    setPage(`<div class="toolbar">
        <input id="c-q" placeholder="Search company name, phone, email, GSTIN or id">
        <select id="c-tier"><option value="">All plans</option>${ME.catalog.tiers.map((t, i) => `<option value="${i}">${esc(t)}</option>`).join("")}</select>
        <select id="c-status"><option value="">Any status</option><option value="active">Active</option><option value="suspended">On hold</option></select>
        <button class="btn" id="c-go">Search</button><span class="sp"></span>
        ${edit ? `<button class="btn" id="c-quick">Quick plan change</button>` : ""}</div><div id="c-list" class="empty">Loading…</div>`);
    const load = async () => {
      const qs = new URLSearchParams({q: $("#c-q").value, tier: $("#c-tier").value, status: $("#c-status").value});
      const d = await api("GET", "/users?" + qs);
      $("#c-list").outerHTML = `<div id="c-list"><p class="fine">${num(d.total)} found${d.limited ? " · showing the 100 most recently active — search to find others" : ""}</p>${table([
        {label: "Company", html: (r) => esc(r.companyName || "(no name)")},
        {label: "Phone", key: "phone"}, {label: "GSTIN", key: "gstin"},
        {label: "Plan", html: (r) => pill(r.tierName, r.tier ? "tan" : "") + (r.addOns.length ? ` <span class="fine">+${r.addOns.length} add-on${r.addOns.length > 1 ? "s" : ""}</span>` : "")},
        {label: "₹/month", html: (r) => `<span class="mono">${money(r.monthly)}</span>`},
        {label: "Status", html: (r) => r.status === "suspended" ? pill("On hold", "bad") : pill("Active", "ok")},
        {label: "Features off", html: (r) => r.featuresOff.length ? esc(r.featuresOff.join(", ")) : "—"},
        {label: "Last update", html: (r) => fmtDate(r.updatedAt)},
      ], d.rows, (r) => openCompany(r.uid))}</div>`;
    };
    $("#c-go").onclick = () => load().catch((e) => toast(e.message, true));
    $("#c-q").addEventListener("keydown", (e) => e.key === "Enter" && $("#c-go").click());
    if (edit) $("#c-quick").onclick = quickPlan;
    await load();
  }

  // Change a plan by phone number or account id (old "Quick plan override").
  function quickPlan() {
    const m = modal(`<h2>Quick plan change</h2>
      <div class="row"><label>Phone number or account id<input id="qp-q" placeholder="98765 43210"></label>
      <label>New plan<select id="qp-tier">${ME.catalog.tiers.map((t, i) => `<option value="${i}">${esc(t)}</option>`).join("")}</select></label></div>
      <label>Valid until (optional)<input id="qp-exp" type="date"></label>
      <p class="fine" id="qp-who"></p>
      <div class="actions"><button class="btn" data-close>Cancel</button><button class="btn" id="qp-find">Find account</button><button class="btn primary" id="qp-save" disabled>Apply plan</button></div>`);
    let found = null;
    $("#qp-find", m).onclick = async (e) => {
      found = await act(e.target, () => api("GET", "/users/lookup/one?q=" + encodeURIComponent($("#qp-q", m).value.trim())));
      $("#qp-who", m).textContent = found ? `Found: ${found.companyName || "(no name)"} — currently ${found.tierName}` : "";
      $("#qp-save", m).disabled = !found;
    };
    $("#qp-save", m).onclick = async (e) => {
      if (!found) return;
      const ok = await act(e.target, () => api("PUT", `/users/${encodeURIComponent(found.uid)}/plan`,
        {tier: Number($("#qp-tier", m).value), expiryDate: $("#qp-exp", m).value}), "Plan changed. The app updates instantly.");
      if (ok) closeModal();
    };
  }

  async function openCompany(uid) {
    const m = modal(`<div class="empty">Loading…</div>`);
    let d;
    try { d = await api("GET", "/users/" + encodeURIComponent(uid)); } catch (e) { m.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    const edit = can("users.edit");
    const p = d.profile;
    const feats = ME.catalog.features;
    setTimeout(() => document.querySelectorAll("[data-go]").forEach((b) => (b.onclick = () => {
      closeModal();
      location.hash = b.dataset.go + "/" + encodeURIComponent(uid);
    })));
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
        <dt>App</dt><dd>${d.appInfo ? `${esc(d.appInfo.version || "?")}+${esc(d.appInfo.build || "?")}${d.appInfo.patch ? " (patch " + esc(d.appInfo.patch) + ")" : ""} · ${esc(d.appInfo.platform || "")} ${esc(d.appInfo.os || "")} · last seen ${esc(d.appInfo.lastSeenDay || "—")}` : "Not reported (older app)"}</dd>
      </dl>
      <div class="actions" style="justify-content:flex-start">
        ${can("network.view") ? `<button class="btn small" data-go="trips">Trips</button><button class="btn small" data-go="drivers">Drivers</button><button class="btn small" data-go="vehicles">Vehicles</button>` : ""}
        ${can("verify.view") ? `<button class="btn small" data-go="verify">Document checks</button>` : ""}
        ${can("fleet.view") ? `<button class="btn small" data-go="fleet/company">GPS hub</button>` : ""}</div>
      <div class="section card"><h2>Notes & follow-ups</h2><p class="sub">Only NavGati staff see these.</p><div id="u-notes" class="fine">Loading…</div>
        ${can("notes.edit") ? `<div class="row"><label>New note<input id="un-text" maxlength="2000" placeholder="Called — interested in Business plan"></label>
        <label>Follow up on (optional)<input id="un-fu" type="date"></label></div><div class="actions"><button class="btn" id="un-add">Add note</button></div>` : ""}</div>
      <div class="section card"><h2>Team members</h2><p class="sub">Staff logins this company added in the app's GPS & Operations hub.</p><div id="u-team" class="fine">Loading…</div></div>
      <div class="section card"><h2>Plan & add-ons</h2><p class="sub">Now ${money(d.subscription.monthly)}/month · ${esc(d.role || "")}</p>
        <div class="row"><label>Plan<select id="u-tier" ${edit ? "" : "disabled"}>${ME.catalog.tiers.map((t, i) => `<option value="${i}" ${d.subscription.tier === i ? "selected" : ""}>${esc(t)} (${money(ME.catalog.tierPrices[i])})</option>`).join("")}</select></label>
        <label>Valid until<input id="u-exp" type="date" value="${esc(d.subscription.expiryDate)}" ${edit ? "" : "disabled"}></label></div>
        ${ME.catalog.addOns.map((a) => `<div class="switch-row"><span>${esc(a.name)} <span class="fine">${money(a.price)}/month</span></span><label class="switch"><input type="checkbox" data-ao="${esc(a.id)}" ${d.subscription.addOns.includes(a.id) ? "checked" : ""} ${edit ? "" : "disabled"}><span></span></label></div>`).join("")}
        <div class="row"><label>Extra users (${money(ME.catalog.extraUserPrice)} each)<input id="u-xu" type="number" min="0" value="${esc(d.subscription.extraUsers)}" ${edit ? "" : "disabled"}></label>
        <label>Extra vehicle blocks of 10 (${money(ME.catalog.extraVehicleBlockPrice)} each)<input id="u-xv" type="number" min="0" value="${esc(d.subscription.extraVehicleBlocks)}" ${edit ? "" : "disabled"}></label></div>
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
    const loadNotes = async () => {
      const notes = await api("GET", "/notes?uid=" + encodeURIComponent(uid)).catch(() => []);
      $("#u-notes").innerHTML = notes.length ? notes.map((n) => `<div class="switch-row"><span>${esc(n.text)}<div class="fine">${esc(n.by)} · ${fmtDate(n.at)}${n.followUp ? ` · follow up <b>${esc(n.followUp)}</b>` : ""}</div></span>
        ${n.done ? pill("done", "ok") : can("notes.edit") && n.followUp ? `<button class="btn small" data-nd="${esc(n.id)}">Mark done</button>` : ""}</div>`).join("") : "No notes yet.";
      $("#u-notes").querySelectorAll("[data-nd]").forEach((b) => (b.onclick = async (e) => {
        if (await act(e.target, () => api("PUT", "/notes/" + encodeURIComponent(b.dataset.nd), {done: true}))) loadNotes();
      }));
    };
    const loadTeam = async () => {
      const team = await api("GET", `/users/${encodeURIComponent(uid)}/team`).catch(() => []);
      $("#u-team").innerHTML = team.length ? team.map((t) => `<div class="switch-row"><span><b>${esc(t.name || "—")}</b> · ${esc(t.phone)} · ${esc(t.role)}
        <div class="fine">${t.status === "removed" ? "Removed " + fmtDate(t.removedAt) : t.joined ? "Signed in" : "Invited, not signed in yet"}</div></span>
        ${t.status !== "removed" && can("team.edit") ? `<button class="btn small danger" data-tm="${esc(t.id)}">Remove login</button>` : ""}</div>`).join("") : "No team members.";
      $("#u-team").querySelectorAll("[data-tm]").forEach((b) => (b.onclick = async (e) => {
        if (!confirm("Remove this staff login? They are signed out and lose access to this company.")) return;
        if (await act(e.target, () => api("PUT", `/users/${encodeURIComponent(uid)}/team/${encodeURIComponent(b.dataset.tm)}`, {action: "remove"}), "Removed.")) loadTeam();
      }));
    };
    loadNotes();
    loadTeam();
    if (can("notes.edit")) {
      $("#un-add").onclick = async (e) => {
        if (await act(e.target, () => api("POST", "/notes", {uid, text: $("#un-text").value, followUp: $("#un-fu").value}), "Note added.")) {
          $("#un-text").value = "";
          $("#un-fu").value = "";
          loadNotes();
        }
      };
    }
    if (edit) {
      $("#u-plan").onclick = (e) => act(e.target, () => api("PUT", `/users/${encodeURIComponent(uid)}/plan`,
        {tier: Number($("#u-tier").value), expiryDate: $("#u-exp").value,
          addOns: [...document.querySelectorAll("[data-ao]")].filter((i) => i.checked).map((i) => i.dataset.ao),
          extraUsers: Number($("#u-xu").value) || 0, extraVehicleBlocks: Number($("#u-xv").value) || 0}),
      "Plan saved. The app updates instantly.");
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
      const pending = rows.filter((r) => r.status === "pending");
      box.innerHTML = `<p class="fine">${num(pending.length)} waiting · ${num(rows.length)} in total. Approving takes the points off the driver or party, the same way the app does (auto-blacklist at 0 points or 3 approved demerits).</p>` + table([
        {label: "Submitted", html: (r) => fmtDate(r.submittedAt)}, {label: "By", key: "reporterName"},
        {label: "Against", html: (r) => `${esc(r.targetName)} <span class="fine">(${esc(r.targetType)})</span>`},
        {label: "Reason", key: "reason"}, {label: "Points", html: (r) => `<span class="mono">${esc(r.suggestedPoints || -10)}</span>`},
        {label: "Status", html: (r) => pill(r.status, r.status === "approved" ? "ok" : r.status === "rejected" ? "bad" : "warn")},
      ], [...pending, ...rows.filter((r) => r.status !== "pending")], (r) => {
        const open = r.status === "pending" && edit;
        const m = modal(`<h2>Complaint against ${esc(r.targetName)}</h2>
          <dl class="kv"><dt>Reporter</dt><dd>${esc(r.reporterName)}</dd><dt>Against</dt><dd>${esc(r.targetName)} (${esc(r.targetType)})</dd><dt>Reason</dt><dd>${esc(r.reason)}</dd>
          <dt>Load / vehicle</dt><dd>${esc(r.tripId || "—")} / ${esc(r.vehicleNo || "—")}</dd>
          <dt>Status</dt><dd>${esc(r.status)}${r.adminNote ? " — " + esc(r.adminNote) : ""}</dd></dl>
          ${open ? `<div class="row"><label>Points to apply (− takes away)<input id="cp-pts" type="number" min="-100" max="100" value="${esc(r.suggestedPoints || -10)}"></label>
          <label id="cp-drv-wrap" class="hidden">Which driver?<select id="cp-drv"></select></label></div>
          <label>Admin note<textarea id="cp-note">${esc(r.adminNote)}</textarea></label>
          <div class="actions"><button class="btn danger" id="cp-rej">Reject</button><button class="btn primary" id="cp-app">Approve</button></div>` : ""}
          <div class="actions"><button class="btn" data-close>Close</button></div>`);
        if (!open) return;
        const decide = (status) => async (e) => {
          const body = {status, adminNote: $("#cp-note", m).value, points: Number($("#cp-pts", m).value)};
          if (!$("#cp-drv-wrap", m).classList.contains("hidden")) body.driverPath = $("#cp-drv", m).value;
          e.target.disabled = true;
          try {
            const res = await fetch("/api/ops/complaints/" + encodeURIComponent(r.id), {method: "PUT",
              headers: {"Authorization": "Bearer " + await token(), "Content-Type": "application/json"}, body: JSON.stringify(body)});
            const data = await res.json().catch(() => ({}));
            if (res.status === 409 && data.needDriver) {
              const c = await api("GET", `/ops/complaints/${encodeURIComponent(r.id)}/drivers`);
              if (!c.length) return toast("No drivers found for this fleet owner. Reject it, or blacklist the driver from the Drivers page.", true);
              $("#cp-drv", m).innerHTML = c.map((x) => `<option value="${esc(x.path)}" ${x.exact ? "selected" : ""}>${esc(x.name || "(no name)")}${x.exact ? " ✓ same name" : ""}</option>`).join("");
              $("#cp-drv-wrap", m).classList.remove("hidden");
              return toast(data.error, true);
            }
            if (!res.ok) throw new Error(data.error || "Failed");
            toast(status === "approved" ? (data.applied ? `Approved. Trust now ${data.applied.trustPoints}${data.applied.isBlacklisted ? " — blacklisted" : ""}.` : "Approved.") : "Rejected.");
            closeModal();
            renderOperations();
          } catch (err) {
            toast(err.message, true);
          } finally {
            e.target.disabled = false;
          }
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
          <div class="actions">
            ${r.status === 1 || r.status === 2 ? `<button class="btn danger" data-kx="5">Reject</button><button class="btn" data-kx="3">Approve</button>` : ""}
            ${r.status === 3 ? `<button class="btn" data-kx="4">Mark disbursed</button>` : ""}
            <button class="btn" data-close>Cancel</button><button class="btn primary" id="kx-save">Save</button></div>`);
        m.querySelectorAll("[data-kx]").forEach((b) => (b.onclick = () => {
          $("#kx-st", m).value = b.dataset.kx;
          if (b.dataset.kx === "3" && !Number($("#kx-amt", m).value)) $("#kx-amt", m).value = r.requestedAmount;
          if (b.dataset.kx === "5" && !confirm("Reject this application?")) return;
          $("#kx-save", m).click();
        }));
        $("#kx-save", m).onclick = async (e) => {
          const ok = await act(e.target, () => api("PUT", "/ops/kredx/" + encodeURIComponent(r.id), {status: Number($("#kx-st", m).value), approvedAmount: Number($("#kx-amt", m).value)}), "Saved. The user sees it in the app.");
          if (ok) { closeModal(); renderOperations(); }
        };
      });
    } else if (tab === "loads") {
      const all = await api("GET", "/ops/loads");
      const st = ME.catalog.loadStatus;
      box.innerHTML = `<div class="toolbar"><input id="ld-q" placeholder="Search route, material, poster">
        <select id="ld-st"><option value="">All statuses</option>${st.map((x, i) => `<option value="${i}">${esc(x)}</option>`).join("")}</select>
        <span class="sp"></span>${edit ? `<button class="btn danger" id="ld-purge">Remove loads older than 7 days</button>` : ""}</div><div id="ld-list"></div>`;
      const ageDays = (r) => r.postedMs ? Math.floor((Date.now() - r.postedMs) / 864e5) : null;
      const draw = () => {
        const q = $("#ld-q").value.trim().toLowerCase();
        const f = $("#ld-st").value;
        const rows = all.filter((r) => (!q || `${r.route} ${r.material} ${r.postedBy}`.toLowerCase().includes(q)) && (f === "" || r.status === Number(f)));
        $("#ld-list").innerHTML = `<p class="fine">${num(rows.length)} loads</p>` + table([
          {label: "Posted", html: (r) => `${esc(r.postedDate)} ${ageDays(r) !== null ? pill(ageDays(r) + "d", ageDays(r) > 7 ? "bad" : "") : ""}`},
          {label: "Route", html: (r) => `<b>${esc(r.route)}</b>${r.isBulk ? " " + pill("bulk", "info") : ""}`},
          {label: "Material", key: "material"}, {label: "Vehicle", key: "vehicleType"},
          {label: "Tons", key: "weightTons"}, {label: "Target", html: (r) => `<span class="mono">${money(r.targetPrice)}</span>`},
          {label: "Bids", key: "bids"}, {label: "Status", html: (r) => pill(r.statusName, r.status === 0 ? "info" : r.status === 4 ? "bad" : "")},
          {label: "By", html: (r) => esc(r.postedBy) + (r.verifiedPoster ? " " + pill("✓ KYC", "ok") : "")},
        ], rows, (r) => {
          if (!edit) return;
          const m = modal(`<h2>Load ${esc(r.route)}</h2><p class="sub">Posted ${esc(r.postedDate)} by ${esc(r.postedBy)}</p>
            <div class="row"><label>Target price ₹<input id="le-price" type="number" min="0" value="${esc(r.targetPrice)}"></label>
            <label>Status<select id="le-st">${st.map((x, i) => `<option value="${i}" ${i === r.status ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></label></div>
            <div class="row"><label>Material<input id="le-mat" value="${esc(r.material)}"></label>
            <label>Weight (tons)<input id="le-wt" type="number" min="0" value="${esc(r.weightTons)}"></label></div>
            <div class="actions"><button class="btn primary" id="le-save">Save changes</button></div>
            <div class="section card"><h2>Remove this load</h2><p class="sub">For spam or fake loads. The poster sees it disappear.</p>
            <label>Reason<input id="ld-reason" maxlength="200"></label>
            <div class="actions"><button class="btn danger" id="ld-del">Remove</button></div></div>
            <div class="actions"><button class="btn" data-close>Close</button></div>`);
          $("#le-save", m).onclick = async (e) => {
            const ok = await act(e.target, () => api("PUT", "/ops/loads/" + encodeURIComponent(r.id), {targetPrice: Number($("#le-price", m).value),
              status: Number($("#le-st", m).value), materialType: $("#le-mat", m).value, weightTons: Number($("#le-wt", m).value)}), "Load updated.");
            if (ok) { closeModal(); renderOperations(); }
          };
          $("#ld-del", m).onclick = async (e) => {
            const ok = await act(e.target, () => api("DELETE", "/ops/loads/" + encodeURIComponent(r.id), {reason: $("#ld-reason", m).value}), "Removed.");
            if (ok) { closeModal(); renderOperations(); }
          };
        });
      };
      $("#ld-q").oninput = draw;
      $("#ld-st").onchange = draw;
      draw();
      if (edit) {
        $("#ld-purge").onclick = async (e) => {
          const dry = await act(e.target, () => api("POST", "/ops/loads/purge", {days: 7}));
          if (!dry) return;
          if (!dry.wouldRemove) return toast("No loads older than 7 days.");
          if (!confirm(`Remove ${dry.wouldRemove} loads posted more than 7 days ago? This can't be undone.`)) return;
          const done = await act(e.target, () => api("POST", "/ops/loads/purge", {days: 7, confirm: true}));
          if (done) { toast(`${done.removed} old loads removed.`); renderOperations(); }
        };
      }
    } else {
      const rows = await api("GET", "/ops/trust");
      rows.sort((a, b) => (a.trustPoints ?? 100) - (b.trustPoints ?? 100));
      box.innerHTML = (edit ? `<div class="toolbar"><span class="sp"></span><button class="btn danger" id="bl-add">Blacklist a party by name</button></div>` : "") + table([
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
      if (edit) {
        $("#bl-add").onclick = () => {
          const m = modal(`<h2>Blacklist a party</h2><p class="sub">Blocks this name for every company. Blacklisted consignors can't post loads; the app enforces it.</p>
            <label>Party / company name (exactly as in the app)<input id="bl-name" maxlength="120"></label>
            <label>Reason<input id="bl-reason" maxlength="300" placeholder="Repeated payment default"></label>
            <div class="actions"><button class="btn" data-close>Cancel</button><button class="btn danger" id="bl-save">Blacklist</button></div>`);
          $("#bl-save", m).onclick = async (e) => {
            const ok = await act(e.target, () => api("POST", "/ops/trust", {partyName: $("#bl-name", m).value, reason: $("#bl-reason", m).value}), "Party blacklisted.");
            if (ok) { closeModal(); renderOperations(); }
          };
        };
      }
    }
  }

  // ── Fleet ─────────────────────────────────────────────────────
  async function renderFleet() {
    const parts = location.hash.split("/");
    const tab = ["live", "trackers", "company"].includes(parts[1]) ? parts[1] : "live";
    const uid = decodeURIComponent(parts[2] || "");
    setPage(`<div class="tabs">${[["live", "Live sharing & alerts"], ["trackers", "GPS trackers"], ["company", "One company's GPS hub"]]
      .map(([k, l]) => `<button data-ft="${k}" class="${k === tab ? "on" : ""}">${l}</button>`).join("")}</div><div id="ft"><div class="empty">Loading…</div></div>`);
    document.querySelectorAll("[data-ft]").forEach((b) => (b.onclick = () => { location.hash = "fleet/" + b.dataset.ft; }));
    const box = $("#ft");
    if (tab === "live") {
      const d = await api("GET", "/fleet");
      box.innerHTML = `<div class="grid">
          <div class="card kpi"><div class="n">${num(d.liveSharing.length)}</div><div class="l">Vehicles sharing live now</div></div>
          <div class="card kpi"><div class="n">${num(d.alerts.length)}</div><div class="l">Tracker alerts (7 days)</div></div>
          <div class="card kpi"><div class="n">${num(d.trackers)}</div><div class="l">GPS trackers registered</div></div>
          <div class="card kpi"><div class="n">${num(d.vehicleStatus.length)}</div><div class="l">Vehicle status records</div></div></div>
        <div class="section"><h2>Live sharing</h2>${table([{label: "Vehicle", key: "vehicleNo"}, {label: "Route", key: "route"},
          {label: "Speed", key: "speed"}, {label: "Updated", html: (r) => fmtDate(r.updatedAt)}], d.liveSharing)}</div>
        <div class="section"><h2>Recent tracker alerts</h2>${table([{label: "When", html: (r) => fmtDate(r.createdAt)},
          {label: "Type", key: "type"}, {label: "Vehicle", key: "vehicleNo"}, {label: "Message", key: "message"}], d.alerts,
          (r) => r.owner && (location.hash = "fleet/company/" + encodeURIComponent(r.owner)))}</div>
        <div class="section"><h2>Vehicle status</h2>${table([{label: "Vehicle", key: "vehicleNo"}, {label: "Status", key: "status"},
          {label: "Driver", key: "driverName"}, {label: "Updated", html: (r) => fmtDate(r.updatedAt)}], d.vehicleStatus)}</div>`;
    } else if (tab === "trackers") {
      const rows = await api("GET", "/fleet/trackers");
      box.innerHTML = `<p class="fine">${num(rows.length)} trackers linked from the app's GPS & Operations hub. Click one to open that company's hub data.</p>` +
        table([{label: "Company", key: "company"}, {label: "Vehicle", html: (r) => `<span class="mono">${esc(r.vehicleNo)}</span>`},
          {label: "Device", html: (r) => `<span class="mono">${esc(r.imei)}</span>`},
          {label: "Tracking", html: (r) => r.trackingEnabled ? pill("On", "ok") : pill("Off", "")},
          {label: "Every", html: (r) => r.intervalSec ? r.intervalSec + " s" : "—"}, {label: "Linked", html: (r) => fmtDate(r.linkedAt)}],
        rows, (r) => { location.hash = "fleet/company/" + encodeURIComponent(r.ownerUid); });
    } else {
      box.innerHTML = `<div class="toolbar"><input id="fg-uid" placeholder="Company account id" value="${esc(uid)}" style="min-width:300px"><button class="btn" id="fg-go">Show</button></div><div id="fg"></div>`;
      $("#fg-go").onclick = () => { location.hash = "fleet/company/" + encodeURIComponent($("#fg-uid").value.trim()); };
      if (!uid) { $("#fg").innerHTML = `<p class="empty">Enter an account id, or open a company from the GPS trackers tab.</p>`; return; }
      const d = await api("GET", "/fleet/company/" + encodeURIComponent(uid));
      const sec = (t, rows, cols) => `<div class="section"><h2>${t} <span class="fine">(${rows.length})</span></h2>${table(cols, rows)}</div>`;
      $("#fg").innerHTML = `<div class="grid">
          <div class="card kpi"><div class="n">${num(d.trackers.length)}</div><div class="l">Trackers</div></div>
          <div class="card kpi blue"><div class="n">${num(d.live.length)}</div><div class="l">Live positions</div></div>
          <div class="card kpi ${d.healthAlerts.filter((x) => x.open).length ? "bad" : ""}"><div class="n">${num(d.healthAlerts.filter((x) => x.open).length)}</div><div class="l">Open engine-health alerts</div></div>
          <div class="card kpi warn"><div class="n">${num(d.alerts.filter((x) => x.severity === "high" && !x.acknowledged).length)}</div><div class="l">Serious alerts not handled</div></div></div>` +
        sec("Daily reports", d.reports, [{label: "Day", key: "date"}, {label: "Events", key: "total"}, {label: "Serious", key: "high"}, {label: "Not handled", key: "unacked"}]) +
        sec("Alerts (latest 100)", d.alerts, [{label: "When", html: (r) => fmtDate(r.createdAt)}, {label: "Type", key: "type"},
          {label: "Severity", html: (r) => pill(r.severity, r.severity === "high" ? "bad" : r.severity === "medium" ? "warn" : "")},
          {label: "Vehicle", key: "vehicleNo"}, {label: "Message", key: "message"}, {label: "Handled", html: (r) => r.acknowledged ? "Yes" : "—"}]) +
        sec("Live positions", d.live, [{label: "Vehicle", key: "vehicleNo"}, {label: "Speed", key: "speed"}, {label: "Ignition", html: (r) => r.ignition === true ? "On" : r.ignition === false ? "Off" : "—"},
          {label: "Where", html: (r) => r.lat ? `<span class="mono">${Number(r.lat).toFixed(4)}, ${Number(r.lng).toFixed(4)}</span>` : "—"}, {label: "At", html: (r) => fmtDate(r.at || r.updatedAt)}]) +
        sec("Fuel events", d.fuelEvents, [{label: "When", html: (r) => fmtDate(r.at)}, {label: "Vehicle", key: "vehicleNo"}, {label: "Event", key: "kind"}, {label: "Litres", key: "litres"}]) +
        sec("Geofence events", d.geofenceEvents, [{label: "When", html: (r) => fmtDate(r.at)}, {label: "Vehicle", key: "vehicleNo"}, {label: "Place", key: "name"}, {label: "Event", key: "event"}]) +
        sec("Engine health", d.healthAlerts, [{label: "When", html: (r) => fmtDate(r.at)}, {label: "Vehicle", key: "vehicleNo"}, {label: "Source", key: "source"},
          {label: "Message", key: "message"}, {label: "Open", html: (r) => r.open ? pill("Open", "bad") : "Closed"}]) +
        sec("Driver scores", d.driverScores, [{label: "Month", key: "month"}, {label: "Vehicle", key: "vehicleNo"}, {label: "Km", key: "km"},
          {label: "Over-speed", key: "overspeed"}, {label: "Harsh braking", key: "harshBrake"}, {label: "Night minutes", key: "nightMin"}]) +
        sec("Trackers", d.trackers, [{label: "Vehicle", key: "vehicleNo"}, {label: "Tracking", html: (r) => r.trackingEnabled === false ? "Off" : "On"}, {label: "Linked", html: (r) => fmtDate(r.linkedAt)}]);
    }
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
    setPage(`<div class="card"><h2>Consolidated report</h2><p class="sub">One file with everything: summary, revenue, companies, payments, upgrades, trips, vehicles in transit, trip timing, loads, complaints, KredX, document checks, fraud alerts and DPDP registers. Built when you press the button — nothing runs on a timer.</p>
        <div class="actions" style="justify-content:flex-start">${ex ? `<button class="btn primary" id="cons-x">Download Excel</button>` : ""}
        <button class="btn" disabled title="The slide design will be decided later">Slides (PowerPoint) — design pending</button></div></div>
      <div class="note section">Downloads are recorded in the audit log. Contact details are masked unless your role allows them.</div>
      <div class="section">${table([{label: "Report", key: "title"},
        {label: "Download", html: (r) => ex ? `<button class="btn small" data-r="${esc(r.key)}" data-f="csv">CSV</button> <button class="btn small" data-r="${esc(r.key)}" data-f="xlsx">Excel</button>` : "—"}], list)}</div>`);
    document.querySelectorAll("[data-r]").forEach((b) => (b.onclick = (e) =>
      act(e.target, () => download(`/reports/${b.dataset.r}?format=${b.dataset.f}`, `${b.dataset.r}.${b.dataset.f}`))));
    if (ex) $("#cons-x").onclick = (e) => act(e.target, () => download("/reports/consolidated/xlsx", "navgati-consolidated.xlsx"));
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

  // ── Live activity ─────────────────────────────────────────────
  async function renderActivity() {
    const d = await api("GET", "/ops/activity");
    const icon = {dispatched: "🚚", in_transit: "🛣", delivered: "✅", lr_posted: "📄"};
    setPage(`<div class="grid two">
      <div class="card feed"><div style="padding:14px 16px 6px"><h2>Dispatch & trip events</h2><p class="sub">${num(d.events.length)} most recent</p></div>
        ${d.events.map((e) => `<div class="feed-item"><div class="fi">${icon[e.status] || "⚡"}</div><div>
          <div><b>${esc(e.status.replace(/_/g, " ") || "event")}</b> — ${esc(e.vehicleNo)} ${e.route ? "· " + esc(e.route) : ""}${e.freight ? " · " + money(e.freight) : ""}</div>
          <div class="fm">${esc(e.driverName)} ${e.material ? "· " + esc(e.material) : ""} · ${fmtDate(e.at)}</div></div></div>`).join("") || `<div class="empty">No dispatch events yet.</div>`}</div>
      <div class="card feed"><div style="padding:14px 16px 6px"><h2>Newest market loads</h2><p class="sub">${num(d.loads.length)} shown</p></div>
        ${d.loads.map((l) => `<div class="feed-item"><div class="fi">📦</div><div>
          <div><b>${esc(l.route)}</b> · ${esc(l.material)} · ${money(l.targetPrice)}${l.bids ? ` · ${l.bids} bid${l.bids > 1 ? "s" : ""}` : ""}</div>
          <div class="fm">${esc(l.postedBy)} · ${esc(l.postedDate)} · ${esc(l.statusName)}</div></div></div>`).join("") || `<div class="empty">No loads posted yet.</div>`}</div>
      </div><p class="fine">Press Refresh to see new events.</p>`);
  }

  // ── Trips / Drivers / Vehicles (100 at a time) ────────────────
  const NET = {
    trips: {path: "/network/trips", title: "trips", search: (r) => `${r.partyName} ${r.route} ${r.vehicleNo} ${r.driverName} ${r.eWayBillNo} ${r.material} ${r.company}`,
      filter: () => `<select id="nf"><option value="">All stages</option>${ME.catalog.tripPhases.map((p) => `<option value="${esc(p.key)}">${esc(p.name)}</option>`).join("")}</select>`,
      keep: (r, f) => f === "" || r.phase === f,
      cols: () => [
        {label: "Company", html: (r) => `${esc(r.company)}<div class="fine">${esc(r.date)}</div>`},
        {label: "Party", key: "partyName"}, {label: "Route", key: "route"}, {label: "Vehicle", html: (r) => `<span class="mono">${esc(r.vehicleNo)}</span>`},
        {label: "Freight", html: (r) => `<span class="mono">${money(r.freightBilled)}</span>`},
        {label: "Received", html: (r) => `<span class="mono">${money(r.paymentReceived)}</span>`},
        {label: "Stage", html: (r) => stagePill(r.phase, r.phaseName)}],
      total: (rows) => `${num(rows.length)} trips · ${money(rows.reduce((a, r) => a + r.freightBilled, 0))} billed`,
      open: openTrip},
    drivers: {path: "/network/drivers", title: "drivers", search: (r) => `${r.name} ${r.phone} ${r.dlNum} ${r.company}`,
      filter: () => `<select id="nf"><option value="">All drivers</option><option value="bl">Blacklisted only</option><option value="low">Trust below 60</option><option value="dl">Licence needs review</option></select>`,
      keep: (r, f) => !f || (f === "bl" && r.isBlacklisted) || (f === "low" && r.trustPoints < 60) || (f === "dl" && r.dlCheck && r.dlCheck.status !== "verified"),
      cols: () => [
        {label: "Driver", html: (r) => `<b>${esc(r.name)}</b>${r.isVerifiedBadge ? " " + pill("✓", "ok") : ""}<div class="fine">${esc(r.company)}</div>`},
        {label: "Phone", key: "phone"}, {label: "Licence", html: (r) => `<span class="mono">${esc(r.dlNum || "—")}</span>${r.dlCheck ? " " + vPill(r.dlCheck.status) : ""}`},
        {label: "Salary", html: (r) => `<span class="mono">${money(r.salary)}</span>`},
        {label: "Trust", html: (r) => `<span class="mono" style="color:var(--${r.trustPoints >= 80 ? "ok" : r.trustPoints >= 60 ? "warn" : "bad"})">${esc(r.trustPoints)}</span>${r.violations ? " " + pill(r.violations + "⚠", "bad") : ""}`},
        {label: "Status", html: (r) => r.isBlacklisted ? pill("Blacklisted", "bad") : pill("OK", "ok")}],
      total: (rows) => `${num(rows.length)} drivers · ${num(rows.filter((r) => r.isBlacklisted).length)} blacklisted`,
      open: openDriver},
    vehicles: {path: "/network/vehicles", title: "vehicles", search: (r) => `${r.number} ${r.type} ${r.ownerName} ${r.company}`,
      filter: () => `<select id="nf"><option value="">All vehicles</option><option value="exp">A document expires within 30 days</option><option value="rc">RC check needs review</option></select>`,
      keep: (r, f) => !f || (f === "exp" && soonest(r) !== null && soonest(r) <= 30) || (f === "rc" && r.rcCheck && r.rcCheck.status !== "verified"),
      cols: () => [
        {label: "Vehicle", html: (r) => `<b class="mono">${esc(r.number)}</b>${r.fuelType && r.fuelType !== "Diesel" ? " " + pill(r.fuelType, "ok") : ""}<div class="fine">${esc(r.company)}</div>`},
        {label: "Type", html: (r) => `${esc(r.type)}<div class="fine">${esc(r.payload)}</div>`},
        {label: "Insurance", html: (r) => exp(r, "insurance")}, {label: "Fitness", html: (r) => exp(r, "fitness")},
        {label: "Permit", html: (r) => exp(r, "permit")}, {label: "PUC", html: (r) => exp(r, "puc")},
        {label: "RC check", html: (r) => r.rcCheck ? vPill(r.rcCheck.status) : `<span class="fine">not checked</span>`}],
      total: (rows) => `${num(rows.length)} vehicles · ${num(rows.filter((r) => soonest(r) !== null && soonest(r) <= 30).length)} with a document due in 30 days`,
      open: openVehicle},
  };
  // Dates come as "2027-03-31" (RTO) or "31/03/2027" (typed in the app).
  const daysTo = (v) => {
    const m = String(v || "").match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    const t = Date.parse(m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}T23:59:59+05:30` : v);
    return Number.isNaN(t) ? null : Math.floor((t - Date.now()) / 864e5);
  };
  // Prefer the RTO date from Surepass; fall back to the date typed in the app.
  const bestDate = (r, k) => (r.rto && r.rto[k]) || r.app[k] || "";
  const soonest = (r) => { const ds = ["insurance", "fitness", "permit", "puc"].map((k) => daysTo(bestDate(r, k))).filter((x) => x !== null); return ds.length ? Math.min(...ds) : null; };
  function exp(r, k) {
    const v = bestDate(r, k);
    if (!v) return `<span class="fine">—</span>`;
    const d = daysTo(v);
    const src = r.rto && r.rto[k] ? ` <span class="fine" title="From the RTO via Surepass">RTO</span>` : "";
    if (d === null) return esc(v);
    return (d < 0 ? pill("expired " + v, "bad") : d <= 30 ? pill(d + "d left", "warn") : pill(v, "ok")) + src;
  }

  async function renderNetwork(kind) {
    const cfg = NET[kind];
    const uid = decodeURIComponent((location.hash.split("/")[1]) || "");
    let rows = [];
    let next = "";
    setPage(`<div class="toolbar"><input id="nq" placeholder="Search the loaded ${cfg.title}">${cfg.filter()}
      <input id="nu" placeholder="Only one company (account id)" value="${esc(uid)}" style="min-width:240px"><button class="btn" id="nu-go">Show</button>
      ${uid ? `<button class="btn" id="nu-clear">All companies</button>` : ""}</div>
      <div id="nl"><div class="empty">Loading…</div></div>`);
    const draw = () => {
      const q = $("#nq").value.trim().toLowerCase();
      const f = $("#nf").value;
      const shown = rows.filter((r) => (!q || cfg.search(r).toLowerCase().includes(q)) && cfg.keep(r, f));
      $("#nl").innerHTML = `<p class="fine">${cfg.total(shown)} (of ${num(rows.length)} loaded)</p>` + table(cfg.cols(), shown, (r) => cfg.open(r, () => renderNetwork(kind))) +
        (next ? `<div class="more"><button class="btn" id="nmore">Load 100 more</button></div>` : "");
      if (next) $("#nmore").onclick = (e) => act(e.target, more);
    };
    const more = async () => {
      const qs = new URLSearchParams({uid, after: next});
      const d = await api("GET", cfg.path + "?" + qs);
      rows = rows.concat(d.rows);
      next = d.next;
      draw();
    };
    $("#nq").oninput = draw;
    $("#nf").onchange = draw;
    $("#nu-go").onclick = () => { location.hash = kind + "/" + encodeURIComponent($("#nu").value.trim()); };
    if (uid) $("#nu-clear").onclick = () => { location.hash = kind; };
    await more();
  }

  // ── Trip stages (Created → Dispatched → Loaded → En route → Unloaded → Delivered) ──
  const ACTIVE = ["dispatched", "loading_docs_uploaded", "en_route", "unloading_docs_uploaded"];
  function stagePill(phase, name) {
    return pill(name || "Created", phase === "completed" ? "ok" : phase === "loading_docs_uploaded" || phase === "en_route" ? "info" : phase ? "warn" : "");
  }
  // Stage list with times and photo buttons (used in the trip windows).
  function stageTimeline(r) {
    const t = r.phaseTimes || {};
    return `<div class="section"><h2>Trip stages</h2><dl class="kv">${ME.catalog.tripPhases.filter((p) => p.key).map((p) => {
      const photo = (p.key === "loading_docs_uploaded" && r.loadPhoto) || (p.key === "unloading_docs_uploaded" && r.unloadPhoto);
      return `<dt>${p.key === r.phase ? "▶ " : ""}${esc(p.name)}</dt><dd>${t[p.key] ? fmtDate(t[p.key]) : `<span class="fine">—</span>`}${photo ? ` <button class="btn small" data-photo="${esc(p.key)}">View photo</button>` : ""}</dd>`;
    }).join("")}</dl></div>`;
  }
  function wirePhotos(m, r) {
    m.querySelectorAll("[data-photo]").forEach((b) => (b.onclick = (e) => act(e.target, async () => {
      const d = await api("GET", `/network/trips/${encodeURIComponent(r.uid)}/${encodeURIComponent(r.id)}/photo/${b.dataset.photo}`);
      modal(`<h2>${b.dataset.photo === "loading_docs_uploaded" ? "Loading" : "Unloading"} photo</h2>
        <p class="sub">${esc(r.vehicleNo)} · taken by ${esc(d.by === "driver" ? "driver " + (d.driverName || "") : "owner")} · ${fmtDate(d.at)}</p>
        <img alt="Trip photo" style="max-width:100%;border-radius:8px" src="data:image/jpeg;base64,${d.b64.replace(/[^A-Za-z0-9+/=]/g, "")}">
        <div class="actions"><button class="btn" data-close>Close</button></div>`);
    })));
  }

  // ── Loaded / in transit (every vehicle on a trip right now) ──
  async function renderInTransit() {
    const uid = decodeURIComponent((location.hash.split("/")[1]) || "");
    const d = await api("GET", "/network/intransit" + (uid ? "?uid=" + encodeURIComponent(uid) : ""));
    const names = Object.fromEntries(ME.catalog.tripPhases.map((p) => [p.key, p.name]));
    const k = (n, label, cls) => `<div class="card kpi ${cls || ""}"><div class="n">${num(n)}</div><div class="l">${esc(label)}</div></div>`;
    setPage(`<div class="grid">${k(d.rows.length, "Vehicles loaded / in transit", "blue")}
        ${ACTIVE.map((s) => k(d.byStage[s] || 0, names[s])).join("")}
        ${k(d.overdue, "Past their ETA", d.overdue ? "bad" : "")}</div>
      <div class="toolbar section"><input id="iq" placeholder="Search vehicle, driver, route, company">
        <select id="is"><option value="">All stages</option>${ACTIVE.map((s) => `<option value="${s}">${esc(names[s])}</option>`).join("")}</select>
        <label style="display:flex;align-items:center;gap:6px;white-space:nowrap;margin:0"><input type="checkbox" id="io" style="width:auto;flex:none;min-width:0;margin:0"> Past ETA only</label>
        <input id="iu" placeholder="Only one company (account id)" value="${esc(uid)}" style="min-width:220px"><button class="btn" id="iu-go">Show</button>
        ${uid ? `<button class="btn" id="iu-clear">All companies</button>` : ""}</div>
      ${d.capped ? `<div class="note warn">Showing the first 1,000. Pick one company to see all of its trips.</div>` : ""}
      <div id="il"></div><p class="fine">Press Refresh to update. A trip leaves this list when it's marked Delivered.</p>`);
    const draw = () => {
      const q = $("#iq").value.trim().toLowerCase();
      const s = $("#is").value;
      const o = $("#io").checked;
      const shown = d.rows.filter((r) => (!q || `${r.vehicleNo} ${r.driverName} ${r.route} ${r.company} ${r.partyName}`.toLowerCase().includes(q)) &&
        (!s || r.phase === s) && (!o || r.overdue));
      $("#il").innerHTML = table([
        {label: "Vehicle", html: (r) => `<b class="mono">${esc(r.vehicleNo || "—")}</b><div class="fine">${esc(r.company)}</div>`},
        {label: "Driver", html: (r) => esc(r.driverName || "—")},
        {label: "Route", html: (r) => `${esc(r.route || "—")}<div class="fine">${esc(r.material)}</div>`},
        {label: "Stage", html: (r) => `${stagePill(r.phase, r.phaseName)}${r.byDriver ? ` <span class="fine">by driver</span>` : ""}`},
        {label: "In stage for", html: (r) => r.hoursInStage === null ? `<span class="fine">—</span>` : `<span class="mono">${r.hoursInStage < 24 ? r.hoursInStage + " h" : Math.floor(r.hoursInStage / 24) + " d " + Math.round(r.hoursInStage % 24) + " h"}</span>`},
        {label: "ETA", html: (r) => r.eta ? (r.overdue ? pill("late · " + fmtDate(r.eta), "bad") : fmtDate(r.eta)) : `<span class="fine">—</span>`},
        {label: "Photos", html: (r) => (r.loadPhoto ? "📷 loading " : "") + (r.unloadPhoto ? "📷 unloading" : "") || `<span class="fine">—</span>`}],
      shown, (r) => {
        const m = modal(`<h2>${esc(r.vehicleNo)} · ${esc(r.phaseName)}</h2><p class="sub">${esc(r.company)} · ${esc(r.partyName)}</p>
          <dl class="kv"><dt>Route</dt><dd>${esc(r.route || "—")}</dd><dt>Driver</dt><dd>${esc(r.driverName || "—")}</dd>
          <dt>Material</dt><dd>${esc(r.material || "—")}</dd><dt>ETA</dt><dd>${r.eta ? fmtDate(r.eta) : "—"}${r.overdue ? " " + pill("past ETA", "bad") : ""}</dd></dl>
          ${stageTimeline(r)}
          <div class="actions"><a class="btn" href="#trips/${encodeURIComponent(r.uid)}">All trips of this company</a><button class="btn" data-close>Close</button></div>`);
        wirePhotos(m, r);
      });
    };
    $("#iq").oninput = draw;
    $("#is").onchange = draw;
    $("#io").onchange = draw;
    $("#iu-go").onclick = () => { location.hash = "intransit/" + encodeURIComponent($("#iu").value.trim()); };
    if (uid) $("#iu-clear").onclick = () => { location.hash = "intransit"; };
    draw();
  }

  function openTrip(r, reload) {
    const edit = can("trips.edit");
    const m = modal(`<h2>Trip · ${esc(r.partyName || r.id)}</h2><p class="sub">${esc(r.company)} · ${esc(r.date)}</p>
      <dl class="kv"><dt>Route</dt><dd>${esc(r.route || "—")}</dd><dt>Vehicle / driver</dt><dd>${esc(r.vehicleNo || "—")} / ${esc(r.driverName || "—")}</dd>
      <dt>Material</dt><dd>${esc(r.material || "—")}</dd><dt>E-way bill</dt><dd>${esc(r.eWayBillNo || "—")}</dd>
      <dt>Freight / received</dt><dd>${money(r.freightBilled)} / ${money(r.paymentReceived)}</dd><dt>Stage</dt><dd>${stagePill(r.phase, r.phaseName)}</dd></dl>
      ${stageTimeline(r)}
      ${edit ? `<div class="section card"><h2>Correct this trip</h2>
        <div class="note warn">This changes the company's own records. Only do it on the owner's request. Your reason and the old values go into the audit log.</div>
        <div class="row"><label>Stage<select id="tr-ph">${ME.catalog.tripPhases.map((p) => `<option value="${esc(p.key)}" ${p.key === r.phase ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
        <label>Vehicle number<input id="tr-veh" value="${esc(r.vehicleNo)}"></label></div>
        <div class="row"><label>Freight billed ₹<input id="tr-fr" type="number" min="0" value="${esc(r.freightBilled)}"></label>
        <label>Payment received ₹<input id="tr-rc" type="number" min="0" value="${esc(r.paymentReceived)}"></label></div>
        <label>Reason (required)<input id="tr-why" maxlength="300" placeholder="e.g. Owner asked: freight was entered twice"></label>
        <div class="actions"><button class="btn primary" id="tr-save">Save correction</button></div></div>` :
        `<p class="fine">Only the super admin can correct trip records.</p>`}
      <div class="actions"><button class="btn" data-close>Close</button></div>`);
    wirePhotos(m, r);
    if (!edit) return;
    $("#tr-save", m).onclick = async (e) => {
      const body = {reason: $("#tr-why", m).value.trim()};
      if ($("#tr-ph", m).value !== r.phase) body.tripPhase = $("#tr-ph", m).value;
      if ($("#tr-veh", m).value.trim() !== r.vehicleNo) body.vehicleNo = $("#tr-veh", m).value.trim();
      if (Number($("#tr-fr", m).value) !== r.freightBilled) body.freightBilled = Number($("#tr-fr", m).value);
      if (Number($("#tr-rc", m).value) !== r.paymentReceived) body.paymentReceived = Number($("#tr-rc", m).value);
      if (!confirm("Save this correction to the company's trip record?")) return;
      const ok = await act(e.target, () => api("PUT", `/network/trips/${encodeURIComponent(r.uid)}/${encodeURIComponent(r.id)}`, body), "Trip corrected. The owner's app shows it.");
      if (ok) { closeModal(); reload(); }
    };
  }

  function openDriver(r, reload) {
    const edit = can("drivers.edit");
    const m = modal(`<h2>${esc(r.name)}</h2><p class="sub">${esc(r.company)}</p>
      <dl class="kv"><dt>Phone</dt><dd>${esc(r.phone || "—")}</dd><dt>Licence</dt><dd>${esc(r.dlNum || "—")} ${r.dlCheck ? vPill(r.dlCheck.status) + (r.dlCheck.validUpto ? " valid till " + esc(r.dlCheck.validUpto) : "") : ""}</dd>
      <dt>Date of birth on file</dt><dd>${r.hasDob ? "Yes" : "No — needed for the licence check"}</dd>
      <dt>Trust</dt><dd>${esc(r.trustPoints)} points · ${esc(r.violations)} violations</dd>
      <dt>Status</dt><dd>${r.isBlacklisted ? "Blacklisted — " + esc(r.blacklistReason) : "OK"}</dd></dl>
      ${edit ? `<div class="section card"><h2>Trust & blacklist</h2>
        <div class="switch-row"><span>Verified badge</span><label class="switch"><input type="checkbox" id="dv-badge" ${r.isVerifiedBadge ? "checked" : ""}><span></span></label></div>
        <div class="switch-row"><span><b>Blacklisted</b> (greyed out in trip assignment)</span><label class="switch"><input type="checkbox" id="dv-bl" ${r.isBlacklisted ? "checked" : ""}><span></span></label></div>
        <div class="row"><label>Reason (shown to the owner)<input id="dv-why" maxlength="300" value="${esc(r.blacklistReason)}"></label>
        <label>Trust points (0–100)<input id="dv-pts" type="number" min="0" max="100" value="${esc(r.trustPoints)}"></label></div>
        <div class="actions"><button class="btn primary" id="dv-save">Save</button></div></div>` : ""}
      <div class="actions">${can("verify.run") ? `<button class="btn" id="dv-check">Check licence with Surepass</button>` : ""}<button class="btn" data-close>Close</button></div>`);
    if (can("verify.run")) $("#dv-check", m).onclick = () => { closeModal(); runCheck("dl", r.uid, "driver_" + r.id, r.name, reload); };
    if (!edit) return;
    $("#dv-save", m).onclick = async (e) => {
      const ok = await act(e.target, () => api("PUT", `/network/drivers/${encodeURIComponent(r.uid)}/${encodeURIComponent(r.id)}`, {
        isBlacklisted: $("#dv-bl", m).checked, blacklistReason: $("#dv-why", m).value, isVerifiedBadge: $("#dv-badge", m).checked,
        trustPoints: Number($("#dv-pts", m).value)}), "Saved. The owner's app updates.");
      if (ok) { closeModal(); reload(); }
    };
  }

  function openVehicle(r, reload) {
    const row = (k, l) => `<tr><td>${l}</td><td>${esc(r.app[k] || "—")}</td><td>${esc((r.rto && r.rto[k]) || "—")}</td></tr>`;
    const m = modal(`<h2 class="mono">${esc(r.number)}</h2><p class="sub">${esc(r.company)} · ${esc(r.type)} ${esc(r.payload)}</p>
      <div class="table-wrap"><table><thead><tr><th>Document</th><th>Date in app</th><th>RTO date (Surepass)</th></tr></thead><tbody>
      ${row("insurance", "Insurance")}${row("fitness", "Fitness")}${row("permit", "Permit")}${row("puc", "PUC")}</tbody></table></div>
      ${(r.docs || []).length ? `<h3 class="sub section">Every document in the app's Compliance Vault</h3><div class="table-wrap"><table><thead><tr><th>Document</th><th>Expires</th><th>Status</th></tr></thead><tbody>
        ${r.docs.map((dd) => { const left = daysTo(dd.expiry); return `<tr><td>${esc(dd.name)}</td><td>${esc(dd.expiry || "—")}</td><td>${!dd.uploaded ? pill("not uploaded", "warn") : left === null ? "—" : left < 0 ? pill("expired", "bad") : left <= 30 ? pill(left + " days left", "warn") : pill("OK", "ok")}</td></tr>`; }).join("")}</tbody></table></div>` : ""}
      <div id="vh-ch"></div>
      ${r.rcCheck ? `<p>${vPill(r.rcCheck.status)} checked ${fmtDate(r.rcCheck.checkedAt)}</p>${r.rcCheck.alerts.length ? `<div class="note warn">${r.rcCheck.alerts.map(esc).join("<br>")}</div>` : ""}` : `<p class="fine">Not checked with Surepass yet.</p>`}
      <div class="actions">${can("verify.run") ? `<button class="btn" id="vh-challan">Check challans</button><button class="btn" id="vh-check">Check RC with Surepass</button>` : ""}<button class="btn" data-close>Close</button></div>`);
    if (can("verify.run")) $("#vh-check", m).onclick = () => { closeModal(); runCheck("rc", r.uid, "fleet_" + r.id, r.number, reload); };
    if (can("verify.run")) $("#vh-challan", m).onclick = async (e) => {
      const out = await act(e.target, () => api("POST", `/network/vehicles/${encodeURIComponent(r.uid)}/${encodeURIComponent(r.id)}/challan`));
      if (!out) return;
      const s = out.summary || {};
      $("#vh-ch", m).innerHTML = `<div class="section">${!out.found ? `<div class="note">${esc(out.message || "No challans found.")}</div>` :
        `<p>${s.pendingCount ? pill(`${s.pendingCount} pending · ${money(s.pendingAmount)}`, "bad") : pill("No pending challans", "ok")} <span class="fine">${out.fromCache ? "from today's earlier check (no charge)" : "checked now"}</span></p>
        ${(s.items || []).length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Offence</th><th>Place</th><th>Amount</th><th>Status</th></tr></thead><tbody>${s.items.map((c) => `<tr><td>${esc(c.date || "—")}</td><td>${esc(c.offence || "—")}<div class="fine mono">${esc(c.no)}</div></td><td>${esc(c.place || "—")}</td><td class="mono">${money(c.amount)}</td><td>${esc(c.status)}</td></tr>`).join("")}</tbody></table></div>` : ""}`}
        <p class="fine"><a href="https://echallan.parivahan.gov.in/index/accused-challan" target="_blank" rel="noopener">Open Parivahan e-challan</a> to pay or see details.</p></div>`;
    };
  }

  // ── Payments & revenue ────────────────────────────────────────
  const PAY_TABS = [["revenue", "Revenue & records"], ["requests", "Upgrade requests"], ["expiring", "Expiring soon"],
    ["codes", "Promo & referral codes"], ["settings", "Payment settings"]];
  async function renderPayments() {
    const tab = (location.hash.split("/")[1] || "revenue");
    setPage(`<div class="tabs">${PAY_TABS.map(([k, l]) => `<button data-pt="${k}" class="${k === tab ? "on" : ""}">${l}${k === "requests" && BADGES.pay ? ` <span class="pill warn">${esc(BADGES.pay)}</span>` : ""}</button>`).join("")}</div><div id="pt"><div class="empty">Loading…</div></div>`);
    document.querySelectorAll("[data-pt]").forEach((b) => (b.onclick = () => { location.hash = "payments/" + b.dataset.pt; }));
    const box = $("#pt");
    if (tab === "requests") return payRequests(box);
    if (tab === "expiring") return payExpiring(box);
    if (tab === "codes") return payCodes(box);
    if (tab === "settings") return paySettings(box);
    return payRevenue(box);
  }

  async function payRequests(box) {
    const view = sessionStorage.getItem("pr-view") || "pending";
    const rows = await api("GET", "/payments/requests?status=" + view);
    const tiers = ME.catalog.tiers;
    box.innerHTML = `<div class="note">Customers ask for a plan in the app and pay by UPI (or later Razorpay). Check the money has arrived, then approve: the plan switches on at once and the customer gets a message.</div>
      <div class="toolbar section"><select id="pr-view">${["pending", "approved", "rejected", "all"].map((v) => `<option ${v === view ? "selected" : ""}>${v}</option>`).join("")}</select></div>` +
      table([{label: "Asked", html: (r) => fmtDate(r.createdAt)}, {label: "Company", html: (r) => `<b>${esc(r.companyName)}</b><div class="fine">${esc(r.phone || "")}</div>`},
        {label: "Change", html: (r) => `${esc(r.currentName)} → <b>${esc(r.requestedName)}</b>${r.addOns.length ? `<div class="fine">+ ${esc(r.addOns.join(", "))}</div>` : ""}`},
        {label: "Amount", html: (r) => `<span class="mono">${money(r.amount)}</span>${r.discount ? `<div class="fine">${money(r.listPrice)} − ${money(r.discount)} (${esc(r.promoCode)})</div>` : ""}`},
        {label: "Customer's note", key: "payerNote"},
        {label: "Status", html: (r) => pill(r.status, r.status === "approved" ? "ok" : r.status === "rejected" ? "bad" : "warn")}], rows, (r) => {
        const open = r.status === "pending" && can("upgrades.decide");
        const m = modal(`<h2>${esc(r.companyName)}: ${esc(r.currentName)} → ${esc(r.requestedName)}</h2>
          <dl class="kv"><dt>Amount due</dt><dd>${money(r.amount)}${r.discount ? ` (list ${money(r.listPrice)}, code ${esc(r.promoCode)} −${money(r.discount)})` : ""}</dd>
          <dt>Add-ons</dt><dd>${esc(r.addOns.join(", ") || "—")}</dd><dt>Extra users / vehicle blocks</dt><dd>${esc(r.extraUsers)} / ${esc(r.extraVehicleBlocks)}</dd>
          <dt>Months</dt><dd>${esc(r.months)}</dd><dt>Customer's note</dt><dd>${esc(r.payerNote || "—")}</dd>
          ${r.decision ? `<dt>Decision</dt><dd>${esc(r.status)} by ${esc(r.decision.by)} ${r.decision.note ? "— " + esc(r.decision.note) : ""}${r.decision.expiryDate ? " · valid until " + esc(r.decision.expiryDate) : ""}</dd>` : ""}</dl>
          ${open ? `<div class="section card"><h2>Approve after payment</h2>
            <div class="row"><label>Received by<select id="rq-m">${ME.catalog.paymentMethods.map((x) => `<option>${esc(x)}</option>`).join("")}</select></label>
            <label>Amount received ₹<input id="rq-amt" type="number" min="0" value="${esc(r.amount)}"></label></div>
            <div class="row"><label>UTR / reference<input id="rq-ref" maxlength="60"></label><label>Valid until (blank = ${30 * r.months} days)<input id="rq-exp" type="date"></label></div>
            <div class="actions"><button class="btn primary" id="rq-ok">Approve & switch plan on</button></div></div>
            <div class="section card"><h2>Reject</h2><label>Reason (the customer sees it)<input id="rq-why" maxlength="300"></label>
            <div class="actions"><button class="btn danger" id="rq-no">Reject</button></div></div>` : ""}
          <div class="actions"><button class="btn" data-close>Close</button></div>`);
        if (!open) return;
        $("#rq-ok", m).onclick = async (e) => {
          const out = await act(e.target, () => api("PUT", "/payments/requests/" + encodeURIComponent(r.id), {decision: "approve",
            method: $("#rq-m", m).value, amount: Number($("#rq-amt", m).value), reference: $("#rq-ref", m).value, expiryDate: $("#rq-exp", m).value}),
          "Approved. The plan is on and the customer has been told.");
          if (out) { closeModal(); route(); }
        };
        $("#rq-no", m).onclick = async (e) => {
          const out = await act(e.target, () => api("PUT", "/payments/requests/" + encodeURIComponent(r.id), {decision: "reject", note: $("#rq-why", m).value}), "Rejected. The customer has been told.");
          if (out) { closeModal(); route(); }
        };
      });
    $("#pr-view").onchange = () => { sessionStorage.setItem("pr-view", $("#pr-view").value); route(); };
    void tiers;
  }

  async function payExpiring(box) {
    const rows = await api("GET", "/payments/expiring");
    box.innerHTML = `<div class="note">Plans ending within 7 days (or already ended). Customers get reminders automatically 7 days and 1 day before; when a plan ends it moves to Free. Use this list for follow-up calls.</div>` +
      table([{label: "Company", key: "companyName"}, {label: "Plan", html: (r) => pill(r.tierName, "tan")},
        {label: "Ends", key: "expiryDate"}, {label: "Days left", html: (r) => pill(r.daysLeft < 0 ? "ended" : r.daysLeft + " d", r.daysLeft <= 1 ? "bad" : "warn")},
        {label: "₹/month", html: (r) => `<span class="mono">${money(r.monthly)}</span>`}], rows, (r) => openCompany(r.uid));
  }

  async function payCodes(box) {
    const d = await api("GET", "/payments/codes");
    const edit = can("promo.manage");
    box.innerHTML = `${edit ? `<div class="card"><h2>New code</h2><p class="sub">Customers type it on the app's plan screen. <b>Discount</b> reduces the price of their upgrade request; <b>Free trial</b> switches a plan on straight away for the days you set.</p>
        <div class="row three"><label>Code<input id="pc-code" maxlength="20" placeholder="DIWALI25"></label>
        <label>Kind<select id="pc-kind"><option value="discount">Discount %</option><option value="trial">Free trial</option></select></label>
        <label>Max uses (0 = no limit)<input id="pc-max" type="number" min="0" value="0"></label></div>
        <div class="row three"><label>Discount %<input id="pc-pct" type="number" min="1" max="100"></label>
        <label>Trial plan<select id="pc-tier">${ME.catalog.tiers.map((t, i) => i ? `<option value="${i}">${esc(t)}</option>` : "").join("")}</select></label>
        <label>Trial days<input id="pc-days" type="number" min="1" max="365"></label></div>
        <div class="row"><label>Expires (optional)<input id="pc-exp" type="date"></label><label>Note<input id="pc-note" maxlength="200"></label></div>
        <div class="actions"><button class="btn primary" id="pc-save">Create code</button></div></div>` : ""}
      <div class="section"><h2>Codes</h2>${table([{label: "Code", html: (r) => `<b class="mono">${esc(r.code)}</b>`},
        {label: "Gives", html: (r) => r.kind === "discount" ? `${esc(r.percent)}% off` : `${esc(r.trialDays)} days of ${esc(ME.catalog.tiers[r.trialTier])}`},
        {label: "Used", html: (r) => `${num(r.used)}${r.maxUses ? " / " + num(r.maxUses) : ""}`}, {label: "Expires", html: (r) => esc(r.expiresAt || "—")},
        {label: "Status", html: (r) => r.active ? pill("Active", "ok") : pill("Off", "")}, {label: "Note", key: "note"},
        {label: "", html: (r) => edit ? `<button class="btn small" data-pc="${esc(r.code)}" data-on="${r.active ? 0 : 1}">${r.active ? "Turn off" : "Turn on"}</button>` : ""}], d.codes)}</div>
      <div class="section"><h2>Referrals</h2><p class="fine">Every company gets its own code (NG + 6 characters) in the app's plan screen. Rewards are set under Payment settings.</p>${table([
        {label: "When", html: (r) => fmtDate(r.at)}, {label: "Referred by", key: "referrerName"}, {label: "New company", key: "newName"},
        {label: "Code", html: (r) => `<span class="mono">${esc(r.code)}</span>`}, {label: "Rewarded", html: (r) => r.rewarded ? pill("Yes", "ok") : "—"}], d.referrals)}</div>`;
    if (!edit) return;
    $("#pc-save").onclick = async (e) => {
      const ok = await act(e.target, () => api("POST", "/payments/codes", {code: $("#pc-code").value, kind: $("#pc-kind").value, maxUses: $("#pc-max").value,
        percent: $("#pc-pct").value, trialTier: $("#pc-tier").value, trialDays: $("#pc-days").value, expiresAt: $("#pc-exp").value, note: $("#pc-note").value}), "Code created.");
      if (ok) route();
    };
    box.querySelectorAll("[data-pc]").forEach((b) => (b.onclick = async (e) => {
      e.stopPropagation();
      const ok = await act(e.target, () => api("PUT", "/payments/codes/" + encodeURIComponent(b.dataset.pc), {active: b.dataset.on === "1"}), "Saved.");
      if (ok) route();
    }));
  }

  async function paySettings(box) {
    const d = await api("GET", "/payments/settings");
    const p = d.payments || {};
    const rf = d.referral || {};
    const edit = can("payments.settings");
    const dis = edit ? "" : "disabled";
    box.innerHTML = `<div class="grid two"><div class="card"><h2>UPI payment (now)</h2><p class="sub">Shown in the app when a customer asks for a plan: they pay this UPI ID, then you approve the request.</p>
        <label>UPI ID<input id="ps-upi" value="${esc(p.upiId || "")}" placeholder="navgati@okhdfcbank" ${dis}></label>
        <label>Payee name<input id="ps-payee" value="${esc(p.payeeName || "")}" placeholder="Watchaugs Technologies" ${dis}></label>
        <label>Note shown to customers<textarea id="ps-ins" maxlength="300" ${dis}>${esc(p.instructions || "")}</textarea></label></div>
      <div class="card"><h2>Razorpay (later)</h2><p class="sub">Placeholder for in-app online payment. It stays <b>off</b> until the Razorpay account, the app update and the payment-confirmation function are built.</p>
        <div class="switch-row"><span>Online payment in the app</span><label class="switch"><input type="checkbox" disabled><span></span></label></div>
        <label>Razorpay Key ID (public key, for later)<input id="ps-rzp" value="${esc((p.razorpay || {}).keyId || "")}" placeholder="rzp_live_…" ${dis}></label>
        <p class="fine">Never put the Razorpay <b>secret</b> here. It will go into Secret Manager, like the Surepass key.</p></div>
      <div class="card"><h2>Referral rewards</h2>
        <div class="switch-row"><span>Referral programme on</span><label class="switch"><input type="checkbox" id="rf-on" ${rf.enabled ? "checked" : ""} ${dis}><span></span></label></div>
        <div class="row three"><label>Reward plan<select id="rf-tier" ${dis}>${ME.catalog.tiers.map((t, i) => i ? `<option value="${i}" ${rf.rewardTier === i ? "selected" : ""}>${esc(t)}</option>` : "").join("")}</select></label>
        <label>Days for the referrer<input id="rf-days" type="number" min="1" max="365" value="${esc(rf.rewardDays || 30)}" ${dis}></label>
        <label>Days for the new company<input id="rf-new" type="number" min="0" max="365" value="${esc(rf.newUserDays ?? 30)}" ${dis}></label></div>
        <p class="fine">A new company can enter a friend's code within 30 days of signing up, once. Both get the reward days on the reward plan (added to any time they already have).</p></div></div>
      ${edit ? `<div class="actions"><button class="btn primary" id="ps-save">Save settings</button></div>` : ""}`;
    if (!edit) return;
    $("#ps-save").onclick = async (e) => {
      const ok = await act(e.target, () => api("PUT", "/payments/settings", {upiId: $("#ps-upi").value.trim(), payeeName: $("#ps-payee").value,
        instructions: $("#ps-ins").value, razorpayKeyId: $("#ps-rzp").value.trim(),
        referral: {enabled: $("#rf-on").checked, rewardTier: Number($("#rf-tier").value), rewardDays: Number($("#rf-days").value), newUserDays: Number($("#rf-new").value)}}), "Saved. The app shows the new details at once.");
      if (ok) route();
    };
  }

  async function payRevenue(box) {
    const d = await api("GET", "/payments");
    const rev = d.revenue;
    const edit = can("payments.edit");
    box.innerHTML = `<div class="grid">
        <div class="card kpi tan"><div class="n">${money(rev.total)}</div><div class="l">Est. monthly revenue</div><div class="s">${num(rev.paying)} paying accounts</div></div>
        <div class="card kpi blue"><div class="n">${money(d.thisMonth)}</div><div class="l">Received this month</div><div class="s">${num(d.thisMonthCount)} payments</div></div>
        <div class="card kpi"><div class="n">${money(d.lifetime)}</div><div class="l">Recorded in total</div><div class="s">manual records</div></div></div>
      <div class="section grid two">
        <div class="card"><h2>Revenue by plan</h2><p class="sub">${esc(rev.note)}</p>
          ${table([{label: "Plan", key: "name"}, {label: "Accounts", html: (r) => num(r.accounts)}, {label: "₹/month", html: (r) => money(r.price)},
            {label: "Total", html: (r) => `<span class="mono">${money(r.accounts * r.price)}</span>`}], rev.tiers)}
          <h2 style="margin-top:14px">Add-ons sold</h2>
          ${table([{label: "Add-on", key: "name"}, {label: "Accounts", html: (r) => num(r.accounts)},
            {label: "Total", html: (r) => `<span class="mono">${money(r.accounts * r.price)}</span>`}], rev.addOnSales)}</div>
        ${edit ? `<div class="card"><h2>Record a payment</h2><p class="sub">For payments received outside the app (UPI, bank, cash, cheque).</p>
          <div class="row"><label>Phone number or account id<input id="py-q" placeholder="98765 43210"></label>
          <label>&nbsp;<button class="btn" id="py-find" type="button">Find account</button></label></div>
          <p class="fine" id="py-who">No account chosen yet.</p>
          <div class="row"><label>Amount ₹<input id="py-amt" type="number" min="1"></label>
          <label>Method<select id="py-m">${ME.catalog.paymentMethods.map((x) => `<option>${esc(x)}</option>`).join("")}</select></label></div>
          <div class="row"><label>For plan<select id="py-tier"><option value="-1">Other / not a plan</option>${ME.catalog.tiers.map((t, i) => i ? `<option value="${i}">${esc(t)}</option>` : "").join("")}</select></label>
          <label>Plan valid until<input id="py-exp" type="date"></label></div>
          <div class="switch-row"><span>Also switch the account to this plan now</span><label class="switch"><input type="checkbox" id="py-apply" checked><span></span></label></div>
          <div class="row"><label>Reference (UTR / cheque no.)<input id="py-ref" maxlength="60"></label><label>Note<input id="py-note" maxlength="300"></label></div>
          <div class="actions"><button class="btn primary" id="py-save" disabled>Save payment</button></div></div>` : ""}
      </div>
      <div class="section"><h2>Payment records</h2>${table([
        {label: "Date", html: (r) => fmtDate(r.at)}, {label: "Company", key: "companyName"},
        {label: "Amount", html: (r) => `<span class="mono">${money(r.amount)}</span>`}, {label: "Plan", html: (r) => pill(r.plan || "—", "tan") + (r.appliedPlan ? " " + pill("applied", "ok") : "")},
        {label: "Method", key: "method"}, {label: "Reference", key: "reference"}, {label: "Note", key: "note"}, {label: "By", key: "by"}], d.rows)}</div>`;
    if (!edit) return;
    let who = null;
    $("#py-find").onclick = async (e) => {
      who = await act(e.target, () => api("GET", "/users/lookup/one?q=" + encodeURIComponent($("#py-q").value.trim())));
      $("#py-who").textContent = who ? `${who.companyName || "(no name)"} — now on ${who.tierName}` : "No account chosen yet.";
      $("#py-save").disabled = !who;
    };
    $("#py-save").onclick = async (e) => {
      if (!who) return;
      const ok = await act(e.target, () => api("POST", "/payments", {uid: who.uid, amount: Number($("#py-amt").value), method: $("#py-m").value,
        tier: Number($("#py-tier").value), applyPlan: $("#py-apply").checked, expiryDate: $("#py-exp").value,
        reference: $("#py-ref").value, note: $("#py-note").value}), "Payment saved.");
      if (ok) route();
    };
  }

  // ── Document checks (Surepass) ────────────────────────────────
  const V_STATUS = {verified: ["Verified", "ok"], attention: ["Check alerts", "warn"], mismatch: ["Name mismatch", "bad"],
    not_found: ["Not found", "bad"], invalid: ["Bad number", "bad"], needs_info: ["Needs info", "warn"], error: ["Error", "bad"],
    cap_reached: ["Monthly limit", "warn"], not_connected: ["Not connected", ""], paused: ["Paused", ""]};
  const vPill = (s) => pill((V_STATUS[s] || [s])[0], (V_STATUS[s] || [])[1] || "");

  // Run one Surepass check on a record and show the result.
  async function runCheck(type, uid, subjectId, label, after) {
    const needDob = type === "dl";
    const m = modal(`<h2>Check ${esc(label)}</h2><p class="sub">This is a paid Surepass call and counts towards the monthly limit.</p>
      ${needDob ? `<label>Driver's date of birth (only if the app doesn't have it)<input id="rc-dob" type="date"></label>` : ""}
      ${type === "bank" ? `<label>IFSC (only if missing)<input id="rc-ifsc" maxlength="11"></label>` : ""}
      <div class="actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="rc-go">Check now</button></div><div id="rc-out"></div>`);
    $("#rc-go", m).onclick = async (e) => {
      const body = {type, uid, subjectId};
      if (needDob && $("#rc-dob", m).value) body.dob = $("#rc-dob", m).value;
      if (type === "bank" && $("#rc-ifsc", m).value) body.ifsc = $("#rc-ifsc", m).value;
      const r = await act(e.target, () => api("POST", "/verify/run", body));
      if (!r) return;
      $("#rc-out", m).innerHTML = `<div class="section">${vPill(r.status)} ${esc(r.message || "")}${(r.alerts || []).length ? `<div class="note warn" style="margin-top:8px">${r.alerts.map(esc).join("<br>")}</div>` : ""}</div>`;
      if (after) setTimeout(after, 50);
    };
  }

  function vSummary(r) {
    const s = r.summary || {};
    return Object.entries(s).filter(([, v]) => v !== "" && v !== null && v !== undefined)
        .map(([k, v]) => `<dt>${esc(k.replace(/([A-Z])/g, " $1").toLowerCase())}</dt><dd>${esc(typeof v === "boolean" ? (v ? "yes" : "no") : v)}</dd>`).join("");
  }

  async function renderVerify() {
    const uid = decodeURIComponent((location.hash.split("/")[1]) || "");
    const [st, view] = [await api("GET", "/verify/status"), (sessionStorage.getItem("v-view") || "review")];
    const types = ME.catalog.verifyTypes;
    const pct = st.cap ? Math.min(100, st.used / st.cap * 100) : 100;
    const setEdit = can("verify.settings");
    setPage(`<div class="grid">
        <div class="card kpi ${st.connected ? "" : "warn"}"><div class="n">${st.connected ? "Connected" : "Not connected"}</div><div class="l">Surepass</div><div class="s">${st.mode === "live" ? "LIVE — real, paid checks" : "Sandbox (test) mode"}${st.paused ? " · PAUSED" : ""}</div></div>
        <div class="card kpi ${pct >= 100 ? "bad" : pct >= 80 ? "warn" : ""}"><div class="n">${num(st.used)} / ${num(st.cap)}</div><div class="l">Checks used this month (${esc(st.month)})</div>
          <div class="meter ${pct >= 100 ? "bad" : pct >= 80 ? "warn" : ""}"><i style="width:${pct}%"></i></div></div>
        <div class="card kpi"><div class="n">${Object.values(st.byType).reduce((a, b) => a + b, 0) ? Object.entries(st.byType).map(([k, v]) => `${esc(k.toUpperCase())} ${v}`).join(" · ") : "—"}</div><div class="l">By type</div></div></div>
      ${st.connected ? "" : `<div class="note warn section">Surepass isn't connected yet. Nothing is checked and nothing is charged. When you have the API key, follow “Connect Surepass” in README_START_HERE.md.</div>`}
      <div class="section grid two">
        <div class="card"><h2>Automatic checks</h2><p class="sub">Run by the app's backend when a record is added or its number changes. The same number is never paid for twice within 180 days.</p>
          ${types.filter((t) => t.auto).map((t) => `<div class="switch-row"><span>${esc(t.name)}</span><label class="switch"><input type="checkbox" data-auto="${esc(t.key)}" ${st.auto[t.key] ? "checked" : ""} ${setEdit ? "" : "disabled"}><span></span></label></div>`).join("")}
          <p class="fine">Aadhaar needs the holder's OTP, so it's started from the app (driver profile), never automatically.</p>
          <div class="row"><label>Monthly limit (checks)<input id="vs-cap" type="number" min="0" max="5000" value="${esc(st.cap)}" ${setEdit ? "" : "disabled"}></label>
          <label>Mode<select id="vs-mode" ${setEdit ? "" : "disabled"}><option value="sandbox" ${st.mode === "sandbox" ? "selected" : ""}>Sandbox (test)</option><option value="live" ${st.mode === "live" ? "selected" : ""}>Live (real checks, paid)</option></select></label></div>
          <div class="switch-row"><span>Pause all checks</span><label class="switch"><input type="checkbox" id="vs-pause" ${st.paused ? "checked" : ""} ${setEdit ? "" : "disabled"}><span></span></label></div>
          <h3 class="sub" style="margin-top:14px">Challan checks (pending traffic fines)</h3>
          <p class="fine">Used by “Check challans” in the app (Fleet tab, Fleet Market) and on the Vehicles page. Ask Surepass sales to activate their challan API and give you its path. Results are re-used for 1 day. While this is off, the app opens the official Parivahan e-challan site instead.</p>
          <div class="switch-row"><span>Challan checks on</span><label class="switch"><input type="checkbox" id="vs-ch-on" ${st.challan && st.challan.enabled ? "checked" : ""} ${setEdit ? "" : "disabled"}><span></span></label></div>
          <label>Surepass challan path<input id="vs-ch-path" value="${esc((st.challan && st.challan.path) || "")}" ${setEdit ? "" : "disabled"}></label>
          ${setEdit ? `<div class="actions"><button class="btn primary" id="vs-save">Save settings</button></div>` : ""}</div>
        ${can("verify.run") ? `<div class="card"><h2>Check a number</h2><p class="sub">One-off lookup, not linked to a record. Paid unless checked in the last 180 days.</p>
          <div class="row"><label>What<select id="lk-type">${types.filter((t) => t.key !== "aadhaar").map((t) => `<option value="${esc(t.key)}">${esc(t.name)}</option>`).join("")}</select></label>
          <label>Number<input id="lk-num" maxlength="40"></label></div>
          <div class="row"><label>Date of birth (licence only)<input id="lk-dob" type="date"></label><label>IFSC (bank only)<input id="lk-ifsc" maxlength="11"></label></div>
          <div class="actions"><button class="btn primary" id="lk-go">Check</button></div><div id="lk-out"></div>
          ${uid ? `<div class="section"><button class="btn" id="vs-scan">Check this company's unchecked records (up to 10)</button></div>` : ""}</div>` : ""}
      </div>
      <div class="section"><div class="tabs">${[["review", "Needs review"], ["all", "All results"]].map(([k, l]) => `<button data-vv="${k}" class="${view === k && !uid ? "on" : ""}">${l}</button>`).join("")}
        ${uid ? `<span class="tab-on">This company</span>` : ""}</div>
        <div class="toolbar"><select id="vr-type"><option value="">All types</option>${types.map((t) => `<option value="${esc(t.key)}">${esc(t.name)}</option>`).join("")}</select>
        ${uid ? `<button class="btn" id="vr-all">Show all companies</button>` : ""}</div><div id="vr"><div class="empty">Loading…</div></div></div>`);
    document.querySelectorAll("[data-vv]").forEach((b) => (b.onclick = () => { sessionStorage.setItem("v-view", b.dataset.vv); location.hash = "verify"; route(); }));
    if (uid) $("#vr-all").onclick = () => { location.hash = "verify"; };
    if (setEdit) {
      $("#vs-save").onclick = async (e) => {
        const auto = {};
        document.querySelectorAll("[data-auto]").forEach((i) => (auto[i.dataset.auto] = i.checked));
        if ($("#vs-mode").value === "live" && st.mode !== "live" && !confirm("Switch to LIVE? Every check is then a real, paid Surepass call.")) return;
        const ok = await act(e.target, () => api("PUT", "/verify/settings", {auto, monthlyCap: Number($("#vs-cap").value), mode: $("#vs-mode").value, paused: $("#vs-pause").checked,
          challan: {enabled: $("#vs-ch-on").checked, path: $("#vs-ch-path").value.trim()}}), "Settings saved.");
        if (ok) renderVerify();
      };
    }
    if (can("verify.run")) {
      $("#lk-go").onclick = async (e) => {
        const r = await act(e.target, () => api("POST", "/verify/lookup", {type: $("#lk-type").value, number: $("#lk-num").value, dob: $("#lk-dob").value, ifsc: $("#lk-ifsc").value}));
        if (r) $("#lk-out").innerHTML = `<div class="section">${r.found ? pill("Found", "ok") : pill("Not found", "bad")} ${esc(r.shown)} ${r.fromCache ? `<span class="fine">(from an earlier check — no charge)</span>` : ""}
          ${r.found ? `<dl class="kv" style="margin-top:8px">${vSummary(r)}</dl>` : `<p class="fine">${esc(r.message)}</p>`}</div>`;
      };
      if (uid) {
        $("#vs-scan").onclick = async (e) => {
          if (!confirm("Check this company's records that were never checked? Each one is a paid call (up to 10).")) return;
          const r = await act(e.target, () => api("POST", "/verify/company/" + encodeURIComponent(uid), {max: 10}));
          if (r) { toast(`${r.checked.length} checked${r.remaining ? `, ${r.remaining} still waiting` : ""}.`); renderVerify(); }
        };
      }
    }
    const loadList = async () => {
      const qs = new URLSearchParams({view: uid ? "all" : view, type: $("#vr-type").value, uid});
      const rows = await api("GET", "/verify/results?" + qs);
      $("#vr").innerHTML = table([
        {label: "Checked", html: (r) => fmtDate(r.checkedAt) + (r.source ? `<div class="fine">${esc(r.source)}</div>` : "")},
        {label: "Check", key: "typeName"}, {label: "Record", html: (r) => `<b>${esc(r.label)}</b><div class="fine mono">${esc(r.shown)}</div>`},
        {label: "Result", html: (r) => vPill(r.status) + (r.review ? " " + pill(r.review.decision, r.review.decision === "accepted" ? "ok" : "bad") : "") + (r.lastAttempt ? ` <span class="fine">last try: ${esc(r.lastAttempt.status)}</span>` : "")},
        {label: "Name check", html: (r) => r.nameCheck ? `${esc(r.nameCheck.expected)} ⇄ ${esc(r.nameCheck.found)}${r.nameCheck.score !== null ? ` <span class="mono">${Math.round(r.nameCheck.score * 100)}%</span>` : ""}` : "—"},
        {label: "Alerts / message", html: (r) => esc([...(r.alerts || []), r.message].filter(Boolean).join(" · ")) || "—"},
      ], rows, openResult);
    };
    $("#vr-type").onchange = () => loadList().catch((e) => toast(e.message, true));
    await loadList();
  }

  function openResult(r) {
    const run = can("verify.run");
    const m = modal(`<h2>${esc(r.typeName)} — ${esc(r.label)}</h2><p class="sub">${vPill(r.status)} ${esc(r.shown)} · checked ${fmtDate(r.checkedAt)} (${esc(r.source)})${r.mode ? " · " + esc(r.mode) : ""}${r.fromCache ? " · reused earlier result" : ""}</p>
      ${r.message ? `<div class="note">${esc(r.message)}</div>` : ""}
      ${(r.alerts || []).length ? `<div class="note warn section">${r.alerts.map(esc).join("<br>")}</div>` : ""}
      ${r.nameCheck ? `<dl class="kv section"><dt>Name in the app</dt><dd>${esc(r.nameCheck.expected)}</dd><dt>Name on record</dt><dd>${esc(r.nameCheck.found || "—")}</dd><dt>Match</dt><dd>${r.nameCheck.score === null ? "—" : Math.round(r.nameCheck.score * 100) + "%"}</dd></dl>` : ""}
      <dl class="kv section">${vSummary(r)}</dl>
      ${r.review ? `<p class="fine">Reviewed: ${esc(r.review.decision)} by ${esc(r.review.by)} ${fmtDate(r.review.at)}${r.review.note ? " — " + esc(r.review.note) : ""}</p>` : ""}
      ${run && r.needsReview ? `<label>Note (needed to reject)<input id="rv-note" maxlength="300"></label>` : ""}
      <div class="actions">
        ${run && r.type !== "aadhaar" ? `<button class="btn" id="rv-again">Check again (paid)</button>` : ""}
        ${run && r.uid ? `<button class="btn" id="rv-co">Company</button>` : ""}
        ${run && r.needsReview ? `<button class="btn danger" id="rv-rej">Reject</button><button class="btn primary" id="rv-acc">Accept</button>` : ""}
        <button class="btn" data-close>Close</button></div>`);
    if (!run) return;
    if (r.type !== "aadhaar") $("#rv-again", m).onclick = () => { closeModal(); runCheck(r.type, r.uid, r.subjectId, r.label, renderVerify); };
    if (r.uid) $("#rv-co", m).onclick = () => { closeModal(); openCompany(r.uid); };
    if (r.needsReview) {
      const decide = (decision) => async (e) => {
        const ok = await act(e.target, () => api("PUT", `/verify/results/${encodeURIComponent(r.id)}/review`, {decision, note: $("#rv-note", m).value}), "Saved.");
        if (ok) { closeModal(); renderVerify(); }
      };
      $("#rv-acc", m).onclick = decide("accepted");
      $("#rv-rej", m).onclick = decide("rejected");
    }
  }

  // ── Trust & safety ────────────────────────────────────────────
  const KIND_NAMES = {duplicate_gstin: "Same GSTIN on several accounts", duplicate_phone: "Same phone on several accounts",
    duplicate_vehicle: "Same vehicle in several companies", duplicate_licence: "Same driving licence in several companies",
    load_burst: "Burst of load posts"};
  async function renderSafety() {
    const tab = location.hash.split("/")[1] || "alerts";
    setPage(`<div class="tabs">${[["alerts", "Fraud & duplicate alerts"], ["loads", "Loads waiting for approval"], ["settings", "Settings"]]
      .map(([k, l]) => `<button data-sf="${k}" class="${k === tab ? "on" : ""}">${l}</button>`).join("")}</div><div id="sf"><div class="empty">Loading…</div></div>`);
    document.querySelectorAll("[data-sf]").forEach((b) => (b.onclick = () => { location.hash = "safety/" + b.dataset.sf; }));
    const box = $("#sf");
    const edit = can("safety.edit");
    if (tab === "alerts") {
      const view = sessionStorage.getItem("sf-view") || "open";
      const rows = await api("GET", "/safety/alerts?status=" + view);
      box.innerHTML = `<div class="note">Raised automatically by the app's backend when a GSTIN, phone, vehicle or licence shows up on more than one account, or when someone posts an unusual burst of loads. Many duplicates are innocent (branches, shared drivers). Check, then resolve or ignore.</div>
        <div class="toolbar section"><select id="sf-view">${["open", "resolved", "ignored", "all"].map((v) => `<option ${v === view ? "selected" : ""}>${v}</option>`).join("")}</select></div>` +
        table([{label: "Last seen", html: (r) => fmtDate(r.lastAt)}, {label: "Kind", html: (r) => esc(KIND_NAMES[r.kind] || r.kind)},
          {label: "Severity", html: (r) => pill(r.severity, r.severity === "high" ? "bad" : "warn")}, {label: "Alert", html: (r) => `<b>${esc(r.title)}</b><div class="fine">${esc(r.detail)}</div>`},
          {label: "Companies", html: (r) => esc((r.companies.length ? r.companies : r.uids).join(", "))}, {label: "Times", key: "count"},
          {label: "Status", html: (r) => pill(r.status, r.status === "open" ? "bad" : "")}], rows, (r) => {
          const m = modal(`<h2>${esc(r.title)}</h2><p class="sub">${esc(KIND_NAMES[r.kind] || r.kind)} · seen ${esc(r.count)} time(s)</p>
            <div class="note">${esc(r.detail)}</div>
            <div class="section">${r.uids.map((u, i) => `<button class="btn small" data-co="${esc(u)}">${esc(r.companies[i] || u)}</button>`).join(" ")}</div>
            ${r.resolution ? `<p class="fine">${esc(r.status)} by ${esc(r.resolution.by)}${r.resolution.note ? " — " + esc(r.resolution.note) : ""}</p>` : ""}
            ${edit ? `<label>Note<input id="fa-note" maxlength="300"></label>
              <div class="actions">${r.status !== "open" ? `<button class="btn" data-fa="open">Re-open</button>` : `<button class="btn" data-fa="ignored">Ignore (innocent)</button><button class="btn primary" data-fa="resolved">Resolved</button>`}</div>` : ""}
            <div class="actions"><button class="btn" data-close>Close</button></div>`);
          m.querySelectorAll("[data-co]").forEach((b) => (b.onclick = () => { closeModal(); openCompany(b.dataset.co); }));
          m.querySelectorAll("[data-fa]").forEach((b) => (b.onclick = async (e) => {
            const ok = await act(e.target, () => api("PUT", "/safety/alerts/" + encodeURIComponent(r.id), {status: b.dataset.fa, note: $("#fa-note", m).value}), "Saved.");
            if (ok) { closeModal(); route(); }
          }));
        });
      $("#sf-view").onchange = () => { sessionStorage.setItem("sf-view", $("#sf-view").value); route(); };
    } else if (tab === "loads") {
      const rows = await api("GET", "/safety/loads");
      box.innerHTML = `<div class="note">When “Approve loads from new posters” is on, loads from companies with few approved loads and no KYC badge wait here and stay hidden from the board until approved.</div>` +
        table([{label: "Posted", key: "postedDate"}, {label: "Route", html: (r) => `<b>${esc(r.route)}</b>`}, {label: "Material", key: "material"},
          {label: "Tons", key: "weightTons"}, {label: "Price", html: (r) => `<span class="mono">${money(r.targetPrice)}</span>`},
          {label: "Poster", key: "postedBy"}, {label: "Why held", key: "reason"}], rows, (r) => {
          const m = modal(`<h2>${esc(r.route)}</h2><p class="sub">${esc(r.postedBy)} · ${esc(r.postedDate)} · ${money(r.targetPrice)}</p>
            ${edit ? `<div class="actions" style="justify-content:flex-start"><button class="btn primary" id="ml-ok">Approve & publish</button></div>
              <label>Reason to reject (the poster sees it)<input id="ml-why" maxlength="200"></label>
              <div class="actions"><button class="btn danger" id="ml-no">Reject</button></div>` : ""}
            <div class="actions"><button class="btn" data-close>Close</button>${r.postedByUid ? `<button class="btn" id="ml-co">Poster's company</button>` : ""}</div>`);
          if (r.postedByUid) $("#ml-co", m).onclick = () => { closeModal(); openCompany(r.postedByUid); };
          if (!edit) return;
          $("#ml-ok", m).onclick = async (e) => {
            const ok = await act(e.target, () => api("PUT", "/safety/loads/" + encodeURIComponent(r.id), {decision: "approve"}), "Published.");
            if (ok) { closeModal(); route(); }
          };
          $("#ml-no", m).onclick = async (e) => {
            const ok = await act(e.target, () => api("PUT", "/safety/loads/" + encodeURIComponent(r.id), {decision: "reject", reason: $("#ml-why", m).value}), "Rejected.");
            if (ok) { closeModal(); route(); }
          };
        });
    } else {
      const st = await api("GET", "/safety/settings");
      const dis = edit ? "" : "disabled";
      box.innerHTML = `<div class="card"><h2>Load board safety</h2>
        <div class="switch-row"><span><b>Approve loads from new posters</b><div class="fine">Hold loads until a person approves them</div></span><label class="switch"><input type="checkbox" id="ms-on" ${st.newPosterApproval ? "checked" : ""} ${dis}><span></span></label></div>
        <div class="row"><label>A poster is "new" until this many loads are approved<input id="ms-min" type="number" min="1" max="50" value="${esc(st.minApprovedLoads)}" ${dis}></label>
        <label>Alert when one company posts more than this many loads in an hour<input id="ms-burst" type="number" min="3" max="500" value="${esc(st.burstPerHour)}" ${dis}></label></div>
        <p class="fine">Posters with the KYC verified badge are never held.</p>
        ${edit ? `<div class="actions"><button class="btn primary" id="ms-save">Save</button></div>` : ""}</div>`;
      if (edit) {
        $("#ms-save").onclick = async (e) => {
          const ok = await act(e.target, () => api("PUT", "/safety/settings", {newPosterApproval: $("#ms-on").checked,
            minApprovedLoads: Number($("#ms-min").value), burstPerHour: Number($("#ms-burst").value)}), "Saved.");
          if (ok) route();
        };
      }
    }
  }

  // ── Fleet Market (used trucks) ────────────────────────────────
  const MK_BODY = {tipper: "Tipper", container: "Container", trailer: "Trailer / tractor", tanker: "Tanker", open: "Open body", lcv: "Light truck"};
  const mkPrice = (l) => "₹" + Number(l || 0).toLocaleString("en-IN", {maximumFractionDigits: 2}) + " L";
  const mkStatus = (a) => a.review === "down" ? pill("Taken down", "bad") : a.status === "sold" ? pill("Sold", "ok") :
    a.status === "reserved" ? pill("Reserved", "info") : a.status === "paused" ? pill("Paused") :
    a.review === "pending" ? pill("Live · in review", "warn") : a.review === "fix" ? pill("Asked to fix", "warn") : pill("Live", "ok");
  const mkThumb = (a) => a.photos && a.photos[0] ? `<img class="mk-thumb" src="${esc(a.photos[0].url)}" alt="" loading="lazy">` : `<span class="mk-thumb"></span>`;

  async function renderMarket() {
    const tab = location.hash.split("/")[1] || "review";
    const sum = await api("GET", "/market/summary");
    BADGES.market = (sum.review + sum.tokensPending + sum.requestsOpen) || "";
    buildNav();
    document.querySelectorAll("#nav a").forEach((a) => a.classList.toggle("active", a.dataset.id === "market"));
    const tabs = [["review", `Review (${sum.review})`], ["live", `Live ads (${sum.live})`], ["reported", `Reported (${sum.reported})`],
      ["tokens", `Tokens (${sum.tokensPending})`], ["requests", `Services & reports (${sum.requestsOpen})`],
      ["wanted", `Wanted (${sum.wantedOpen})`], ["chats", "Demo chats"], ["settings", "Settings & demo"]];
    setPage(`${sum.demo ? `<div class="note warn"><b>Demo mode is ON.</b> ${num(sum.demoAds)} sample ads (tagged SAMPLE) show in the app. Turn it off in Settings & demo before real users join.</div>` : ""}
      ${sum.enabled ? "" : `<div class="note warn">Fleet Market is switched off for app users.</div>`}
      <div class="grid">
        <div class="card kpi"><div class="n">${num(sum.live)}</div><div class="l">Live ads</div><div class="s">${num(sum.liveReal)} real · ${num(sum.demoAds)} demo</div></div>
        <div class="card kpi ${sum.review ? "warn" : ""}"><div class="n">${num(sum.review)}</div><div class="l">Waiting review</div></div>
        <div class="card kpi blue"><div class="n">${num(sum.reserved)}</div><div class="l">Reserved (token held)</div></div>
        <div class="card kpi ${sum.tokensPending ? "warn" : ""}"><div class="n">${num(sum.tokensPending)}</div><div class="l">Tokens to confirm</div></div>
        <div class="card kpi tan"><div class="n">${num(sum.sold)}</div><div class="l">Sold</div></div>
      </div>
      <div class="tabs section">${tabs.map(([k, l]) => `<button data-mk="${k}" class="${k === tab ? "on" : ""}">${esc(l)}</button>`).join("")}</div>
      <div id="mk"><div class="empty">Loading…</div></div>`);
    document.querySelectorAll("[data-mk]").forEach((b) => (b.onclick = () => { location.hash = "market/" + b.dataset.mk; }));
    const box = $("#mk");
    const edit = can("market.edit");
    if (["review", "live", "reported"].includes(tab)) {
      const view = tab === "live" ? (sessionStorage.getItem("mk-view") || "live") : tab;
      const rows = await api("GET", "/market/ads?view=" + view);
      box.innerHTML = (tab === "review" ? `<div class="note">New ads go live at once. Check photos, price and papers, then approve, ask the seller to fix something, or take the ad down. Target: within 24 hours.</div>` :
        tab === "reported" ? `<div class="note">Ads users reported. Open one to see it; take it down or restore it. Reports also appear under Services & reports.</div>` :
        `<div class="toolbar section"><select id="mk-view">${[["live", "Live & reserved"], ["sold", "Sold"], ["demo", "Demo ads"], ["removed", "Taken down / removed"], ["all", "All"]]
          .map(([v, l]) => `<option value="${v}" ${v === view ? "selected" : ""}>${l}</option>`).join("")}</select></div>`) +
        table([{label: "", html: mkThumb}, {label: "Vehicle", html: (a) => `<b>${esc(a.title)}</b>${a.demo ? " " + pill("SAMPLE", "tan") : ""}<div class="fine">${esc(a.year)} · ${esc(MK_BODY[a.body] || a.body)} · ${num(a.km)} km</div>`},
          {label: "Price", html: (a) => `<span class="mono">${mkPrice(a.priceL)}</span>`},
          {label: "Where", html: (a) => `${esc(a.city)}, ${esc(a.stateName)}`},
          {label: "Seller", html: (a) => `${esc(a.sellerName)}<div class="fine">${a.sellerKind === "dealer" ? "Dealer" : "Fleet owner"}</div>`},
          {label: "Leads", key: "leads"}, {label: "Reports", key: "reports"},
          {label: "Status", html: mkStatus}, {label: "Posted", html: (a) => fmtDate(a.createdAt)}], rows, (a) => openMarketAd(a, edit));
      const v = $("#mk-view");
      if (v) v.onchange = () => { sessionStorage.setItem("mk-view", v.value); route(); };
    } else if (tab === "tokens") {
      const view = sessionStorage.getItem("mk-tv") || "pending";
      const rows = await api("GET", "/market/tokens?view=" + view);
      box.innerHTML = `<div class="note">Buyers pay the token by UPI to NavGati's UPI ID and enter the UTR in the app. Check the UTR in the bank app, then mark it <b>held</b>: the truck is reserved and both phone numbers are shown in the chat. When the sale closes, <b>release</b> it to the seller (less the booking and success fee); if the deal falls through, <b>refund</b> it.</div>
        <div class="toolbar section"><select id="mk-tv">${[["pending", "To confirm"], ["held", "Held"], ["done", "Released / refunded / rejected"], ["all", "All"]]
          .map(([v, l]) => `<option value="${v}" ${v === view ? "selected" : ""}>${l}</option>`).join("")}</select></div>` +
        table([{label: "Claimed", html: (t) => fmtDate(t.createdAt)}, {label: "Vehicle", html: (t) => `<b>${esc(t.adTitle)}</b>${t.demo ? " " + pill("SAMPLE", "tan") : ""}`},
          {label: "Buyer → seller", html: (t) => `${esc(t.buyerName)} → ${esc(t.sellerName)}`},
          {label: "Amount", html: (t) => `<span class="mono">${money(t.amount)}</span>`}, {label: "UTR", html: (t) => `<span class="mono">${esc(t.utr)}</span>`},
          {label: "Status", html: (t) => pill(t.status, t.status === "pending" ? "warn" : t.status === "held" ? "info" : t.status === "released" ? "ok" : "")},
          {label: "Hold until", html: (t) => t.holdUntil ? fmtDate(t.holdUntil) : "—"}], rows, (t) => {
          const btns = t.status === "pending" ? [["held", "UTR checked · mark held", "primary"], ["rejected", "Reject (not received)", "danger"]] :
            t.status === "held" ? [["released", "Sale done · release to seller", "primary"], ["refunded", "Refund to buyer", "danger"]] : [];
          const m = modal(`<h2>${esc(t.adTitle)}</h2><p class="sub">${esc(t.buyerName)} → ${esc(t.sellerName)} · ${money(t.amount)} · UTR <span class="mono">${esc(t.utr)}</span></p>
            ${t.note ? `<div class="note">${esc(t.note)}</div>` : ""}
            ${edit && btns.length ? `<label>Note (needed to reject or refund; both sides see it)<input id="tk-note" maxlength="300"></label>
              <div class="actions">${btns.map(([s, l, c]) => `<button class="btn ${c}" data-tk="${s}">${esc(l)}</button>`).join("")}</div>` : ""}
            <div class="actions"><button class="btn" data-close>Close</button></div>`);
          m.querySelectorAll("[data-tk]").forEach((b) => (b.onclick = async (e) => {
            const ok = await act(e.target, () => api("PUT", "/market/tokens/" + encodeURIComponent(t.id), {status: b.dataset.tk, note: $("#tk-note", m).value}), "Saved.");
            if (ok) { closeModal(); route(); }
          }));
        });
      $("#mk-tv").onchange = () => { sessionStorage.setItem("mk-tv", $("#mk-tv").value); route(); };
    } else if (tab === "requests") {
      const kind = sessionStorage.getItem("mk-rk") || "all";
      const view = sessionStorage.getItem("mk-rv") || "open";
      const rows = await api("GET", `/market/requests?kind=${kind}&view=${view}`);
      const KN = {inspection: "Assured inspection", transfer: "RC transfer service", report: "Report", sold: "Marked sold"};
      box.innerHTML = `<div class="note">Paid services booked in the app (inspection, RC transfer), ads reported by users, and sales sellers marked as Sold (bill the success fee).</div>
        <div class="toolbar section"><select id="mk-rk">${[["all", "All kinds"], ["inspection", "Inspections"], ["transfer", "RC transfers"], ["report", "Reports"], ["sold", "Sales"]]
          .map(([v, l]) => `<option value="${v}" ${v === kind ? "selected" : ""}>${l}</option>`).join("")}</select>
          <select id="mk-rv">${[["open", "Open"], ["done", "Done / closed"], ["all", "All"]].map(([v, l]) => `<option value="${v}" ${v === view ? "selected" : ""}>${l}</option>`).join("")}</select></div>` +
        table([{label: "When", html: (q) => fmtDate(q.createdAt)}, {label: "Kind", html: (q) => pill(KN[q.kind] || q.kind, q.kind === "report" ? "bad" : q.kind === "sold" ? "ok" : "info")},
          {label: "Vehicle", html: (q) => `<b>${esc(q.adTitle)}</b>`}, {label: "From", key: "name"},
          {label: "Details", html: (q) => esc(q.kind === "report" ? q.reason : q.kind === "sold" ? `Sold to ${q.soldToName} for ${mkPrice(q.soldPriceL)} · fee ${money(q.successFee)}` :
            q.kind === "transfer" ? `${q.fromState} → ${q.toState} · govt approx ${money(q.estimate)} · fee ${money(q.fee)}` : `Fee ${money(q.fee)}`) + (q.note ? `<div class="fine">${esc(q.note)}</div>` : "")},
          {label: "Status", html: (q) => pill(q.status.replace("_", " "), q.status === "open" ? "warn" : q.status === "in_progress" ? "info" : "ok")}], rows, (q) => {
          const m = modal(`<h2>${esc(KN[q.kind] || q.kind)}: ${esc(q.adTitle)}</h2><p class="sub">${esc(q.name)} · ${fmtDate(q.createdAt)}</p>
            ${q.staffNote ? `<div class="note">${esc(q.staffNote)}</div>` : ""}
            ${edit ? `<label>Note (the user sees it for services)<input id="rq-note" maxlength="300" value="${esc(q.staffNote)}"></label>
              <div class="actions">${q.kind === "report" ? `<button class="btn" data-rq="closed">No action needed</button><button class="btn danger" data-rq="done">Valid · take the ad down</button>` :
                `<button class="btn" data-rq="in_progress">In progress</button><button class="btn" data-rq="closed">Close</button><button class="btn primary" data-rq="done">Done</button>`}</div>` : ""}
            <div class="actions"><button class="btn" id="rq-ad">Open the ad</button><button class="btn" data-close>Close</button></div>`);
          $("#rq-ad", m).onclick = async () => {
            const all = await api("GET", "/market/ads?view=all");
            const a = all.find((x) => x.id === q.adId);
            if (a) openMarketAd(a, edit); else toast("That ad no longer exists.", true);
          };
          m.querySelectorAll("[data-rq]").forEach((b) => (b.onclick = async (e) => {
            const ok = await act(e.target, () => api("PUT", "/market/requests/" + encodeURIComponent(q.id), {status: b.dataset.rq, note: $("#rq-note", m).value}), "Saved.");
            if (ok) { closeModal(); route(); }
          }));
        });
      $("#mk-rk").onchange = () => { sessionStorage.setItem("mk-rk", $("#mk-rk").value); route(); };
      $("#mk-rv").onchange = () => { sessionStorage.setItem("mk-rv", $("#mk-rv").value); route(); };
    } else if (tab === "wanted") {
      const rows = await api("GET", "/market/wanted");
      box.innerHTML = `<div class="note">What buyers are looking for. Sellers with a matching truck can answer from the app.</div>` +
        table([{label: "Posted", html: (w) => fmtDate(w.createdAt)}, {label: "Needs", html: (w) => `<b>${esc(w.need)}</b>${w.demo ? " " + pill("SAMPLE", "tan") : ""}<div class="fine">${esc(w.notes)}</div>`},
          {label: "Budget", html: (w) => w.budgetL ? "up to " + mkPrice(w.budgetL) : "—"}, {label: "Where", html: (w) => `${esc(w.area)}, ${esc(w.stateName)}`},
          {label: "By", key: "needBy"}, {label: "From", key: "name"}, {label: "Status", html: (w) => pill(w.status, w.status === "open" ? "ok" : "")}], rows, (w) => {
          if (!edit) return;
          const m = modal(`<h2>${esc(w.need)}</h2><p class="sub">${esc(w.name)} · ${esc(w.area)}, ${esc(w.stateName)}</p>
            <div class="actions"><button class="btn" data-wn="open">Re-open</button><button class="btn" data-wn="closed">Close</button><button class="btn danger" data-wn="removed">Remove</button></div>
            <div class="actions"><button class="btn" data-close>Cancel</button></div>`);
          m.querySelectorAll("[data-wn]").forEach((b) => (b.onclick = async (e) => {
            const ok = await act(e.target, () => api("PUT", "/market/wanted/" + encodeURIComponent(w.id), {status: b.dataset.wn}), "Saved.");
            if (ok) { closeModal(); route(); }
          }));
        });
    } else if (tab === "chats") {
      const rows = await api("GET", "/market/chats");
      box.innerHTML = `<div class="note">Chats that testers start on demo ads. Answer as the demo seller so a demo feels real: reply, accept or decline an offer. Real users' chats are private and never shown here.</div>` +
        table([{label: "Last message", html: (c) => fmtDate(c.lastAt)}, {label: "Vehicle", html: (c) => `<b>${esc(c.adTitle)}</b><div class="fine">${esc(c.sellerName)}</div>`},
          {label: "Buyer", key: "buyerName"}, {label: "Last", html: (c) => `${c.lastBy === "navgati-demo" ? "You: " : ""}${esc(c.lastText)}`},
          {label: "Offer", html: (c) => c.offerL ? `${mkPrice(c.offerL)} ${pill(c.offerStatus || "sent", c.offerStatus === "accepted" ? "ok" : "warn")}` : "—"},
          {label: "Token", html: (c) => c.tokenStatus ? pill(c.tokenStatus, "info") : "—"}], rows, (c) => openDemoChat(c, edit));
    } else {
      const st = await api("GET", "/market/settings");
      const c = st.config;
      const set = can("market.settings");
      const dis = set ? "" : "disabled";
      const n = (idv, v, label, extra = "") => `<label>${esc(label)}<input id="${idv}" type="number" value="${esc(v)}" ${extra} ${dis}></label>`;
      const tiers = ME.catalog && ME.catalog.tiers ? ME.catalog.tiers : ["Free", "Basic", "Pro", "Enterprise"];
      box.innerHTML = `<div class="card"><h2>Market switches</h2>
          <div class="switch-row"><span><b>Fleet Market on in the app</b></span><label class="switch"><input type="checkbox" id="ms-en" ${c.enabled !== false ? "checked" : ""} ${dis}><span></span></label></div>
          <div class="switch-row"><span><b>Demo mode</b><div class="fine">Shows the 32 sample ads (tagged SAMPLE) to everyone in the app</div></span><label class="switch"><input type="checkbox" id="ms-demo" ${c.demo ? "checked" : ""} ${dis}><span></span></label></div>
          ${set ? `<div class="actions" style="justify-content:flex-start"><button class="btn" id="ms-seed">Load / reset the 32 demo ads</button><button class="btn danger" id="ms-clear">Delete all demo ads & chats</button></div>` : ""}
        </div>
        <div class="card section"><h2>Money</h2><div class="row">
          ${n("ms-token", c.tokenAmount, "Token amount (₹)")}${n("ms-book", c.bookingFee, "Booking fee kept from token (₹)")}${n("ms-hold", c.holdHours, "Hold time (hours)")}
          ${n("ms-insp", c.inspectionFee, "Assured inspection (₹)")}${n("ms-tsame", c.transferFeeSame, "RC transfer, same state (₹)")}${n("ms-tint", c.transferFeeInter, "RC transfer, interstate (₹)")}</div>
          <p class="fine">The token is paid to the UPI ID set in Payments & revenue › settings.</p>
          <table class="mk-plan"><thead><tr><th>Plan</th>${tiers.map((t) => `<th>${esc(t)}</th>`).join("")}</tr></thead><tbody>
            <tr><td>Live ads allowed</td>${c.adLimits.map((v, i) => `<td><input class="ms-lim" data-i="${i}" type="number" min="0" value="${esc(v)}" ${dis}></td>`).join("")}</tr>
            <tr><td>Success fee on Sold (%)</td>${c.successFeePct.map((v, i) => `<td><input class="ms-fee" data-i="${i}" type="number" step="0.05" min="0" value="${esc(v)}" ${dis}></td>`).join("")}</tr>
          </tbody></table>
        </div>
        <div class="card section"><h2>Rules</h2><div class="row">
          ${n("ms-photos", c.maxPhotos, "Photos per ad")}${n("ms-review", c.reviewHours, "Review within (hours)")}${n("ms-reports", c.hideAfterReports, "Hide ad after this many reports")}</div></div>
        <div class="card section"><h2>Interstate transfer estimate</h2>
          <p class="fine">The app shows buyers in another state: buyer-state road tax (rate % × price × remaining life of 15 years) + the fixed charges below. The seller-state refund is shown separately (this share of its pro-rata tax). <b>These rates are working placeholders</b> — check each state's goods-vehicle tax schedule on Vahan before real buyers see them.</p>
          <div class="row">${n("ms-noc", c.fixedFees.noc, "NOC (₹)")}${n("ms-rereg", c.fixedFees.rereg, "Re-registration + RC (₹)")}${n("ms-fit", c.fixedFees.fitness, "Fitness (₹)")}
            ${n("ms-hsrp", c.fixedFees.hsrp, "HSRP plates (₹)")}${n("ms-permit", c.fixedFees.permit, "National permit (₹)")}${n("ms-refund", c.refundShare, "Refund share (0–1)", 'step="0.05" min="0" max="1"')}</div>
          <div class="mk-rates">${st.states.map((s) => `<label>${esc(s.name)}<input class="ms-rate" data-c="${esc(s.code)}" type="number" step="0.5" min="0" max="30" value="${esc(c.stateRates[s.code])}" ${dis}></label>`).join("")}</div>
        </div>
        ${set ? `<div class="actions"><button class="btn primary" id="ms-save">Save settings</button></div>` : ""}`;
      if (!set) return;
      const val = (idv) => Number($("#" + idv).value);
      $("#ms-save").onclick = async (e) => {
        const rates = {};
        document.querySelectorAll(".ms-rate").forEach((i) => (rates[i.dataset.c] = Number(i.value)));
        const ok = await act(e.target, () => api("PUT", "/market/settings", {enabled: $("#ms-en").checked, demo: $("#ms-demo").checked,
          tokenAmount: val("ms-token"), bookingFee: val("ms-book"), holdHours: val("ms-hold"), inspectionFee: val("ms-insp"),
          transferFeeSame: val("ms-tsame"), transferFeeInter: val("ms-tint"), maxPhotos: val("ms-photos"), reviewHours: val("ms-review"),
          hideAfterReports: val("ms-reports"), refundShare: val("ms-refund"),
          adLimits: [...document.querySelectorAll(".ms-lim")].map((i) => Number(i.value)),
          successFeePct: [...document.querySelectorAll(".ms-fee")].map((i) => Number(i.value)),
          fixedFees: {noc: val("ms-noc"), rereg: val("ms-rereg"), fitness: val("ms-fit"), hsrp: val("ms-hsrp"), permit: val("ms-permit")},
          stateRates: rates}), "Saved. The app picks it up on next open.");
        if (ok) route();
      };
      $("#ms-seed").onclick = async (e) => {
        if (!confirm("Load the 32 demo ads and 3 Wanted posts, and switch demo mode on? Demo ads you edited are reset.")) return;
        const ok = await act(e.target, () => api("POST", "/market/demo/seed"), "Demo ads loaded.");
        if (ok) route();
      };
      $("#ms-clear").onclick = async (e) => {
        if (!confirm("Delete every demo ad, demo Wanted post and chat on demo ads, and switch demo mode off?")) return;
        const ok = await act(e.target, () => api("DELETE", "/market/demo"), "Demo data deleted.");
        if (ok) route();
      };
    }
  }

  function openMarketAd(a, edit) {
    const photos = (a.photos || []).map((p, i) => `<figure class="mk-ph"><img src="${esc(p.url)}" alt="Photo ${i + 1}" loading="lazy"><figcaption>${esc(p.credit || "")}${p.source ? ` · <a href="${esc(p.source)}" target="_blank" rel="noopener">source</a>` : ""}</figcaption></figure>`).join("");
    const m = modal(`<h2>${esc(a.title)} ${a.demo ? pill("SAMPLE", "tan") : ""}</h2>
      <p class="sub">${mkPrice(a.priceL)} · ${esc(a.year)} · ${esc(MK_BODY[a.body] || a.body)} · ${num(a.gvwT)} t GVW · ${num(a.km)} km · ${a.permit === "national" ? "National permit" : "State permit"} · ${esc(a.city)}, ${esc(a.stateName)}</p>
      <div>${mkStatus(a)} ${a.featured ? pill("Featured", "info") : ""} ${a.photoMatch && a.photoMatch !== "exact" && a.photoMatch !== "own" ? pill(a.photoMatch === "series" ? "Photo: same series" : "Photo: similar model", "warn") : ""}</div>
      <div class="mk-phs section">${photos || `<div class="empty">No photos</div>`}</div>
      <p>${esc(a.description)}</p>
      <p class="fine">Seller: ${esc(a.sellerName)} (${a.sellerKind === "dealer" ? "dealer" : "fleet owner"}) · ${num(a.leads)} leads · ${num(a.reports)} reports${a.reviewNote ? " · Note: " + esc(a.reviewNote) : ""}</p>
      ${edit ? `<label>Note to the seller (needed to ask for a fix or take down)<input id="ad-note" maxlength="300"></label>
        <div class="actions" style="justify-content:flex-start">
          ${a.review !== "approved" || a.review === "down" ? `<button class="btn primary" data-ad="approve">Approve</button>` : ""}
          <button class="btn" data-ad="fix">Ask to fix</button>
          ${a.review === "down" ? `<button class="btn" data-ad="restore">Restore</button>` : `<button class="btn danger" data-ad="down">Take down</button>`}
          <button class="btn" data-ad="${a.featured ? "unfeature" : "feature"}">${a.featured ? "Remove from featured" : "Feature on home"}</button>
        </div>
        <details class="section"><summary>Edit price or photos</summary>
          <div class="row"><label>Price (lakh)<input id="ad-price" type="number" step="0.05" value="${esc(a.priceL)}"></label>
          <label>Photo match<select id="ad-match">${[["exact", "Exact model"], ["series", "Same series"], ["similar", "Similar model"], ["own", "Seller's own photo"]]
            .map(([v, l]) => `<option value="${v}" ${v === a.photoMatch ? "selected" : ""}>${l}</option>`).join("")}</select></label></div>
          <label>Photos — one per line: https address | credit<textarea id="ad-photos" rows="4">${esc((a.photos || []).map((p) => p.url + " | " + (p.credit || "")).join("\n"))}</textarea></label>
          <div class="actions"><button class="btn" id="ad-save">Save changes</button></div>
        </details>` : ""}
      <div class="actions"><button class="btn" data-close>Close</button></div>`);
    if (!edit) return;
    m.querySelectorAll("[data-ad]").forEach((b) => (b.onclick = async (e) => {
      const ok = await act(e.target, () => api("PUT", "/market/ads/" + encodeURIComponent(a.id), {action: b.dataset.ad, note: $("#ad-note", m).value}), "Saved.");
      if (ok) { closeModal(); route(); }
    }));
    $("#ad-save", m).onclick = async (e) => {
      const photos = $("#ad-photos", m).value.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
        const [url, ...rest] = l.split("|");
        const old = (a.photos || []).find((p) => p.url === url.trim());
        return {url: url.trim(), credit: rest.join("|").trim(), source: old ? old.source : ""};
      });
      const ok = await act(e.target, () => api("PUT", "/market/ads/" + encodeURIComponent(a.id), {action: "edit",
        priceL: Number($("#ad-price", m).value), photoMatch: $("#ad-match", m).value, photos}), "Saved.");
      if (ok) { closeModal(); route(); }
    };
  }

  async function openDemoChat(c, edit) {
    const draw = async () => {
      const msgs = await api("GET", "/market/chats/" + encodeURIComponent(c.id) + "/msgs");
      const m = modal(`<h2>${esc(c.adTitle)}</h2><p class="sub">${esc(c.buyerName)} ↔ ${esc(c.sellerName)} (you answer as the seller)</p>
        <div class="mk-chat">${msgs.map((x) => `<div class="mk-msg ${x.from}">${x.kind === "offer" ? `<b>Offer: ${mkPrice(x.amountL)}</b><br>` : ""}${esc(x.text)}<div class="fine">${fmtDate(x.at)}</div></div>`).join("") || `<div class="empty">No messages yet.</div>`}</div>
        ${edit ? `<label>Reply<input id="dc-text" maxlength="500"></label>
          <div class="actions">${c.offerStatus === "sent" ? `<button class="btn" data-dc="decline">Decline offer</button><button class="btn" data-dc="accept">Accept offer</button>` : ""}<button class="btn primary" data-dc="text">Send</button></div>` : ""}
        <div class="actions"><button class="btn" data-close>Close</button></div>`);
      const list = $(".mk-chat", m);
      list.scrollTop = list.scrollHeight;
      m.querySelectorAll("[data-dc]").forEach((b) => (b.onclick = async (e) => {
        const ok = await act(e.target, () => api("POST", "/market/chats/" + encodeURIComponent(c.id) + "/msgs", {kind: b.dataset.dc, text: $("#dc-text", m).value}), "Sent.");
        if (ok) { if (b.dataset.dc !== "text") c.offerStatus = b.dataset.dc === "accept" ? "accepted" : "declined"; draw(); }
      }));
    };
    await draw();
  }

  // ── App languages (Bhashini) ──────────────────────────────────
  async function renderLanguages() {
    const d = await api("GET", "/i18n");
    const edit = can("i18n.edit");
    const cur = location.hash.split("/")[1] || "hi";
    setPage(`${d.connected ? "" : `<div class="note warn">Bhashini isn't connected yet, so nothing can be translated automatically. Follow “Connect Bhashini” in README_START_HERE.md. You can still type translations by hand below.</div>`}
      <p class="sub">The app's on-screen text (${num(d.total)} lines, collected from the app code) is translated once per language with Bhashini, checked here, and downloaded by the app when it changes. Names, numbers and anything users type stay as they are.</p>
      <div class="grid">${d.langs.map((l) => `<div class="card kpi ${l.count >= d.total ? "" : "warn"}"><div class="n">${num(l.count)} / ${num(d.total)}</div><div class="l">${esc(l.name)}</div><div class="s">v${l.version}${l.updatedBy ? " · " + esc(l.updatedBy) : ""}</div></div>`).join("")}</div>
      <div class="tabs section">${d.langs.map((l) => `<button data-lg="${l.code}" class="${l.code === cur ? "on" : ""}">${esc(l.name)}</button>`).join("")}</div>
      <div class="toolbar"><input id="lg-q" placeholder="Search English or translation"><label class="fine"><input type="checkbox" id="lg-miss"> Only untranslated</label>
        ${edit ? `<button class="btn primary" id="lg-run" ${d.connected ? "" : "disabled"}>Translate missing with Bhashini</button>` : ""}<span id="lg-prog" class="fine"></span></div>
      <div id="lg-list"><div class="empty">Loading…</div></div>`);
    document.querySelectorAll("[data-lg]").forEach((b) => (b.onclick = () => { location.hash = "languages/" + b.dataset.lg; }));
    const draw = async () => {
      const qs = new URLSearchParams({q: $("#lg-q").value.trim(), missing: $("#lg-miss").checked ? "1" : ""});
      const rows = await api("GET", `/i18n/${cur}/entries?` + qs);
      $("#lg-list").innerHTML = table([{label: "English (in the app)", html: (x) => esc(x.en).replace(/\n/g, "<br>")},
        {label: "Translation", html: (x) => x.tr ? esc(x.tr).replace(/\n/g, "<br>") : `<span class="fine">— shows English —</span>`}], rows,
        edit ? (x) => {
          const m = modal(`<h2>Edit translation</h2><p class="sub">${esc(x.en)}</p>
            <label>Translation (leave empty to show English)<textarea id="lg-tr" rows="3">${esc(x.tr)}</textarea></label>
            <div class="actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="lg-save">Save</button></div>`);
          $("#lg-save", m).onclick = async (e) => {
            const ok = await act(e.target, () => api("PUT", `/i18n/${cur}/entry`, {en: x.en, tr: $("#lg-tr", m).value.trim()}), "Saved. Phones get it on next open.");
            if (ok) { closeModal(); draw(); }
          };
        } : null) + (rows.length >= 200 ? `<p class="fine">First 200 shown — search to narrow.</p>` : "");
    };
    $("#lg-q").oninput = () => { clearTimeout(renderLanguages.t); renderLanguages.t = setTimeout(draw, 300); };
    $("#lg-miss").onchange = draw;
    if (edit && d.connected) {
      $("#lg-run").onclick = async (e) => {
        e.target.disabled = true;
        try {
          for (;;) {
            const out = await api("POST", `/i18n/${cur}/translate`, {limit: 100});
            $("#lg-prog").textContent = `${num(out.total - out.left)} of ${num(out.total)} translated…`;
            if (!out.left || !out.done) break;
          }
          toast("Done. Review the lines below; phones get the new text on next open.");
        } catch (err) {
          toast(err.message || "Bhashini failed.", true);
        }
        e.target.disabled = false;
        draw();
      };
    }
    draw();
  }

  // ── App insights ──────────────────────────────────────────────
  async function renderInsights() {
    const days = Number(sessionStorage.getItem("in-days") || 30);
    const d = await api("GET", "/insights?days=" + days);
    const max = Math.max(1, ...d.activeByDay.map((x) => x.companies));
    setPage(`<div class="toolbar"><select id="in-days">${[7, 30, 90].map((n) => `<option value="${n}" ${n === days ? "selected" : ""}>Last ${n} days</option>`).join("")}</select>
        <span class="fine">Needs the latest app update: older apps don't report versions, usage or errors.</span></div>
      <div class="grid">
        <div class="card kpi"><div class="n">${num(d.activeByDay.length ? d.activeByDay[d.activeByDay.length - 1].companies : 0)}</div><div class="l">Companies active today</div></div>
        <div class="card kpi warn"><div class="n">${num(d.inactive30)}</div><div class="l">Not seen for 30+ days</div></div>
        <div class="card kpi ${d.errorTotal ? "bad" : ""}"><div class="n">${num(d.errorTotal)}</div><div class="l">App errors reported</div></div>
        <div class="card kpi"><div class="n">${num(d.versions.length)}</div><div class="l">App versions in use</div></div></div>
      <div class="section grid two">
        <div class="card"><h2>Active companies per day</h2><div class="bars" style="margin-bottom:22px">${d.activeByDay.map((x) => `<div style="height:${Math.max(3, x.companies / max * 100)}%" title="${esc(x.day)}: ${x.companies}"><span>${days <= 30 ? esc(x.day.slice(8)) : ""}</span></div>`).join("")}</div></div>
        <div class="card"><h2>App versions in use</h2>${d.versions.map((v) => `<div class="mix"><div class="h"><span class="mono">${esc(v.version)}</span><span class="mono">${num(v.count)}</span></div><div class="meter"><i style="width:${v.count / Math.max(1, d.companies.length) * 100}%"></i></div></div>`).join("") || `<p class="empty">No data yet.</p>`}</div></div>
      <div class="section"><h2>Feature use</h2>${table([{label: "Feature", key: "name"}, {label: "Companies using it", html: (r) => num(r.companies)}, {label: "Times opened", html: (r) => num(r.opens)}], d.features)}
        ${d.unused.length ? `<p class="fine">Not used in this period: ${esc(d.unused.join(", "))}</p>` : ""}</div>
      <div class="section"><h2>Errors reported by the app</h2>${table([{label: "Day", key: "day"}, {label: "Times", key: "count"},
        {label: "Error", html: (r) => `<b>${esc(r.message.slice(0, 140))}</b><div class="fine mono">${esc(r.where)}</div>`}, {label: "Version", key: "version"}], d.errors, (r) =>
        modal(`<h2>App error</h2><p class="sub">${esc(r.day)} · ${esc(r.count)} times · ${esc(r.version)} ${esc(r.platform)}</p><div class="copybox">${esc(r.message)}\n\n${esc(r.stack)}</div><div class="actions"><button class="btn" data-close>Close</button></div>`))}</div>
      <div class="section"><h2>Companies by last activity</h2>${table([{label: "Company", key: "companyName"}, {label: "App version", html: (r) => `<span class="mono">${esc(r.version)}</span>`},
        {label: "Phone", html: (r) => esc([r.platform, r.os].filter(Boolean).join(" ") || "—")}, {label: "Last seen", html: (r) => r.lastSeenDay ? esc(r.lastSeenDay) : "—"},
        {label: "", html: (r) => r.inactive ? pill("inactive", "warn") : ""}], d.companies.slice(0, 300), (r) => openCompany(r.uid))}</div>`);
    $("#in-days").onchange = () => { sessionStorage.setItem("in-days", $("#in-days").value); route(); };
  }

  // ── System health ─────────────────────────────────────────────
  async function renderHealth() {
    setPage(`<div class="note">Reads one record from every part of the database the app uses (about 20 reads). Use it after a deploy or a rules change.</div>
      <div class="actions" style="justify-content:flex-start"><button class="btn primary" id="hc-go">Run check</button></div><div id="hc"></div>`);
    $("#hc-go").onclick = async (e) => {
      const d = await act(e.target, () => api("GET", "/health"));
      if (!d) return;
      $("#hc").innerHTML = `<p>${d.ok ? pill("All readable", "ok") : pill("Some areas failed", "bad")} ${pill(d.surepassKey ? "Surepass key present" : "No Surepass key", d.surepassKey ? "ok" : "")} <span class="fine">${fmtDate(d.checkedAt)}</span></p>` +
        table([{label: "Area", key: "label"}, {label: "Collection", html: (r) => `<span class="mono">${esc(r.name)}</span>`},
          {label: "Result", html: (r) => r.ok ? pill("OK", "ok") : pill(r.error || "failed", "bad")},
          {label: "Time", html: (r) => r.ms !== undefined ? r.ms + " ms" : "—"}], d.areas);
    };
  }

  // ── sign-in ───────────────────────────────────────────────────
  // 1) email + password (Firebase)  2) 6-digit code emailed by the server
  // 3) the sign-in lasts 6 hours; then the console signs out by itself.
  let signOutTimer = null;
  function showLogin(msg = "") {
    $("#shell").classList.add("hidden");
    $("#login").classList.remove("hidden");
    $("#login-form").classList.remove("hidden");
    $("#code-form").classList.add("hidden");
    $("#login-err").textContent = msg;
  }

  async function sendCode() {
    $("#code-err").textContent = "";
    try {
      const r = await api("POST", "/signin/send-code");
      $("#code-msg").textContent = `We emailed a 6-digit code to ${r.sentTo}. It works for 10 minutes.`;
    } catch (e) {
      $("#code-err").textContent = e.message;
    }
  }

  function showCodeStep() {
    $("#shell").classList.add("hidden");
    $("#login").classList.remove("hidden");
    $("#login-form").classList.add("hidden");
    $("#code-form").classList.remove("hidden");
    $("#code-input").value = "";
    $("#code-input").focus();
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

  $("#code-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.submitter;
    btn.disabled = true;
    $("#code-err").textContent = "";
    try {
      await api("POST", "/signin/verify-code", {code: $("#code-input").value.trim()});
      await enterConsole();
    } catch (err) {
      $("#code-err").textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });
  $("#code-resend").onclick = sendCode;
  $("#code-cancel").onclick = () => firebase.auth().signOut();

  $("#forgot").onclick = async () => {
    const email = $("#login-email").value.trim();
    if (!email) return ($("#login-err").textContent = "Type your email first.");
    try { await firebase.auth().sendPasswordResetEmail(email); } catch (_) { /* same message either way */ }
    $("#login-err").textContent = "If this email has access, a reset link is on its way.";
  };

  $("#logout").onclick = () => firebase.auth().signOut();

  async function enterConsole() {
    ME = await api("GET", "/me");
    $("#login").classList.add("hidden");
    $("#shell").classList.remove("hidden");
    $("#me-name").textContent = ME.name || ME.email;
    $("#me-role").textContent = ME.roleLabel;
    $("#mfa-warn").classList.toggle("hidden", ME.signinCodeOn);
    clearTimeout(signOutTimer);
    const left = new Date(ME.sessionEndsAt).getTime() - Date.now();
    signOutTimer = setTimeout(async () => {
      await firebase.auth().signOut();
      showLogin("For safety you're signed out every 6 hours. Please sign in again.");
    }, Math.max(1000, Math.min(left, 2147483000)));
    buildNav();
    route();
  }

  firebase.auth().onAuthStateChanged(async (user) => {
    clearTimeout(signOutTimer);
    if (!user) { ME = null; return showLogin($("#login-err").textContent); }
    let st;
    try {
      st = await api("GET", "/signin/status");
    } catch (e) {
      await firebase.auth().signOut();
      return showLogin(e.message);
    }
    if (st.codeRequired && !st.verified) {
      showCodeStep();
      return sendCode();
    }
    try {
      await enterConsole();
    } catch (e) {
      if ($("#code-form").classList.contains("hidden")) {
        await firebase.auth().signOut();
        showLogin(e.message);
      }
    }
  });
})();
