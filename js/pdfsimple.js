// =============================================================================
// pdfsimple.js - PDF "Resumen sencillo": una hoja clara para entregar a un
// cliente o para quien empieza. Tres o cuatro cifras grandes (valor, dinero
// invertido, ganancia y ultimos 12 meses), la evolucion del valor en el
// ultimo ano, el reparto en un anillo (con las compras y ventas del ano al
// lado si las hay) y la lista de activos (los 10 que mas valen y el resto en
// "Otros"). Lo comun (maquetacion, cabecera, tablas, grafico) esta en
// exportar.js.
// =============================================================================

const PDF_ACTIVOS_MAX = 10; // el resto va junto en "Otros"
const PDF_REPARTO_MAX = 6; // el resto del anillo va en "Resto"
// Colores del reparto: la paleta de series de la app en claro (gris para el resto).
const PDF_SERIES = ["#2A78D6", "#EB6834", "#1BAF7A", "#EDA100", "#E87BA4", "#008300"];

function pdfNombreActivo(row) {
  return row.resolvedName || row.symbol || assetDisplayName(row);
}

function resumenDatos(snapshot) {
  const ahora = Date.now();
  const items = pdfPosiciones(snapshot)
    .sort((a, b) => b.metrics.currentValue - a.metrics.currentValue || b.metrics.investment - a.metrics.investment);
  const valor = snapshot.totals.currentValue;
  const invertido = snapshot.totals.investment;
  const ganancia = valor - invertido;
  const primeraCompra = pdfPrimeraCompra(items);

  // Ultimos 12 meses (sin contar el dinero metido o sacado). Si la cartera
  // es mas joven, coincidiria casi con la ganancia y solo confundiria.
  const anual = cambioDeRango("1a", snapshot);
  const conAnual = Number.isFinite(anual.pct) && Number.isFinite(anual.inicio) && anual.inicio - (ahora - PDF_ANO_MS) <= PDF_ANO_MS * 0.1;

  const kpis = [
    {
      etiqueta: t("pdf.kpiValor"),
      valor: pdfImporte(valor),
      detalle: items.length === 1 ? t("pdf.unActivo") : t("pdf.nActivos", { n: items.length })
    },
    {
      etiqueta: t("pdf.kpiInvertido"),
      valor: pdfImporte(invertido),
      detalle: primeraCompra ? t("pdf.desde", { fecha: pdfFecha(primeraCompra, { month: "short", year: "numeric" }) }) : ""
    },
    {
      etiqueta: ganancia < 0 ? t("pdf.kpiPerdida") : t("pdf.kpiGanancia"),
      valor: pdfConSigno(ganancia),
      color: pdfTono(ganancia),
      detalle: invertido > 0 ? t("pdf.sobreInvertido", { pct: pdfPct((ganancia / invertido) * 100) }) : "",
      colorDetalle: pdfTono(ganancia)
    }
  ];
  if (conAnual) {
    kpis.push({
      etiqueta: t("pdf.kpiAnual"),
      valor: pdfPct(anual.pct),
      color: pdfTono(anual.pct),
      detalle: t("pdf.sinAportaciones")
    });
  }

  // Reparto: las que mas pesan y el resto en "Otros".
  const conValor = items.filter(({ metrics }) => metrics.currentValue > 0);
  const reparto = conValor.slice(0, PDF_REPARTO_MAX).map(({ row, metrics }, i) => ({
    nombre: pdfNombreActivo(row),
    valor: metrics.currentValue,
    color: pdfRgb(PDF_SERIES[i % PDF_SERIES.length])
  }));
  const restoReparto = conValor.slice(PDF_REPARTO_MAX);
  if (restoReparto.length) {
    reparto.push({
      nombre: t("pdf.resto", { n: restoReparto.length }),
      valor: restoReparto.reduce((s, { metrics }) => s + metrics.currentValue, 0),
      color: PDF_C.otros
    });
  }

  // Activos: los 10 que mas valen y el resto junto.
  const filas = items.slice(0, PDF_ACTIVOS_MAX).map(({ row, metrics }) => ({
    nombre: pdfNombreActivo(row),
    simbolo: String(row.symbol || "").toUpperCase(),
    cantidad: metrics.tokens,
    valor: metrics.currentValue,
    conPrecio: metrics.currentPrice > 0,
    invertido: metrics.investment,
    ganancia: metrics.currentValue - metrics.investment
  }));
  const resto = items.slice(PDF_ACTIVOS_MAX);
  if (resto.length === 1) {
    const { row, metrics } = resto[0];
    filas.push({
      nombre: pdfNombreActivo(row),
      simbolo: String(row.symbol || "").toUpperCase(),
      cantidad: metrics.tokens,
      valor: metrics.currentValue,
      conPrecio: metrics.currentPrice > 0,
      invertido: metrics.investment,
      ganancia: metrics.currentValue - metrics.investment
    });
  } else if (resto.length) {
    const suma = (campo) => resto.reduce((s, { metrics }) => s + (metrics[campo] || 0), 0);
    filas.push({
      nombre: t("pdf.otros", { n: resto.length }),
      simbolo: "",
      cantidad: null,
      valor: suma("currentValue"),
      conPrecio: true,
      invertido: suma("investment"),
      ganancia: suma("currentValue") - suma("investment"),
      otros: true
    });
  }

  // Compras y ventas de los ultimos 12 meses.
  const delAno = state.trades.filter((tr) => Number(tr.at) >= ahora - PDF_ANO_MS);
  const compras = delAno.filter((tr) => tr.type === "buy");
  const ventas = delAno.filter((tr) => tr.type === "sell");
  const realizado = ventas.reduce((s, tr) => s + (Number.isFinite(tr.realized) ? tr.realized : 0), 0);
  const movimientos = delAno.length
    ? {
        compras: compras.reduce((s, tr) => s + (Number(tr.amount) || 0), 0),
        nCompras: compras.length,
        ventas: ventas.reduce((s, tr) => s + (Number(tr.amount) || 0), 0),
        nVentas: ventas.length,
        realizado,
        conRealizado: ventas.some((tr) => Number.isFinite(tr.realized))
      }
    : null;

  const serie = pdfSerieAnual(snapshot, valor);
  const desde = serie ? serie.puntos[0].at : primeraCompra || ahora;
  const mes = { month: "short", year: "numeric" };
  const subtitulo = `${t("pdf.resumenAnual")} \u00b7 ${pdfFecha(desde, mes)} \u2013 ${pdfFecha(ahora, mes)}`;
  return {
    ahora,
    nombre: getPortfolioName(),
    titulo: t("pdf.resumenAnual"),
    cabecera: {
      subtitulo,
      derecha1: pdfFecha(ahora, { day: "numeric", month: "long", year: "numeric" }),
      derecha2: t("pdf.valoresEn", { moneda: pdfMoneda() })
    },
    items,
    kpis,
    serie,
    reparto: conValor.length >= 2 ? reparto : [],
    filas,
    movimientos
  };
}

