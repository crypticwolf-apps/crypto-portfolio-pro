// =============================================================================
// graficos.js - Muestreo de puntos del historial, la capa tactil de los
// graficos de area (Inicio y ficha: valor y fecha al tocar o pasar el raton)
// y la carga diferida de Chart.js (solo para el grafico del PDF). La
// distribucion de Analitica es un anillo SVG propio (analitica.js).
// =============================================================================

async function ensureChartJs() {
  if (typeof window.Chart !== "undefined") return window.Chart;
  await loadExternalScript(CHART_JS_URL);
  return window.Chart;
}

// El histórico puede tener miles de puntos; para el gráfico basta una muestra.
function downsampleHistoryPoints(points, maxPoints = 480) {
  if (points.length <= maxPoints) {
    return points;
  }

  const stride = Math.ceil(points.length / maxPoints);
  const sampled = points.filter((_, index) => index % stride === 0);
  if (sampled[sampled.length - 1] !== points[points.length - 1]) {
    sampled.push(points[points.length - 1]);
  }
  return sampled;
}

// Distribucion de Analitica: anillo SVG y mapa de la cartera (en
// analitica.js). Chart.js ya solo se carga para el grafico del PDF.
function updateCharts(snapshot) {
  renderAnalyticsDonut(snapshot);
  renderMapaCartera(snapshot);
  renderCalendario(snapshot);
  renderRepartoTiempo(snapshot);
}

// ── Graficos que se pueden tocar ──
// Tocando y arrastrando (o pasando el raton, o con las flechas del teclado)
// aparece una linea vertical con el punto y una etiqueta con el valor y la
// fecha de ese momento. Mientras se mira, el grafico no se redibuja (los
// precios en vivo lo moverian bajo el dedo): se redibuja al soltar.
const GRAFICO_TACTIL_MS = 2500; // en tactil, la etiqueta sigue a la vista tras soltar
const graficosTactiles = new WeakMap(); // caja -> estado

// grafico: lo que devuelve areaChartSvg. opciones.valor(punto) da el texto
// del valor; opciones.extra(punto, primero) un dato opcional (por ejemplo el
// cambio desde el inicio del periodo, como { texto, tono }).
function dibujarGrafico(box, grafico, opciones = {}) {
  const estado = estadoGraficoTactil(box);
  if (estado.indice != null) {
    estado.pendiente = () => dibujarGrafico(box, grafico, opciones);
    return;
  }
  box.innerHTML = grafico.html;
  estado.grafico = grafico;
  estado.opciones = opciones;
}

function estadoGraficoTactil(box) {
  let estado = graficosTactiles.get(box);
  if (estado) {
    return estado;
  }
  estado = { grafico: null, opciones: {}, indice: null, pendiente: null, temporizador: null };
  graficosTactiles.set(box, estado);
  box.classList.add("es-tactil");
  box.tabIndex = 0;
  box.setAttribute("aria-label", t("grafico.ayuda"));

  const desdePuntero = (event) => {
    const svg = box.querySelector("svg");
    const g = estado.grafico;
    if (!svg || !g) {
      return null;
    }
    const caja = svg.getBoundingClientRect();
    if (!caja.width) {
      return null;
    }
    const x = ((event.clientX - caja.left) / caja.width) * g.width;
    let mejor = 0;
    g.xy.forEach((p, i) => {
      if (Math.abs(p[0] - x) < Math.abs(g.xy[mejor][0] - x)) {
        mejor = i;
      }
    });
    return mejor;
  };
  const mover = (event) => {
    const indice = desdePuntero(event);
    if (indice != null) {
      window.clearTimeout(estado.temporizador);
      mostrarCursorGrafico(box, estado, indice);
    }
  };

  box.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    mover(event);
  });
  box.addEventListener("pointermove", (event) => {
    // Con raton basta pasar por encima; en tactil, solo con el dedo puesto.
    if (event.pointerType === "mouse" || estado.indice != null) {
      mover(event);
    }
  });
  box.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "mouse") {
      ocultarCursorGrafico(box, estado);
    }
  });
  box.addEventListener("pointerup", (event) => {
    if (event.pointerType !== "mouse") {
      window.clearTimeout(estado.temporizador);
      estado.temporizador = window.setTimeout(() => ocultarCursorGrafico(box, estado), GRAFICO_TACTIL_MS);
    }
  });
  // Deslizar en vertical es desplazar la pagina: el navegador cancela el gesto.
  box.addEventListener("pointercancel", () => ocultarCursorGrafico(box, estado));
  box.addEventListener("keydown", (event) => {
    const total = estado.grafico?.xy.length || 0;
    if (!total || !box.querySelector("svg")) {
      return;
    }
    const actual = estado.indice ?? total - 1;
    const destino = {
      ArrowLeft: Math.max(0, actual - 1),
      ArrowRight: Math.min(total - 1, actual + 1),
      Home: 0,
      End: total - 1
    }[event.key];
    if (destino != null) {
      event.preventDefault();
      mostrarCursorGrafico(box, estado, destino);
    } else if (event.key === "Escape" && estado.indice != null) {
      ocultarCursorGrafico(box, estado);
    }
  });
  box.addEventListener("blur", () => ocultarCursorGrafico(box, estado));
  return estado;
}

