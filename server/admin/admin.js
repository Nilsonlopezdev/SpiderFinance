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
  const VIEWS = [["resumen", "Resumen"], ["usuarios", "Usuarios"], ["buzon", "Buzón"], ["avisos", "Avisos"], ["correo", "Correo"], ["plantillas", "Plantillas"], ["top", "Top"], ["preguntas", "Preguntas"], ["paquetes", "Imágenes"], ["servidor", "Servidor"]];
  let view = "resumen", stats = null, live = [], es = null, statsTimer = null;

  function shell() {
    app.innerHTML = `<div class="shell">
      <nav class="side" aria-label="Secciones">
        <div class="mark"><i>S</i><div><b>SpiderFinance</b><small>Administrador</small></div></div>
        ${VIEWS.map(([k, t]) => `<button class="nav" data-view="${k}">${t}${k === "buzon" ? ` <span class="badge" id="b-buzon" hidden></span>` : ""}</button>`).join("")}
        <div class="grow"></div>
        <div class="who">${esc(auth.usuario.email)}</div>
        <button class="nav" id="logout">Cerrar sesión</button>
      </nav>
      <main id="main"></main></div>`;
    app.querySelectorAll("[data-view]").forEach(b => b.addEventListener("click", () => go(b.dataset.view)));
    $("#logout").addEventListener("click", logout);
  }
  function go(v, arg) {
    view = v; clearInterval(srvTimer);
    const navKey = v === "usuario" ? "usuarios" : v;
    app.querySelectorAll("[data-view]").forEach(b => { if (b.dataset.view === navKey) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
    ({ resumen: viewResumen, usuarios: viewUsuarios, avisos: viewAvisos, correo: viewCorreo, usuario: viewUsuario, buzon: viewBuzon, plantillas: viewPlantillas, top: viewTop, preguntas: viewPreguntas, paquetes: viewPaquetes, servidor: viewServidor })[v](arg);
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
  const NOMBRES = { inicio: "Inicio", ingresos: "Ingresos", obligaciones: "Obligaciones", historial: "Historial", mas: "Más", rachas: "Rachas", proyeccion: "Proyección", objetivos: "Objetivos", juego: "Mini juego", ajustes: "Configuración", consejos: "Consejos", sugerencias: "Sugerencias" };
  const bars = rows => {
    if (!rows.length) return `<div class="empty">Aún no hay datos.</div>`;
    const max = rows[0][1];
    return `<div class="bars">${rows.slice(0, 10).map(([k, v]) => `<div class="r"><span>${esc(NOMBRES[k] || k)}</span><div class="t"><i style="width:${(v / max * 100).toFixed(1)}%"></i></div><b>${num(v)}</b></div>`).join("")}</div>`;
  };
  const ADMIN_TXT = { bloqueo: "bloqueó una cuenta", desbloqueo: "desbloqueó una cuenta", cerro_sesiones: "cerró las sesiones de una cuenta", elimino_usuario: "eliminó la cuenta de", vio_usuario: "consultó los datos de una cuenta", publico_aviso: "publicó un aviso", envio_correo: "envió correos", creo_plantilla: "creó una plantilla", edito_plantilla: "editó una plantilla" };
  const EVT = {
    registro: e => `se registró${e.detalle && e.detalle !== "correo" ? " con " + e.detalle : ""}`,
    login: e => `inició sesión${e.detalle && e.detalle !== "correo" ? " con " + e.detalle : ""}`,
    logout: () => "cerró sesión", salir: () => "salió de la app",
    abrir: () => "abrió la app", guardar: e => e.detalle || "guardó cambios",
    pantalla: e => `entró a ${NOMBRES[e.detalle] || e.detalle}`,
    sugerencia: e => `envió ${e.detalle === "problema" ? "un problema" : "una sugerencia"} al buzón`,
    clave_olvidada: e => "pidió un código para recuperar su contraseña",
    clave_restablecida: e => "cambió su contraseña con un código",
    cuenta_eliminada: e => e.detalle || "Una cuenta fue eliminada por su dueño",
    admin: e => { const [accion, ...resto] = String(e.detalle || "").split(" "); return `${ADMIN_TXT[accion] || "acción de administrador (" + accion + ")"}${accion === "elimino_usuario" ? " " + resto.join(" ") : ""}`; },
  };
  const describe = e => (EVT[e.tipo] || (() => e.tipo))(e);
  const feedItem = (e, isNew) => `<li class="${isNew ? "new" : ""}"><time>${hora(e.creado_en)}</time><span>${e.usuario_id ? `<b>${esc(e.nombre || e.email || "Usuario " + e.usuario_id)}</b> ` : ""}${esc(describe(e))}</span></li>`;

  /* ---------- resumen ---------- */
  function paintBadge(n) { const b = $("#b-buzon"); if (b) { b.hidden = !n; b.textContent = n; } }
  async function loadStats() { stats = await api("/api/admin/estadisticas"); paintBadge(stats.buzonNuevas); }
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

  /* ---------- en vivo (Server-Sent Events + consulta de respaldo) ---------- */
  let lastId = 0, pollTimer = null;
  function addLive(e) {
    if (e.id && e.id <= lastId) return; // ya lo mostramos (llegó por las dos vías)
    if (e.id) lastId = e.id;
    live.unshift(e); live = live.slice(0, 60);
    const feed = $("#feed");
    if (feed) { $("#feed-empty") && $("#feed-empty").remove(); feed.insertAdjacentHTML("afterbegin", feedItem(e, true)); while (feed.children.length > 60) feed.lastChild.remove(); }
    clearTimeout(openLive.t); openLive.t = setTimeout(() => { if (view === "resumen") loadStats().then(paintResumen).catch(() => {}); }, 2000);
  }
  async function pollLive() {
    if (document.hidden) return;
    try {
      const r = await api("/api/admin/actividad?despues=" + lastId);
      r.eventos.forEach(e => addLive(e));
      if (view === "resumen" && !r.eventos.length) { const t = await api("/api/admin/estadisticas"); stats = t; paintBadge(t.buzonNuevas); const k = $(".kpi.live b"); if (k) k.textContent = num(t.totales.activosAhora); }
      else if (view === "usuarios" && typeof loadUsers === "function") loadUsers();
    } catch (e) {}
  }
  function closeLive() { if (es) { es.close(); es = null; } clearInterval(statsTimer); clearInterval(pollTimer); }
  async function openLive() {
    closeLive();
    let ticket;
    try { ticket = (await api("/api/admin/ticket-en-vivo", { method: "POST" })).ticket; } catch (e) { return; }
    es = new EventSource("/api/admin/en-vivo?ticket=" + encodeURIComponent(ticket));
    es.onmessage = m => addLive(JSON.parse(m.data));
    pollLive(); pollTimer = setInterval(pollLive, 8000);
    es.onerror = async () => { closeLive(); try { await renew(); } catch (e) { return; } setTimeout(openLive, 3000); };
    // El token del enlace dura 15 min: renovamos la conexión cada 12 min.
    statsTimer = setInterval(async () => { try { await renew(); openLive(); } catch (e) {} }, 12 * 60e3);
  }

  /* ---------- usuarios ---------- */
  let uq = "", upage = 1, uf = "todos";
  const FILTROS = [["todos", "Todos"], ["activos", "En línea ahora"], ["nuevos", "Nuevos (7 días)"], ["inactivos", "Sin uso en 30 días"], ["bloqueados", "Bloqueados"], ["google", "Con Google"], ["correo", "Con correo y contraseña"]];
  async function viewUsuarios() {
    $("#main").innerHTML = `<div class="head"><div><h1>Usuarios</h1><p class="sub" id="u-count">Cargando…</p></div></div>
      <div class="chipbar" id="u-f" role="group" aria-label="Filtros">${FILTROS.map(([k, t]) => `<button class="chipf" data-f="${k}" aria-pressed="${k === uf}">${t}</button>`).join("")}</div>
      <div class="toolbar"><input class="field" id="u-q" type="search" placeholder="Buscar por nombre o correo" value="${esc(uq)}" aria-label="Buscar usuarios"></div>
      <div class="table-wrap"><table><thead><tr><th>Nombre</th><th>Correo</th><th>Acceso</th><th>Registro</th><th>Último uso</th><th>Estado</th></tr></thead><tbody id="u-rows"></tbody></table></div>
      <div class="pager"><span id="u-page"></span><span><button class="btn sec" id="u-prev">Anterior</button> <button class="btn sec" id="u-next">Siguiente</button></span></div>`;
    let t;
    $("#u-q").addEventListener("input", e => { clearTimeout(t); t = setTimeout(() => { uq = e.target.value.trim(); upage = 1; loadUsers(); }, 250); });
    $("#u-f").addEventListener("click", e => { const b = e.target.closest("[data-f]"); if (!b) return; uf = b.dataset.f; upage = 1; $("#u-f").querySelectorAll("[data-f]").forEach(x => x.setAttribute("aria-pressed", String(x === b))); loadUsers(); });
    $("#u-prev").addEventListener("click", () => { if (upage > 1) { upage--; loadUsers(); } });
    $("#u-next").addEventListener("click", () => { upage++; loadUsers(); });
    loadUsers();
  }
  async function loadUsers() {
    try {
      const r = await api(`/api/admin/usuarios?q=${encodeURIComponent(uq)}&pagina=${upage}&filtro=${uf}`);
      const pages = Math.max(1, Math.ceil(r.total / r.porPagina));
      if (upage > pages) { upage = pages; return loadUsers(); }
      $("#u-count").textContent = `${num(r.total)} ${r.total === 1 ? "cuenta" : "cuentas"}${uq ? ` que coinciden con “${uq}”` : ""}`;
      $("#u-page").textContent = `Página ${r.pagina} de ${pages}`;
      $("#u-prev").disabled = r.pagina <= 1; $("#u-next").disabled = r.pagina >= pages;
      $("#u-rows").innerHTML = r.usuarios.length ? r.usuarios.map(u => `<tr data-id="${u.id}" tabindex="0">
        <td><b>${esc(u.nombre || "Sin nombre")}</b></td><td>${esc(u.email)}</td>
        <td>${[u.con_password && "Correo", u.google && "Google", u.apple && "Apple"].filter(Boolean).map(x => `<span class="pill blue">${x}</span>`).join(" ")}</td>
        <td class="num">${fecha(u.creado_en)}</td><td class="num">${hace(u.ultimo_acceso)}</td>
        <td>${u.bloqueado ? `<span class="pill red">Bloqueado</span>` : u.en_linea ? `<span class="pill green">En línea</span>` : `<span class="pill">Fuera de línea</span>`}</td></tr>`).join("")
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
            ${f.ahorro ? `<dt>Incluye ahorro</dt><dd class="money">${money(f.ahorro, sym)}</dd>` : ""}<dt>Resultado</dt><dd class="money">${money(f.resultado, sym)}</dd><dt>Registros</dt><dd>${f.registros}</dd>
            <dt>Objetivos</dt><dd>${f.objetivos.length ? f.objetivos.map(o => `${esc(o.nombre)}: ${money(o.ahorrado, sym)} de ${money(o.meta, sym)}`).join("<br>") : "Ninguno"}</dd></dl>
            <details class="raw"><summary>Ver datos completos</summary><pre>${esc(JSON.stringify(r.finanzas.datos, null, 2))}</pre></details>`
            : `<div class="empty">Este usuario aún no ha guardado datos.</div>`}
          <p class="note">Consultar estos datos queda registrado. Úsalos solo para soporte.</p></div>
        <div class="card" style="grid-column:1/-1"><h2>Actividad reciente</h2>
          ${r.eventos.length ? `<ul class="feed">${r.eventos.map(e => `<li><time>${hora(e.creado_en)}</time><span>${esc(describe(e))} <span class="note">· ${fecha(e.creado_en)}</span></span></li>`).join("")}</ul>` : `<div class="empty">Sin actividad.</div>`}</div>
      </div>`;
    $("#bk").onclick = () => go("usuarios");
    const box = $("#a-confirm");
    const motivoBox = (titulo, texto, boton, cls, onYes) => {
      box.innerHTML = `<div class="confirm"><p><b>${titulo}</b></p><p>${texto}</p>
        <label class="note" for="d-motivo">Motivo (se incluye en el correo)</label><textarea class="field" id="d-motivo" maxlength="300" style="width:100%;min-height:70px" placeholder="Ej. Uso indebido de la app"></textarea>
        <label class="chk"><input type="checkbox" id="d-notif" checked> Avisar por correo a ${esc(u.email)}</label>
        ${boton === "Eliminar definitivamente" ? `<label class="note" for="d-word">Escribe el correo del usuario para confirmar</label><input class="field" id="d-word" autocomplete="off" style="width:100%" aria-label="Correo del usuario">` : ""}
        <div class="err" id="d-err"></div><div class="acts"><button class="btn sec" id="d-no">Cancelar</button><button class="btn ${cls}" id="d-yes">${boton}</button></div></div>`;
      $("#d-no").onclick = () => { box.innerHTML = ""; };
      $("#d-yes").onclick = async () => { try { await onYes({ motivo: $("#d-motivo").value, notificar: $("#d-notif").checked }); } catch (e) { $("#d-err").textContent = e.message; } };
    };
    $("#a-block").onclick = async () => {
      if (u.bloqueado) {
        try { await api(`/api/admin/usuarios/${id}/bloqueo`, { method: "POST", body: { bloqueado: false } }); toast("Usuario desbloqueado."); viewUsuario(id); }
        catch (e) { box.innerHTML = `<div class="err">${esc(e.message)}</div>`; }
        return;
      }
      motivoBox("Bloquear esta cuenta", "No podrá iniciar sesión y se cierran sus sesiones. Sus datos se conservan.", "Bloquear", "danger", async body => {
        const r = await api(`/api/admin/usuarios/${id}/bloqueo`, { method: "POST", body: { bloqueado: true, ...body } });
        toast(r.correoEnviado ? "Bloqueado. Se le envió un correo." : "Usuario bloqueado y sesiones cerradas."); viewUsuario(id);
      });
    };
    $("#a-sess").onclick = async () => { await api(`/api/admin/usuarios/${id}/cerrar-sesiones`, { method: "POST" }); toast("Sesiones cerradas."); viewUsuario(id); };
    $("#a-mail").onclick = () => go("correo", { id, email: u.email, nombre: u.nombre });
    $("#a-del").onclick = () => motivoBox(`Eliminar la cuenta de ${esc(u.email)}`, "Se borran la cuenta, sus datos y su actividad. No se puede deshacer.", "Eliminar definitivamente", "danger", async body => {
      const r = await api(`/api/admin/usuarios/${id}`, { method: "DELETE", body: { confirmacion: $("#d-word").value.trim().toLowerCase(), ...body } });
      toast(r.correoEnviado ? "Cuenta eliminada. Se le envió un correo." : "Cuenta eliminada."); go("usuarios");
    });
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
  const MAIL_HELP = `El correo no está configurado en el servidor. Crea un correo solo para la app y pon SMTP_URL en el archivo .env (mira el README). Estado actual en la sección Servidor.`;
  async function viewCorreo(dest) {
    const sel = new Map(); let modo = dest ? "elegir" : "todos", plantillas = [];
    if (dest && dest.id) sel.set(dest.id, { id: dest.id, nombre: dest.nombre || "", email: dest.email });
    try { plantillas = (await api("/api/admin/plantillas")).plantillas.filter(p => !p.clave); } catch (e) { /* sin plantillas */ }
    $("#main").innerHTML = `<div class="head"><div><h1>Correo</h1><p class="sub">Cada persona recibe su propio correo; nadie ve las direcciones de los demás.</p></div></div>
      <div class="grid two"><div class="card"><form class="form" id="m-form">
        <div class="seg" role="radiogroup" aria-label="Destinatarios">
          <label><input type="radio" name="m-modo" value="todos" ${modo === "todos" ? "checked" : ""}> Todos los usuarios activos</label>
          <label><input type="radio" name="m-modo" value="elegir" ${modo === "elegir" ? "checked" : ""}> Elegir usuarios</label></div>
        <div id="m-pick" ${modo === "todos" ? "hidden" : ""}>
          <label for="m-q">Buscar usuarios</label><input class="field" id="m-q" type="search" placeholder="Nombre o correo" autocomplete="off">
          <div class="pick-list" id="m-res"><div class="empty">Escribe para buscar o toca “Ver todos”.</div></div>
          <div class="acts"><button class="btn sec" type="button" id="m-all">Ver todos</button><button class="btn sec" type="button" id="m-mark">Marcar los de la lista</button><button class="btn sec" type="button" id="m-clear">Quitar todos</button></div>
          <div class="chosen" id="m-chosen"></div></div>
        <label for="m-tpl">Plantilla</label>
        <select class="field" id="m-tpl"><option value="">— Escribir desde cero —</option>${plantillas.map(p => `<option value="${p.id}">${esc(p.nombre)}</option>`).join("")}</select>
        <label for="m-s">Asunto</label><input class="field" id="m-s" maxlength="120">
        <label for="m-b">Mensaje</label><textarea class="field" id="m-b" maxlength="5000"></textarea>
        <p class="note">Puedes usar <code>{{nombre}}</code> para poner el nombre de cada persona. Si no lo usas, se agrega “Hola nombre,” al inicio. Se firma “— SpiderFinance”.</p>
        <div class="err" id="m-err"></div>
        <div id="m-confirm"><button class="btn" type="submit" id="m-send">Enviar</button></div></form></div>
      <div class="card"><h2>Destinatarios</h2><div id="m-sum" class="note"></div></div></div>`;
    const paintChosen = () => {
      $("#m-chosen").innerHTML = sel.size ? [...sel.values()].map(u => `<span class="chosen-chip">${esc(u.nombre || u.email)}<button type="button" data-rm="${u.id}" aria-label="Quitar ${esc(u.email)}">×</button></span>`).join("") : `<span class="note">Nadie seleccionado todavía.</span>`;
      $("#m-chosen").querySelectorAll("[data-rm]").forEach(b => b.onclick = () => { sel.delete(Number(b.dataset.rm)); paintChosen(); paintRes(); });
      const n = modo === "todos" ? "todos los usuarios activos" : `${sel.size} ${sel.size === 1 ? "persona" : "personas"}`;
      $("#m-sum").innerHTML = `Se enviará a <b>${n}</b>.`; $("#m-send").textContent = modo === "todos" ? "Enviar a todos" : sel.size > 1 ? `Enviar a ${sel.size}` : "Enviar";
    };
    let found = [];
    const paintRes = () => {
      $("#m-res").innerHTML = found.length ? found.map(u => `<label class="pick"><input type="checkbox" data-id="${u.id}" ${sel.has(Number(u.id)) ? "checked" : ""} ${u.bloqueado ? "disabled" : ""}> <b>${esc(u.nombre || "Sin nombre")}</b> <span class="note">${esc(u.email)}${u.bloqueado ? " · bloqueado" : ""}</span></label>`).join("") : `<div class="empty">Sin resultados.</div>`;
      $("#m-res").querySelectorAll("[data-id]").forEach(c => c.onchange = () => { const u = found.find(x => Number(x.id) === Number(c.dataset.id)); if (c.checked) sel.set(Number(u.id), { id: Number(u.id), nombre: u.nombre, email: u.email }); else sel.delete(Number(u.id)); paintChosen(); });
    };
    const search = async () => { try { found = (await api(`/api/admin/usuarios?q=${encodeURIComponent($("#m-q").value.trim())}&pagina=1`)).usuarios; paintRes(); } catch (e) { $("#m-res").innerHTML = `<div class="err">${esc(e.message)}</div>`; } };
    let t; $("#m-q").addEventListener("input", () => { clearTimeout(t); t = setTimeout(search, 250); });
    $("#m-all").onclick = () => { $("#m-q").value = ""; search(); };
    $("#m-mark").onclick = () => { found.filter(u => !u.bloqueado).forEach(u => sel.set(Number(u.id), { id: Number(u.id), nombre: u.nombre, email: u.email })); paintRes(); paintChosen(); };
    $("#m-clear").onclick = () => { sel.clear(); paintRes(); paintChosen(); };
    document.querySelectorAll('[name="m-modo"]').forEach(r => r.onchange = () => { modo = r.value; $("#m-pick").hidden = modo === "todos"; paintChosen(); });
    $("#m-tpl").onchange = e => { const p = plantillas.find(x => String(x.id) === e.target.value); if (p) { $("#m-s").value = p.asunto; $("#m-b").value = p.mensaje; } };
    paintChosen(); paintRes();
    $("#m-form").addEventListener("submit", async e => {
      e.preventDefault();
      $("#m-err").textContent = "";
      if (modo === "elegir" && !sel.size) { $("#m-err").textContent = "Elige al menos una persona."; return; }
      const body = { para: modo === "todos" ? "todos" : [...sel.keys()], asunto: $("#m-s").value, mensaje: $("#m-b").value };
      const masivo = modo === "todos" || sel.size > 1;
      if (masivo && !e.submitter?.dataset.ok) {
        $("#m-confirm").innerHTML = `<div class="confirm"><p>¿Enviar este correo a <b>${modo === "todos" ? "todos los usuarios activos" : sel.size + " personas"}</b>?</p><div class="acts"><button class="btn sec" type="button" id="m-no">Cancelar</button><button class="btn" type="submit" data-ok="1">Sí, enviar</button></div></div>`;
        $("#m-no").onclick = () => { $("#m-confirm").innerHTML = `<button class="btn" type="submit" id="m-send">Enviar</button>`; paintChosen(); };
        return;
      }
      const btns = e.target.querySelectorAll("button"); btns.forEach(b => b.disabled = true);
      try { const r = await api("/api/admin/correo", { method: "POST", body }); toast(`Enviados: ${r.enviados}${r.fallidos ? ` · fallidos: ${r.fallidos}` : ""}`); viewCorreo(dest && !masivo ? dest : undefined); }
      catch (err) { $("#m-err").innerHTML = esc(/no está configurado/.test(err.message) ? MAIL_HELP : err.message); btns.forEach(b => b.disabled = false); if ($("#m-confirm")) $("#m-confirm").innerHTML = `<button class="btn" type="submit" id="m-send">Enviar</button>`; paintChosen(); }
    });
  }

  /* ---------- plantillas ---------- */
  const USO = { bloqueo: "Se envía sola cuando bloqueas una cuenta (puedes usar {{motivo}}).", eliminacion: "Se envía sola cuando eliminas una cuenta (puedes usar {{motivo}}).", eliminacion_propia: "Se envía sola cuando una persona elimina su propia cuenta." };
  async function viewPlantillas(selId) {
    $("#main").innerHTML = `<div class="empty">Cargando…</div>`;
    const { plantillas } = await api("/api/admin/plantillas");
    const cur = plantillas.find(p => p.id === selId) || null;
    $("#main").innerHTML = `<div class="head"><div><h1>Plantillas</h1><p class="sub">Textos listos para el correo. Usa <code>{{nombre}}</code> para el nombre de cada persona.</p></div><button class="btn" id="t-new">Nueva plantilla</button></div>
      <div class="grid two"><div class="card"><h2>Tus plantillas</h2><div class="tpl-list">${plantillas.map(p => `<button class="tpl ${cur && cur.id === p.id ? "on" : ""}" data-id="${p.id}"><b>${esc(p.nombre)}</b> ${p.clave ? `<span class="pill blue">Sistema</span>` : ""}<small>${esc(p.asunto)}</small></button>`).join("")}</div></div>
      <div class="card"><h2>${cur ? "Editar" : "Nueva"} plantilla</h2>${cur && cur.clave ? `<p class="note">${esc(USO[cur.clave] || "")}</p>` : ""}
        <form class="form" id="t-form"><label for="t-n">Nombre</label><input class="field" id="t-n" maxlength="60" value="${esc(cur ? cur.nombre : "")}">
        <label for="t-s">Asunto</label><input class="field" id="t-s" maxlength="120" value="${esc(cur ? cur.asunto : "")}">
        <label for="t-b">Mensaje</label><textarea class="field" id="t-b" maxlength="5000" style="min-height:200px">${esc(cur ? cur.mensaje : "")}</textarea>
        <div class="err" id="t-err"></div><div class="acts"><button class="btn" type="submit">Guardar</button>${cur && !cur.clave ? `<button class="btn danger" type="button" id="t-del">Borrar</button>` : ""}</div></form></div></div>`;
    $("#t-new").onclick = () => viewPlantillas(null);
    $("#main").querySelectorAll(".tpl").forEach(b => b.onclick = () => viewPlantillas(Number(b.dataset.id)));
    $("#t-form").addEventListener("submit", async e => {
      e.preventDefault();
      const body = { nombre: $("#t-n").value, asunto: $("#t-s").value, mensaje: $("#t-b").value };
      try {
        const r = cur ? await api(`/api/admin/plantillas/${cur.id}`, { method: "PUT", body }) : await api("/api/admin/plantillas", { method: "POST", body });
        toast("Plantilla guardada."); viewPlantillas(Number(r.plantilla.id));
      } catch (err) { $("#t-err").textContent = err.message; }
    });
    if (cur && !cur.clave) $("#t-del").onclick = async () => { await api(`/api/admin/plantillas/${cur.id}`, { method: "DELETE" }); toast("Plantilla borrada."); viewPlantillas(null); };
  }

  /* ---------- buzón ---------- */
  let bf = "nueva";
  const TIPO = { sugerencia: "Sugerencia", problema: "Problema", otro: "Otro" };
  async function viewBuzon() {
    $("#main").innerHTML = `<div class="head"><div><h1>Buzón</h1><p class="sub">Sugerencias y problemas que envían los usuarios desde la app.</p></div></div>
      <div class="chipbar" id="b-f">${[["nueva", "Nuevos"], ["leida", "Leídos"], ["resuelta", "Resueltos"], ["", "Todos"]].map(([k, t]) => `<button class="chipf" data-f="${k}" aria-pressed="${k === bf}">${t}</button>`).join("")}</div>
      <div id="b-list"><div class="empty">Cargando…</div></div>`;
    $("#b-f").addEventListener("click", e => { const b = e.target.closest("[data-f]"); if (b) { bf = b.dataset.f; viewBuzon(); } });
    const { mensajes } = await api(`/api/admin/buzon?estado=${bf}`);
    $("#b-list").innerHTML = mensajes.length ? mensajes.map(m => `<div class="card msg" data-id="${m.id}">
      <div class="row"><b>${esc(m.nombre || "Sin nombre")}</b> <span class="note">${esc(m.email)}</span> <span class="pill ${m.tipo === "problema" ? "red" : "blue"}">${TIPO[m.tipo] || m.tipo}</span> ${m.estado === "nueva" ? `<span class="pill green">Nuevo</span>` : m.estado === "resuelta" ? `<span class="pill">Resuelto</span>` : ""}<span class="note" style="margin-left:auto">${fecha(m.creado_en)}</span></div>
      <p class="msg-text">${esc(m.mensaje)}</p>
      <div class="acts" style="margin:0">${m.estado !== "leida" ? `<button class="btn sec" data-st="leida">Marcar leído</button>` : ""}${m.estado !== "resuelta" ? `<button class="btn sec" data-st="resuelta">Resuelto</button>` : `<button class="btn sec" data-st="nueva">Reabrir</button>`}
        <button class="btn sec" data-reply>Responder por correo</button><button class="btn sec" data-user>Ver usuario</button><button class="btn danger" data-del>Borrar</button></div></div>`).join("")
      : `<div class="empty">No hay mensajes ${bf === "nueva" ? "nuevos" : "en esta lista"}.</div>`;
    $("#b-list").querySelectorAll(".msg").forEach(card => {
      const id = Number(card.dataset.id), m = mensajes.find(x => x.id === id);
      card.querySelectorAll("[data-st]").forEach(b => b.onclick = async () => { await api(`/api/admin/buzon/${id}/estado`, { method: "POST", body: { estado: b.dataset.st } }); loadStats().catch(() => {}); viewBuzon(); });
      card.querySelector("[data-reply]").onclick = () => go("correo", { id: m.usuario_id, email: m.email, nombre: m.nombre });
      card.querySelector("[data-user]").onclick = () => go("usuario", m.usuario_id);
      card.querySelector("[data-del]").onclick = async () => { await api(`/api/admin/buzon/${id}`, { method: "DELETE" }); toast("Mensaje borrado."); loadStats().catch(() => {}); viewBuzon(); };
    });
  }

  /* ---------- estado del servidor ---------- */
  const dur = s => { const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`; };
  let srvTimer = null;
  /* ---------- paquetes de imágenes de estado para todos ---------- */
  const PK_EST = [["sobra", "Te sobra dinero"], ["alras", "Estás al ras"], ["falta", "Te falta dinero"]];
  const loadImg = src => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src; });
  const readUrl = f => new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = bad; r.readAsDataURL(f); });
  async function shrinkImg(file, full) {
    const im = await loadImg(await readUrl(file)), w = im.naturalWidth, h = im.naturalHeight, side = Math.min(w, h);
    const c = document.createElement("canvas"); c.width = c.height = Math.min(Math.max(w, h), 512);
    const n = c.width, g = c.getContext("2d"); g.fillStyle = "#000"; g.fillRect(0, 0, n, n);
    if (full) { const k = Math.min(n * .9 / w, n * .74 / h); g.drawImage(im, (n - w * k) / 2, n * .04 + (n * .74 - h * k) / 2, w * k, h * k); }
    else g.drawImage(im, (w - side) / 2, (h - side) * .15, side, side, 0, 0, n, n);
    const webp = c.toDataURL("image/webp", .82);
    return webp.startsWith("data:image/webp") ? webp : c.toDataURL("image/jpeg", .85);
  }
  /** Color principal de las imágenes, oscurecido hasta que el texto blanco se lea (misma idea que la app). */
  async function colorFrom(urls) {
    const c = document.createElement("canvas"); c.width = 48 * urls.length; c.height = 48; const g = c.getContext("2d");
    (await Promise.all(urls.map(loadImg))).forEach((im, i) => g.drawImage(im, i * 48, 0, 48, 48));
    const d = g.getImageData(0, 0, c.width, c.height).data, bins = Array.from({ length: 24 }, () => ({ w: 0, h: 0, s: 0 })); let total = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) continue; total++;
      const r = d[i] / 255, gg = d[i + 1] / 255, b = d[i + 2] / 255, mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), l = (mx + mn) / 2, dl = mx - mn;
      if (!dl) continue;
      const s = dl / (1 - Math.abs(2 * l - 1)), hh = (mx === r ? ((gg - b) / dl + 6) % 6 : mx === gg ? (b - r) / dl + 2 : (r - gg) / dl + 4) * 60, w = s * (1 - Math.abs(2 * l - 1));
      if (w < .15) continue; const k = bins[Math.floor(hh / 15) % 24]; k.w += w; k.h += hh * w; k.s += s * w;
    }
    const best = bins.reduce((a, b) => (b.w > a.w ? b : a)), gray = !total || best.w < total * .01;
    const H = gray ? 215 : best.h / best.w, S = gray ? .25 : Math.min(.85, Math.max(.55, best.s / best.w));
    const rgb = L => { const a = S * Math.min(L, 1 - L), f = n => { const k = (n + H / 30) % 12; return Math.round(255 * (L - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); }; return [f(0), f(8), f(4)]; };
    const lum = v => v.map(x => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }).reduce((t, x, i) => t + x * [.2126, .7152, .0722][i], 0);
    let L = .55; while (1.05 / (lum(rgb(L)) + .05) < 4.5 && L > .15) L -= .01;
    return "#" + rgb(L).map(v => v.toString(16).padStart(2, "0")).join("");
  }
  async function viewPaquetes() {
    $("#main").innerHTML = `<div class="head"><div><h1>Imágenes de estado</h1><p class="sub">Los paquetes que agregues aquí le aparecen a todos los usuarios al abrir la app, sin actualizarla.</p></div></div>
      <div class="grid two"><div class="card"><h2>Nuevo paquete</h2><form class="form" id="pk-form">
        <label for="pk-n">Nombre</label><input class="field" id="pk-n" maxlength="20" required>
        ${PK_EST.map(([k, t]) => `<label for="pk-${k}">${t}</label><input class="field" id="pk-${k}" type="file" accept="image/*" data-k="${k}" required>`).join("")}
        <label><input type="checkbox" id="pk-full"> Ver imagen completa (sin recortar)</label>
        <div class="err" id="pk-err"></div><div><button class="btn" type="submit">Publicar paquete</button></div></form></div>
      <div class="card"><h2>Publicados</h2><div id="pk-list"><div class="empty">Cargando…</div></div></div></div>`;
    $("#pk-form").addEventListener("submit", async e => {
      e.preventDefault(); $("#pk-err").textContent = "Procesando…";
      try {
        const img = {}; for (const [k] of PK_EST) img[k] = await shrinkImg($("#pk-" + k).files[0], $("#pk-full").checked);
        await api("/api/admin/paquetes", { method: "POST", body: { name: $("#pk-n").value, color: await colorFrom(Object.values(img)), img } });
        toast("Paquete publicado."); viewPaquetes();
      } catch (err) { $("#pk-err").textContent = err.message || "No se pudo procesar una imagen."; }
    });
    const { paquetes } = await api("/api/admin/paquetes");
    $("#pk-list").innerHTML = paquetes.length ? paquetes.map(p => `<div class="aviso"><div><b>${esc(p.name)}</b> ${p.activo ? `<span class="pill green">Visible</span>` : `<span class="pill">Oculto</span>`}
      <div style="display:flex;gap:6px;margin-top:6px">${PK_EST.map(([k]) => `<img src="${esc(p.img[k])}" alt="" width="56" height="56" style="border-radius:50%;object-fit:cover">`).join("")}</div></div>
      <div class="acts" style="margin:0;flex-direction:column"><button class="btn sec" data-toggle="${p.id}" data-on="${!p.activo}">${p.activo ? "Ocultar" : "Mostrar"}</button><button class="btn danger" data-del="${p.id}">Borrar</button></div></div>`).join("")
      : `<div class="empty">Aún no hay paquetes para todos.</div>`;
    $("#pk-list").querySelectorAll("[data-toggle]").forEach(b => b.onclick = async () => { await api(`/api/admin/paquetes/${b.dataset.toggle}/activo`, { method: "POST", body: { activo: b.dataset.on === "true" } }); viewPaquetes(); });
    $("#pk-list").querySelectorAll("[data-del]").forEach(b => b.onclick = async () => { await api(`/api/admin/paquetes/${b.dataset.del}`, { method: "DELETE" }); toast("Paquete borrado."); viewPaquetes(); });
  }

  /* ---------- banco de preguntas de la trivia ---------- */
  const QCATS = [["spidey", "Spider-Verse"], ["anime", "Anime"], ["games", "Gamer"], ["memes", "Memes"], ["autos", "Motor"], ["mix", "Cine y series"], ["futbol", "Fútbol variado"], ["ligas", "Ligas del mundo"], ["colombia", "Fútbol colombiano"], ["info", "Informática"]];
  const QLVLS = [["f", "Facilito"], ["m", "Le sabes"], ["p", "Profesional"]];
  const qcat = c => (QCATS.find(x => x[0] === c) || [0, c])[1], qlvl = l => (QLVLS.find(x => x[0] === l) || [0, l])[1];
  let qf = { cat: "all", lvl: "all", q: "", pagina: 1 };
  async function viewPreguntas() {
    const opt = (list, v) => list.map(([k, t]) => `<option value="${k}" ${k === v ? "selected" : ""}>${t}</option>`).join("");
    $("#main").innerHTML = `<div class="head"><div><h1>Preguntas de la trivia</h1><p class="sub" id="q-sub">Cargando…</p></div></div>
      <section class="card"><h3>Preguntas activas por categoría y nivel</h3><div class="table-wrap"><table style="min-width:0"><thead><tr><th>Categoría</th>${QLVLS.map(l => `<th class="num">${l[1]}</th>`).join("")}</tr></thead><tbody id="q-conteo"></tbody></table></div></section>
      <section class="card" style="margin-top:14px"><h3>Cargar preguntas</h3>
        <p class="sub">Una por línea, separadas por <b>|</b>: <code>categoría|nivel|pregunta|correcta|incorrecta 1|incorrecta 2|incorrecta 3|dato curioso (opcional)</code><br>
        Categorías: spidey, anime, games, memes, autos, mix · Niveles: f (facilito), m (le sabes), p (profesional). También acepta una lista JSON.</p>
        <textarea class="field" id="q-bulk" style="min-height:150px" placeholder="memes|f|¿Qué perro es el meme de Dogecoin?|Doge|Cheems|Hachiko|Marley|Se llama Kabosu"></textarea>
        <div class="row" style="margin-top:10px"><button class="btn" id="q-send">Cargar</button><span class="note" id="q-res"></span></div><div id="q-skip" class="note"></div></section>
      <section class="card" style="margin-top:14px"><h3>Banco</h3>
        <div class="toolbar"><select class="field" id="q-cat" style="flex:0 0 auto"><option value="all">Todas las categorías</option>${opt(QCATS, qf.cat)}</select>
        <select class="field" id="q-lvl" style="flex:0 0 auto"><option value="all">Todos los niveles</option>${opt(QLVLS, qf.lvl)}</select>
        <input class="field" id="q-q" type="search" placeholder="Buscar en preguntas y respuestas" value="${esc(qf.q)}"></div>
        <div class="table-wrap"><table style="min-width:0"><thead><tr><th>Pregunta</th><th>Correcta</th><th>Cat.</th><th>Nivel</th><th></th></tr></thead><tbody id="q-rows"></tbody></table></div>
        <div class="pager"><span id="q-page"></span><span><button class="btn sec" id="q-prev">Anterior</button> <button class="btn sec" id="q-next">Siguiente</button></span></div></section>`;
    let t;
    $("#q-cat").addEventListener("change", e => { qf.cat = e.target.value; qf.pagina = 1; loadPreguntas(); });
    $("#q-lvl").addEventListener("change", e => { qf.lvl = e.target.value; qf.pagina = 1; loadPreguntas(); });
    $("#q-q").addEventListener("input", e => { clearTimeout(t); t = setTimeout(() => { qf.q = e.target.value.trim(); qf.pagina = 1; loadPreguntas(); }, 250); });
    $("#q-prev").addEventListener("click", () => { if (qf.pagina > 1) { qf.pagina--; loadPreguntas(); } });
    $("#q-next").addEventListener("click", () => { qf.pagina++; loadPreguntas(); });
    $("#q-send").addEventListener("click", sendPreguntas);
    $("#q-rows").addEventListener("click", async e => {
      const b = e.target.closest("[data-qid]"); if (!b) return;
      try { await api(`/api/admin/preguntas/${encodeURIComponent(b.dataset.qid)}`, { method: "PATCH", body: { activa: b.dataset.on === "1" } }); loadPreguntas(); }
      catch (err) { toast(err.message); }
    });
    loadPreguntas();
  }
  function parseBulk(text) {
    const t = text.trim();
    if (t.startsWith("[")) { try { return JSON.parse(t); } catch (e) { throw new Error("La lista JSON no es válida."); } }
    return t.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith("#")).map(l => {
      const p = l.split("|").map(x => x.trim());
      return { cat: p[0], lvl: p[1], q: p[2], ok: p[3], bad: [p[4], p[5], p[6]], fact: p[7] || "" };
    });
  }
  async function sendPreguntas() {
    const btn = $("#q-send"); let lista;
    try { lista = parseBulk($("#q-bulk").value); } catch (e) { $("#q-res").textContent = e.message; return; }
    if (!lista.length) { $("#q-res").textContent = "Pega al menos una pregunta."; return; }
    btn.disabled = true;
    try {
      const out = [];
      let agregadas = 0;
      for (let i = 0; i < lista.length; i += 500) {
        const r = await api("/api/admin/preguntas", { method: "POST", body: { preguntas: lista.slice(i, i + 500) } });
        agregadas += r.agregadas; out.push(...r.saltadas);
      }
      $("#q-res").textContent = `Agregadas ${num(agregadas)} · saltadas ${num(out.length)}`;
      $("#q-skip").innerHTML = out.slice(0, 30).map(s => `• ${esc(s.q)} <b>(${esc(s.motivo)})</b>`).join("<br>") + (out.length > 30 ? `<br>… y ${out.length - 30} más` : "");
      if (!out.length) $("#q-bulk").value = "";
      toast(`Se agregaron ${agregadas} preguntas.`); loadPreguntas();
    } catch (e) { $("#q-res").textContent = e.message; }
    btn.disabled = false;
  }
  async function loadPreguntas() {
    try {
      const r = await api(`/api/admin/preguntas?cat=${qf.cat}&lvl=${qf.lvl}&q=${encodeURIComponent(qf.q)}&pagina=${qf.pagina}`);
      const pages = Math.max(1, Math.ceil(r.total / r.porPagina));
      if (qf.pagina > pages) { qf.pagina = pages; return loadPreguntas(); }
      let total = 0;
      $("#q-conteo").innerHTML = QCATS.map(([c, n]) => { const x = r.conteo[c] || { f: 0, m: 0, p: 0 }; total += x.f + x.m + x.p; return `<tr><td><b>${n}</b></td>${["f", "m", "p"].map(l => `<td class="num">${num(x[l])}</td>`).join("")}</tr>`; }).join("");
      $("#q-sub").textContent = `${num(total)} preguntas activas. Si desactivas una, los usuarios que ya la vieron no pierden su avance.`;
      $("#q-page").textContent = `${num(r.total)} resultados · página ${r.pagina} de ${pages}`;
      $("#q-prev").disabled = r.pagina <= 1; $("#q-next").disabled = r.pagina >= pages;
      $("#q-rows").innerHTML = r.preguntas.length ? r.preguntas.map(p => `<tr${p.activa ? "" : ' style="opacity:.5"'}><td>${esc(p.q)}<div class="note">${p.bad.map(esc).join(" · ")}</div></td><td>${esc(p.ok)}</td><td>${qcat(p.cat)}</td><td>${qlvl(p.lvl)}</td>
        <td><button class="btn sec" data-qid="${esc(p.id)}" data-on="${p.activa ? 0 : 1}">${p.activa ? "Desactivar" : "Activar"}</button></td></tr>`).join("") : `<tr><td colspan="5" class="empty">No hay preguntas con ese filtro.</td></tr>`;
    } catch (e) { $("#q-sub").textContent = e.message; }
  }

  async function viewTop() {
    $("#main").innerHTML = `<div class="head"><div><h1>Top del minijuego</h1><p class="sub" id="t-sub">Cargando…</p></div></div><div id="t-box"></div>`;
    try {
      const r = await api("/api/admin/top");
      $("#t-sub").textContent = r.jugadores ? `${num(r.jugadores)} ${r.jugadores === 1 ? "jugador" : "jugadores"} con aciertos. Se ordena por respuestas correctas; lo reporta la app.` : "Todavía nadie ha acertado preguntas.";
      const medal = i => ["🥇", "🥈", "🥉"][i] || `${i + 1}.`;
      const card = (titulo, sub, top) => `<section class="card"><h3>${esc(titulo)}</h3><p class="sub">${esc(sub)}</p>${top.length
        ? `<table><thead><tr><th></th><th>Jugador</th><th class="num">Aciertos</th><th class="num">Precisión</th></tr></thead><tbody>${top.map((x, i) => `<tr data-id="${x.id}" tabindex="0"><td>${medal(i)}</td><td><b>${esc(x.nombre)}</b>${i === 0 ? ` <span class="pill green">${esc(titulo)}</span>` : ""}</td><td class="num">${num(x.ok)}</td><td class="num">${x.pct}%</td></tr>`).join("")}</tbody></table>`
        : `<p class="empty">Sin jugadores todavía.</p>`}</section>`;
      $("#t-box").innerHTML = `<div class="grid2">${card(r.general.titulo, "General (todas las categorías)", r.general.top)}${r.categorias.map(c => card(c.titulo, c.nombre, c.top)).join("")}</div>`;
      $("#t-box").querySelectorAll("tr[data-id]").forEach(tr => { const open = () => go("usuario", Number(tr.dataset.id)); tr.addEventListener("click", open); tr.addEventListener("keydown", e => { if (e.key === "Enter") open(); }); });
    } catch (e) { $("#t-sub").textContent = e.message; }
  }

  async function viewServidor() {
    clearInterval(srvTimer);
    const draw = async () => {
      if (view !== "servidor") return clearInterval(srvTimer);
      let r; try { r = await api("/api/admin/servidor"); } catch (e) { $("#main").innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
      const usadoDisco = r.disco ? Math.round((1 - r.disco.libreGB / r.disco.totalGB) * 100) : null;
      const usadoMem = Math.round((1 - r.memoria.libreGB / r.memoria.totalGB) * 100);
      const meter = (p, warn = 85) => `<div class="meter"><i style="width:${p}%;background:${p >= warn ? "var(--red)" : p >= 65 ? "var(--amber, #FFB84D)" : "var(--green)"}"></i></div>`;
      const COPIA = { ok: ["green", "Al día"], atrasada: ["red", "Atrasada"], "sin-copias": ["red", "Sin copias"], "sin-carpeta": ["red", "Carpeta no encontrada"], "sin-datos": ["", "Sin datos"] }[r.copia.estado];
      $("#main").innerHTML = `<div class="head"><div><h1>Servidor</h1><p class="sub">Se actualiza solo cada 30 segundos.</p></div><span class="note">API ${esc(r.version || "")} · Node ${esc(r.node)}</span></div>
        <div class="grid kpis">
          <div class="kpi"><small>Servicio encendido</small><b>${dur(r.encendidoHace)}</b></div>
          <div class="kpi"><small>Laptop encendida</small><b>${dur(r.sistemaEncendidoHace)}</b></div>
          <div class="kpi"><small>Carga (1 / 5 / 15 min)</small><b class="sm">${r.carga.join(" · ")}</b></div>
          <div class="kpi"><small>Usuarios</small><b>${num(r.baseDatos.usuarios)}</b></div>
          <div class="kpi"><small>Base de datos</small><b>${r.baseDatos.MB === null ? "—" : r.baseDatos.MB + " MB"}</b></div>
          <div class="kpi"><small>Eventos guardados</small><b>${num(r.baseDatos.eventos)}</b></div></div>
        <div class="grid two" style="margin-top:14px">
          <div class="card"><h2>Memoria</h2><b style="font-size:22px">${usadoMem}%</b> <span class="note">${(r.memoria.totalGB - r.memoria.libreGB).toFixed(1)} de ${r.memoria.totalGB} GB · la API usa ${r.memoria.procesoMB} MB</span>${meter(usadoMem)}</div>
          <div class="card"><h2>Disco</h2>${r.disco ? `<b style="font-size:22px">${usadoDisco}%</b> <span class="note">${(r.disco.totalGB - r.disco.libreGB).toFixed(1)} de ${r.disco.totalGB} GB usados · ${r.disco.libreGB} GB libres</span>${meter(usadoDisco, 80)}` : `<div class="empty">No disponible.</div>`}</div>
          <div class="card"><h2>Copia de seguridad</h2><span class="pill ${COPIA[0]}">${COPIA[1]}</span>
            <p class="note">${r.copia.ultima ? `Última: ${fecha(r.copia.ultima)} (${hace(r.copia.ultima)}) · ${r.copia.cantidad} guardadas` : "No encontré ningún archivo .dump. Revisa el README: sección copias de seguridad."}</p></div>
          <div class="card"><h2>Servicios</h2><dl class="dl"><dt>Correo (SMTP)</dt><dd>${r.correoConfigurado ? `<span class="pill green">Configurado</span>` : `<span class="pill red">Sin configurar</span>`}</dd>
            <dt>Google</dt><dd>${r.googleConfigurado ? `<span class="pill green">Configurado</span>` : `<span class="pill">Sin configurar</span>`}</dd></dl></div></div>`;
    };
    $("#main").innerHTML = `<div class="empty">Cargando…</div>`;
    await draw(); srvTimer = setInterval(draw, 30e3);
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
