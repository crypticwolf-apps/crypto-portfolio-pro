// =============================================================================
// utilidades.js - Piezas comunes sin estado propio: traduccion (t), formato de
// numeros, monedas y fechas, parseo, escapeHtml, portapapeles, avisos
// (toasts) y carga de librerias externas del CDN.
// =============================================================================

const scriptLoadCache = new Map();
function loadExternalScript(url) {
  if (scriptLoadCache.has(url)) {
    return scriptLoadCache.get(url);
  }
  const promise = new Promise((resolve, reject) => {
    const tag = document.createElement("script");
    tag.src = url;
    tag.async = true;
    tag.onload = () => resolve();
    tag.onerror = () => {
      scriptLoadCache.delete(url);
      reject(new Error(`Failed to load ${url}`));
    };
    document.head.appendChild(tag);
  });
  scriptLoadCache.set(url, promise);
  return promise;
}

function t(key, vars = {}) {
  const language = state?.prefs?.language && TRANSLATIONS[state.prefs.language]
    ? state.prefs.language
    : "es";
  const template = TRANSLATIONS[language]?.[key] ?? TRANSLATIONS.es?.[key] ?? key;

  return String(template).replace(/\{(\w+)\}/g, (_, token) => String(vars[token] ?? ""));
}

function getUiLocale() {
  return UI_LOCALES[state.prefs.language] || UI_LOCALES.es || "es-ES";
}

function setDefaultMessages() {
  state.apiMeta = t("status.syncManual");
  state.saveMessage = t("status.noPendingChanges");
  state.lastSyncLabel = t("status.noSyncYet");
}

function translateStaticContent() {
  document.documentElement.lang = state.prefs.language || "es";
  document.title = t("document.title");

  document.querySelectorAll("[data-i18n]").forEach((node) => {
    node.textContent = t(node.dataset.i18n);
  });

  document.querySelectorAll("[data-i18n-placeholder]").forEach((node) => {
    node.setAttribute("placeholder", t(node.dataset.i18nPlaceholder));
  });

  document.querySelectorAll("[data-i18n-aria-label]").forEach((node) => {
    node.setAttribute("aria-label", t(node.dataset.i18nAriaLabel));
  });

  const footerTitle = document.querySelector(".footer-copy h2");
  if (footerTitle) {
    footerTitle.textContent = t("footer.title");
  }

  renderPortfolioIdentity();
}

// "hace X" / "en X" para etiquetas de frescura de datos.
function formatRelativeTime(timestampMs, future = false) {
  const delta = future ? timestampMs - Date.now() : Date.now() - timestampMs;
  if (!Number.isFinite(delta)) {
    return "--";
  }
  if (delta < 60 * 1000) {
    return future ? t("time.soon") : t("time.now");
  }
  const minutes = Math.floor(delta / 60000);
  if (minutes < 60) {
    return t(future ? "time.inMinutes" : "time.minutes", { n: minutes });
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return t(future ? "time.inHours" : "time.hours", { n: hours });
  }
  return t("time.days", { n: Math.floor(hours / 24) });
}

function sanitizeFilenamePart(value) {
  const fallback = sanitizePdfText(t("portfolio.defaultName")).toLowerCase().replace(/\s+/g, "-");
  const cleaned = sanitizePdfText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || fallback || "portfolio";
}

function isOffline() {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function isMobileViewport() {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 768px)").matches;
}

async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Sin permiso o contexto no seguro: se intenta el fallback clásico.
  }

  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    return copied;
  } catch {
    return false;
  }
}

function setApiState(status, meta) {
  state.apiStatus = status;
  state.apiMeta = meta;
  if (status === "connected") {
    state.lastSyncLabel = t("status.lastSync", { time: formatClock(new Date()) });
  }
  renderStatusCards();
}

function setLoader(visible, label = t("loader.syncMarket")) {
  state.syncing = visible;
  dom.appLoader.classList.toggle("is-visible", visible);
  dom.appLoader.setAttribute("aria-hidden", visible ? "false" : "true");
  dom.loaderText.textContent = label;
}

function updateSaveMessage(message) {
  state.saveMessage = message;
  renderStatusCards();
}