// ── Bloques ──
function resumenBloques(doc, d) {
  const bloques = [{
    tipo: "caja",
    minC: 22,
    min: 26,
    max: 34,
    peso: 0.3,
    pintar: (x, y, w, h) => pdfPintarCifras(doc, d.kpis, x, y, w, h)
  }];
  if (d.serie) {
    bloques.push({
      tipo: "caja",
      titulo: t("pdf.evolucion"),
      minC: 36,
      min: 50,
      max: 110,
      peso: 1,
      grafico: true,
      pintar: (x, y, w, h) => pdfGraficoArea(doc, d.serie.puntos, x, y, w, h, {
        segunda: d.serie.invertido,
        color: pdfAcento(),
        leyenda: [
          { texto: t("pdf.leyendaValor") },
          { texto: t("pdf.leyendaInvertido"), discontinua: true, de: "segunda" }
        ]
      })
    });
  }
  if (d.reparto.length) {
    bloques.push({
      tipo: "caja",
      titulo: t("pdf.reparto"),
      extra: d.movimientos ? t("pdf.movimientos") : "",
      extraFuerte: true,
      minC: Math.max(34, 4 + d.reparto.length * 5),
      min: Math.max(44, Math.min(62, 12 + d.reparto.length * 6.5)),
      max: 82,
      peso: 0.7,
      grafico: true,
      pintar: (x, y, w, h) => pdfPintarReparto(doc, d, x, y, w, h)
    });
  } else if (d.movimientos) {
    bloques.push({
      tipo: "caja",
      titulo: t("pdf.movimientos"),
      min: 20,
      max: 24,
      peso: 0.3,
      pintar: (x, y, w, h) => pdfPintarMovimientos(doc, d.movimientos, x, y, w, h, false)
    });
  }
  bloques.push(resumenTablaActivos(d));
  return bloques;
}

