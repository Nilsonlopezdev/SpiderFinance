/* Tutorial guiado: recorre la app resaltando cada parte con una explicación corta.
   Se abre solo la primera vez y se puede repetir desde Más → Configuración → Ver tutorial. */
"use strict";
(function () {
  const KEY = "sf.tour";
  const STEPS = [
    { page: "inicio", sel: ".hero", title: "Tu resumen del mes", text: "Aquí ves cuánto entra, cuánto sale y cuánto te queda. Los avisos de color te dicen si vas bien o si te estás pasando." },
    { page: "inicio", sel: "#monthBar", title: "Cambia de mes", text: "Con las flechas ves cualquier mes: los anteriores para revisar y los siguientes para planear." },
    { page: "ingresos", sel: '[data-act="add"]', title: "Registra lo que te llega", text: "Toca aquí para anotar un ingreso. Puede ser fijo cada mes (el sueldo) o adicional, de una sola vez." },
    { page: "obligaciones", sel: '[data-act="add"]', title: "Gastos y obligaciones", text: "Anota lo que pagas. Recurrente se repite cada mes (arriendo, servicios); puntual es solo esta vez. La app te avisa si las obligaciones se acercan a tus ingresos." },
    { page: "historial", sel: "#view .page", title: "Historial", text: "Todo lo que has registrado, mes a mes. Desde aquí puedes revisar y corregir movimientos." },
    { page: "mas", sel: '[data-to="objetivos"]', title: "Objetivos de ahorro", text: "Crea metas, haz aportes (o retíralos) y programa descuentos automáticos. Lo que ahorras baja tu dinero disponible, porque ya no es para gastar." },
    { page: "mas", sel: '[data-to="proyeccion"]', title: "Proyección y rachas", text: "La proyección anticipa cómo cerrará tu mes y las rachas cuentan cuántos meses seguidos llevas bien." },
    { page: "mas", sel: '[data-to="juego"]', title: "Trivia Friki", text: "Un minijuego de preguntas de anime, Spider-Verse, gamer, memes, motor, cine, fútbol e informática. Sube de nivel, gana títulos y compite en el Top." },
    { page: "mas", sel: '[data-to="sugerencias"]', title: "Buzón de sugerencias", text: "¿Algo falla o quieres una función nueva? Escríbenos aquí y te leemos." },
    { page: "mas", sel: '[data-to="ajustes"]', title: "Configuración", text: "Cambia moneda, alertas, estilo (clásico o moderno), modo día o noche y las animaciones. Aquí también puedes repetir este tutorial." },
    { page: "inicio", sel: "#tabs", title: "Listo", text: "Estas cinco pestañas son tu menú: Inicio, Ingresos, Obligaciones, Historial y Más. Tus datos se guardan solos en tu cuenta." },
  ];
  let i = -1, els = null, timer = null;
  const store = {
    get() { try { return localStorage.getItem(KEY); } catch (e) { return null; } },
    set(v) { try { localStorage.setItem(KEY, v); } catch (e) {} },
  };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const here = () => (location.hash.replace("#/", "") || "inicio");

  function build() {
    const root = document.createElement("div");
    root.id = "tour"; root.setAttribute("role", "dialog"); root.setAttribute("aria-modal", "true"); root.setAttribute("aria-label", "Tutorial");
    root.innerHTML = `<div class="tour-shield"></div><div class="tour-hl"></div><div class="tour-card"><div class="tour-dots"></div><h3></h3><p></p>
      <div class="tour-btns"><button type="button" class="tour-skip" data-t="skip">Saltar</button><span class="tour-sp"></span><button type="button" class="tour-back" data-t="back">Atrás</button><button type="button" class="tour-next" data-t="next">Siguiente</button></div></div>`;
    document.body.appendChild(root);
    root.addEventListener("click", e => {
      const b = e.target.closest("[data-t]"); if (!b) return;
      if (b.dataset.t === "next") go(i + 1); else if (b.dataset.t === "back") go(i - 1); else finish();
    });
    return { root, hl: root.querySelector(".tour-hl"), card: root.querySelector(".tour-card") };
  }

  function place() {
    if (!els) return;
    const s = STEPS[i], t = document.querySelector(s.sel), { hl, card } = els;
    const vw = window.innerWidth, vh = window.innerHeight, pad = 6;
    let r = t ? t.getBoundingClientRect() : { top: vh / 2, left: vw / 2, width: 0, height: 0 };
    hl.style.display = t ? "block" : "none";
    hl.style.top = r.top - pad + "px"; hl.style.left = r.left - pad + "px";
    hl.style.width = r.width + pad * 2 + "px"; hl.style.height = r.height + pad * 2 + "px";
    const ch = card.offsetHeight, below = vh - (r.top + r.height) - pad, above = r.top - pad;
    let top = below >= ch + 14 || below >= above ? r.top + r.height + pad + 12 : r.top - pad - 12 - ch;
    top = Math.max(10, Math.min(vh - ch - 10, top));
    if (!t) top = vh / 2 - ch / 2;
    card.style.top = top + "px";
    card.style.left = Math.max(10, (vw - Math.min(vw - 20, 360)) / 2) + "px";
  }

  function paint() {
    const s = STEPS[i], { card } = els;
    card.querySelector("h3").textContent = s.title;
    card.querySelector("p").textContent = s.text;
    card.querySelector(".tour-dots").innerHTML = STEPS.map((_, k) => `<i class="${k === i ? "on" : ""}"></i>`).join("");
    card.querySelector(".tour-back").hidden = i === 0;
    card.querySelector(".tour-next").textContent = i === STEPS.length - 1 ? "Terminar" : "Siguiente";
    card.querySelector(".tour-skip").hidden = i === STEPS.length - 1;
    const t = document.querySelector(s.sel);
    if (t) t.scrollIntoView({ block: "center", behavior: "auto" });
    place();
  }

  function go(n) {
    if (n < 0) return;
    if (n >= STEPS.length) { finish(); return; }
    i = n;
    const s = STEPS[n];
    if (here() !== s.page) {
      location.hash = "#/" + s.page;
      let tries = 0; // espera a que la pantalla nueva se dibuje
      const wait = () => { if (i !== n) return; if (document.querySelector(s.sel) || ++tries > 15) paint(); else setTimeout(wait, 60); };
      setTimeout(wait, 80);
    } else paint();
  }

  function start() {
    if (els) return;
    els = build();
    document.body.classList.add("tour-on");
    window.addEventListener("resize", place); window.addEventListener("scroll", place, true);
    document.addEventListener("keydown", onKey);
    timer = setInterval(place, 500);
    go(0);
  }
  function onKey(e) {
    if (e.key === "Escape") finish();
    else if (e.key === "ArrowRight" || e.key === "Enter") go(i + 1);
    else if (e.key === "ArrowLeft") go(i - 1);
  }
  function finish() {
    if (!els) return;
    store.set("1");
    clearInterval(timer); els.root.remove(); els = null; i = -1;
    document.body.classList.remove("tour-on");
    window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true);
    document.removeEventListener("keydown", onKey);
    if (here() !== "inicio") location.hash = "#/inicio";
    window.scrollTo(0, 0);
  }
  /* La primera vez que alguien llega a Inicio con su sesión abierta. */
  function maybe() {
    if (els || store.get() || here() !== "inicio" || document.body.classList.contains("is-auth")) return;
    setTimeout(() => { if (!els && !store.get() && here() === "inicio" && !document.body.classList.contains("is-auth") && document.querySelector(".hero")) start(); }, 900);
  }
  window.SFTour = { start, maybe };
})();