function showToast(title, detail, tone = "neutral") {
  const icons = {
    positive: '<svg viewBox="0 0 20 20" fill="none"><circle cx="10" cy="10" r="9" stroke="currentColor" stroke-width="1.5"/><path d="M6 10.5l2.5 2.5L14 7.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    negative: '<svg viewBox="0 0 20 20" fill="none"><circle cx="10" cy="10" r="9" stroke="currentColor" stroke-width="1.5"/><path d="M7 7l6 6M13 7l-6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    warning: '<svg viewBox="0 0 20 20" fill="none"><path d="M10 2L1 18h18L10 2z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M10 8v4M10 14.5v.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    neutral: '<svg viewBox="0 0 20 20" fill="none"><circle cx="10" cy="10" r="9" stroke="currentColor" stroke-width="1.5"/><path d="M10 6v5M10 13.5v.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
  };
  // Guardar, borrar o registrar algo son confirmaciones rutinarias: molesta
  // que tapen media pantalla cuatro segundos. Se reducen a una linea breve.
  // Los avisos y errores mantienen la tarjeta completa: ahi el detalle importa.
  const breve = tone === "positive" || tone === "neutral";
  const toast = document.createElement("article");
  toast.className = `toast ${tone}${breve ? " is-compact" : ""}`;
  toast.innerHTML = breve
    ? `
    <span class="toast-icon">${icons[tone] || icons.neutral}</span>
    <div class="toast-content"><strong>${escapeHtml(title)}</strong></div>
  `
    : `
    <span class="toast-icon">${icons[tone] || icons.neutral}</span>
    <div class="toast-content">
      <strong>${escapeHtml(title)}</strong>
      <p>${escapeHtml(detail)}</p>
    </div>
    <div class="toast-progress"></div>
  `;
  // Solo se mantiene el ultimo aviso rutinario: encadenar acciones no debe
  // apilar carteles uno encima de otro.
  if (breve) {
    dom.toastStack.querySelectorAll(".toast.is-compact").forEach((viejo) => viejo.remove());
  }
  dom.toastStack.appendChild(toast);

  window.setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateX(40px)";
    toast.style.transition = "opacity 0.2s, transform 0.2s";
    window.setTimeout(() => toast.remove(), 200);
  }, breve ? 1600 : 4200);
}

function downloadTextFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function sanitizeNumericInput(value) {
  const cleaned = String(value).replace(/,/g, ".").replace(/[^\d.]/g, "");
  const parts = cleaned.split(".");
  if (parts.length <= 1) {
    return cleaned;
  }
  return `${parts.shift()}.${parts.join("")}`;
}

function normalizeNumericString(value) {
  const sanitized = sanitizeNumericInput(value);
  if (!sanitized) {
    return "";
  }

  const numeric = Number.parseFloat(sanitized);
  if (!Number.isFinite(numeric) || numeric < 0) {
    return "";
  }

  return numeric.toString();
}

function parseDecimal(value) {
  const numeric = Number.parseFloat(String(value).replace(",", "."));
  if (!Number.isFinite(numeric) || numeric < 0) {
    return 0;
  }
  return numeric;
}

// Ajuste "Mostrar decimales" apagado: los importes de 10 o mas van sin
// centimos. Los precios con mas cifras (getPriceDigits) no se tocan.
function currencyFractionDigits(value, digits) {
  if (digits === 2 && state.prefs.decimals === false && Math.abs(value || 0) >= 10) {
    return 0;
  }
  return digits;
}

// Crear un Intl.NumberFormat/DateTimeFormat es caro (cada importe de la app
// creaba el suyo, cientos por segundo con precios en vivo): se crea una vez
// por idioma y opciones y se reutiliza.
const intlFormatters = new Map();
function intlFormatter(kind, locale, options) {
  const key = `${kind}|${locale}|${JSON.stringify(options)}`;
  let formatter = intlFormatters.get(key);
  if (!formatter) {
    formatter = kind === "date"
      ? new Intl.DateTimeFormat(locale, options)
      : new Intl.NumberFormat(locale, options);
    intlFormatters.set(key, formatter);
  }
  return formatter;
}

