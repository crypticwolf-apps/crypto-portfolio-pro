// =============================================================================
// tarjeta.js - Tarjeta para compartir: una imagen de 1080 x 1350 con el
// resultado del periodo del grafico de Inicio, la linea del saldo y el
// reparto, SIN importes (solo porcentajes), lista para WhatsApp o redes.
// Con los colores del tema y del acento elegidos. Se entrega a la hoja de
// compartir del sistema si el navegador admite ficheros; si no, se descarga.
// =============================================================================

const TARJETA_ANCHO = 1080;
const TARJETA_ALTO = 1350;
const TARJETA_MARGEN = 72;

function coloresTarjeta() {
  const cs = getComputedStyle(document.documentElement);
  const v = (nombre, porDefecto) => cs.getPropertyValue(nombre).trim() || porDefecto;
  return {
    fondo: v("--c-bg", "#000000"),
    caja: v("--c-s1", "#0E0F11"),
    pista: v("--c-s3", "#222429"),
    t1: v("--c-t1", "#F4F5F7"),
    t2: v("--c-t2", "#A6ABB3"),
    t3: v("--c-t3", "#868B94"),
    ac: v("--c-ac", "#3DDC97"),
    pos: v("--c-pos", "#3DDC97"),
    neg: v("--c-neg", "#FF6B70"),
    series: [1, 2, 3, 4, 5, 6].map((i) => v(`--serie-${i}`, "#868B94"))
  };
}

// Texto cortado con "..." si no cabe en el ancho dado.
function textoQueCabe(ctx, texto, ancho) {
  let t = String(texto);
  if (ctx.measureText(t).width <= ancho) {
    return t;
  }
  while (t.length > 1 && ctx.measureText(`${t}…`).width > ancho) {
    t = t.slice(0, -1);
  }
  return `${t}…`;
}

function redondeado(ctx, x, y, ancho, alto, radio) {
  ctx.beginPath();
  ctx.moveTo(x + radio, y);
  ctx.arcTo(x + ancho, y, x + ancho, y + alto, radio);
  ctx.arcTo(x + ancho, y + alto, x, y + alto, radio);
  ctx.arcTo(x, y + alto, x, y, radio);
  ctx.arcTo(x, y, x + ancho, y, radio);
  ctx.closePath();
}

