/* Panel de administrador de SpiderFinance. Se sirve desde el mismo servidor en /admin/. */
"use strict";
(function () {
  const KEY = "spiderfinance.admin";
  const $ = s => document.querySelector(s);
  const app = $("#app");
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = n => Number(n || 0).toLocaleString("es-CO");
  const money = (v, sym = "$") => (v < 0 ? "-" : "") + sym + (/[A-Za-z]$/.test(sym) ? " " : "") + Math.abs(Math.round(v)).toLocaleString("es-CO");
  const fecha = d => d ? new Date(d).toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "medium", timeStyle: "short" }) : "—";
  const hora = d => new Date(d).toLocaleTimeString("es-CO", { timeZone: "America/Bogota", hour: "2-digit", minute: "2-digit", hour12: false });
  const hace = d => {
    if (!d) return "nunca";
    const s = (Date.now() - new Date(d)) / 1000;
    if (s < 60) return "ahora"; if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
    if (s < 86400) return `hace ${Math.floor(s / 3600)} h`; return `hace ${Math.floor(s / 86400)} d`;
  };

  /* ---------- sesión ---------- */
  const store = {
    get() { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } },
    set(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) {} },
    clear() { try { localStorage.removeItem(KEY); } catch (e) {} },
  };
  let auth = store.get();

  async function raw(path, { method = "GET", body, token } = {}) {
    let res;
    try {
      res = await fetch(path, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) { throw Object.assign(new Error("No hay conexión con el servidor."), { status: 0 }); }
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || "Algo salió mal."), { status: res.status });
    return data;
  }
  async function renew() {
    const r = await raw("/api/auth/refresh", { method: "POST", body: { refresh: auth && auth.refresh } });
    auth = r; store.set(r); return r;
  }
  async function api(path, opts = {}) {
    if (!auth) throw Object.assign(new Error("Inicia sesión."), { status: 401 });
    try { return await raw(path, { ...opts, token: auth.access }); }
    catch (e) {
      if (e.status !== 401) throw e;
      try { await renew(); } catch (e2) { logout(); throw e2; }
      return raw(path, { ...opts, token: auth.access });
    }
  }
  function logout() {
    if (auth) raw("/api/auth/logout", { method: "POST", body: { refresh: auth.refresh } }).catch(() => {});
    auth = null; store.clear(); closeLive(); renderLogin();
  }

  let toastT;
  function toast(t) { const el = $("#toast"); el.textContent = t; el.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("show"), 3000); }

  /* ---------- login ---------- */
  function renderLogin(msg = "") {
    app.innerHTML = `<div class="login"><form id="login" class="card" novalidate>
      <div class="mark"><i>S</i><div><b>SpiderFinance</b><small>Panel de administrador</small></div></div>
      <label for="l-email" class="note">Correo</label><input class="field" id="l-email" type="email" autocomplete="username" required>
      <label for="l-pass" class="note">Contraseña</label><input class="field" id="l-pass" type="password" autocomplete="current-password" required>
      <div class="err" id="l-err" role="alert">${esc(msg)}</div>
      <button class="btn" type="submit">Entrar</button>
      <p class="note">Solo los correos de ADMIN_EMAILS pueden entrar. Si tu cuenta es solo de Google, crea una contraseña registrándote con el mismo correo en la app.</p>
    </form></div>`;
    $("#login").addEventListener("submit", async e => {
      e.preventDefault();
      const btn = e.target.querySelector("button"); btn.disabled = true;
      try {
        const r = await raw("/api/auth/login", { method: "POST", body: { email: $("#l-email").value, password: $("#l-pass").value } });
        if (!r.usuario.admin) { raw("/api/auth/logout", { method: "POST", body: { refresh: r.refresh } }).catch(() => {}); throw new Error("Esta cuenta no es de administrador."); }
        auth = r; store.set(r); start();
      } catch (err) { $("#l-err").textContent = err.message; btn.disabled = false; }
    });
  }

  /* ---------- estructura ---------- */
  const VIEWS = [["resumen", "Resumen"], ["usuarios", "Usuarios"], ["avisos", "Avisos"], ["correo", "Correo"]];
  let view = "resumen", stats = null, live = [], es = null, statsTimer = null;

  function shell() {
    app.innerHTML = `<div class="shell">
      <nav class="side" aria-label="Secciones">
        <div class="mark"><i>S</i><div><b>SpiderFinance</b><small>Administrador</small></div></div>
        ${VIEWS.map(([k, t]) => `<button class="nav" data-view="${k}">${t}</button>`).join("")}
        <div class="grow"></div>
        <div class="who">${esc(auth.usuario.email)}</div>
        <button class="nav" id="logout">Cerrar sesión</button>
      </nav>
      <main id="main"></main></div>`;
    app.querySelectorAll("[data-view]").forEach(b => b.addEventListener("click", () => go(b.dataset.view)));
    $("#logout").addEventListener("click", logout);
  }
  function go(v, arg) {
    view = v;
    const navKey = v === "usuario" ? "usuarios" : v;
    app.querySelectorAll("[data-view]").forEach(b => { if (b.dataset.view === navKey) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
    ({ resumen: viewResumen, usuarios: viewUsuarios, avisos: viewAvisos, correo: viewCorreo, usuario: viewUsuario })[v](arg);
  }

  /* ---------- gráficas ---------- */
  function lineBars(dias, barras, linea) {
    const W = 640, H = 200, pl = 28, pr = 8, pt = 10, pb = 24, n = dias.length;
    const top = Math.max(1, ...barras, ...linea), step = (W - pl - pr) / n, base = H - pb, ph = base - pt;
    const y = v => base - ph * v / top;
    let g = "";
    const ticks = [0, Math.ceil(top / 2), top];
    ticks.forEach(t => { g += `<line x1="${pl}" x2="${W - pr}" y1="${y(t)}" y2="${y(t)}" stroke="#18232F"/><text x="${pl - 6}" y="${y(t) + 3}" text-anchor="end">${t}</text>`; });
    barras.forEach((v, i) => { if (v) g += `<rect x="${pl + step * i + step * .2}" y="${y(v)}" width="${step * .6}" height="${base - y(v)}" rx="2" fill="#FF3347"><title>${dias[i]}: ${v} registros</title></rect>`; });
    const pts = linea.map((v, i) => `${pl + step * (i + .5)},${y(v)}`).join(" ");
    g += `<polyline points="${pts}" fill="none" stroke="#45E39A" stroke-width="2" stroke-linejoin="round"/>`;
    const last = linea.length - 1;
    g += `<circle cx="${pl + step * (last + .5)}" cy="${y(linea[last])}" r="4" fill="#45E39A"/>`;
    [0, Math.floor(n / 2), n - 1].forEach(i => { g += `<text x="${pl + step * (i + .5)}" y="${H - 6}" text-anchor="middle">${dias[i].slice(5).split("-").reverse().join("/")}</text>`; });
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Registros y usuarios activos por día">${g}</svg>`;
  }
  function heatmap(m) {
    const max = Math.max(1, ...m.flat()), dias = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
    let h = `<span></span>${Array.from({ length: 24 }, (_, i) => `<span>${i % 3 === 0 ? i : ""}</span>`).join("")}`;
    m.forEach((row, d) => {
      h += `<span>${dias[d]}</span>` + row.map((v, hr) => {
        const a = v ? .15 + .85 * v / max : 0;
        return `<i class="c" style="${v ? `background:rgba(255,51,71,${a.toFixed(2)})` : ""}" title="${dias[d]} ${hr}:00 · ${v} acciones"></i>`;
      }).join("");
    });
    return `<div class="scroll-x"><div class="heat-wrap"><div class="heat">${h}</div></div></div>`;
  }
  const NOMBRES = { inicio: "Inicio", ingresos: "Ingresos", obligaciones: "Obligaciones", historial: "Historial", mas: "Más", rachas: "Rachas", proyeccion: "Proyección", objetivos: "Objetivos", juego: "Mini juego", ajustes: "Configuración" };
  const bars = rows => {
    if (!rows.length) return `<div class="empty">Aún no hay datos.</div>`;
    const max = rows[0][1];
    return `<div class="bars">${rows.slice(0, 10).map(([k, v]) => `<div class="r"><span>${esc(NOMBRES[k] || k)}</span><div class="t"><i style="width:${(v / max * 100).toFixed(1)}%"></i></div><b>${num(v)}</b></div>`).join("")}</div>`;
  };
  const EVT = {
    registro: e => `se registró${e.detalle && e.detalle !== "correo" ? " con " + e.detalle : ""}`,
    login: e => `inició sesión${e.detalle && e.detalle !== "correo" ? " con " + e.detalle : ""}`,
    abrir: () => "abrió la app", guardar: () => "guardó cambios",
    pantalla: e => `entró a ${NOMBRES[e.detalle] || e.detalle}`,
    cuenta_eliminada: () => "Una cuenta fue eliminada por su dueño",
    admin: e => `acción de administrador: ${e.detalle}`,
  };
  const describe = e => (EVT[e.tipo] || (() => e.tipo))(e);
  const feedItem = (e, isNew) => `<li class="${isNew ? "new" : ""}"><time>${hora(e.creado_en)}</time><span>${e.usuario_id ? `<b>${esc(e.nombre || e.email || "Usuario " + e.usuario_id)}</b> ` : ""}${esc(describe(e))}</span></li>`;

  /* ---------- resumen ---------- */
  async function loadStats() { stats = await api("/api/admin/estadisticas"); }
  function paintResumen() {
    if (view !== "resumen" || !stats) return;
    const t = stats.totales;
    $("#main").innerHTML = `<div class="head"><div><h1>Resumen</h1><p class="sub">Últimos 30 días · hora de Colombia</p></div><span class="note">Se actualiza solo</span></div>
      <div class="grid kpis">
        <div class="kpi live"><small>Activos ahora</small><b>${num(t.activosAhora)}</b></div>
        <div class="kpi"><small>Activos hoy</small><b>${num(t.activosHoy)}</b></div>
        <div class="kpi"><small>Usuarios</small><b>${num(t.usuarios)}</b></div>
        <div class="kpi"><small>Nuevos (7 días)</small><b>${num(t.nuevos7dias)}</b></div>
        <div class="kpi"><small>Guardados (30 días)</small><b>${num(t.guardados30dias)}</b></div>
        <div class="kpi"><small>Bloqueados</small><b>${num(t.bloqueados)}</b></div>
      </div>
      <div class="grid two">
        <div class="card"><h2>Crecimiento <span class="legend"><span><i style="background:#FF3347"></i>Registros</span><span><i style="background:#45E39A"></i>Activos</span></span></h2>${lineBars(stats.dias, stats.registrosPorDia, stats.activosPorDia)}</div>
        <div class="card"><h2>En vivo</h2><ul class="feed" id="feed">${live.length ? live.map(e => feedItem(e)).join("") : ""}</ul>${live.length ? "" : `<div class="empty" id="feed-empty">Esperando actividad…</div>`}</div>
      </div>
      <div class="grid two" style="margin-top:14px">
        <div class="card"><h2>¿Cuándo usan la app? <span class="note" style="text-transform:none;letter-spacing:0">más oscuro = más uso</span></h2>${heatmap(stats.mapaHoras)}</div>
        <div class="card"><h2>Secciones más usadas</h2>${bars(stats.pantallas)}</div>
      </div>
      <div class="grid three" style="margin-top:14px">
        <div class="card"><h2>Inicios de sesión</h2>${bars(Object.entries(stats.metodosLogin).filter(r => r[1]).sort((a, b) => b[1] - a[1]))}</div>
        <div class="card"><h2>Cuentas con Google</h2><b style="font-size:26px">${num(t.conGoogle)}</b> <span class="note">de ${num(t.usuarios)}</span></div>
        <div class="card"><h2>Cuentas con Apple</h2><b style="font-size:26px">${num(t.conApple)}</b> <span class="note">de ${num(t.usuarios)}</span></div>
      </div>`;
  }
  async function viewResumen() {
    if (!stats) $("#main").innerHTML = `<div class="empty">Cargando…</div>`;
    try { await loadStats(); paintResumen(); } catch (e) { $("#main").innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  }

  /* ---------- en vivo (Server-Sent Events) ---------- */
  function closeLive() { if (es) { es.close(); es = null; } clearInterval(statsTimer); }
  async function openLive() {
    closeLive();
    let ticket;
    try { ticket = (await api("/api/admin/ticket-en-vivo", { method: "POST" })).ticket; } catch (e) { return; }
    es = new EventSource("/api/admin/en-vivo?ticket=" + encodeURIComponent(ticket));
    es.onmessage = m => {
      const e = JSON.parse(m.data);
      live.unshift(e); live = live.slice(0, 60);
      const feed = $("#feed");
      if (feed) { $("#feed-empty") && $("#feed-empty").remove(); feed.insertAdjacentHTML("afterbegin", feedItem(e, true)); while (feed.children.length > 60) feed.lastChild.remove(); }
      clearTimeout(openLive.t); openLive.t = setTimeout(() => { if (view === "resumen") loadStats().then(paintResumen).catch(() => {}); }, 4000);
    };
    es.onerror = async () => { closeLive(); try { await renew(); } catch (e) { return; } setTimeout(openLive, 3000); };
    // El token del enlace dura 15 min: renovamos la conexión cada 12 min.
    statsTimer = setInterval(async () => { try { await renew(); openLive(); } catch (e) {} }, 12 * 60e3);
  }

  /* ---------- usuarios ---------- */
  let uq = "", upage = 1;
  async function viewUsuarios() {
    $("#main").innerHTML = `<div class="head"><div><h1>Usuarios</h1><p class="sub" id="u-count">Cargando…</p></div></div>
      <div class="toolbar"><input class="field" id="u-q" type="search" placeholder="Buscar por nombre o correo" value="${esc(uq)}" aria-label="Buscar usuarios"></div>
      <div class="table-wrap"><table><thead><tr><th>Nombre</th><th>Correo</th><th>Acceso</th><th>Registro</th><th>Último uso</th><th>Estado</th></tr></thead><tbody id="u-rows"></tbody></table></div>
      <div class="pager"><span id="u-page"></span><span><button class="btn sec" id="u-prev">Anterior</button> <button class="btn sec" id="u-next">Siguiente</button></span></div>`;
    let t;
    $("#u-q").addEventListener("input", e => { clearTimeout(t); t = setTimeout(() => { uq = e.target.value.trim(); upage = 1; loadUsers(); }, 250); });
    $("#u-prev").addEventListener("click", () => { if (upage > 1) { upage--; loadUsers(); } });
    $("#u-next").addEventListener("click", () => { upage++; loadUsers(); });
    loadUsers();
  }
  async function loadUsers() {
    try {
      const r = await api(`/api/admin/usuarios?q=${encodeURIComponent(uq)}&pagina=${upage}`);
      const pages = Math.max(1, Math.ceil(r.total / r.porPagina));
      if (upage > pages) { upage = pages; return loadUsers(); }
      $("#u-count").textContent = `${num(r.total)} ${r.total === 1 ? "cuenta" : "cuentas"}${uq ? ` que coinciden con “${uq}”` : ""}`;
      $("#u-page").textContent = `Página ${r.pagina} de ${pages}`;
      $("#u-prev").disabled = r.pagina <= 1; $("#u-next").disabled = r.pagina >= pages;
      $("#u-rows").innerHTML = r.usuarios.length ? r.usuarios.map(u => `<tr data-id="${u.id}" tabindex="0">
        <td><b>${esc(u.nombre || "Sin nombre")}</b></td><td>${esc(u.email)}</td>
        <td>${[u.con_password && "Correo", u.google && "Google", u.apple && "Apple"].filter(Boolean).map(x => `<span class="pill blue">${x}</span>`).join(" ")}</td>
        <td class="num">${fecha(u.creado_en)}</td><td class="num">${hace(u.ultimo_acceso)}</td>
        <td>${u.bloqueado ? `<span class="pill red">Bloqueado</span>` : `<span class="pill green">Activo</span>`}</td></tr>`).join("")
        : `<tr><td colspan="6" class="empty">No hay usuarios${uq ? " con esa búsqueda" : " todavía"}.</td></tr>`;
      $("#u-rows").querySelectorAll("tr[data-id]").forEach(tr => {
        const open = () => go("usuario", Number(tr.dataset.id));
        tr.addEventListener("click", open); tr.addEventListener("keydown", e => { if (e.key === "Enter") open(); });
      });
    } catch (e) { $("#u-count").textContent = e.message; }
  }

  async function viewUsuario(id) {
    $("#main").innerHTML = `<div class="empty">Cargando…</div>`;
    let r;
    try { r = await api(`/api/admin/usuarios/${id}`); } catch (e) { $("#main").innerHTML = `<button class="back" id="bk">← Usuarios</button><div class="err">${esc(e.message)}</div>`; $("#bk").onclick = () => go("usuarios"); return; }
    const u = r.usuario, f = r.finanzas && r.finanzas.resumen, sym = f ? f.moneda : "$";
    $("#main").innerHTML = `<button class="back" id="bk">← Usuarios</button>
      <div class="head"><div><h1>${esc(u.nombre || "Sin nombre")}</h1><p class="sub">${esc(u.email)} · ${u.bloqueado ? `<span class="pill red">Bloqueado</span>` : `<span class="pill green">Activo</span>`}</p></div></div>
      <div class="detail">
        <div class="card"><h2>Cuenta</h2><dl class="dl">
          <dt>Id</dt><dd>${u.id}</dd><dt>Registro</dt><dd>${fecha(u.creado_en)}</dd><dt>Último uso</dt><dd>${fecha(u.ultimo_acceso)} (${hace(u.ultimo_acceso)})</dd>
          <dt>Inicia con</dt><dd>${[u.conPassword && "Correo y contraseña", u.google && "Google", u.apple && "Apple"].filter(Boolean).join(", ")}</dd>
          <dt>Sesiones abiertas</dt><dd>${r.sesionesAbiertas}</dd></dl>
          <div class="acts">
            <button class="btn sec" id="a-block">${u.bloqueado ? "Desbloquear" : "Bloquear"}</button>
            <button class="btn sec" id="a-sess" ${r.sesionesAbiertas ? "" : "disabled"}>Cerrar sesiones</button>
            <button class="btn sec" id="a-mail">Enviar correo</button>
            <button class="btn danger" id="a-del">Eliminar cuenta</button>
          </div><div id="a-confirm"></div></div>
        <div class="card"><h2>Finanzas ${f ? `<span class="note" style="text-transform:none;letter-spacing:0">mes ${f.mes}</span>` : ""}</h2>
          ${f ? `<dl class="dl"><dt>Ingresos</dt><dd class="money" style="color:var(--green)">${money(f.ingresos, sym)}</dd>
            <dt>Obligaciones</dt><dd class="money" style="color:var(--red)">${money(f.obligaciones, sym)}</dd>
            <dt>Resultado</dt><dd class="money">${money(f.resultado, sym)}</dd><dt>Registros</dt><dd>${f.registros}</dd>
            <dt>Objetivos</dt><dd>${f.objetivos.length ? f.objetivos.map(o => `${esc(o.nombre)}: ${money(o.ahorrado, sym)} de ${money(o.meta, sym)}`).join("<br>") : "Ninguno"}</dd></dl>
            <details class="raw"><summary>Ver datos completos</summary><pre>${esc(JSON.stringify(r.finanzas.datos, null, 2))}</pre></details>`
            : `<div class="empty">Este usuario aún no ha guardado datos.</div>`}
          <p class="note">Consultar estos datos queda registrado. Úsalos solo para soporte.</p></div>
        <div class="card" style="grid-column:1/-1"><h2>Actividad reciente</h2>
          ${r.eventos.length ? `<ul class="feed">${r.eventos.map(e => `<li><time>${hora(e.creado_en)}</time><span>${esc(describe(e))} <span class="note">· ${fecha(e.creado_en)}</span></span></li>`).join("")}</ul>` : `<div class="empty">Sin actividad.</div>`}</div>
      </div>`;
    $("#bk").onclick = () => go("usuarios");
    const box = $("#a-confirm");
    $("#a-block").onclick = async () => {
      try { await api(`/api/admin/usuarios/${id}/bloqueo`, { method: "POST", body: { bloqueado: !u.bloqueado } }); toast(u.bloqueado ? "Usuario desbloqueado." : "Usuario bloqueado y sesiones cerradas."); viewUsuario(id); }
      catch (e) { box.innerHTML = `<div class="err">${esc(e.message)}</div>`; }
    };
    $("#a-sess").onclick = async () => { await api(`/api/admin/usuarios/${id}/cerrar-sesiones`, { method: "POST" }); toast("Sesiones cerradas."); viewUsuario(id); };
    $("#a-mail").onclick = () => go("correo", { id, email: u.email, nombre: u.nombre });
    $("#a-del").onclick = () => {
      box.innerHTML = `<div class="confirm"><p><b>Eliminar la cuenta de ${esc(u.email)}</b></p><p>Se borran la cuenta, sus datos y su actividad. No se puede deshacer. Escribe el correo del usuario para confirmar.</p>
        <input class="field" id="d-word" autocomplete="off" style="width:100%" aria-label="Correo del usuario"><div class="err" id="d-err"></div>
        <div class="acts"><button class="btn sec" id="d-no">Cancelar</button><button class="btn danger" id="d-yes">Eliminar definitivamente</button></div></div>`;
      $("#d-no").onclick = () => { box.innerHTML = ""; };
      $("#d-yes").onclick = async () => {
        try { await api(`/api/admin/usuarios/${id}`, { method: "DELETE", body: { confirmacion: $("#d-word").value.trim().toLowerCase() } }); toast("Cuenta eliminada."); go("usuarios"); }
        catch (e) { $("#d-err").textContent = e.message; }
      };
    };
  }

  /* ---------- avisos ---------- */
  async function viewAvisos() {
    $("#main").innerHTML = `<div class="head"><div><h1>Avisos</h1><p class="sub">Aparecen en la pantalla de Inicio de la app hasta que el usuario los cierre.</p></div></div>
      <div class="grid two"><div class="card"><h2>Nuevo aviso</h2><form class="form" id="av-form">
        <label for="av-t">Título</label><input class="field" id="av-t" maxlength="80">
        <label for="av-m">Mensaje</label><textarea class="field" id="av-m" maxlength="600"></textarea>
        <div class="err" id="av-err"></div><div><button class="btn" type="submit">Publicar aviso</button></div></form></div>
      <div class="card"><h2>Publicados</h2><div id="av-list"><div class="empty">Cargando…</div></div></div></div>`;
    $("#av-form").addEventListener("submit", async e => {
      e.preventDefault();
      try { await api("/api/admin/avisos", { method: "POST", body: { titulo: $("#av-t").value, mensaje: $("#av-m").value } }); toast("Aviso publicado."); viewAvisos(); }
      catch (err) { $("#av-err").textContent = err.message; }
    });
    const { avisos } = await api("/api/admin/avisos");
    $("#av-list").innerHTML = avisos.length ? avisos.map(a => `<div class="aviso"><div><b>${esc(a.titulo)}</b> ${a.activo ? `<span class="pill green">Visible</span>` : `<span class="pill">Oculto</span>`}<p>${esc(a.mensaje)}</p><span class="note">${fecha(a.creado_en)}</span></div>
      <div class="acts" style="margin:0;flex-direction:column"><button class="btn sec" data-toggle="${a.id}" data-on="${!a.activo}">${a.activo ? "Ocultar" : "Mostrar"}</button><button class="btn danger" data-del="${a.id}">Borrar</button></div></div>`).join("")
      : `<div class="empty">No has publicado avisos.</div>`;
    $("#av-list").querySelectorAll("[data-toggle]").forEach(b => b.onclick = async () => { await api(`/api/admin/avisos/${b.dataset.toggle}/activo`, { method: "POST", body: { activo: b.dataset.on === "true" } }); viewAvisos(); });
    $("#av-list").querySelectorAll("[data-del]").forEach(b => b.onclick = async () => { await api(`/api/admin/avisos/${b.dataset.del}`, { method: "DELETE" }); toast("Aviso borrado."); viewAvisos(); });
  }

  /* ---------- correo ---------- */
  function viewCorreo(dest) {
    $("#main").innerHTML = `<div class="head"><div><h1>Correo</h1><p class="sub">${dest ? `Para <b>${esc(dest.nombre || dest.email)}</b> (${esc(dest.email)})` : "Para todos los usuarios activos. Cada persona recibe su propio correo."}</p></div></div>
      <div class="card"><form class="form" id="m-form">
        <label for="m-s">Asunto</label><input class="field" id="m-s" maxlength="120">
        <label for="m-b">Mensaje</label><textarea class="field" id="m-b" maxlength="5000"></textarea>
        <p class="note">Se envía con un saludo con el nombre de la persona y la firma “— SpiderFinance”.</p>
        <div class="err" id="m-err"></div>
        <div id="m-confirm"><button class="btn" type="submit">${dest ? "Enviar" : "Enviar a todos"}</button></div></form></div>`;
    $("#m-form").addEventListener("submit", async e => {
      e.preventDefault();
      const body = { para: dest ? [dest.id] : "todos", asunto: $("#m-s").value, mensaje: $("#m-b").value };
      if (!dest && !e.submitter?.dataset.ok) {
        $("#m-confirm").innerHTML = `<div class="confirm"><p>¿Enviar este correo a <b>todos</b> los usuarios activos?</p><div class="acts"><button class="btn sec" type="button" id="m-no">Cancelar</button><button class="btn" type="submit" data-ok="1">Sí, enviar a todos</button></div></div>`;
        $("#m-no").onclick = () => viewCorreo();
        return;
      }
      const btns = e.target.querySelectorAll("button"); btns.forEach(b => b.disabled = true);
      try { const r = await api("/api/admin/correo", { method: "POST", body }); toast(`Enviados: ${r.enviados}${r.fallidos ? ` · fallidos: ${r.fallidos}` : ""}`); viewCorreo(dest); }
      catch (err) { $("#m-err").textContent = err.message; btns.forEach(b => b.disabled = false); }
    });
  }

  /* ---------- arranque ---------- */
  async function start() {
    try { const r = await api("/api/cuenta"); if (!r.usuario.admin) { logout(); return renderLogin("Esta cuenta no es de administrador."); } auth.usuario = r.usuario; store.set(auth); }
    catch (e) { return renderLogin(e.status === 0 ? e.message : ""); }
    shell(); go("resumen"); openLive();
    setInterval(() => { if (view === "resumen") loadStats().then(paintResumen).catch(() => {}); }, 60e3);
  }
  if (auth) start(); else renderLogin();
})();