function currencyFormatter(digits) {
  const meta = CURRENCY_META[state.prefs.currency] || CURRENCY_META.usd;
  return intlFormatter("number", getUiLocale() || meta.locale, {
    style: "currency",
    currency: meta.code,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  });
}

function formatCurrency(value, digits = 2) {
  return currencyFormatter(currencyFractionDigits(value, digits)).format(value || 0);
}

// Importe partido en dos para el saldo grande: la parte principal (signo y
// entero, con el simbolo si va delante) y el resto (decimales y simbolo si
// va detras), que se pinta mas pequeno. Une las dos y sale formatCurrency.
function moneyParts(value, digits = 2) {
  // Por debajo de 1 las cifras que importan son los decimales (0,00001 PEPE):
  // no se parte, todo va en grande.
  if (Math.abs(value || 0) < 1) {
    return { main: formatCurrency(value, digits), rest: "" };
  }
  const parts = currencyFormatter(currencyFractionDigits(value, digits)).formatToParts(value || 0);
  let last = -1;
  parts.forEach((part, index) => {
    if (part.type === "integer" || part.type === "group") {
      last = index;
    }
  });
  return {
    main: parts.slice(0, last + 1).map((part) => part.value).join(""),
    rest: parts.slice(last + 1).map((part) => part.value).join("")
  };
}

function formatCompactCurrency(value) {
  const meta = CURRENCY_META[state.prefs.currency] || CURRENCY_META.usd;
  return intlFormatter("number", getUiLocale() || meta.locale, {
    style: "currency",
    currency: meta.code,
    notation: "compact",
    maximumFractionDigits: 1
  }).format(value || 0);
}

function formatSignedCurrency(value) {
  const absolute = formatCurrency(Math.abs(value));
  if (value > 0) {
    return `+${absolute}`;
  }
  if (value < 0) {
    return `-${absolute}`;
  }
  return absolute;
}