async function crearTarjeta() {
  if (document.fonts?.ready) {
    await document.fonts.ready;
  }
  const canvas = document.createElement("canvas");
  canvas.width = TARJETA_ANCHO;
  canvas.height = TARJETA_ALTO;
  const ctx = canvas.getContext("2d");
  const c = coloresTarjeta();
  const fuente = getComputedStyle(document.body).fontFamily || "sans-serif";
  const letra = (peso, tam) => { ctx.font = `${peso} ${tam}px ${fuente}`; };
  const m = TARJETA_MARGEN;
  const util = TARJETA_ANCHO - m * 2;
  const snapshot = buildSnapshot();

  // Fondo con un brillo suave del color de acento.
  ctx.fillStyle = c.fondo;
  ctx.fillRect(0, 0, TARJETA_ANCHO, TARJETA_ALTO);
  const brillo = ctx.createRadialGradient(TARJETA_ANCHO * 0.85, 120, 40, TARJETA_ANCHO * 0.85, 120, 700);
  brillo.addColorStop(0, c.ac);
  brillo.addColorStop(1, "rgba(0,0,0,0)");
  ctx.globalAlpha = 0.18;
  ctx.fillStyle = brillo;
  ctx.fillRect(0, 0, TARJETA_ANCHO, TARJETA_ALTO);
  ctx.globalAlpha = 1;

  // Cabecera: iniciales o emoji, nombre de la cartera y de la app.
  const avatarTxt = state.prefs.avatarTipo === "emoji" ? state.prefs.avatarEmoji : portfolioInitials(getPortfolioName());
  ctx.fillStyle = c.caja;
  ctx.beginPath();
  ctx.arc(m + 44, 128, 44, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = c.ac;
  letra(700, state.prefs.avatarTipo === "emoji" ? 44 : 32);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(avatarTxt, m + 44, 130);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = c.t1;
  letra(700, 50);
  ctx.fillText(textoQueCabe(ctx, getPortfolioName(), util - 120), m + 112, 124);
  ctx.fillStyle = c.t2;
  letra(500, 28);
  ctx.fillText("Crypto Portfolio Pro", m + 112, 164);

  // Resultado del periodo (el del grafico de Inicio), en grande.
  const cambio = homeRangeChange(snapshot);
  const pct = Number.isFinite(cambio.pct) ? cambio.pct : null;
  ctx.fillStyle = c.t2;
  letra(500, 32);
  ctx.fillText(textoQueCabe(ctx, cambio.label || "", util), m, 284);
  ctx.fillStyle = pct == null ? c.t1 : pct >= 0 ? c.pos : c.neg;
  letra(700, 150);
  ctx.fillText(pct == null ? "--" : formatSignedPercent(pct), m - 6, 430);

  // Dos datos mas en porcentaje: hoy y desde la compra.
  const hoy = getPortfolio24hChange(snapshot);
  const inversion = snapshot.totals.investment;
  const total = inversion > 0 ? ((snapshot.totals.currentValue - inversion + getRealizedPnl()) / inversion) * 100 : null;
  const chips = [
    [t("tarjeta.hoy"), hoy ? hoy.pct : null],
    [t("tarjeta.total"), total]
  ];
  let x = m;
  chips.forEach(([etiqueta, valor]) => {
    letra(600, 30);
    const texto = `${etiqueta}  ${valor == null ? "--" : formatSignedPercent(valor)}`;
    const ancho = ctx.measureText(texto).width + 48;
    ctx.fillStyle = c.caja;
    redondeado(ctx, x, 470, ancho, 64, 32);
    ctx.fill();
    ctx.fillStyle = valor == null ? c.t2 : valor >= 0 ? c.pos : c.neg;
    ctx.fillText(texto, x + 24, 513);
    x += ancho + 16;
  });

  // La linea del saldo del periodo (sin escala ni cifras).
  const datos = datosGraficoSaldo();
  const gx = m;
  const gy = 590;
  const gAncho = util;
  const gAlto = 290;
  if (datos && datos.points.length >= 2) {
    const puntos = datos.points;
    let min = Infinity;
    let max = -Infinity;
    puntos.forEach((p) => { if (p.value < min) min = p.value; if (p.value > max) max = p.value; });
    if (!(max > min)) {
      max = min + 1;
    }
    const primero = puntos[0].at;
    const span = Math.max(1, puntos[puntos.length - 1].at - primero);
    const xy = puntos.map((p) => [gx + ((p.at - primero) / span) * gAncho, gy + (1 - (p.value - min) / (max - min)) * gAlto]);
    const relleno = ctx.createLinearGradient(0, gy, 0, gy + gAlto);
    relleno.addColorStop(0, c.ac);
    relleno.addColorStop(1, "rgba(0,0,0,0)");
    ctx.beginPath();
    xy.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
    ctx.lineTo(xy[xy.length - 1][0], gy + gAlto);
    ctx.lineTo(xy[0][0], gy + gAlto);
    ctx.closePath();
    ctx.globalAlpha = 0.28;
    ctx.fillStyle = relleno;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    xy.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
    ctx.strokeStyle = c.ac;
    ctx.lineWidth = 6;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();
    const [ux, uy] = xy[xy.length - 1];
    ctx.fillStyle = c.ac;
    ctx.beginPath();
    ctx.arc(ux, uy, 11, 0, Math.PI * 2);
    ctx.fill();
  }

  // Reparto: las 5 con mas peso y el resto junto, en %.
  ctx.fillStyle = c.t1;
  letra(700, 36);
  ctx.fillText(t("tarjeta.reparto"), m, 958);
  const items = snapshot.items
    .filter(({ metrics }) => metrics.currentValue > 0)
    .sort((a, b) => b.metrics.currentValue - a.metrics.currentValue);
  const totalValor = items.reduce((s, { metrics }) => s + metrics.currentValue, 0);
  const colores = seriesColorMap(snapshot);
  const filas = items.slice(0, 5).map(({ row, metrics }) => {
    const variable = colores.get(row.id);
    const indice = variable ? Number(String(variable).replace(/\D/g, "")) - 1 : -1;
    return { nombre: String(row.symbol || assetDisplayName(row)).toUpperCase(), pct: (metrics.currentValue / totalValor) * 100, color: c.series[indice] || c.t3 };
  });
  const resto = items.slice(5).reduce((s, { metrics }) => s + metrics.currentValue, 0);
  if (resto > 0) {
    filas.push({ nombre: t("charts.others"), pct: (resto / totalValor) * 100, color: c.t3 });
  }
  filas.forEach((fila, i) => {
    const y = 1004 + i * 44;
    ctx.fillStyle = fila.color;
    ctx.beginPath();
    ctx.arc(m + 9, y, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = c.t1;
    letra(600, 28);
    ctx.fillText(textoQueCabe(ctx, fila.nombre, 200), m + 32, y + 10);
    ctx.fillStyle = c.pista;
    redondeado(ctx, m + 250, y - 6, util - 400, 12, 6);
    ctx.fill();
    ctx.fillStyle = fila.color;
    redondeado(ctx, m + 250, y - 6, Math.max(12, ((util - 400) * fila.pct) / 100), 12, 6);
    ctx.fill();
    ctx.fillStyle = c.t2;
    ctx.textAlign = "right";
    ctx.fillText(`${fila.pct.toFixed(1)}%`, m + util, y + 10);
    ctx.textAlign = "left";
  });

  // Pie: fecha y web.
  ctx.fillStyle = c.t3;
  letra(500, 26);
  ctx.fillText(intlFormatter("date", getUiLocale(), { day: "numeric", month: "long", year: "numeric" }).format(new Date()), m, TARJETA_ALTO - 56);
  ctx.textAlign = "right";
  ctx.fillText("cartera.cryptoatalaya.com", TARJETA_ANCHO - m, TARJETA_ALTO - 56);
  ctx.textAlign = "left";

  return new Promise((ok, mal) => canvas.toBlob((blob) => (blob ? ok(blob) : mal(new Error("sin imagen"))), "image/png"));
}

let tarjetaEnCurso = false;
async function compartirTarjeta() {
  if (tarjetaEnCurso) {
    return;
  }
  tarjetaEnCurso = true;
  try {
    const blob = await crearTarjeta();
    const fecha = new Date().toISOString().slice(0, 10);
    const nombre = `cartera-${fecha}.png`;
    const fichero = typeof File === "function" ? new File([blob], nombre, { type: "image/png" }) : null;
    if (fichero && typeof navigator.share === "function" && navigator.canShare?.({ files: [fichero] })) {
      try {
        await navigator.share({ files: [fichero], title: getPortfolioName() });
        return;
      } catch (error) {
        if (error?.name === "AbortError") {
          return;
        }
      }
    }
    const url = URL.createObjectURL(blob);
    const enlace = document.createElement("a");
    enlace.href = url;
    enlace.download = nombre;
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(t("tarjeta.descargada"), t("tarjeta.descargadaTexto"), "positive");
  } catch (error) {
    showToast(t("tarjeta.error"), t("tarjeta.errorTexto"), "negative");
  } finally {
    tarjetaEnCurso = false;
  }
}