function resumenTablaActivos(d) {
  const sinCentimos = d.filas.some((f) => Math.abs(f.valor) >= 100000 || Math.abs(f.ganancia) >= 100000);
  const conGanancia = (f) => f.conPrecio && f.invertido > 0;
  const columnas = [
    {
      titulo: t("pdf.colActivo"),
      flex: true,
      min: 40,
      pintar: (doc, f, x, y, w, h, tam) => {
        const base = pdfBase(y, h, tam);
        const escrito = pdfLinea(doc, f.nombre, x + PDF_PAD, base, { tam, peso: f.otros ? "normal" : "bold", color: f.otros ? PDF_C.t2 : PDF_C.t1, ancho: w - PDF_PAD * 2 });
        if (f.simbolo && textoPdf(f.simbolo) !== textoPdf(f.nombre).toUpperCase()) {
          const usado = pdfAnchoTexto(doc, escrito, tam, "bold") + 1.8;
          const libre = w - PDF_PAD * 2 - usado;
          if (libre > 6) {
            pdfLinea(doc, f.simbolo, x + PDF_PAD + usado, base, { tam: tam - 1, color: PDF_C.t3, ancho: libre });
          }
        }
      }
    },
    { titulo: t("pdf.colCantidad"), alinear: "right", texto: (f) => (f.cantidad === null ? "" : pdfCantidad(f.cantidad)), color: () => PDF_C.t2 },
    { titulo: t("pdf.colValor"), alinear: "right", peso: "bold", texto: (f) => (f.conPrecio ? pdfImporte(f.valor, sinCentimos) : t("pdf.sinPrecio")), color: (f) => (f.conPrecio ? PDF_C.t1 : PDF_C.t3) },
    {
      titulo: t("pdf.colGanancia"),
      alinear: "right",
      texto: (f) => (conGanancia(f) ? pdfConSigno(f.ganancia, sinCentimos) : "--"),
      color: (f) => (conGanancia(f) ? pdfTono(f.ganancia) : PDF_C.t3)
    },
    {
      titulo: t("pdf.colPct"),
      alinear: "right",
      texto: (f) => (conGanancia(f) ? pdfPct((f.ganancia / f.invertido) * 100) : "--"),
      color: (f) => (conGanancia(f) ? pdfTono(f.ganancia) : PDF_C.t3)
    }
  ];
  return {
    tipo: "tabla",
    titulo: t("pdf.activos"),
    columnas,
    filas: d.filas,
    filaMinC: 5.2,
    filaMin: 6.2,
    filaMax: 9.5,
    tamMax: 8.8,
    aire: 3,
    cabecera: PDF_CABECERA_TABLA
  };
}

// Anillo del reparto: cada trozo como figura cerrada (arco exterior y
// arco interior de vuelta), con una separacion blanca entre trozos.
function pdfAnillo(doc, partes, cx, cy, r) {
  const total = partes.reduce((s, p) => s + p.valor, 0);
  if (!(total > 0)) {
    return;
  }
  const dentro = r * 0.6;
  let angulo = -Math.PI / 2;
  partes.forEach((parte) => {
    const barrido = (parte.valor / total) * Math.PI * 2;
    const pasos = Math.max(2, Math.ceil((barrido / (Math.PI * 2)) * 120));
    const fuera = [];
    const vuelta = [];
    for (let k = 0; k <= pasos; k += 1) {
      const a = angulo + (barrido * k) / pasos;
      fuera.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
      vuelta.unshift([cx + Math.cos(a) * dentro, cy + Math.sin(a) * dentro]);
    }
    pdfRelleno(doc, parte.color);
    pdfTrazo(doc, PDF_C.blanco, partes.length > 1 ? 0.7 : 0);
    pdfTrazar(doc, [...fuera, ...vuelta], partes.length > 1 ? "FD" : "F", true);
    angulo += barrido;
  });
}

