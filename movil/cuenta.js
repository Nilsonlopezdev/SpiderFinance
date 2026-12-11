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
    try {
      res = await fetch(API + path, {
        method,
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      throw new ApiError(0, "No hay conexión con el servidor. Revisa tu internet.");
    }
    if (res.status === 204) return null;
    let data = null;
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) throw new ApiError(res.status, (data && data.error) || "Algo salió mal. Inténtalo de nuevo.", data);
    return data;
  }

  function renew() {
    if (!refreshing) {
      refreshing = raw("/api/auth/refresh", { method: "POST", body: { refresh: auth && auth.refresh } })
        .then(r => { setAuth(r); return r; })
        .catch(e => { if (e.status === 401) setAuth(null); throw e; })
        .finally(() => { refreshing = null; });
    }
    return refreshing;
  }

  /** Petición con sesión: si el access venció, lo renueva una vez y reintenta. */
  async function call(path, opts = {}) {
    if (!auth) throw new ApiError(401, "Inicia sesión para continuar.");
    try {
      return await raw(path, { ...opts, token: auth.access });
    } catch (e) {
      if (e.status !== 401) throw e;
      await renew();
      return raw(path, { ...opts, token: auth.access });
    }
  }

  const start = r => { setAuth(r); return r.usuario; };

  window.SFAccount = {
    ApiError,
    enabled: !!API,
    googleClientId: cfg.GOOGLE_CLIENT_ID || "",
    get user() { return auth && auth.usuario; },
    onChange(fn) { listeners.push(fn); },

    register: (nombre, email, password) => raw("/api/auth/registro", { method: "POST", body: { nombre, email, password } }).then(start),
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

    getData: () => call("/api/datos"),
    putData: (datos, version) => call("/api/datos", { method: "PUT", body: { datos, version } }),
  };
})();