function formatoFechaGrafico(at, span) {
  const opciones = span <= 100 * 24 * 60 * 60 * 1000
    ? { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }
    : { day: "numeric", month: "short", year: "numeric" };
  try {
    return intlFormatter("date", getUiLocale(), opciones).format(new Date(at));
  } catch {
    return new Date(at).toLocaleString();
  }
}

function mostrarCursorGrafico(box, estado, indice) {
  const g = estado.grafico;
  const svg = box.querySelector("svg");
  if (!g || !svg || !g.puntos[indice]) {
    return;
  }
  estado.indice = indice;
  const [x, y] = g.xy[indice];
  const ns = "http://www.w3.org/2000/svg";
  let linea = svg.querySelector(".grafico-cursor-linea");
  let punto = svg.querySelector(".grafico-cursor-punto");
  if (!linea) {
    linea = document.createElementNS(ns, "line");
    linea.setAttribute("class", "grafico-cursor-linea");
    punto = document.createElementNS(ns, "circle");
    punto.setAttribute("class", "grafico-cursor-punto");
    punto.setAttribute("r", "5");
    svg.append(linea, punto);
  }
  linea.setAttribute("x1", x.toFixed(1));
  linea.setAttribute("x2", x.toFixed(1));
  linea.setAttribute("y1", "0");
  linea.setAttribute("y2", String(g.height));
  punto.setAttribute("cx", x.toFixed(1));
  punto.setAttribute("cy", y.toFixed(1));
  box.classList.add("con-cursor");

  let etiqueta = box.querySelector(".grafico-etiqueta");
  if (!etiqueta) {
    etiqueta = document.createElement("div");
    etiqueta.className = "grafico-etiqueta";
    etiqueta.setAttribute("role", "status");
    etiqueta.setAttribute("aria-live", "polite");
    box.appendChild(etiqueta);
  }
  const p = g.puntos[indice];
  const primero = g.puntos[0];
  const span = g.puntos[g.puntos.length - 1].at - primero.at;
  const valor = estado.opciones.valor ? estado.opciones.valor(p) : String(p.value);
  const extra = estado.opciones.extra ? estado.opciones.extra(p, primero) : null;
  const segunda = g.segunda && estado.opciones.valor2 && Number.isFinite(g.segunda[indice])
    ? estado.opciones.valor2(g.segunda[indice])
    : "";
  const tercera = g.tercera && estado.opciones.valor3 && Number.isFinite(g.tercera[indice])
    ? estado.opciones.valor3(g.tercera[indice])
    : "";
  const detalle = estado.opciones.detalle ? estado.opciones.detalle(p) : "";
  etiqueta.innerHTML = `
    <strong>${escapeHtml(valor)}${extra ? ` <span class="${escapeHtml(extra.tono || "")}">${escapeHtml(extra.texto)}</span>` : ""}</strong>
    ${segunda ? `<small class="grafico-etiqueta-segunda">${escapeHtml(segunda)}</small>` : ""}
    ${tercera ? `<small class="grafico-etiqueta-tercera">${escapeHtml(tercera)}</small>` : ""}
    ${detalle ? `<small class="grafico-etiqueta-segunda">${escapeHtml(detalle)}</small>` : ""}
    <small>${escapeHtml(formatoFechaGrafico(p.at, span))}</small>`;
  // La etiqueta va al lado de la linea (a la derecha en la mitad izquierda y
  // al reves), sin salirse de la caja.
  const escala = svg.getBoundingClientRect().width / g.width || 1;
  const xPx = x * escala;
  const ancho = etiqueta.offsetWidth;
  const anchoCaja = box.clientWidth;
  const izquierda = xPx < anchoCaja / 2 ? xPx + 10 : xPx - 10 - ancho;
  etiqueta.style.left = `${Math.max(0, Math.min(anchoCaja - ancho, izquierda))}px`;
}

