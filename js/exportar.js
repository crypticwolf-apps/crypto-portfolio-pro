// =============================================================================
// exportar.js - PDF de la cartera (comun a sus dos versiones) y borrar todos
// los datos. La copia de seguridad esta en copia.js.
//
// Hay dos PDF a elegir al descargar o compartir:
//   - Resumen sencillo (pdfsimple.js): una hoja clara para entregar a un
//     cliente o para quien empieza.
//   - Informe completo (pdfcompleto.js): todos los datos para quien quiere
//     el detalle.
// Aqui esta lo que comparten: estilo y cifras, la maquetacion (pdfMaquetar
// busca el minimo de hojas y hace crecer graficos, filas y separaciones hasta
// llenarlas; los bloques opcionales solo entran si no anaden una hoja), la
// cabecera, el pie, las tablas, las cifras grandes, el grafico de area, la
// hoja para elegir y la descarga. Todo se dibuja en vectorial con jsPDF.
// =============================================================================

async function ensureJsPdf() {
  if (!window.jspdf?.jsPDF) {
    await loadExternalScript(JSPDF_URL);
  }
  return window.jspdf?.jsPDF;
}

function handleResetData() {
  const confirmed = window.confirm(t("alerts.resetConfirm"));
  if (!confirmed) {
    return;
  }

  state.rows = [createRow()];
  state.history = [];
  state.activity = [];
  clearAllTimers();
  persistHistory();
  persistState(true);
  renderAll();
  showToast(t("alerts.resetDoneTitle"), t("alerts.resetDoneText"), "warning");
}