function pdfPintarReparto(doc, d, x, y, w, h) {
  const total = d.reparto.reduce((s, p) => s + p.valor, 0);
  const lado = d.movimientos ? 64 : 0;
  const diametro = Math.min(h - 2, 64);
  const r = diametro / 2;
  pdfAnillo(doc, d.reparto, x + r + 2, y + h / 2, r);

  // Leyenda: color, nombre y porcentaje; a dos columnas si hay sitio.
  const lx = x + diametro + 12;
  const anchoLeyenda = w - (lx - x) - (lado ? lado + 8 : 0);
  const columnas = !lado && d.reparto.length > 4 && anchoLeyenda > 110 ? 2 : 1;
  const porColumna = Math.ceil(d.reparto.length / columnas);
  const anchoCol = (anchoLeyenda - (columnas - 1) * 10) / columnas;
  const alto = Math.min(9, (h - 4) / porColumna);
  const tamLeyenda = alto < 6 ? 8 : 9;
  const arriba = y + (h - alto * porColumna) / 2;
  d.reparto.forEach((parte, i) => {
    const col = Math.floor(i / porColumna);
    const fx = lx + col * (anchoCol + 10);
    const fy = arriba + (i % porColumna) * alto;
    const base = pdfBase(fy, alto, tamLeyenda);
    pdfRelleno(doc, parte.color);
    doc.roundedRect(fx, fy + alto / 2 - 1.6, 3.2, 3.2, 0.8, 0.8, "F");
    const pct = pdfPeso((parte.valor / total) * 100);
    const anchoPct = pdfAnchoTexto(doc, pct, tamLeyenda, "bold");
    pdfLinea(doc, parte.nombre, fx + 5.5, base, { tam: tamLeyenda, color: PDF_C.t1, ancho: anchoCol - 5.5 - anchoPct - 3 });
    pdfLinea(doc, pct, fx + anchoCol, base, { tam: tamLeyenda, peso: "bold", alinear: "right" });
  });

  if (lado) {
    pdfPintarMovimientos(doc, d.movimientos, x + w - lado, y, lado, h, true);
  }
}

// Compras, ventas y ganancia cobrada de los ultimos 12 meses: en columna
// (al lado del anillo) o en fila (si no hay anillo).
function pdfPintarMovimientos(doc, m, x, y, w, h, enColumna) {
  const operaciones = (n) => (n === 1 ? t("pdf.unaOperacion") : t("pdf.nOperaciones", { n }));
  const celdas = [];
  if (m.nCompras) {
    celdas.push({ etiqueta: t("pdf.compras"), valor: pdfImporte(m.compras), detalle: operaciones(m.nCompras) });
  }
  if (m.nVentas) {
    celdas.push({ etiqueta: t("pdf.ventas"), valor: pdfImporte(m.ventas), detalle: operaciones(m.nVentas) });
  }
  if (m.conRealizado) {
    celdas.push({ etiqueta: t("pdf.gananciaCobrada"), valor: pdfConSigno(m.realizado), color: pdfTono(m.realizado) });
  }
  pdfRelleno(doc, PDF_C.suave);
  doc.roundedRect(x, y, w, h, 3, 3, "F");
  const n = celdas.length;
  celdas.forEach((c, i) => {
    const cw = enColumna ? w : w / n;
    const ch = enColumna ? h / n : h;
    const cx = x + (enColumna ? 0 : i * cw);
    const cy = y + (enColumna ? i * ch : 0);
    if (i) {
      pdfTrazo(doc, PDF_C.linea, 0.3);
      if (enColumna) {
        doc.line(x + 4, cy, x + w - 4, cy);
      } else {
        doc.line(cx, y + 4, cx, y + h - 4);
      }
    }
    const medio = cy + ch / 2;
    const etiqueta = pdfLinea(doc, c.etiqueta, cx + 4.5, medio - 2.6, { tam: 7.6, color: PDF_C.t2, ancho: cw - 9 });
    if (c.detalle) {
      const usado = pdfAnchoTexto(doc, etiqueta, 7.6) + 1.4;
      pdfLinea(doc, `\u00b7 ${c.detalle}`, cx + 4.5 + usado, medio - 2.6, { tam: 7.6, color: PDF_C.t3, ancho: cw - 9 - usado });
    }
    const tam = pdfTamQueCabe(doc, c.valor, cw - 9, 12, 8);
    pdfLinea(doc, c.valor, cx + 4.5, medio + 2.6, { tam, peso: "bold", color: c.color || PDF_C.t1, ancho: cw - 9 });
  });
}