function ocultarCursorGrafico(box, estado) {
  window.clearTimeout(estado.temporizador);
  if (estado.indice == null) {
    return;
  }
  estado.indice = null;
  box.classList.remove("con-cursor");
  box.querySelector(".grafico-etiqueta")?.remove();
  box.querySelectorAll(".grafico-cursor-linea, .grafico-cursor-punto").forEach((el) => el.remove());
  const pendiente = estado.pendiente;
  estado.pendiente = null;
  if (pendiente) {
    pendiente();
  }
}

// ── Mini grafico de 7 dias (lista de activos y tabla) ──
// Precios cada hora de CoinGecko reducidos a ~42 puntos (uno cada 4 h) con 6
// cifras: lo justo para la forma, y poco que guardar.
function compactarMiniGrafico(precios) {
  const lista = (Array.isArray(precios) ? precios : []).map(Number).filter((v) => Number.isFinite(v) && v > 0);
  if (lista.length < 2) {
    return [];
  }
  const paso = Math.max(1, Math.floor(lista.length / 42));
  const out = lista.filter((_, i) => i % paso === 0);
  if (out[out.length - 1] !== lista[lista.length - 1]) {
    out.push(lista[lista.length - 1]);
  }
  return out.map((v) => Number(v.toPrecision(6)));
}

// Linea verde si la semana sube y roja si baja. Sin datos, nada.
function miniGraficoSvg(valores, { ancho = 56, alto = 26, clase = "" } = {}) {
  const v = Array.isArray(valores) ? valores.filter((x) => Number.isFinite(x)) : [];
  if (v.length < 2) {
    return clase ? `<span class="${clase} mini-grafico-vacio" aria-hidden="true"></span>` : "";
  }
  let min = Infinity;
  let max = -Infinity;
  v.forEach((x) => { if (x < min) min = x; if (x > max) max = x; });
  const rango = max - min || Math.abs(max) * 0.01 || 1;
  const margen = 2;
  const puntos = v.map((x, i) => `${(margen + (i / (v.length - 1)) * (ancho - margen * 2)).toFixed(1)},${(margen + (1 - (x - min) / rango) * (alto - margen * 2)).toFixed(1)}`).join(" ");
  const tono = v[v.length - 1] >= v[0] ? "sube" : "baja";
  return `<svg class="mini-grafico ${tono} ${clase}" viewBox="0 0 ${ancho} ${alto}" width="${ancho}" height="${alto}" aria-hidden="true" focusable="false"><polyline points="${puntos}" fill="none"></polyline></svg>`;
}