// Texto solo ASCII (nombre del fichero).
function sanitizePdfText(value) {
  return String(value ?? "")
    .replace(/€/g, "EUR ")
    .replace(/ /g, " ")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function formatFileDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

// ── Hoja y estilo ──
const PDF_ANCHO = 210;
const PDF_MARGEN = 12;
const PDF_UTIL = PDF_ANCHO - PDF_MARGEN * 2;
const PDF_FIN = 279; // fin del contenido; debajo, la nota y el pie
const PDF_INICIO_1 = 34; // contenido de la primera hoja, tras la cabecera
const PDF_INICIO_N = 19; // y de las siguientes
const PDF_TITULO = 8.5; // titulo de un bloque
const PDF_HUECO_MIN = 5; // separacion entre bloques
const PDF_HUECO_MAX = 9;
const PDF_HUECO_COMPACTO = 3.5;
const PDF_CABECERA_TABLA = 6.5;
const PDF_PAD = 2; // relleno lateral de una celda
const PDF_MM = 0.3528; // mm por punto tipografico
const PDF_ANO_MS = 365 * 86400000;
const PDF_ACENTOS = {
  esmeralda: "#087A54",
  zafiro: "#2160E0",
  violeta: "#6544F0",
  oro: "#8E6A12",
  coral: "#C9452C",
  grafito: "#16181C"
};
const PDF_C = {
  t1: [12, 14, 18],
  t2: [74, 79, 87],
  t3: [102, 107, 116],
  linea: [226, 229, 233],
  suave: [245, 246, 248],
  neutro: [232, 234, 238],
  otros: [178, 183, 191],
  pos: [11, 118, 80],
  neg: [194, 46, 51],
  blanco: [255, 255, 255]
};
// Caracteres de Windows-1252 fuera de Latin-1 (los que la letra del PDF sabe escribir).
const PDF_CP1252 = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");

// La Helvetica del PDF escribe Windows-1252: tildes, enes, euro y "·" se ven;
// el signo menos y los espacios especiales de Intl se cambian y el resto se quita.
function textoPdf(valor) {
  return Array.from(String(valor ?? "")
    .replace(/[−‐‑]/g, "-")
    .replace(/[  -​  ]/g, " "))
    .filter((c) => {
      const n = c.codePointAt(0);
      return (n >= 0x20 && n <= 0x7e) || (n >= 0xa0 && n <= 0xff) || PDF_CP1252.has(c);
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

function pdfRgb(hex) {
  const n = parseInt(String(hex).replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function pdfMezcla(a, b, k) {
  return a.map((v, i) => Math.round(v + (b[i] - v) * k));
}

function pdfAcento() {
  return pdfRgb(PDF_ACENTOS[state.prefs.accent] || PDF_ACENTOS.esmeralda);
}

function pdfRelleno(doc, c) {
  doc.setFillColor(c[0], c[1], c[2]);
}

function pdfTrazo(doc, c, grosor = 0.2) {
  doc.setDrawColor(c[0], c[1], c[2]);
  doc.setLineWidth(grosor);
}

function pdfTono(valor) {
  return valor > 0 ? PDF_C.pos : valor < 0 ? PDF_C.neg : PDF_C.t1;
}

function pdfFuente(doc, tam, peso = "normal", color = PDF_C.t1) {
  doc.setFont("helvetica", peso);
  doc.setFontSize(tam);
  doc.setTextColor(color[0], color[1], color[2]);
}

// Texto cortado con "..." si no cabe en el ancho (con la letra activa).
function pdfCabe(doc, texto, ancho) {
  let s = textoPdf(texto);
  if (doc.getTextWidth(s) <= ancho) {
    return s;
  }
  while (s.length > 1 && doc.getTextWidth(`${s}…`) > ancho) {
    s = s.slice(0, -1);
  }
  return `${s.trimEnd()}…`;
}

// Una linea de texto; con ancho, se corta si no cabe. Devuelve lo escrito.
function pdfLinea(doc, texto, x, y, { tam = 8, peso = "normal", color = PDF_C.t1, alinear = "left", ancho = 0 } = {}) {
  pdfFuente(doc, tam, peso, color);
  const s = ancho > 0 ? pdfCabe(doc, texto, ancho) : textoPdf(texto);
  if (s) {
    doc.text(s, x, y, { align: alinear });
  }
  return s;
}

function pdfAnchoTexto(doc, texto, tam, peso = "normal") {
  doc.setFont("helvetica", peso);
  doc.setFontSize(tam);
  return doc.getTextWidth(textoPdf(texto));
}

// Mayor tamano (de max a min) con el que el texto cabe en el ancho.
function pdfTamQueCabe(doc, texto, ancho, max, min, peso = "bold") {
  let tam = max;
  while (tam > min && pdfAnchoTexto(doc, texto, tam, peso) > ancho) {
    tam -= 0.5;
  }
  return Math.max(tam, min);
}

// Linea de base que centra en vertical un texto de "tam" puntos en [y, y + h].
function pdfBase(y, h, tam) {
  return y + h / 2 + tam * PDF_MM * 0.35;
}

// Linea abierta por puntos [[x, y], ...] (o figura cerrada y rellena).
function pdfTrazar(doc, puntos, estilo = "S", cerrada = false) {
  if (puntos.length < 2) {
    return;
  }
  const tramos = [];
  for (let i = 1; i < puntos.length; i += 1) {
    tramos.push([puntos[i][0] - puntos[i - 1][0], puntos[i][1] - puntos[i - 1][1]]);
  }
  doc.lines(tramos, puntos[0][0], puntos[0][1], [1, 1], estilo, cerrada);
}

// ── Cifras ──
function pdfImporte(valor, sinDecimales = false) {
  return formatCurrency(valor, sinDecimales ? 0 : 2);
}

function pdfConSigno(valor, sinDecimales = false) {
  const s = pdfImporte(Math.abs(valor), sinDecimales);
  return valor > 0 ? `+${s}` : valor < 0 ? `-${s}` : s;
}

// Porcentajes con el formato del idioma (+28,97 %).
function pdfPct(valor) {
  if (!Number.isFinite(valor)) {
    return "--";
  }
  return intlFormatter("number", getUiLocale(), {
    style: "percent",
    signDisplay: "exceptZero",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(valor / 100);
}

function pdfPeso(valor) {
  return intlFormatter("number", getUiLocale(), {
    style: "percent",
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
  }).format((Number(valor) || 0) / 100);
}

// Precio con las cifras que importan: sin centimos desde 100, 2 decimales
// desde 1 y cuatro cifras significativas por debajo (0,00001536).
function pdfPrecio(precio) {
  if (!(precio > 0)) {
    return "--";
  }
  if (precio >= 100) {
    return formatCurrency(precio, 0);
  }
  if (precio >= 1) {
    return formatCurrency(precio, 2);
  }
  const meta = CURRENCY_META[state.prefs.currency] || CURRENCY_META.usd;
  return intlFormatter("number", getUiLocale() || meta.locale, {
    style: "currency",
    currency: meta.code,
    minimumFractionDigits: 2,
    maximumFractionDigits: Math.min(12, Math.ceil(-Math.log10(precio)) + 3)
  }).format(precio);
}

function pdfCantidad(cantidad) {
  if (!(cantidad > 0)) {
    return "0";
  }
  if (cantidad >= 1000) {
    return formatNumber(cantidad, 0);
  }
  if (cantidad >= 1) {
    return formatNumber(cantidad, 4);
  }
  return formatNumber(cantidad, Math.min(10, Math.ceil(-Math.log10(cantidad)) + 3));
}

function pdfCompacto(valor, decimales = 1) {
  const meta = CURRENCY_META[state.prefs.currency] || CURRENCY_META.usd;
  return intlFormatter("number", getUiLocale() || meta.locale, {
    style: "currency",
    currency: meta.code,
    notation: "compact",
    maximumFractionDigits: decimales
  }).format(valor || 0);
}

function pdfMoneda() {
  return (CURRENCY_META[state.prefs.currency] || CURRENCY_META.usd).code;
}

function pdfFecha(ms, opciones) {
  return intlFormatter("date", getUiLocale(), opciones).format(new Date(ms));
}

function pdfFechaCorta(ms) {
  return pdfFecha(ms, { day: "numeric", month: "short" });
}

function pdfFechaLarga(ms) {
  return pdfFecha(ms, { day: "numeric", month: "short", year: "numeric" });
}

// ── Datos comunes ──
// Pide el historial de los periodos que use el PDF (lo ya guardado no se
// vuelve a pedir) y espera un poco a que llegue; lo que no llegue a tiempo
// sale del historial guardado en el dispositivo.
async function pdfPrepararHistorial(rangos, esperaMs) {
  try {
    rangos.forEach((rango) => pedirHistorialSaldo(rango));
    const limite = Date.now() + esperaMs;
    while (historialSaldoCargando() && Date.now() < limite) {
      await new Promise((ok) => setTimeout(ok, 200));
    }
  } catch {
    // Sin historial el PDF sale igual, con lo guardado.
  }
}

// Valor de la cartera en el ultimo ano (y lo invertido en cada momento):
// reconstruido con precios pasados, o el historial guardado, o los precios
// guardados de cada activo.
function pdfSerieAnual(snapshot, valorAhora) {
  for (const rango of ["1a", "3m", "1m", "1s"]) {
    const serie = serieSaldoDelRango(rango, snapshot);
    if (serie && serie.puntos.length >= 3) {
      const invertido = Array.isArray(serie.invertido) && serie.invertido.some((v) => v > 0) ? serie.invertido : null;
      return { puntos: serie.puntos, invertido };
    }
  }
  const desde = Date.now() - PDF_ANO_MS;
  const puntos = state.history
    .filter((punto) => punto.currency === state.prefs.currency && Number(punto.total) > 0)
    .map((punto) => ({ at: new Date(punto.at).getTime(), value: Number(punto.total) }))
    .filter((punto) => Number.isFinite(punto.at) && punto.at >= desde);
  if (valorAhora > 0) {
    puntos.push({ at: Date.now(), value: valorAhora });
  }
  return puntos.length >= 3 ? { puntos, invertido: null } : pdfSerieDeLosPrecios(snapshot);
}

// Ultimo respaldo (sin conexion y sin historial guardado): lo que valdrian
// los activos de hoy con los precios que la app ha ido guardando de cada uno.
function pdfSerieDeLosPrecios(snapshot) {
  const desde = Date.now() - PDF_ANO_MS;
  const listas = snapshot.items
    .filter(({ metrics }) => metrics.tokens > 0)
    .map(({ row, metrics }) => ({
      tokens: metrics.tokens,
      hoy: metrics.currentValue,
      precios: (Array.isArray(row.priceHistory) ? row.priceHistory : [])
        .map((p) => ({ at: new Date(p.at).getTime(), precio: Number(p.price) }))
        .filter((p) => Number.isFinite(p.at) && p.precio > 0)
        .sort((a, b) => a.at - b.at)
    }));
  const todos = [...new Set(listas.flatMap((l) => (l.precios.length >= 3 ? l.precios.map((p) => p.at) : [])))]
    .filter((at) => at >= desde)
    .sort((a, b) => a - b);
  if (todos.length < 3) {
    return null;
  }
  const salto = Math.max(1, Math.ceil(todos.length / 300));
  const instantes = todos.filter((_, i) => i % salto === 0 || i === todos.length - 1);
  const valorEn = (lista, at) => {
    if (lista.precios.length < 3) {
      return lista.hoy;
    }
    let precio = lista.precios[0].precio;
    for (const p of lista.precios) {
      if (p.at > at) {
        break;
      }
      precio = p.precio;
    }
    return lista.tokens * precio;
  };
  const puntos = instantes.map((at) => ({ at, value: listas.reduce((s, l) => s + valorEn(l, at), 0) }));
  const hoy = snapshot.totals.currentValue;
  if (hoy > 0) {
    puntos.push({ at: Date.now(), value: hoy });
  }
  return { puntos, invertido: null };
}

// Posiciones con algo (invertido, valor o cantidad).
function pdfPosiciones(snapshot) {
  return snapshot.items.filter(({ metrics }) => metrics.investment > 0 || metrics.currentValue > 0 || metrics.tokens > 0);
}

// Primera compra conocida: fecha de compra de las posiciones u operacion mas antigua.
function pdfPrimeraCompra(items) {
  const fechas = [
    ...items.map(({ row }) => fechaCompraMs(row.purchaseDate)),
    ...state.trades.map((tr) => Number(tr.at))
  ].filter((ms) => Number.isFinite(ms) && ms > 0);
  return fechas.length ? Math.min(...fechas) : null;
}

// ── Bloques y maquetacion ──
// caja: { tipo: "caja", titulo, extra, opcional, minC, min, max, peso, grafico, pintar(x, y, w, h) }
// tabla: { tipo: "tabla", titulo, extra, columnas, filas, filaMinC, filaMin, filaMax, cabecera, tamMax, aire }
// minC: minimo compacto (solo si asi cabe en menos hojas); grafico: puede
// pasar de su maximo si sobra sitio. Columna: { titulo, alinear, flex, min,
// peso, texto(f), color(f), medir(f, tam), extra, pintar(doc, f, x, y, w, h, tam) }.

// Anchos de columna: cada una lo que ocupa su texto mas largo y la flexible
// el resto. Si no caben, la letra baja hasta 6,2 puntos; si aun asi no
// caben, se aprietan en proporcion (y los textos se cortan con "...").
function pdfMedirTabla(doc, b, ancho) {
  const flex = b.columnas.find((c) => c.flex);
  const minFlex = flex ? flex.min : 0;
  let tam = b.tamMax || 7.6;
  let fijas = 0;
  for (;;) {
    fijas = 0;
    b.columnas.forEach((c) => {
      if (c.flex) {
        return;
      }
      let max = pdfAnchoTexto(doc, c.titulo, 6.6, "bold");
      b.filas.forEach((f) => {
        const piezas = c.medir ? c.medir(f, tam) : [[c.texto(f), tam, c.peso || "normal"]];
        piezas.forEach(([texto, tamPieza, peso]) => {
          max = Math.max(max, pdfAnchoTexto(doc, texto, tamPieza, peso || "normal") + (c.extra || 0));
        });
      });
      // Medio milimetro de holgura: con el ancho justo, el redondeo cortaria el texto.
      c.ancho = max + PDF_PAD * 2 + (b.aire || 0) + 0.5;
      fijas += c.ancho;
    });
    if (fijas + minFlex <= ancho || tam <= 6.2) {
      break;
    }
    tam = Math.round((tam - 0.2) * 10) / 10;
  }
  b.tam = tam;
  if (fijas + minFlex > ancho) {
    const factor = (ancho - minFlex) / fijas;
    b.columnas.forEach((c) => {
      if (!c.flex) {
        c.ancho *= factor;
      }
    });
    fijas = ancho - minFlex;
  }
  if (flex) {
    flex.ancho = ancho - fijas;
  } else {
    const extra = (ancho - fijas) / b.columnas.length;
    b.columnas.forEach((c) => {
      c.ancho += extra;
    });
  }
}

// s (0 a 1) lleva cada caja, fila y separacion de su minimo a su maximo; por
// debajo de 0 (hasta -1) se compacta hacia su minimo compacto.
function pdfMedida(compacto, min, max, s) {
  return s >= 0 ? min + (max - min) * s : min + (min - (compacto ?? min)) * s;
}

// Reparte los bloques en hojas. Una tabla se parte repitiendo su cabecera,
// sin empezar un trozo con menos de 3 filas ni dejar una sola fila suelta en
// la hoja siguiente. Una caja que no cabe entera pero si a su minimo se
// encoge para cerrar la hoja.
function pdfPaginar(bloques, s) {
  const hueco = pdfMedida(PDF_HUECO_COMPACTO, PDF_HUECO_MIN, PDF_HUECO_MAX, s);
  const paginas = [];
  let pagina = null;
  let y = 0;
  const nueva = () => {
    pagina = { inicio: paginas.length ? PDF_INICIO_N : PDF_INICIO_1, items: [] };
    paginas.push(pagina);
    y = pagina.inicio;
  };
  nueva();
  bloques.forEach((b) => {
    const titulo = b.titulo ? PDF_TITULO : 0;
    if (b.tipo === "caja") {
      let gap = pagina.items.length ? hueco : 0;
      let alto = pdfMedida(b.minC, b.min, b.max, s);
      const suelo = pdfMedida(b.minC, b.min, b.max, Math.min(s, 0));
      if (y + gap + titulo + alto > PDF_FIN) {
        if (y + gap + titulo + suelo <= PDF_FIN) {
          alto = PDF_FIN - y - gap - titulo;
        } else if (pagina.items.length) {
          nueva();
          gap = 0;
        }
      }
      alto = Math.max(suelo, Math.min(alto, PDF_FIN - y - gap - titulo));
      pagina.items.push({ b, alto, gap });
      y += gap + titulo + alto;
      return;
    }
    const fila = pdfMedida(b.filaMinC, b.filaMin, b.filaMax, s);
    let i = 0;
    while (i < b.filas.length) {
      const gap = pagina.items.length ? hueco : 0;
      const quedan = b.filas.length - i;
      const caben = Math.floor((PDF_FIN - y - gap - titulo - b.cabecera) / fila + 1e-6);
      if (caben < Math.min(quedan, 3) && pagina.items.length) {
        nueva();
        continue;
      }
      let n = Math.max(1, Math.min(quedan, caben));
      if (n < quedan && quedan - n === 1 && n > 3) {
        n -= 1;
      }
      pagina.items.push({ b, desde: i, hasta: i + n, fila, gap });
      y += gap + titulo + b.cabecera + n * fila;
      i += n;
      if (i < b.filas.length) {
        nueva();
      }
    }
  });
  return paginas;
}

function pdfAltoItem(it) {
  const titulo = it.b.titulo ? PDF_TITULO : 0;
  return it.gap + titulo + (it.b.tipo === "caja" ? it.alto : it.b.cabecera + (it.hasta - it.desde) * it.fila);
}

// Lo que sobra en una hoja va primero a las cajas, luego a las filas de las
// tablas que caben enteras en ella, despues otra vez a los graficos (hasta
// 1,8 veces su maximo) y por ultimo a las separaciones (4 mm mas como mucho).
function pdfRellenarPagina(pagina) {
  const libre = () => PDF_FIN - pagina.inicio - pagina.items.reduce((s, it) => s + pdfAltoItem(it), 0);
  const crecer = (cajas, tope) => {
    for (let vuelta = 0; vuelta < 4 && libre() > 0.3; vuelta += 1) {
      const abiertas = cajas.filter((it) => it.alto < tope(it) - 0.05);
      const pesos = abiertas.reduce((s, it) => s + it.b.peso, 0);
      if (!pesos) {
        break;
      }
      const sobra = libre();
      abiertas.forEach((it) => {
        it.alto = Math.min(tope(it), it.alto + (sobra * it.b.peso) / pesos);
      });
    }
  };
  crecer(pagina.items.filter((it) => it.b.tipo === "caja" && it.b.peso > 0), (it) => it.b.max);
  for (let vuelta = 0; vuelta < 3 && libre() > 0.3; vuelta += 1) {
    const enteras = pagina.items.filter((it) => it.b.tipo === "tabla" && it.desde === 0 && it.hasta === it.b.filas.length && it.fila < it.b.filaMax - 0.01);
    const filas = enteras.reduce((s, it) => s + it.hasta - it.desde, 0);
    if (!filas) {
      break;
    }
    const extra = libre() / filas;
    enteras.forEach((it) => {
      it.fila = Math.min(it.b.filaMax, it.fila + extra);
    });
  }
  crecer(pagina.items.filter((it) => it.b.grafico), (it) => it.b.max * 1.8);
  const huecos = pagina.items.filter((it) => it.gap > 0);
  if (huecos.length && libre() > 0.3) {
    const extra = Math.min(4, libre() / huecos.length);
    huecos.forEach((it) => {
      it.gap += extra;
    });
  }
}

// Minimo de hojas (compactando si asi cabe en menos); los bloques opcionales
// entran si no anaden ninguna; y en esas hojas, todo lo grande que quepa.
function pdfMaquetar(todos) {
  const hojasDe = (lista) => Math.min(pdfPaginar(lista, 0).length, pdfPaginar(lista, -1).length);
  let lista = todos.filter((b) => !b.opcional);
  const hojas = hojasDe(lista);
  todos.filter((b) => b.opcional).forEach((b) => {
    const prueba = todos.filter((o) => lista.includes(o) || o === b);
    if (hojasDe(prueba) <= hojas) {
      lista = prueba;
    }
  });
  const compacto = pdfPaginar(lista, 0).length > hojas;
  let bajo = compacto ? -1 : 0;
  let alto = compacto ? 0 : 1;
  if (pdfPaginar(lista, alto).length <= hojas) {
    bajo = alto;
  } else {
    for (let k = 0; k < 14; k += 1) {
      const medio = (bajo + alto) / 2;
      if (pdfPaginar(lista, medio).length <= hojas) {
        bajo = medio;
      } else {
        alto = medio;
      }
    }
  }
  const paginas = pdfPaginar(lista, bajo);
  paginas.forEach(pdfRellenarPagina);
  return paginas;
}

// ── Dibujo comun ──
function pdfAvatar(doc, cx, cy, r) {
  const prefs = state.prefs;
  const foto = prefs.avatarTipo === "foto" ? String(prefs.avatarFoto || "") : "";
  const formato = /^data:image\/png/.test(foto) ? "PNG" : /^data:image\/jpe?g/.test(foto) ? "JPEG" : "";
  if (formato) {
    try {
      doc.saveGraphicsState();
      doc.circle(cx, cy, r, null);
      doc.clip();
      doc.discardPath();
      doc.addImage(foto, formato, cx - r, cy - r, r * 2, r * 2);
      doc.restoreGraphicsState();
      return;
    } catch {
      try {
        doc.restoreGraphicsState();
      } catch {
        // Nada que restaurar.
      }
    }
  }
  pdfRelleno(doc, pdfAcento());
  doc.circle(cx, cy, r, "F");
  const iniciales = portfolioInitials(getPortfolioName());
  const tam = pdfTamQueCabe(doc, iniciales, r * 1.45, 12, 6);
  pdfLinea(doc, iniciales, cx, cy + tam * PDF_MM * 0.35, { tam, peso: "bold", color: PDF_C.blanco, alinear: "center" });
}

// Cabecera de la primera hoja: imagen de perfil, nombre, subtitulo y dos
// lineas a la derecha (cada version pone las suyas en d.cabecera).
function pdfCabecera(doc, d) {
  const x = PDF_MARGEN;
  const derecha = PDF_ANCHO - PDF_MARGEN;
  const r = 7;
  const { subtitulo, derecha1, derecha2 } = d.cabecera;
  pdfAvatar(doc, x + r, 18, r);
  const anchoDerecha = Math.max(pdfAnchoTexto(doc, derecha1, 8.4), derecha2 ? pdfAnchoTexto(doc, derecha2, 7.6) : 0);
  pdfLinea(doc, derecha1, derecha, 16.2, { tam: 8.4, color: PDF_C.t2, alinear: "right" });
  if (derecha2) {
    pdfLinea(doc, derecha2, derecha, 21.4, { tam: 7.6, color: PDF_C.t3, alinear: "right" });
  }
  const xNombre = x + r * 2 + 4.5;
  const anchoNombre = derecha - anchoDerecha - 8 - xNombre;
  const tam = pdfTamQueCabe(doc, d.nombre, anchoNombre, 19, 12);
  pdfLinea(doc, d.nombre, xNombre, 17.2, { tam, peso: "bold", ancho: anchoNombre });
  pdfLinea(doc, subtitulo, xNombre, 23.4, { tam: 9, color: PDF_C.t2, ancho: anchoNombre });
  pdfRelleno(doc, pdfAcento());
  doc.rect(x, 28.4, PDF_UTIL, 0.8, "F");
}

function pdfCabeceraSiguiente(doc, d) {
  const x = PDF_MARGEN;
  const derecha = PDF_ANCHO - PDF_MARGEN;
  const texto = d.cabecera.corto || d.cabecera.subtitulo;
  const ancho = pdfAnchoTexto(doc, texto, 7.6);
  pdfLinea(doc, d.nombre, x, 11.5, { tam: 9.5, peso: "bold", ancho: PDF_UTIL - ancho - 6 });
  pdfLinea(doc, texto, derecha, 11.5, { tam: 7.6, color: PDF_C.t3, alinear: "right" });
  pdfRelleno(doc, pdfAcento());
  doc.rect(x, 13.8, PDF_UTIL, 0.4, "F");
}

function pdfPie(doc, d, numero, total) {
  const x = PDF_MARGEN;
  const derecha = PDF_ANCHO - PDF_MARGEN;
  if (numero === total) {
    pdfLinea(doc, t("pdf.nota", { fecha: pdfFechaLarga(d.ahora) }), x, 283.4, { tam: 6.4, color: PDF_C.t3, ancho: PDF_UTIL });
  }
  pdfTrazo(doc, PDF_C.linea, 0.25);
  doc.line(x, 286.5, derecha, 286.5);
  pdfLinea(doc, t("pdf.pie"), x, 291, { tam: 7, color: PDF_C.t3 });
  pdfLinea(doc, "ETH: 0x6Cb6eEC878C4bBF3eb464A597596cD6e8cF11B92", PDF_ANCHO / 2, 291, { tam: 5.5, color: PDF_C.t3, alinear: "center" });
  pdfLinea(doc, t("pdf.pagina", { n: numero, total }), derecha, 291, { tam: 7, color: PDF_C.t3, alinear: "right" });
}

// Titulo de un bloque con una marca del color de acento y, a la derecha, su
// subtitulo (en gris, o en negrita si encabeza una columna del bloque).
function pdfTituloBloque(doc, b, x, y, continua) {
  pdfRelleno(doc, pdfAcento());
  doc.rect(x, y + 1.6, 1.2, 4.4, "F");
  const titulo = continua ? t("pdf.continuacion", { titulo: b.titulo }) : b.titulo;
  const escrito = pdfLinea(doc, titulo, x + 3.4, y + 5.4, { tam: 11.5, peso: "bold", ancho: PDF_UTIL - 3.4 });
  if (b.extra && !continua) {
    const libre = PDF_UTIL - 3.4 - pdfAnchoTexto(doc, escrito, 11.5, "bold") - 8;
    if (libre > 20) {
      pdfLinea(doc, b.extra, x + PDF_UTIL, y + 5.4, b.extraFuerte
        ? { tam: 8, peso: "bold", color: PDF_C.t2, alinear: "right", ancho: libre }
        : { tam: 7.4, color: PDF_C.t3, alinear: "right", ancho: libre });
    }
  }
}

function pdfXTexto(c, x) {
  const alinear = c.alinear || "left";
  return alinear === "right" ? x + c.ancho - PDF_PAD : alinear === "center" ? x + c.ancho / 2 : x + PDF_PAD;
}

function pdfPintarTabla(doc, b, desde, hasta, x, y, fila) {
  let cx = x;
  b.columnas.forEach((c) => {
    pdfLinea(doc, c.titulo, pdfXTexto(c, cx), y + b.cabecera - 2.1, { tam: 6.6, peso: "bold", color: PDF_C.t3, alinear: c.alinear || "left", ancho: c.ancho - PDF_PAD * 2 });
    cx += c.ancho;
  });
  pdfTrazo(doc, PDF_C.linea, 0.3);
  doc.line(x, y + b.cabecera, x + PDF_UTIL, y + b.cabecera);
  let fy = y + b.cabecera;
  for (let i = desde; i < hasta; i += 1) {
    const f = b.filas[i];
    if (i % 2 === 1) {
      pdfRelleno(doc, PDF_C.suave);
      doc.rect(x, fy, PDF_UTIL, fila, "F");
    }
    cx = x;
    b.columnas.forEach((c) => {
      if (c.pintar) {
        c.pintar(doc, f, cx, fy, c.ancho, fila, b.tam);
      } else {
        pdfLinea(doc, c.texto(f), pdfXTexto(c, cx), pdfBase(fy, fila, b.tam), {
          tam: b.tam,
          peso: c.peso || "normal",
          color: c.color ? c.color(f) : PDF_C.t1,
          alinear: c.alinear || "left",
          ancho: c.ancho - PDF_PAD * 2
        });
      }
      cx += c.ancho;
    });
    fy += fila;
  }
}

// Cifras principales: una tarjeta por cifra, todas al mismo tamano.
// kpis: [{ etiqueta, valor, color, detalle, colorDetalle }]
function pdfPintarCifras(doc, kpis, x, y, w, h) {
  const separacion = kpis.length > 4 ? 3 : 4;
  const ancho = (w - separacion * (kpis.length - 1)) / kpis.length;
  const util = ancho - 8;
  const tam = Math.min(...kpis.map((c) => pdfTamQueCabe(doc, c.valor, util, 18, 8.5)));
  kpis.forEach((c, i) => {
    const cx = x + i * (ancho + separacion);
    pdfRelleno(doc, PDF_C.suave);
    doc.roundedRect(cx, y, ancho, h, 3, 3, "F");
    pdfLinea(doc, c.etiqueta, cx + 4, y + 6.4, { tam: 7.8, color: PDF_C.t2, ancho: util });
    const base = y + 6.4 + (h - 6.4 - 5.5) / 2 + tam * PDF_MM * 0.38;
    pdfLinea(doc, c.valor, cx + 4, base, { tam, peso: "bold", color: c.color || PDF_C.t1, ancho: util });
    if (c.detalle) {
      pdfLinea(doc, c.detalle, cx + 4, y + h - 4, { tam: 7.4, color: c.colorDetalle || PDF_C.t3, ancho: util });
    }
  });
}

// Escala del eje con pasos redondos (1, 2, 2,5 o 5 por potencia de 10).
function pdfEscala(min, max, marcas = 4) {
  const bruto = (max - min) / (marcas - 1) || Math.abs(max) / 4 || 1;
  const magnitud = 10 ** Math.floor(Math.log10(bruto));
  const f = bruto / magnitud;
  const paso = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * magnitud;
  const desde = Math.floor(min / paso) * paso;
  let hasta = Math.ceil(max / paso) * paso;
  if (hasta <= desde) {
    hasta = desde + paso;
  }
  const marcasEje = [];
  for (let v = desde; v <= hasta + paso / 2; v += paso) {
    marcasEje.push(v);
  }
  return { desde, hasta, marcas: marcasEje };
}

// Etiquetas compactas del eje (1,6 M US$) con los decimales justos para que no se repitan.
function pdfEtiquetasEje(valores) {
  for (let decimales = 1; decimales <= 3; decimales += 1) {
    const textos = valores.map((v) => pdfCompacto(v, decimales));
    if (new Set(textos).size === textos.length) {
      return textos;
    }
  }
  return valores.map((v) => pdfCompacto(v, 3));
}

// Etiquetas de precio del eje, con los decimales justos para que no se repitan.
function pdfEtiquetasPrecio(valores) {
  const intentos = [(v) => pdfPrecio(v), (v) => formatCurrency(v, 2), (v) => formatCurrency(v, 4)];
  for (const formato of intentos) {
    const textos = valores.map((v) => (v > 0 ? formato(v) : formatCurrency(0, 0)));
    if (new Set(textos).size === textos.length) {
      return textos;
    }
  }
  return valores.map((v) => formatCurrency(v, 6));
}

// Grafico de area: puntos [{ at, value }], con una segunda serie discontinua
// opcional (lo invertido), una linea horizontal opcional (precio medio, solo
// si cae dentro de la escala), eje de valores a la izquierda y cuatro fechas.
// leyenda: [{ texto, discontinua, de: "segunda" | "nivel" }]
function pdfGraficoArea(doc, puntosTodos, x, y, w, h, { segunda = null, nivel = null, color, etiquetas = pdfEtiquetasEje, leyenda = [] }) {
  const n = puntosTodos.length;
  const salto = Math.max(1, Math.ceil(n / 260));
  const indices = [];
  for (let i = 0; i < n; i += salto) {
    indices.push(i);
  }
  if (indices[indices.length - 1] !== n - 1) {
    indices.push(n - 1);
  }
  const puntos = indices.map((i) => puntosTodos[i]);
  const otra = segunda ? indices.map((i) => segunda[i]) : null;
  const valores = puntos.map((p) => p.value).concat(otra || []).filter(Number.isFinite);
  let min = Math.min(...valores);
  let max = Math.max(...valores);
  if (max - min < Math.abs(max) * 0.002) {
    max += Math.abs(max) * 0.02 || 1;
    min -= Math.abs(min) * 0.02 || 1;
  }
  const escala = pdfEscala(Math.max(0, min - (max - min) * 0.04), max + (max - min) * 0.04);
  const textosEje = etiquetas(escala.marcas);
  const margenEje = Math.max(...textosEje.map((e) => pdfAnchoTexto(doc, e, 7))) + 3;
  const gx = x + margenEje;
  const gy = y + 7;
  const gw = w - margenEje;
  const gh = h - 7 - 6;
  const t0 = puntos[0].at;
  const t1 = puntos[puntos.length - 1].at;
  const X = (at) => gx + ((at - t0) / (t1 - t0 || 1)) * gw;
  const Y = (v) => gy + gh - ((v - escala.desde) / (escala.hasta - escala.desde)) * gh;

  escala.marcas.forEach((v, i) => {
    const yy = Y(v);
    pdfTrazo(doc, PDF_C.linea, 0.2);
    doc.line(gx, yy, gx + gw, yy);
    pdfLinea(doc, textosEje[i], gx - 2.5, yy + 0.9, { tam: 7, color: PDF_C.t3, alinear: "right" });
  });

  const linea = puntos.map((p) => [X(p.at), Y(p.value)]);
  pdfRelleno(doc, pdfMezcla(PDF_C.blanco, color, 0.13));
  pdfTrazar(doc, [...linea, [linea[linea.length - 1][0], gy + gh], [linea[0][0], gy + gh]], "F", true);
  doc.setLineJoin("round");
  doc.setLineCap("round");
  if (otra) {
    doc.setLineDashPattern([1.3, 1.1], 0);
    pdfTrazo(doc, PDF_C.t3, 0.35);
    pdfTrazar(doc, puntos.map((p, i) => [X(p.at), Y(otra[i])]));
    doc.setLineDashPattern([], 0);
  }
  const conNivel = Boolean(nivel) && nivel.valor >= escala.desde && nivel.valor <= escala.hasta;
  if (conNivel) {
    doc.setLineDashPattern([1.3, 1.1], 0);
    pdfTrazo(doc, PDF_C.t2, 0.35);
    doc.line(gx, Y(nivel.valor), gx + gw, Y(nivel.valor));
    doc.setLineDashPattern([], 0);
  }
  pdfTrazo(doc, color, 0.7);
  pdfTrazar(doc, linea);
  pdfRelleno(doc, color);
  doc.circle(linea[linea.length - 1][0], linea[linea.length - 1][1], 1.1, "F");

  // Fechas del eje: cuatro, la primera y la ultima pegadas a los bordes.
  const dias = (t1 - t0) / 86400000;
  const formato = dias > 120 ? { month: "short", year: "2-digit" } : dias > 2 ? { day: "numeric", month: "short" } : { hour: "2-digit", minute: "2-digit" };
  [0, 1 / 3, 2 / 3, 1].forEach((k, i) => {
    const alinear = i === 0 ? "left" : i === 3 ? "right" : "center";
    pdfLinea(doc, pdfFecha(t0 + (t1 - t0) * k, formato), gx + gw * k, y + h - 0.6, { tam: 7, color: PDF_C.t3, alinear });
  });

  // Leyenda arriba a la izquierda (las discontinuas solo si se han dibujado).
  let lx = gx;
  const ly = y + 2.4;
  leyenda
    .filter((item) => !item.discontinua || (item.de === "segunda" ? otra : conNivel))
    .forEach((item) => {
      if (item.discontinua) {
        doc.setLineDashPattern([1.3, 1.1], 0);
        pdfTrazo(doc, item.de === "segunda" ? PDF_C.t3 : PDF_C.t2, 0.35);
      } else {
        pdfTrazo(doc, color, 0.7);
      }
      doc.line(lx, ly, lx + 6, ly);
      doc.setLineDashPattern([], 0);
      const escrito = pdfLinea(doc, item.texto, lx + 7.5, ly + 1, { tam: 7.6, color: PDF_C.t2 });
      lx += 7.5 + pdfAnchoTexto(doc, escrito, 7.6) + 6;
    });
}

// Dibuja el documento: cabecera, bloques maquetados y pie en cada hoja.
function pdfInforme(doc, d, bloques) {
  bloques.filter((b) => b.tipo === "tabla").forEach((b) => pdfMedirTabla(doc, b, PDF_UTIL));
  const paginas = pdfMaquetar(bloques);
  paginas.forEach((pagina, indice) => {
    if (indice) {
      doc.addPage();
      pdfCabeceraSiguiente(doc, d);
    } else {
      pdfCabecera(doc, d);
    }
    let y = pagina.inicio;
    pagina.items.forEach((it) => {
      y += it.gap;
      if (it.b.titulo) {
        pdfTituloBloque(doc, it.b, PDF_MARGEN, y, it.b.tipo === "tabla" && it.desde > 0);
        y += PDF_TITULO;
      }
      if (it.b.tipo === "caja") {
        it.b.pintar(PDF_MARGEN, y, PDF_UTIL, it.alto);
        y += it.alto;
      } else {
        pdfPintarTabla(doc, it.b, it.desde, it.hasta, PDF_MARGEN, y, it.fila);
        y += it.b.cabecera + (it.hasta - it.desde) * it.fila;
      }
    });
    pdfPie(doc, d, indice + 1, paginas.length);
  });
  doc.setProperties({ title: textoPdf(`${d.nombre} - ${d.titulo}`), creator: "Crypto Portfolio Pro" });
  return paginas;
}

// ── Las dos versiones ──
// Se resuelven al llamar (sus ficheros cargan despues de este).
function pdfVersion(tipo) {
  return tipo === "completo"
    ? { datos: completoDatos, bloques: completoBloques, rangos: ["1s", "1m", "3m", "1a"], fichero: "informe-completo" }
    : { datos: resumenDatos, bloques: resumenBloques, rangos: ["1a"], fichero: "resumen-anual" };
}

// Hoja para elegir la version (al descargar o al compartir).
function abrirEleccionPdf(modo = "download") {
  const hoja = document.getElementById("pdfSheet");
  if (!hoja) {
    handleDownloadPdf(modo, "simple");
    return;
  }
  hoja.dataset.modo = modo === "share" ? "share" : "download";
  showOverlay(hoja);
  document.body.classList.add("fab-open");
}

function cerrarEleccionPdf() {
  const hoja = document.getElementById("pdfSheet");
  if (!hoja || hoja.hidden) {
    return false;
  }
  hideOverlay(hoja, 200, () => {
    if (document.getElementById("fabSheet")?.hidden !== false) {
      document.body.classList.remove("fab-open");
    }
  });
  return true;
}

function bindEleccionPdf() {
  const hoja = document.getElementById("pdfSheet");
  if (!hoja) {
    return;
  }
  hoja.addEventListener("click", (event) => {
    if (event.target.closest("[data-pdf-cerrar]")) {
      cerrarEleccionPdf();
      return;
    }
    const tipo = event.target.closest("[data-pdf-tipo]")?.dataset.pdfTipo;
    if (tipo) {
      const modo = hoja.dataset.modo || "download";
      cerrarEleccionPdf();
      handleDownloadPdf(modo, tipo);
    }
  });
  // Escape cierra esta hoja antes que cualquier otra cosa.
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && cerrarEleccionPdf()) {
      event.stopImmediatePropagation();
    }
  }, true);
}

let pdfBuilding = false;
// modo: "download" guarda el fichero; "share" lo entrega a la hoja de
// compartir del sistema y solo descarga si el dispositivo no la admite.
// tipo: "simple" (resumen) o "completo".
async function handleDownloadPdf(modo = "download", tipo = "simple") {
  if (pdfBuilding) return;
  if (!pdfPosiciones(buildSnapshot()).length) {
    showToast(t("pdf.noDataTitle"), t("pdf.noDataText"), "warning");
    return;
  }

  const version = pdfVersion(tipo);
  pdfBuilding = true;
  setLoader(true, t("pdf.preparando"));
  try {
    // Compartir necesita el gesto del usuario todavia vivo: espera menos.
    const [jsPdfApi] = await Promise.all([
      ensureJsPdf().catch(() => null),
      pdfPrepararHistorial(version.rangos, modo === "share" ? 2500 : 8000)
    ]);
    if (!jsPdfApi) {
      showToast(t("pdf.exportErrorTitle"), t("pdf.exportErrorText"), "negative");
      return;
    }
    const datos = version.datos(buildSnapshot());
    const doc = new jsPdfApi({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
    pdfInforme(doc, datos, version.bloques(doc, datos));
    const pdfName = `${version.fichero}-${sanitizeFilenamePart(datos.nombre)}-${formatFileDate(new Date(datos.ahora))}.pdf`;
    if (modo === "share") {
      const shared = await sharePdfFile(doc, pdfName, datos.nombre);
      if (!shared) {
        showToast(t("pdf.shareFallbackTitle"), t("pdf.shareFallbackText"), "warning");
        doc.save(pdfName);
      }
    } else {
      doc.save(pdfName);
    }
  } catch (error) {
    console.error(error);
    showToast(t("pdf.exportErrorTitle"), t("pdf.exportErrorText"), "negative");
  } finally {
    pdfBuilding = false;
    setLoader(false);
  }
}

// Web Share API nivel 2: manda el PDF como fichero a la hoja del sistema,
// sin pasar por la carpeta de descargas. Devuelve false cuando el navegador
// no admite compartir ficheros (escritorio, Firefox) o cuando la llamada
// se rechaza porque el gesto del usuario ya caduco mientras se generaba el
// informe; en ambos casos quien llama cae a la descarga de siempre.
async function sharePdfFile(doc, filename, portfolioName) {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function") {
    return false;
  }
  if (typeof navigator.canShare !== "function" || typeof File !== "function") {
    return false;
  }

  let file;
  try {
    file = new File([doc.output("blob")], filename, { type: "application/pdf" });
  } catch {
    return false;
  }
  if (!navigator.canShare({ files: [file] })) {
    return false;
  }

  try {
    await navigator.share({ files: [file], title: textoPdf(portfolioName) });
    return true;
  } catch (error) {
    // Cancelar la hoja es una decision del usuario: no se descarga nada.
    return error?.name === "AbortError";
  }
}