function formatPercent(value) {
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function formatSignedPercent(value) {
  return `${value >= 0 ? "+" : ""}${Number(value || 0).toFixed(2)}%`;
}

function formatNumber(value, digits = 2) {
  return intlFormatter("number", getUiLocale(), {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits
  }).format(value || 0);
}

function formatEditableNumber(value) {
  if (!Number.isFinite(value) || value <= 0) {
    return "";
  }

  const digits = getPriceDigits(value);
  return Number(value.toFixed(digits)).toString();
}

// Decimales para un precio en una linea de resumen: sin centimos desde 100
// y solo los que hacen falta en precios pequenos (0,0000123).
function digitosPrecioCorto(price) {
  if (!(price > 0)) {
    return 2;
  }
  if (price >= 100) {
    return 0;
  }
  if (price >= 1) {
    return 2;
  }
  if (price >= 0.01) {
    return 4;
  }
  return Math.min(10, Math.ceil(-Math.log10(price)) + 2);
}

function getPriceDigits(price) {
  if (price >= 1000) {
    return 2;
  }
  if (price >= 1) {
    return 4;
  }
  if (price >= 0.01) {
    return 6;
  }
  return 8;
}

// Fecha valida o null (una fecha invalida hace fallar Intl.DateTimeFormat).
function validDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatClock(value) {
  const date = validDate(value);
  if (!date) {
    return "--";
  }
  return intlFormatter("date", getUiLocale(), {
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

function formatDateTime(value) {
  const date = validDate(value);
  if (!date) {
    return "--";
  }
  return intlFormatter("date", getUiLocale(), {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

function assetDisplayName(row) {
  return row.symbol || row.resolvedName || row.crypto || t("table.columns.asset");
}

function toneClass(value) {
  if (value > 0) {
    return "positive";
  }
  if (value < 0) {
    return "negative";
  }
  return "neutral";
}

function toneClassForStatus(status) {
  if (status === "connected") {
    return "positive";
  }
  if (status === "error") {
    return "negative";
  }
  if (status === "syncing" || status === "offline") {
    return "warning";
  }
  return "neutral";
}

function readableApiStatus(status) {
  if (status === "connected") {
    return t("status.connected");
  }
  if (status === "error") {
    return t("status.apiError");
  }
  if (status === "syncing") {
    return t("status.syncing");
  }
  if (status === "offline") {
    return t("status.offline");
  }
  return t("status.ready");
}

function normalizeSearchText(value) {
  return String(value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

// ── Capas superpuestas (ficha, editor, hojas y menu del engranaje) ──
// Se cierran con una animacion corta y despues se ocultan. Si la misma capa se
// vuelve a abrir antes de que acabe (cerrar y tocar otra cosa enseguida), el
// cierre pendiente no debe ocultarla ni vaciarla: abrir quita la marca.
function showOverlay(el) {
  el.classList.remove("is-closing");
  delete el.dataset.cierre;
  el.hidden = false;
}

function hideOverlay(el, ms, done) {
  const token = String(Math.random());
  el.dataset.cierre = token;
  el.classList.add("is-closing");
  window.setTimeout(() => {
    if (el.dataset.cierre !== token) {
      return; // se volvio a abrir mientras se cerraba
    }
    delete el.dataset.cierre;
    el.classList.remove("is-closing");
    el.hidden = true;
    done?.();
  }, ms);
}

// body.editor-open (bloquea el scroll de fondo) mientras quede abierta alguna
// hoja o el editor, sea cual sea la que se cierra.
function syncEditorOpenClass() {
  const open = ["positionEditorPortal", "tradeSheet", "walletSheet"].some((id) => {
    const node = document.getElementById(id);
    return node && !node.hidden && !node.classList.contains("is-closing");
  });
  document.body.classList.toggle("editor-open", open);
}

// Destello de un precio que cambia: verde si sube, rojo si baja. Alterna entre
// dos animaciones iguales (-a/-b) para reiniciarla en cada tick sin leer
// offsetWidth, que obligaba al navegador a recalcular la pagina en cada fila.
function flashNode(node, direction) {
  if (!node || !direction) {
    return;
  }
  const kind = direction > 0 ? "sube" : "baja";
  node.dataset.destello = node.dataset.destello === `${kind}-a` ? `${kind}-b` : `${kind}-a`;
}

// Cifra grande (saldo de Inicio, precio de la ficha) en una sola linea: si no
// cabe (una cartera enorme o un token basura valorado en billones) la letra
// baja lo justo. Antes ensanchaba la pagina y la barra inferior se quedaba
// fuera de la pantalla. Solo se mide cuando cambia el largo de la cifra, el
// ancho, el tamano del texto o la letra cargada; si no, se reaplica lo medido.
const encajesCifra = new Map();
let fuentesCargadas = 0;
// Ancho de la ventana para la clave del encaje. Leer clientWidth en cada
// llamada obligaba a recalcular el diseno (en cada fotograma de una cifra
// animada): se guarda y se renueva al cambiar el tamano.
let anchoEncaje = typeof window !== "undefined" ? window.innerWidth : 0;
if (typeof window !== "undefined") {
  window.addEventListener("resize", () => { anchoEncaje = window.innerWidth; });
}
// box: la caja cuyo ancho es el sitio disponible (la propia cifra si es un
// bloque; su contenedor si la cifra comparte fila con otras piezas).
function fitAmount(node, slot, box = node) {
  if (!node || !box) {
    return;
  }
  const key = `${node.textContent.length}|${anchoEncaje}|${state.prefs.textSize}|${fuentesCargadas}`;
  const cached = encajesCifra.get(slot);
  if (cached && cached.key === key) {
    if (node.style.fontSize !== cached.size) {
      node.style.fontSize = cached.size;
    }
    return;
  }
  node.style.removeProperty("font-size");
  const available = box.clientWidth;
  if (!available) {
    return;
  }
  node.classList.add("midiendo");
  const needed = node.scrollWidth;
  node.classList.remove("midiendo");
  let size = "";
  if (needed > available + 1) {
    const base = parseFloat(getComputedStyle(node).fontSize);
    size = `${Math.max(14, Math.floor(base * (available / needed) * 0.98))}px`;
    node.style.fontSize = size;
  }
  encajesCifra.set(slot, { key, size });
}

function refitAmounts() {
  // Con la letra ya cargada la tabla de escritorio quiza cabe menos apretada.
  if (typeof ajustarTablaEscritorio === "function") {
    ajustarTablaEscritorio(true);
  }
  fitAmount(document.getElementById("mainValue"), "saldo");
  fitAmount(document.querySelector("#assetDetailScreen [data-detail-role='price']"), "ficha");
  const analytics = document.querySelector("#analyticsSummaryGrid .as-main");
  fitAmount(analytics, "analitica", analytics?.parentElement);
}

// ── Cifras animadas ──
// Al cambiar un importe (el saldo, la barra fija) la cifra cuenta desde lo
// que se veia hasta el valor nuevo en CIFRA_MS si el salto es de al menos
// CIFRA_SALTO_MIN (una compra, una venta, una subida). No se anima la primera vez,
// con el saldo oculto, al cambiar de moneda o de formato (firma distinta),
// con la pestana en segundo plano ni si el sistema pide menos movimiento.
// pintar(valor) escribe el valor en pantalla; se llama en cada fotograma.
const CIFRA_MS = 650;
// Saltos menores que esto (el goteo de los precios en vivo, cada segundo)
// se escriben sin animar: animar cada tick redisenaba la pagina sin parar.
const CIFRA_SALTO_MIN = 0.005;
const cifrasAnimadas = new Map(); // clave -> { mostrado, firma, raf }
const menosMovimiento = typeof window !== "undefined" && window.matchMedia
  ? window.matchMedia("(prefers-reduced-motion: reduce)")
  : null;

function firmaCifras() {
  return `${state.prefs.currency}|${state.prefs.hideBalance ? 1 : 0}|${state.prefs.decimals === false ? 0 : 1}`;
}

function animarCifra(clave, valor, pintar, firma = firmaCifras()) {
  const antes = cifrasAnimadas.get(clave);
  if (antes?.raf) {
    cancelAnimationFrame(antes.raf);
  }
  const quieto = !antes
    || antes.firma !== firma
    || !Number.isFinite(antes.mostrado)
    || !Number.isFinite(valor)
    || Math.abs(valor - antes.mostrado) < Math.max(0.005, Math.abs(antes.mostrado) * CIFRA_SALTO_MIN)
    || state.prefs.hideBalance
    || menosMovimiento?.matches
    || document.hidden;
  if (quieto) {
    cifrasAnimadas.set(clave, { mostrado: valor, firma, raf: 0 });
    pintar(valor);
    return;
  }
  const desde = antes.mostrado;
  const inicio = performance.now();
  const estado = { mostrado: desde, firma, raf: 0 };
  cifrasAnimadas.set(clave, estado);
  const paso = (ahora) => {
    const k = Math.min(1, Math.max(0, (ahora - inicio) / CIFRA_MS));
    const suave = 1 - Math.pow(1 - k, 3); // rapido al principio, frena al final
    estado.mostrado = k < 1 ? desde + (valor - desde) * suave : valor;
    pintar(estado.mostrado);
    estado.raf = k < 1 ? requestAnimationFrame(paso) : 0;
  };
  estado.raf = requestAnimationFrame(paso);
}

// ── Celebracion al alcanzar un objetivo (TP) ──
// Confeti breve (unos 2 s) del color de acento, verde y oro. Solo mueve
// transform y opacidad (no repinta la pagina). Nada si el sistema pide menos
// movimiento o la app no esta a la vista; una sola a la vez.
let celebrando = false;
function celebrarObjetivo() {
  if (celebrando || document.hidden || menosMovimiento?.matches) {
    return;
  }
  celebrando = true;
  const capa = document.createElement("div");
  capa.className = "confeti";
  capa.setAttribute("aria-hidden", "true");
  const colores = ["var(--c-ac)", "var(--c-pos)", "#E3C27A", "#6EA8FE", "#FF8A70"];
  for (let i = 0; i < 48; i += 1) {
    const pieza = document.createElement("i");
    pieza.style.left = `${(Math.random() * 100).toFixed(1)}%`;
    pieza.style.background = colores[i % colores.length];
    pieza.style.animationDelay = `${(Math.random() * 0.4).toFixed(2)}s`;
    pieza.style.setProperty("--giro", `${Math.round(Math.random() * 720 - 360)}deg`);
    pieza.style.setProperty("--deriva", `${Math.round(Math.random() * 140 - 70)}px`);
    capa.appendChild(pieza);
  }
  document.body.appendChild(capa);
  window.setTimeout(() => {
    capa.remove();
    celebrando = false;
  }, 2400);
}

// ── Dibujos de las pantallas vacias ──
// Linea sencilla en gris con un detalle del color de acento (siguen al tema).
const ILUSTRACIONES = {
  cartera: '<rect class="t" x="14" y="32" width="60" height="42" rx="8"/><path class="t" d="M14 42h60"/><rect class="t" x="54" y="48" width="24" height="14" rx="5"/><circle class="ac" cx="70" cy="24" r="12"/><path class="ac-l" d="M70 18v12M64 24h12"/>',
  operaciones: '<path class="t" d="M24 14h48v66l-8-5-8 5-8-5-8 5-8-5-8 5z"/><path class="t" d="M34 30h28M34 40h28M34 50h16"/><circle class="ac" cx="66" cy="62" r="11"/><path class="ac-l" d="M66 56v12M61 63l5 5 5-5"/>',
  alertas: '<path class="t" d="M30 62V44a18 18 0 0 1 36 0v18l6 8H24z"/><path class="t" d="M42 76a6 6 0 0 0 12 0"/><circle class="ac" cx="66" cy="26" r="9"/>',
  noticias: '<rect class="t" x="16" y="20" width="56" height="56" rx="8"/><path class="t" d="M72 34h8v34a8 8 0 0 1-8 8"/><rect class="ac" x="26" y="30" width="20" height="16" rx="3"/><path class="t" d="M52 32h10M52 42h10M26 56h36M26 64h28"/>',
  plan: '<circle class="t" cx="44" cy="52" r="28"/><circle class="t" cx="44" cy="52" r="17"/><circle class="ac" cx="44" cy="52" r="6"/><path class="ac-l" d="M44 52l26-26M62 24h10v10"/>'
};
function ilustracionHtml(tipo) {
  const trazo = ILUSTRACIONES[tipo];
  return trazo ? `<svg class="ilustracion" viewBox="0 0 96 96" aria-hidden="true" focusable="false">${trazo}</svg>` : "";
}

// Al llegar la letra de la app (Inter) cambian los anchos: se vuelve a medir.
if (typeof document !== "undefined" && document.fonts?.addEventListener) {
  document.fonts.addEventListener("loadingdone", () => {
    fuentesCargadas += 1;
    refitAmounts();
  });
}

// Escribe HTML solo si cambia. Con precios en vivo las tarjetas se repintan
// cada segundo y muchas quedan igual (operaciones, categorias, textos): sin
// tocar el DOM no hay recalculo de estilos ni de diseno. Si otro codigo
// cambio el contenido (sus nodos ya no son los que se pintaron), se escribe.
const htmlPintado = new WeakMap();
function pintarHtml(nodo, html) {
  if (!nodo) {
    return false;
  }
  const previo = htmlPintado.get(nodo);
  if (previo && previo.html === html && previo.primero === nodo.firstChild && previo.ultimo === nodo.lastChild) {
    return false;
  }
  nodo.innerHTML = html;
  htmlPintado.set(nodo, { html, primero: nodo.firstChild, ultimo: nodo.lastChild });
  return true;
}

// Escribe un texto solo si cambia: los ticks repiten muchas cifras iguales.
function setText(node, text) {
  if (node && node.textContent !== text) {
    node.textContent = text;
  }
}

// Clase o atributo solo si cambian: reescribir el mismo valor con cada precio
// en vivo invalida estilos y registra mutaciones para nada.
function ponerClase(node, clase) {
  if (node && node.className !== clase) {
    node.className = clase;
  }
}

function ponerAtributo(node, nombre, valor) {
  if (node && node.getAttribute(nombre) !== valor) {
    node.setAttribute(nombre, valor);
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Almacenamiento del dispositivo: puede estar lleno (QuotaExceededError) o
// bloqueado (datos del sitio desactivados, algunos modos privados). Nunca debe
// tumbar la app: si no se puede leer se arranca de cero y si no se puede
// escribir se sigue con los datos en memoria.
function readStored(key) {
  try {
    return safeParse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

function writeStored(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeParse(value) {
  try {
    return value ? JSON.parse(value) : null;
  } catch (error) {
    return null;
  }
}