// ── Velas (ficha) ──
// Una vela por periodo: mecha del minimo al maximo y cuerpo de la apertura al
// cierre, verde si cierra por encima y roja si cierra por debajo. Devuelve lo
// mismo que areaChartSvg para la capa tactil (el punto es el cierre).
const VELAS_MAX = 120;
function velasSvg(velas, ancho, { height = 150, label = "" } = {}) {
  const lista = velas.slice(-VELAS_MAX);
  let min = Infinity;
  let max = -Infinity;
  lista.forEach((v) => { if (v.l < min) min = v.l; if (v.h > max) max = v.h; });
  if (!(max > min)) {
    const pad = Math.max(Math.abs(max) * 0.01, 1e-9);
    min -= pad;
    max += pad;
  }
  const top = 10;
  const bottom = 8;
  const yDe = (v) => top + (1 - (v - min) / (max - min)) * (height - top - bottom);
  const hueco = (ancho - 8) / lista.length;
  const cuerpo = Math.max(1, Math.min(14, hueco * 0.62));
  const xDe = (i) => 4 + hueco * (i + 0.5);
  const partes = lista.map((v, i) => {
    const x = xDe(i).toFixed(1);
    const arriba = yDe(Math.max(v.o, v.c));
    const abajo = yDe(Math.min(v.o, v.c));
    return `<g class="vela ${v.c >= v.o ? "sube" : "baja"}"><line x1="${x}" x2="${x}" y1="${yDe(v.h).toFixed(1)}" y2="${yDe(v.l).toFixed(1)}"></line><rect x="${(xDe(i) - cuerpo / 2).toFixed(1)}" y="${arriba.toFixed(1)}" width="${cuerpo.toFixed(1)}" height="${Math.max(1, abajo - arriba).toFixed(1)}" rx="${Math.min(1.5, cuerpo / 4).toFixed(1)}"></rect></g>`;
  }).join("");
  return {
    html: `<svg class="grafico-velas" viewBox="0 0 ${ancho} ${height}" width="${ancho}" height="${height}" role="img" aria-label="${escapeHtml(label)}">${partes}</svg>`,
    puntos: lista.map((v) => ({ at: v.at, value: v.c, vela: v })),
    xy: lista.map((v, i) => [xDe(i), yDe(v.c)]),
    width: ancho,
    height,
    segunda: null,
    tercera: null
  };
}

// ── Botones bajo los graficos: velas (ficha) y pantalla completa ──
const ICONO_PANTALLA_COMPLETA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
const ICONO_VELAS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3v18M17 3v18"/><rect x="4.5" y="7" width="5" height="8" rx="1"/><rect x="14.5" y="5" width="5" height="10" rx="1"/></svg>';
const ICONO_CERRAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';

function herramientasGraficoHtml(tipo, row = null, { completa = true } = {}) {
  const velas = tipo === "ficha" && row?.coinId
    ? `<button type="button" class="boton-grafico" data-grafico-velas aria-pressed="${state.prefs.fichaVelas ? "true" : "false"}" aria-label="${escapeHtml(t("graficos.velas"))}" title="${escapeHtml(t("graficos.velas"))}">${ICONO_VELAS}</button>`
    : "";
  const ampliar = completa
    ? `<button type="button" class="boton-grafico" data-grafico-completo="${tipo}" aria-label="${escapeHtml(t("graficos.pantallaCompleta"))}" title="${escapeHtml(t("graficos.pantallaCompleta"))}">${ICONO_PANTALLA_COMPLETA}</button>`
    : "";
  return `<span class="leyenda-herramientas">${velas}${ampliar}</span>`;
}

// ── Grafico a pantalla completa ──
// El del saldo o el de la ficha, ocupando toda la pantalla (mas facil de leer
// al tocarlo), con su leyenda y sus periodos. Se cierra con la X o Escape.
const graficoCompleto = { tipo: null, nodo: null, volverFoco: null, temporizador: null };

