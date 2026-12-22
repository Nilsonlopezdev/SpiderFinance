/* SpiderFinance — cuenta y comunicación con el servidor.
   Guarda la sesión, renueva el token cuando vence y traduce los errores a mensajes claros. */
(function () {
  "use strict";
  const cfg = window.SF_CONFIG || {};
  const API = String(cfg.API_URL || "").replace(/\/+$/, "");
  const KEY = "spiderfinance.auth";

  const store = {
    get() { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { return null; } },
    set(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) {} },
    clear() { try { localStorage.removeItem(KEY); } catch (e) {} },
  };

  let auth = store.get();           // { access, refresh, usuario }
  let refreshing = null;            // evita pedir dos renovaciones a la vez
  let notice = "";                  // motivo del último cierre de sesión forzado
  const listeners = [];

  class ApiError extends Error {
    constructor(status, message, data) { super(message); this.status = status; this.data = data || {}; }
  }

  function setAuth(next) {
    auth = next;
    if (next) store.set(next); else store.clear();
    listeners.forEach(fn => fn(auth));
  }

  async function raw(path, { method = "GET", body, token } = {}) {
    let res;
    // Sin límite de espera, una conexión colgada dejaba la app "pegada" para siempre.
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 20000) : null;
    try {
      res = await fetch(API + path, {
        signal: ctl ? ctl.signal : undefined,
        method,
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      if (timer) clearTimeout(timer);
      throw new ApiError(0, "No hay conexión con el servidor. Revisa tu internet.");
    }
    let data = null;
    try { if (res.status !== 204) data = await res.json(); } catch (e) {}
    if (timer) clearTimeout(timer);
    if (res.status === 204) return null;
    if (!res.ok) throw new ApiError(res.status, (data && data.error) || "Algo salió mal. Inténtalo de nuevo.", data);
    return data;
  }

  function renew() {
    if (!refreshing) {
      refreshing = raw("/api/auth/refresh", { method: "POST", body: { refresh: auth && auth.refresh } })
        .then(r => { setAuth(r); return r; })
        .catch(e => {
          if (e.status === 401 || e.status === 403) { if (e.status === 403) notice = e.message; setAuth(null); }
          throw e;
        })
        .finally(() => { refreshing = null; });
    }
    return refreshing;
  }

  /** Petición con sesión: si el access venció, lo renueva una vez y reintenta. */
  async function call(path, opts = {}) {
    if (!auth) throw new ApiError(401, "Inicia sesión para continuar.");
    try {
      try {
        return await raw(path, { ...opts, token: auth.access });
      } catch (e) {
        if (e.status !== 401) throw e;
        await renew();
        return await raw(path, { ...opts, token: auth.access });
      }
    } catch (e) {
      // Cuenta bloqueada por el administrador: se cierra la sesión y se muestra el motivo.
      if (e.status === 403 && e.data.codigo === "bloqueado") { notice = e.message; setAuth(null); }
      throw e;
    }
  }

  const start = r => { setAuth(r); return r.usuario; };

  window.SFAccount = {
    ApiError,
    enabled: !!API,
    googleClientId: cfg.GOOGLE_CLIENT_ID || "",
    get user() { return auth && auth.usuario; },
    onChange(fn) { listeners.push(fn); },

    // Si el servidor pide confirmar el correo responde { pendiente: true } y todavía no hay sesión.
    register: (nombre, email, password) => raw("/api/auth/registro", { method: "POST", body: { nombre, email, password } }).then(r => (r.pendiente ? r : start(r))),
    verifyEmail: (email, codigo) => raw("/api/auth/verificar", { method: "POST", body: { email, codigo } }).then(start),
    resendCode: email => raw("/api/auth/reenviar", { method: "POST", body: { email } }),
    forgot: email => raw("/api/auth/olvide", { method: "POST", body: { email } }),
    resetPassword: (email, codigo, password) => raw("/api/auth/restablecer", { method: "POST", body: { email, codigo, password } }).then(start),
    login: (email, password) => raw("/api/auth/login", { method: "POST", body: { email, password } }).then(start),
    google: idToken => raw("/api/auth/google", { method: "POST", body: { idToken } }).then(start),
    apple: (idToken, nombre) => raw("/api/auth/apple", { method: "POST", body: { idToken, nombre } }).then(start),

    async logout() {
      const r = auth && auth.refresh;
      setAuth(null);
      if (r) raw("/api/auth/logout", { method: "POST", body: { refresh: r } }).catch(() => {});
    },
    async deleteAccount(password) {
      await call("/api/cuenta", { method: "DELETE", body: { confirmacion: "ELIMINAR", password } });
      setAuth(null);
    },
    refreshProfile: () => call("/api/cuenta").then(r => { if (auth) setAuth({ ...auth, usuario: r.usuario }); return r.usuario; }),

    /** Mensaje del último cierre de sesión forzado (por ejemplo, cuenta bloqueada). Se lee una vez. */
    takeNotice() { const n = notice; notice = ""; return n; },

    getData: () => call("/api/datos"),
    getAvisos: () => call("/api/avisos"),
    getPaquetes: () => call("/api/paquetes"),
    addPaquete: (name, color, img) => call("/api/paquetes", { method: "POST", body: { name, color, img } }),
    delPaquete: id => call("/api/paquetes/" + id, { method: "DELETE" }),
    sendSuggestion: (tipo, mensaje) => call("/api/sugerencias", { method: "POST", body: { tipo, mensaje } }),
    heartbeat: () => call("/api/latido", { method: "POST", body: {} }),
    sendEvents: eventos => call("/api/eventos", { method: "POST", body: { eventos } }),
    triviaBanco: desde => call(`/api/trivia/banco?desde=${Number(desde) || 0}`),
    triviaLote: (cat, lvl, ex) => call(`/api/trivia/lote?cat=${encodeURIComponent(cat)}&lvl=${encodeURIComponent(lvl)}&n=10&ex=${encodeURIComponent(ex)}`),
    triviaResponder: respuestas => call("/api/trivia/respuestas", { method: "POST", body: { respuestas } }),
    triviaResumen: () => call("/api/trivia/resumen"),
    triviaReiniciar: (cat, lvl) => call("/api/trivia/reiniciar", { method: "POST", body: { cat, lvl } }),
    putData: (datos, version) => call("/api/datos", { method: "PUT", body: { datos, version } }),
  };
})();