function abrirGraficoCompleto(tipo) {
  cerrarGraficoCompleto();
  const nodo = document.createElement("div");
  nodo.className = "grafico-completo";
  nodo.setAttribute("role", "dialog");
  nodo.setAttribute("aria-modal", "true");
  nodo.setAttribute("aria-labelledby", "graficoCompletoTitulo");
  const rangos = tipo === "saldo"
    ? dom.rangoSaldo?.innerHTML || ""
    : DETAIL_RANGES.map((r) => `<button type="button" data-detail-range="${r.key}" aria-pressed="false">${escapeHtml(t(r.labelKey))}</button>`).join("");
  nodo.innerHTML = `
    <div class="grafico-completo-cabecera">
      <div class="grafico-completo-titulos"><strong id="graficoCompletoTitulo"></strong><small data-completo="valor"></small></div>
      <button type="button" class="boton-icono" data-cerrar-completo aria-label="${escapeHtml(t("graficos.cerrar"))}">${ICONO_CERRAR}</button>
    </div>
    <div class="grafico-completo-caja grafico-saldo"></div>
    <p class="grafico-leyenda" data-completo="leyenda"></p>
    <div class="segmentado en-tarjeta grafico-completo-rangos" role="group" aria-label="${escapeHtml(t("inicio.rangoAria"))}">${rangos}</div>`;
  graficoCompleto.tipo = tipo;
  graficoCompleto.nodo = nodo;
  graficoCompleto.volverFoco = document.activeElement;
  document.body.appendChild(nodo);
  document.body.classList.add("con-grafico-completo");
  redibujarGraficoCompleto(tipo);
  nodo.querySelector("[data-cerrar-completo]")?.focus();
}

function cerrarGraficoCompleto() {
  if (!graficoCompleto.nodo) {
    return;
  }
  graficoCompleto.nodo.remove();
  document.body.classList.remove("con-grafico-completo");
  const foco = graficoCompleto.volverFoco;
  graficoCompleto.tipo = null;
  graficoCompleto.nodo = null;
  graficoCompleto.volverFoco = null;
  if (foco && foco.isConnected) {
    foco.focus();
  }
}

function redibujarGraficoCompleto(tipo) {
  const nodo = graficoCompleto.nodo;
  if (!nodo || graficoCompleto.tipo !== tipo) {
    return;
  }
  const caja = nodo.querySelector(".grafico-completo-caja");
  const ancho = Math.max(200, Math.round(caja.clientWidth || window.innerWidth - 32));
  const alto = Math.max(160, Math.round(caja.clientHeight || window.innerHeight - 200));
  const titulo = nodo.querySelector("#graficoCompletoTitulo");
  const valor = nodo.querySelector("[data-completo='valor']");
  const leyenda = nodo.querySelector("[data-completo='leyenda']");
  if (tipo === "saldo") {
    const datos = datosGraficoSaldo();
    setText(titulo, t("graficos.saldoTotal"));
    setText(valor, maskedCurrency(buildSnapshot().totals.currentValue));
    nodo.querySelectorAll("[data-rango]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.rango === state.prefs.homeRange ? "true" : "false"));
    pintarHtml(leyenda, document.getElementById("leyendaSaldo")?.querySelector(".leyenda-items")?.outerHTML || "");
    if (!datos) {
      pintarHtml(caja, `<div class="grafico-vacio">${escapeHtml(t("inicio.graficoVacio"))}</div>`);
      return;
    }
    dibujarGrafico(caja, areaChartSvg(datos.points, ancho, { height: alto, label: t("inicio.graficoAria"), id: "graficoCompletoRelleno", segunda: datos.invertido, tercera: datos.btc }), opcionesGraficoSaldo());
    return;
  }
  const row = getRowById(state.detailRowId);
  if (!row) {
    cerrarGraficoCompleto();
    return;
  }
  setText(titulo, assetDisplayName(row));
  const precio = computeRowMetrics(row).currentPrice;
  setText(valor, precio > 0 ? formatCurrency(precio, getPriceDigits(precio)) : "--");
  nodo.querySelectorAll("[data-detail-range]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.detailRange === state.detailRange ? "true" : "false"));
  const resultado = graficoFicha(row, ancho, alto, "graficoCompletoFicha");
  pintarHtml(leyenda, resultado ? `<span class="leyenda-items">${resultado.leyenda.join("")}</span>${herramientasGraficoHtml("ficha", row, { completa: false })}` : "");
  if (!resultado) {
    pintarHtml(caja, `<div class="grafico-vacio">${escapeHtml(t("charts.emptyHistory"))}</div>`);
    return;
  }
  dibujarGrafico(caja, resultado.grafico, resultado.opciones);
}

function bindGraficos() {
  document.addEventListener("click", (event) => {
    const objetivo = event.target;
    if (!(objetivo instanceof Element)) {
      return;
    }
    const completo = objetivo.closest("[data-grafico-completo]");
    if (completo) {
      abrirGraficoCompleto(completo.dataset.graficoCompleto);
      return;
    }
    if (objetivo.closest("[data-cerrar-completo]")) {
      cerrarGraficoCompleto();
      return;
    }
    if (objetivo.closest("[data-comparar-btc]")) {
      state.prefs.compararBtc = !state.prefs.compararBtc;
      savePreferences();
      renderHomeChart(null, { medir: true });
      redibujarGraficoCompleto("saldo");
      return;
    }
    if (objetivo.closest("[data-grafico-velas]")) {
      state.prefs.fichaVelas = !state.prefs.fichaVelas;
      savePreferences();
      const row = getRowById(state.detailRowId);
      if (row) {
        renderDetailChart(row);
      }
      redibujarGraficoCompleto("ficha");
      return;
    }
    // Periodos dentro de la pantalla completa.
    if (graficoCompleto.nodo && graficoCompleto.nodo.contains(objetivo)) {
      const rango = objetivo.closest("[data-rango]");
      if (rango && APARIENCIA.rangos.includes(rango.dataset.rango)) {
        state.prefs.homeRange = rango.dataset.rango;
        savePreferences();
        renderMainValueCard(buildSnapshot());
        redibujarGraficoCompleto("saldo");
        return;
      }
      const rangoFicha = objetivo.closest("[data-detail-range]");
      if (rangoFicha) {
        state.detailRange = rangoFicha.dataset.detailRange;
        renderAssetDetail();
        redibujarGraficoCompleto("ficha");
      }
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && graficoCompleto.nodo) {
      event.stopPropagation();
      cerrarGraficoCompleto();
    }
  }, true);
  window.addEventListener("resize", () => {
    if (!graficoCompleto.nodo) {
      return;
    }
    window.clearTimeout(graficoCompleto.temporizador);
    graficoCompleto.temporizador = window.setTimeout(() => redibujarGraficoCompleto(graficoCompleto.tipo), 120);
  });
}

// ── Areas apiladas (reparto en el tiempo) ──
// capas: [{ color, pcts }] de abajo arriba, con los mismos instantes; cada
// instante suma 100. Devuelve el SVG y la x de cada instante (capa tactil).
function areasApiladasSvg(instantes, capas, ancho, alto, label = "") {
  const n = instantes.length;
  const primero = instantes[0];
  const span = Math.max(1, instantes[n - 1] - primero);
  const xDe = (at) => ((at - primero) / span) * ancho;
  const yDe = (pct) => alto - (pct / 100) * alto;
  const base = new Array(n).fill(0);
  const caminos = capas.map((capa) => {
    const abajo = base.slice();
    const arriba = base.map((b, i) => b + (capa.pcts[i] || 0));
    arriba.forEach((v, i) => { base[i] = v; });
    const ida = instantes.map((at, i) => `${i ? "L" : "M"}${xDe(at).toFixed(1)} ${yDe(arriba[i]).toFixed(1)}`).join(" ");
    const vuelta = instantes.map((at, i) => [at, i]).reverse().map(([at, i]) => `L${xDe(at).toFixed(1)} ${yDe(abajo[i]).toFixed(1)}`).join(" ");
    return `<path d="${ida} ${vuelta} Z" style="fill:${capa.color}"></path>`;
  }).join("");
  return {
    html: `<svg class="areas-apiladas" viewBox="0 0 ${ancho} ${alto}" width="${ancho}" height="${alto}" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(label)}">${caminos}</svg>`,
    xs: instantes.map((at) => xDe(at))
  };
}
