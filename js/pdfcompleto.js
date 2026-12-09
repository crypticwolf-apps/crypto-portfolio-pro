// =============================================================================
// pdfcompleto.js - PDF "Informe completo": todos los datos para quien quiere
// el detalle. Cifras principales, evolucion del valor con el rendimiento de
// cada periodo, composicion (mapa), posiciones, mercado de tus activos,
// objetivos de venta, compras y ventas, billeteras, alertas y, si caben sin
// anadir hojas, el rendimiento diario y el precio de 7 dias de los activos
// que mas pesan. Cada bloque sale solo si hay datos y cada cifra aparece una
// sola vez. Lo comun (maquetacion, cabecera, tablas, grafico) esta en
// exportar.js.
// =============================================================================

const PDF_OPERACIONES_MAX = 60;
const PDF_ALERTAS_MAX = 20;

// Color de un cambio (mapa y calendario): gris en 0 y mas intenso hasta el tope.
function pdfColorCambio(cambio, tope) {
  if (!Number.isFinite(cambio) || Math.abs(cambio) < 0.005) {
    return { fondo: PDF_C.neutro, texto: PDF_C.t2 };
  }
  const k = 0.22 + 0.78 * Math.min(1, Math.abs(cambio) / tope);
  return {
    fondo: pdfMezcla(PDF_C.neutro, cambio > 0 ? PDF_C.pos : PDF_C.neg, k),
    texto: k > 0.55 ? PDF_C.blanco : PDF_C.t1
  };
}

// Cambio de cada periodo. Si dos periodos empiezan en el mismo momento (la
// cartera es mas joven que ambos) darian la misma cifra: sale solo el corto.
function pdfPeriodos(snapshot) {
  const ahora = Date.now();
  const periodos = [];
  [["1s", "pdf.p1s"], ["1m", "pdf.p1m"], ["3m", "pdf.p3m"], ["1a", "pdf.p1a"]].forEach(([rango, clave]) => {
    const cambio = cambioDeRango(rango, snapshot);
    if (!Number.isFinite(cambio.pct) || !Number.isFinite(cambio.inicio)) {
      return;
    }
    const ventana = RANGOS_INICIO[rango];
    const tarde = cambio.inicio - (ahora - ventana) > ventana * 0.1;
    const previo = periodos[periodos.length - 1];
    if (previo && tarde && (previo.tarde || Math.abs(previo.inicio - cambio.inicio) < 2.5 * 86400000)) {
      return;
    }
    periodos.push({
      etiqueta: t(clave),
      nota: tarde ? t("pdf.desde", { fecha: pdfFechaCorta(cambio.inicio) }) : "",
      pct: cambio.pct,
      delta: cambio.delta,
      inicio: cambio.inicio,
      tarde
    });
  });
  return periodos;
}

function pdfConValor(items) {
  return items
    .filter(({ metrics }) => metrics.currentValue > 0)
    .sort((a, b) => b.metrics.currentValue - a.metrics.currentValue);
}

function completoDatos(snapshot) {
  const ahora = Date.now();
  // Mismo orden que la tabla de la app (columna, direccion y fijados).
  const orden = new Map(getSortedRows().map((row, index) => [row.id, index]));
  const posicion = (row) => orden.get(row.id) ?? Number.MAX_SAFE_INTEGER;
  const items = pdfPosiciones(snapshot).sort((a, b) => posicion(a.row) - posicion(b.row));
  const valor = snapshot.totals.currentValue;
  const invertido = snapshot.totals.investment;
  const resultado = valor - invertido;
  const ventas = state.trades.filter((tr) => tr.type === "sell" && Number.isFinite(tr.realized));
  const realizado = ventas.reduce((s, tr) => s + tr.realized, 0);
  const hoy = getPortfolio24hChange(snapshot);
  const estables = valor > 0
    ? (items.filter(({ row }) => getAssetCategory(row) === "stable").reduce((s, { metrics }) => s + metrics.currentValue, 0) / valor) * 100
    : 0;
  const desde = pdfPrimeraCompra(items);

  const kpis = [
    {
      etiqueta: t("pdf.kpiValor"),
      valor: pdfImporte(valor),
      detalle: estables >= 0.5 ? t("pdf.estables", { pct: pdfPeso(estables) }) : ""
    },
    {
      etiqueta: t("pdf.kpiInvertido"),
      valor: pdfImporte(invertido),
      detalle: desde ? t("pdf.desde", { fecha: pdfFecha(desde, { month: "short", year: "numeric" }) }) : ""
    },
    {
      etiqueta: resultado < 0 ? t("pdf.kpiPerdida") : t("pdf.kpiGanancia"),
      valor: pdfConSigno(resultado),
      color: pdfTono(resultado),
      detalle: invertido > 0 ? pdfPct((resultado / invertido) * 100) : "",
      colorDetalle: pdfTono(resultado)
    }
  ];
  if (hoy) {
    kpis.push({
      etiqueta: t("pdf.kpiHoy"),
      valor: pdfConSigno(hoy.delta),
      color: pdfTono(hoy.delta),
      detalle: pdfPct(hoy.pct),
      colorDetalle: pdfTono(hoy.pct)
    });
  }
  if (ventas.length) {
    kpis.push({
      etiqueta: t("pdf.gananciaCobrada"),
      valor: pdfConSigno(realizado),
      color: pdfTono(realizado),
      detalle: ventas.length === 1 ? t("pdf.unaVenta") : t("pdf.nVentas", { n: ventas.length })
    });
  }

  const serie = pdfSerieAnual(snapshot, valor);
  let maximo = null;
  if (serie && valor > 0) {
    const pico = serie.puntos.reduce((m, p) => (p.value > m.value ? p : m), serie.puntos[0]);
    const pct = pico.value > valor ? (valor / pico.value - 1) * 100 : 0;
    maximo = { valor: Math.max(pico.value, valor), at: pico.value > valor ? pico.at : ahora, pct };
  }

  const conValor = pdfConValor(items);
  const objetivos = getPlanPositions()
    .filter((p) => p.tokens > 0)
    .map((p) => ({ p, sim: computeTpProgressive(p) }))
    .filter(({ sim }) => sim.hasTp)
    .sort((a, b) => posicion(a.p.row) - posicion(b.p.row));
  const operaciones = state.trades.slice().sort((a, b) => Number(b.at) - Number(a.at));
  const calendario = rendimientoDiario(snapshot) || [];
  // Precio de 7 dias de los activos que mas pesan (relleno opcional).
  const semanas = conValor
    .filter(({ row }) => Array.isArray(row.sparkline7d) && row.sparkline7d.filter((v) => Number.isFinite(v) && v > 0).length >= 8)
    .slice(0, 3)
    .map(({ row, metrics }) => {
      const precios = row.sparkline7d.filter((v) => Number.isFinite(v) && v > 0);
      const paso = (7 * 86400000) / (precios.length - 1);
      const inicio = ahora - 7 * 86400000;
      return {
        row,
        medio: metrics.entryPrice,
        cambio: (precios[precios.length - 1] / precios[0] - 1) * 100,
        max: Math.max(...precios),
        min: Math.min(...precios),
        puntos: precios.map((v, i) => ({ at: inicio + i * paso, value: v }))
      };
    });
  const fng = state.market.fearGreed;
  const dominancia = Number.isFinite(state.market.btcDominance) ? state.market.btcDominance : null;
  const miedo = fng && Number.isFinite(fng.value) ? fng.value : null;
  const billeteras = state.wallets.map((wallet) => {
    const filas = walletRows(wallet.id);
    return { wallet, filas, valor: filas.reduce((s, row) => s + (computeRowMetrics(row).currentValue || 0), 0) };
  });

  const resumen = [
    t("pdf.informeCompleto"),
    items.length === 1 ? t("pdf.unActivo") : t("pdf.nActivos", { n: items.length }),
    billeteras.length ? (billeteras.length === 1 ? t("pdf.unaBilletera") : t("pdf.nBilleteras", { n: billeteras.length })) : ""
  ].filter(Boolean).join(" · ");
  const mercado = [
    dominancia !== null ? t("pdf.dominancia", { pct: pdfPeso(dominancia) }) : "",
    miedo !== null ? t("pdf.miedo", { valor: `${miedo} (${t(fngClassificationKey(miedo))})` }) : ""
  ].filter(Boolean).join(" · ");

  return {
    ahora,
    nombre: getPortfolioName(),
    titulo: t("pdf.informeCompleto"),
    cabecera: {
      subtitulo: resumen,
      derecha1: `${pdfFecha(ahora, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })} · ${pdfMoneda()}`,
      derecha2: mercado,
      corto: `${t("pdf.informeCompleto")} · ${pdfFechaLarga(ahora)}`
    },
    items,
    valor,
    kpis,
    serie,
    periodos: serie ? pdfPeriodos(snapshot) : [],
    maximo,
    mapa: conValor.length >= 2 ? bloquesMapa(snapshot) : [],
    mercado: items.filter(({ row }) => Number.isFinite(row.marketCap) || Number.isFinite(row.high24h) || (Array.isArray(row.sparkline7d) && row.sparkline7d.length > 2)),
    objetivos,
    plan: objetivos.length ? computeTpGlobalProgressive() : null,
    operaciones: operaciones.slice(0, PDF_OPERACIONES_MAX),
    operacionesTotal: operaciones.length,
    billeteras,
    alertas: state.alerts.slice(0, PDF_ALERTAS_MAX),
    calendario: calendario.length >= 10 ? calendario : [],
    semanas
  };
}

// ── Bloques ──
function completoBloques(doc, d) {
  const bloques = [{
    tipo: "caja",
    minC: 22,
    min: 24,
    max: 30,
    peso: 0.25,
    pintar: (x, y, w, h) => pdfPintarCifras(doc, d.kpis, x, y, w, h)
  }];
  if (d.serie) {
    bloques.push({
      tipo: "caja",
      titulo: t("pdf.evolucion"),
      minC: 44,
      min: 52,
      max: 100,
      peso: 1,
      grafico: true,
      pintar: (x, y, w, h) => pdfPintarEvolucion(doc, d, x, y, w, h)
    });
  }
  if (d.mapa.length) {
    bloques.push({
      tipo: "caja",
      titulo: t("pdf.composicion"),
      extra: t("pdf.composicionAyuda"),
      minC: 28,
      min: 32,
      max: 80,
      peso: 0.8,
      grafico: true,
      pintar: (x, y, w, h) => pdfPintarMapa(doc, d, x, y, w, h)
    });
  }
  bloques.push(pdfTablaPosiciones(d));
  if (d.mercado.length) {
    bloques.push(pdfTablaMercado(d));
  }
  if (d.objetivos.length) {
    bloques.push(pdfTablaObjetivos(d));
  }
  if (d.operaciones.length) {
    bloques.push(pdfTablaOperaciones(d));
  }
  if (d.billeteras.length) {
    bloques.push(pdfTablaBilleteras(d));
  }
  if (d.alertas.length) {
    const alto = Math.ceil(d.alertas.length / 2) * 5.6;
    bloques.push({
      tipo: "caja",
      titulo: t("pdf.alertas"),
      min: alto,
      max: alto,
      peso: 0,
      pintar: (x, y, w, h) => pdfPintarAlertas(doc, d, x, y, w, h)
    });
  }
  if (d.calendario.length) {
    bloques.push({
      tipo: "caja",
      opcional: true,
      titulo: t("pdf.calendario"),
      extra: pdfResumenCalendario(d.calendario),
      minC: 30,
      min: 34,
      max: 64,
      peso: 0.6,
      pintar: (x, y, w, h) => pdfPintarCalendario(doc, d, x, y, w, h)
    });
  }
  d.semanas.forEach((semana) => {
    bloques.push({
      tipo: "caja",
      opcional: true,
      titulo: t("pdf.semanaTitulo", { activo: String(semana.row.symbol || assetDisplayName(semana.row)).toUpperCase() }),
      extra: t("pdf.semanaExtremos", { max: pdfPrecio(semana.max), min: pdfPrecio(semana.min) }),
      min: 40,
      max: 85,
      peso: 1,
      grafico: true,
      pintar: (x, y, w, h) => pdfPintarSemana(doc, semana, x, y, w, h)
    });
  });
  return bloques;
}

// Simbolo en negrita y nombre en gris detras, cortado si no cabe.
function pdfCeldaActivo(doc, row, x, y, w, h, tam) {
  const simbolo = String(row.symbol || assetDisplayName(row)).toUpperCase();
  const nombre = row.resolvedName || "";
  const base = pdfBase(y, h, tam);
  const escrito = pdfLinea(doc, simbolo, x + PDF_PAD, base, { tam, peso: "bold", ancho: w - PDF_PAD * 2 });
  if (!nombre || textoPdf(nombre).toUpperCase() === textoPdf(simbolo)) {
    return;
  }
  const usado = pdfAnchoTexto(doc, escrito, tam, "bold") + 1.6;
  const libre = w - PDF_PAD * 2 - usado;
  if (libre > 6) {
    pdfLinea(doc, nombre, x + PDF_PAD + usado, base, { tam: tam - 0.8, color: PDF_C.t3, ancho: libre });
  }
}

function pdfColumnaActivo(min = 30) {
  return {
    titulo: t("pdf.colActivo"),
    flex: true,
    min,
    pintar: (doc, fila, x, y, w, h, tam) => pdfCeldaActivo(doc, fila.row, x, y, w, h, tam)
  };
}

function pdfTablaPosiciones(d) {
  const sinCentimos = d.items.some(({ metrics }) => Math.abs(metrics.currentValue) >= 100000 || Math.abs(metrics.pnlUsd) >= 100000);
  const base = d.valor > 0 ? d.valor : 0;
  const pesos = d.items.map(({ metrics }) => (base > 0 ? (metrics.currentValue / base) * 100 : 0));
  const pesoMax = Math.max(...pesos, 0.0001);
  const filas = d.items.map(({ row, metrics }, i) => ({ row, metrics, peso: pesos[i] }));
  const conPrecio = (f) => f.metrics.currentPrice > 0;
  const columnas = [
    pdfColumnaActivo(),
    { titulo: t("pdf.colCantidad"), alinear: "right", texto: (f) => pdfCantidad(f.metrics.tokens) },
    { titulo: t("pdf.colPrecioMedio"), alinear: "right", texto: (f) => pdfPrecio(f.metrics.entryPrice) },
    { titulo: t("pdf.colPrecio"), alinear: "right", texto: (f) => (conPrecio(f) ? pdfPrecio(f.metrics.currentPrice) : t("pdf.sinPrecio")), color: (f) => (conPrecio(f) ? PDF_C.t1 : PDF_C.t3) }
  ];
  if (filas.some((f) => Number.isFinite(f.row.priceChange24h))) {
    columnas.push({
      titulo: t("pdf.col24h"),
      alinear: "right",
      texto: (f) => (Number.isFinite(f.row.priceChange24h) ? pdfPct(f.row.priceChange24h) : "--"),
      color: (f) => (Number.isFinite(f.row.priceChange24h) ? pdfTono(f.row.priceChange24h) : PDF_C.t3)
    });
  }
  columnas.push(
    { titulo: t("pdf.colValor"), alinear: "right", peso: "bold", texto: (f) => (conPrecio(f) ? pdfImporte(f.metrics.currentValue, sinCentimos) : "--") },
    {
      titulo: t("pdf.colGanancia"),
      alinear: "right",
      texto: (f) => (conPrecio(f) && f.metrics.investment > 0 ? pdfConSigno(f.metrics.pnlUsd, sinCentimos) : "--"),
      color: (f) => pdfTono(conPrecio(f) ? f.metrics.pnlUsd : 0)
    },
    {
      titulo: t("pdf.colPct"),
      alinear: "right",
      texto: (f) => (conPrecio(f) && f.metrics.investment > 0 ? pdfPct(f.metrics.pnlPct) : "--"),
      color: (f) => pdfTono(conPrecio(f) ? f.metrics.pnlPct : 0)
    }
  );
  if (filas.length > 1) {
    columnas.push({
      titulo: t("pdf.colPeso"),
      alinear: "right",
      extra: 9,
      texto: (f) => pdfPeso(f.peso),
      pintar: (doc, f, x, y, w, h, tam) => {
        const barra = 7;
        const by = y + h / 2 - 0.6;
        pdfRelleno(doc, PDF_C.linea);
        doc.rect(x + PDF_PAD, by, barra, 1.2, "F");
        pdfRelleno(doc, pdfAcento());
        doc.rect(x + PDF_PAD, by, Math.max(0.3, barra * (f.peso / pesoMax)), 1.2, "F");
        pdfLinea(doc, pdfPeso(f.peso), x + w - PDF_PAD, pdfBase(y, h, tam), { tam, color: PDF_C.t1, alinear: "right" });
      }
    });
  }
  return {
    tipo: "tabla",
    titulo: t("pdf.posiciones"),
    columnas,
    filas,
    filaMinC: 5,
    filaMin: 5.6,
    filaMax: 8,
    cabecera: PDF_CABECERA_TABLA
  };
}

// Mini grafico de una serie de precios (7 dias).
function pdfMiniGrafico(doc, valores, x, y, w, h, color) {
  const lista = (valores || []).filter((v) => Number.isFinite(v) && v > 0);
  if (lista.length < 2) {
    return;
  }
  const min = Math.min(...lista);
  const max = Math.max(...lista);
  const rango = max - min || 1;
  const puntos = lista.map((v, i) => [x + (i / (lista.length - 1)) * w, y + h - ((v - min) / rango) * h]);
  pdfTrazo(doc, color, 0.35);
  doc.setLineJoin("round");
  pdfTrazar(doc, puntos);
}

function pdfTablaMercado(d) {
  const filas = d.mercado.map(({ row, metrics }) => {
    const semana = Array.isArray(row.sparkline7d) ? row.sparkline7d.filter((v) => Number.isFinite(v) && v > 0) : [];
    return {
      row,
      metrics,
      semana,
      cambio7d: semana.length > 1 ? (semana[semana.length - 1] / semana[0] - 1) * 100 : null
    };
  });
  const columnas = [pdfColumnaActivo(26)];
  if (filas.some((f) => Number.isFinite(f.row.marketCapRank))) {
    columnas.push({ titulo: t("pdf.colPuesto"), alinear: "right", texto: (f) => (Number.isFinite(f.row.marketCapRank) ? `#${f.row.marketCapRank}` : "--") });
  }
  if (filas.some((f) => Number.isFinite(f.row.marketCap))) {
    columnas.push({ titulo: t("pdf.colCapitalizacion"), alinear: "right", texto: (f) => (Number.isFinite(f.row.marketCap) ? pdfCompacto(f.row.marketCap) : "--") });
  }
  if (filas.some((f) => Number.isFinite(f.row.volume24h))) {
    columnas.push({ titulo: t("pdf.colVolumen"), alinear: "right", texto: (f) => (Number.isFinite(f.row.volume24h) ? pdfCompacto(f.row.volume24h) : "--") });
  }
  if (filas.some((f) => f.row.high24h > 0 && f.row.low24h > 0)) {
    // Rango del dia: minimo, barra con el precio actual y maximo.
    columnas.push({
      titulo: t("pdf.colRango"),
      alinear: "center",
      medir: (f, tam) => [[`${pdfPrecio(f.row.low24h)}  ${pdfPrecio(f.row.high24h)}`, tam - 0.8, "normal"]],
      extra: 16,
      pintar: (doc, f, x, y, w, h, tam) => {
        const bajo = f.row.low24h;
        const alto = f.row.high24h;
        const precio = f.metrics.currentPrice;
        const base = pdfBase(y, h, tam - 0.8);
        if (!(bajo > 0 && alto > 0)) {
          pdfLinea(doc, "--", x + w / 2, base, { tam, color: PDF_C.t3, alinear: "center" });
          return;
        }
        const izq = pdfLinea(doc, pdfPrecio(bajo), x + PDF_PAD, base, { tam: tam - 0.8, color: PDF_C.t3 });
        pdfLinea(doc, pdfPrecio(alto), x + w - PDF_PAD, base, { tam: tam - 0.8, color: PDF_C.t3, alinear: "right" });
        const anchoIzq = pdfAnchoTexto(doc, izq, tam - 0.8);
        const anchoDer = pdfAnchoTexto(doc, pdfPrecio(alto), tam - 0.8);
        const bx = x + PDF_PAD + anchoIzq + 2;
        const bw = w - PDF_PAD * 2 - anchoIzq - anchoDer - 4;
        if (bw < 4) {
          return;
        }
        const by = y + h / 2;
        pdfTrazo(doc, PDF_C.linea, 0.8);
        doc.setLineCap("round");
        doc.line(bx, by, bx + bw, by);
        if (precio > 0) {
          const k = Math.max(0, Math.min(1, (precio - bajo) / (alto - bajo || 1)));
          pdfRelleno(doc, pdfAcento());
          doc.circle(bx + bw * k, by, 0.9, "F");
        }
      }
    });
  }
  if (filas.some((f) => f.semana.length > 1)) {
    columnas.push({
      titulo: t("pdf.col7d"),
      alinear: "right",
      medir: (f, tam) => [[Number.isFinite(f.cambio7d) ? pdfPct(f.cambio7d) : "--", tam, "normal"]],
      extra: 16,
      pintar: (doc, f, x, y, w, h, tam) => {
        const texto = Number.isFinite(f.cambio7d) ? pdfPct(f.cambio7d) : "--";
        const color = Number.isFinite(f.cambio7d) ? pdfTono(f.cambio7d) : PDF_C.t3;
        pdfLinea(doc, texto, x + w - PDF_PAD, pdfBase(y, h, tam), { tam, color, alinear: "right" });
        const anchoTexto = pdfAnchoTexto(doc, texto, tam);
        const gw = w - PDF_PAD * 2 - anchoTexto - 2.5;
        if (gw > 6 && f.semana.length > 1) {
          pdfMiniGrafico(doc, f.semana, x + PDF_PAD, y + h * 0.22, gw, h * 0.56, color);
        }
      }
    });
  }
  return {
    tipo: "tabla",
    titulo: t("pdf.mercado"),
    extra: t("pdf.mercadoAyuda"),
    columnas,
    filas,
    filaMinC: 5.2,
    filaMin: 5.8,
    filaMax: 8,
    cabecera: PDF_CABECERA_TABLA
  };
}

// Barra del precio medio al objetivo mas alto, con una marca por objetivo
// (verde si ya se alcanzo) y el precio actual.
function pdfBarraObjetivos(doc, p, niveles, x, y, w) {
  const cur = p.price;
  const ordenados = niveles.slice().sort((a, b) => a.price - b.price);
  const base = p.avg > 0 ? Math.min(p.avg, cur || p.avg, ordenados[0].price) : Math.min(cur, ordenados[0].price) * 0.8;
  const tope = Math.max(ordenados[ordenados.length - 1].price, cur || 0);
  const span = tope - base || 1;
  const pos = (v) => x + Math.max(0, Math.min(1, (v - base) / span)) * w;
  pdfTrazo(doc, PDF_C.linea, 1.1);
  doc.setLineCap("round");
  doc.line(x, y, x + w, y);
  if (cur > 0) {
    pdfTrazo(doc, pdfAcento(), 1.1);
    doc.line(x, y, Math.max(x + 0.01, pos(cur)), y);
  }
  ordenados.forEach((nivel) => {
    pdfRelleno(doc, cur >= nivel.price ? PDF_C.pos : PDF_C.blanco);
    pdfTrazo(doc, cur >= nivel.price ? PDF_C.pos : PDF_C.t3, 0.25);
    doc.circle(pos(nivel.price), y, 0.85, "FD");
  });
}

function pdfTablaObjetivos(d) {
  const filas = d.objetivos.map(({ p, sim }) => ({ row: p.row, p, sim, niveles: getTpLevels(p) }));
  const sinCentimos = filas.some((f) => Math.abs(f.sim.totalOut) >= 100000);
  const textoVende = (nivel) => t("pdf.vende", { pct: pdfPeso(nivel.pct).replace(/[.,]0(?=\D*$)/, "") });
  const celdaTp = (indice) => ({
    titulo: `TP${indice + 1}`,
    alinear: "right",
    medir: (f, tam) => {
      const nivel = f.niveles.find((n) => n.idx === indice);
      return nivel ? [[pdfPrecio(nivel.price), tam, "bold"], [textoVende(nivel), tam - 1.2, "normal"]] : [["--", tam, "normal"]];
    },
    pintar: (doc, f, x, y, w, h, tam) => {
      const nivel = f.niveles.find((n) => n.idx === indice);
      const xd = x + w - PDF_PAD;
      if (!nivel) {
        pdfLinea(doc, "--", xd, pdfBase(y, h, tam), { tam, color: PDF_C.t3, alinear: "right" });
        return;
      }
      const alcanzado = f.p.price > 0 && f.p.price >= nivel.price;
      pdfLinea(doc, pdfPrecio(nivel.price), xd, y + h / 2 - 0.4, { tam, peso: "bold", color: alcanzado ? PDF_C.pos : PDF_C.t1, alinear: "right" });
      pdfLinea(doc, textoVende(nivel), xd, y + h / 2 + 2.9, { tam: tam - 1.2, color: PDF_C.t3, alinear: "right" });
    }
  });
  const columnas = [pdfColumnaActivo(24), celdaTp(0)];
  if (filas.some((f) => f.niveles.some((n) => n.idx === 1))) {
    columnas.push(celdaTp(1));
  }
  if (filas.some((f) => f.niveles.some((n) => n.idx === 2))) {
    columnas.push(celdaTp(2));
  }
  const textoSiguiente = (f) => {
    const siguiente = f.niveles.slice().sort((a, b) => a.price - b.price).find((n) => n.price > f.p.price);
    if (!(f.p.price > 0)) {
      return "--";
    }
    return siguiente
      ? t("pdf.falta", { tp: siguiente.label, pct: pdfPct((siguiente.price / f.p.price - 1) * 100) })
      : t("tp.todosAlcanzados");
  };
  columnas.push(
    {
      titulo: t("pdf.colSiguiente"),
      medir: (f, tam) => [[textoSiguiente(f), tam - 0.8, "normal"]],
      extra: 4,
      pintar: (doc, f, x, y, w, h, tam) => {
        const texto = textoSiguiente(f);
        const todos = texto === t("tp.todosAlcanzados");
        pdfLinea(doc, texto, x + PDF_PAD, y + h / 2 - 0.6, { tam: tam - 0.8, color: todos ? PDF_C.pos : PDF_C.t2, ancho: w - PDF_PAD * 2 });
        pdfBarraObjetivos(doc, f.p, f.niveles, x + PDF_PAD + 0.9, y + h / 2 + 2.2, w - PDF_PAD * 2 - 1.8);
      }
    },
    {
      titulo: t("pdf.colSiCumple"),
      alinear: "right",
      medir: (f, tam) => [
        [pdfImporte(f.sim.totalOut, sinCentimos), tam, "bold"],
        [`${pdfConSigno(f.sim.profit, true)} (${pdfPct(f.sim.roi)})`, tam - 1.2, "normal"]
      ],
      pintar: (doc, f, x, y, w, h, tam) => {
        const xd = x + w - PDF_PAD;
        pdfLinea(doc, pdfImporte(f.sim.totalOut, sinCentimos), xd, y + h / 2 - 0.4, { tam, peso: "bold", alinear: "right" });
        pdfLinea(doc, `${pdfConSigno(f.sim.profit, true)} (${pdfPct(f.sim.roi)})`, xd, y + h / 2 + 2.9, { tam: tam - 1.2, color: pdfTono(f.sim.profit), alinear: "right" });
      }
    }
  );
  const plan = d.plan;
  return {
    tipo: "tabla",
    titulo: t("pdf.objetivos"),
    // Con un solo activo el resumen repetiria su fila.
    extra: plan && plan.count > 1
      ? t("pdf.planResumen", { sale: pdfImporte(plan.totalOut, true), queda: pdfImporte(plan.remainingValue, true), pct: pdfPct(plan.roi) })
      : "",
    columnas,
    filas,
    filaMinC: 8.4,
    filaMin: 9,
    filaMax: 11.5,
    cabecera: PDF_CABECERA_TABLA
  };
}

function pdfTablaOperaciones(d) {
  const filas = d.operaciones.map((tr) => ({ tr, row: getRowById(tr.rowId) }));
  const conComision = filas.some((f) => Number(f.tr.fee) > 0);
  const conGanancia = filas.some((f) => f.tr.type === "sell" && Number.isFinite(f.tr.realized));
  const columnas = [
    { titulo: t("pdf.colFecha"), texto: (f) => pdfFecha(Number(f.tr.at), { day: "2-digit", month: "2-digit", year: "2-digit" }), color: () => PDF_C.t2 },
    {
      titulo: t("pdf.colOperacion"),
      peso: "bold",
      texto: (f) => (f.tr.type === "buy" ? t("trades.buy") : t("trades.sell")),
      color: (f) => (f.tr.type === "buy" ? PDF_C.t1 : PDF_C.pos)
    },
    {
      titulo: t("pdf.colActivo"),
      flex: true,
      min: 22,
      pintar: (doc, f, x, y, w, h, tam) => {
        if (f.row) {
          pdfCeldaActivo(doc, f.row, x, y, w, h, tam);
        } else {
          pdfLinea(doc, f.tr.symbol || "--", x + PDF_PAD, pdfBase(y, h, tam), { tam, peso: "bold", ancho: w - PDF_PAD * 2 });
        }
      }
    },
    { titulo: t("pdf.colCantidad"), alinear: "right", texto: (f) => (Number.isFinite(f.tr.tokens) ? pdfCantidad(f.tr.tokens) : "--") },
    { titulo: t("pdf.colPrecio"), alinear: "right", texto: (f) => pdfPrecio(Number(f.tr.price)) },
    { titulo: t("pdf.colImporte"), alinear: "right", peso: "bold", texto: (f) => pdfImporte(Number(f.tr.amount) || 0) }
  ];
  if (conComision) {
    columnas.push({ titulo: t("pdf.colComision"), alinear: "right", texto: (f) => (Number(f.tr.fee) > 0 ? pdfImporte(Number(f.tr.fee)) : "--"), color: () => PDF_C.t2 });
  }
  if (conGanancia) {
    columnas.push({
      titulo: t("pdf.colGanancia"),
      alinear: "right",
      texto: (f) => (f.tr.type === "sell" && Number.isFinite(f.tr.realized) ? pdfConSigno(f.tr.realized) : ""),
      color: (f) => pdfTono(f.tr.type === "sell" ? f.tr.realized : 0)
    });
  }
  // Resumen del titulo: compras, ventas y comisiones de todas las operaciones.
  let compras = 0;
  let nCompras = 0;
  let vendido = 0;
  let nVentas = 0;
  let comisiones = 0;
  state.trades.forEach((tr) => {
    if (tr.type === "buy") {
      compras += Number(tr.amount) || 0;
      nCompras += 1;
    } else if (tr.type === "sell") {
      vendido += Number(tr.amount) || 0;
      nVentas += 1;
    }
    comisiones += Number(tr.fee) || 0;
  });
  const partes = [];
  if (nCompras) {
    partes.push(t(nCompras === 1 ? "pdf.unaCompra" : "pdf.nCompras", { n: nCompras, valor: pdfImporte(compras, true) }));
  }
  if (nVentas) {
    partes.push(t(nVentas === 1 ? "pdf.unaVentaPor" : "pdf.nVentasPor", { n: nVentas, valor: pdfImporte(vendido, true) }));
  }
  if (comisiones > 0) {
    partes.push(t("pdf.comisiones", { valor: pdfImporte(comisiones) }));
  }
  if (d.operacionesTotal > d.operaciones.length) {
    partes.push(t("pdf.recientes", { n: d.operaciones.length, total: d.operacionesTotal }));
  }
  return {
    tipo: "tabla",
    titulo: t("pdf.operaciones"),
    extra: partes.join(" · "),
    columnas,
    filas,
    filaMinC: 4.8,
    filaMin: 5.2,
    filaMax: 7,
    cabecera: PDF_CABECERA_TABLA
  };
}

function pdfDireccionCorta(direccion) {
  const s = String(direccion || "");
  return s.length > 16 ? `${s.slice(0, 8)}…${s.slice(-6)}` : s || "--";
}

function pdfTablaBilleteras(d) {
  const columnas = [
    { titulo: t("pdf.colNombre"), flex: true, min: 28, peso: "bold", texto: (f) => walletDisplayName(f.wallet) },
    { titulo: t("pdf.colRed"), texto: (f) => walletChainLabel(f.wallet.chain || "evm"), color: () => PDF_C.t2 },
    { titulo: t("pdf.colDireccion"), texto: (f) => pdfDireccionCorta(f.wallet.address), color: () => PDF_C.t2 },
    { titulo: t("pdf.colActivos"), alinear: "right", texto: (f) => String(f.filas.length) },
    { titulo: t("pdf.colValor"), alinear: "right", peso: "bold", texto: (f) => pdfImporte(f.valor) },
    { titulo: t("pdf.colLeida"), alinear: "right", texto: (f) => (f.wallet.syncedAt ? formatDateTime(f.wallet.syncedAt) : "--"), color: () => PDF_C.t2 }
  ];
  return {
    tipo: "tabla",
    titulo: t("pdf.billeteras"),
    columnas,
    filas: d.billeteras,
    filaMin: 5.8,
    filaMax: 8,
    cabecera: PDF_CABECERA_TABLA
  };
}

// Columna de rendimiento: cada periodo con su % y su importe, y el saldo
// maximo con lo que se esta por debajo de el.
function pdfPintarRendimiento(doc, d, x, y, w, h) {
  const filas = d.periodos.map((p) => ({
    etiqueta: p.etiqueta,
    nota: p.nota,
    valor: pdfPct(p.pct),
    color: pdfTono(p.pct),
    detalle: pdfConSigno(p.delta, Math.abs(p.delta) >= 100000)
  }));
  if (d.maximo) {
    if (d.maximo.pct < -0.05) {
      filas.push(
        { etiqueta: t("pdf.maximo"), nota: pdfFechaCorta(d.maximo.at), valor: pdfCompacto(d.maximo.valor, 2), color: PDF_C.t1 },
        { etiqueta: t("pdf.desdeMaximo"), valor: pdfPct(d.maximo.pct), color: PDF_C.neg }
      );
    } else {
      filas.push({ etiqueta: t("pdf.desdeMaximo"), valor: t("pdf.enMaximos"), color: PDF_C.pos });
    }
  }
  pdfRelleno(doc, PDF_C.suave);
  doc.roundedRect(x, y, w, h, 3, 3, "F");
  pdfLinea(doc, t("pdf.rendimiento"), x + 4, y + 5.6, { tam: 7.8, peso: "bold", color: PDF_C.t2 });
  const arriba = y + 8;
  const alto = Math.min(12, (h - 9.5) / Math.max(1, filas.length));
  filas.forEach((f, i) => {
    const fy = arriba + i * alto;
    if (i) {
      pdfTrazo(doc, PDF_C.linea, 0.25);
      doc.line(x + 4, fy, x + w - 4, fy);
    }
    const dosLineas = alto >= 8.2 && (f.nota || f.detalle);
    const base = dosLineas ? fy + alto / 2 - 0.3 : pdfBase(fy, alto, 7.8);
    pdfLinea(doc, f.etiqueta, x + 4, base, { tam: 7.8, color: PDF_C.t2, ancho: w / 2 - 3 });
    pdfLinea(doc, f.valor, x + w - 4, base, { tam: 8.6, peso: "bold", color: f.color, alinear: "right" });
    if (dosLineas) {
      if (f.nota) {
        pdfLinea(doc, f.nota, x + 4, base + 3.5, { tam: 6.6, color: PDF_C.t3, ancho: w / 2 - 3 });
      }
      if (f.detalle) {
        pdfLinea(doc, f.detalle, x + w - 4, base + 3.5, { tam: 6.6, color: PDF_C.t3, alinear: "right" });
      }
    }
  });
}

function pdfPintarEvolucion(doc, d, x, y, w, h) {
  const lado = d.periodos.length || d.maximo ? 54 : 0;
  pdfGraficoArea(doc, d.serie.puntos, x, y, lado ? w - lado - 6 : w, h, {
    segunda: d.serie.invertido,
    color: pdfAcento(),
    leyenda: [
      { texto: t("pdf.leyendaValor") },
      { texto: t("pdf.leyendaInvertido"), discontinua: true, de: "segunda" }
    ]
  });
  if (lado) {
    pdfPintarRendimiento(doc, d, x + w - lado, y, lado, h);
  }
}

// Precio de los ultimos 7 dias de un activo, con su precio medio.
function pdfPintarSemana(doc, semana, x, y, w, h) {
  pdfGraficoArea(doc, semana.puntos, x, y, w, h, {
    nivel: semana.medio > 0 ? { valor: semana.medio } : null,
    color: semana.cambio > 0 ? PDF_C.pos : semana.cambio < 0 ? PDF_C.neg : pdfAcento(),
    etiquetas: pdfEtiquetasPrecio,
    leyenda: [
      { texto: t("pdf.leyendaPrecio") },
      { texto: t("pdf.leyendaPrecioMedio"), discontinua: true, de: "nivel" }
    ]
  });
}

// Mapa de la cartera: area segun el peso y color segun el cambio de 24 h.
function pdfPintarMapa(doc, d, x, y, w, h) {
  const rects = CryptoFinance.mapaRectangulos(d.mapa.map((b) => b.valor), w, h);
  d.mapa.forEach((bloque, i) => {
    const r = rects[i];
    const rx = x + r.x + 0.4;
    const ry = y + r.y + 0.4;
    const rw = r.w - 0.8;
    const rh = r.h - 0.8;
    if (rw < 1 || rh < 1) {
      return;
    }
    const { fondo, texto } = pdfColorCambio(bloque.cambio, MAPA_TOPE_CAMBIO);
    pdfRelleno(doc, fondo);
    doc.roundedRect(rx, ry, rw, rh, 1.2, 1.2, "F");
    if (rh < 4.2 || rw < 6) {
      return;
    }
    const tam = pdfTamQueCabe(doc, bloque.simbolo, rw - 3.5, Math.min(13, rh * 1.15), 5.5);
    if (pdfAnchoTexto(doc, bloque.simbolo, tam, "bold") > rw - 3) {
      return;
    }
    const base = ry + 1.8 + tam * PDF_MM * 0.75;
    pdfLinea(doc, bloque.simbolo, rx + 1.8, base, { tam, peso: "bold", color: texto });
    const nombre = bloque.id ? getRowById(bloque.id)?.resolvedName || "" : bloque.nombre;
    if (nombre && textoPdf(nombre).toUpperCase() !== textoPdf(bloque.simbolo) && rh > tam * PDF_MM + 7 && rw > 16) {
      pdfLinea(doc, nombre, rx + 1.8, base + 3.6, { tam: 6.4, color: texto, ancho: rw - 3.6 });
    }
  });
}

function pdfPintarAlertas(doc, d, x, y, w) {
  const columna = (w - 6) / 2;
  d.alertas.forEach((alerta, i) => {
    const cx = x + (i % 2) * (columna + 6);
    const cy = y + Math.floor(i / 2) * 5.6;
    pdfRelleno(doc, pdfAcento());
    doc.circle(cx + 1, cy + 2.7, 0.75, "F");
    pdfLinea(doc, alertLabel(alerta), cx + 3.4, cy + 3.7, { tam: 8, color: PDF_C.t1, ancho: columna - 4 });
  });
}

function pdfResumenCalendario(dias) {
  const positivos = dias.filter((dia) => dia.pct > 0).length;
  const mejor = dias.reduce((m, dia) => (dia.pct > m.pct ? dia : m), dias[0]);
  const peor = dias.reduce((m, dia) => (dia.pct < m.pct ? dia : m), dias[0]);
  return t("pdf.calendarioResumen", {
    pos: positivos,
    total: dias.length,
    mejor: `${pdfPct(mejor.pct)} (${pdfFechaCorta(mejor.dia)})`,
    peor: `${pdfPct(peor.pct)} (${pdfFechaCorta(peor.dia)})`
  });
}

// Calendario de los ultimos meses con datos (hasta 3, uno al lado de otro):
// cada dia del color de su rendimiento.
function pdfPintarCalendario(doc, d, x, y, w, h) {
  const porDia = new Map(d.calendario.map((dia) => [claveDia(dia.dia), dia]));
  const meses = [];
  d.calendario.forEach((dia) => {
    const f = new Date(dia.dia);
    const clave = `${f.getFullYear()}-${f.getMonth()}`;
    if (!meses.some((m) => m.clave === clave)) {
      meses.push({ clave, anio: f.getFullYear(), mes: f.getMonth() });
    }
  });
  const ultimos = meses.slice(-3);
  const separacion = 7;
  const anchoMes = (w - separacion * (ultimos.length - 1)) / ultimos.length;
  const celdaW = anchoMes / 7;
  const filasMax = Math.max(...ultimos.map((m) => Math.ceil((((new Date(m.anio, m.mes, 1).getDay() + 6) % 7) + new Date(m.anio, m.mes + 1, 0).getDate()) / 7)));
  const arriba = 9.5;
  const celdaH = Math.min(celdaW, (h - arriba) / filasMax);
  const nombresDias = [1, 2, 3, 4, 5, 6, 7].map((dia) => pdfFecha(new Date(2024, 0, dia).getTime(), { weekday: "narrow" }));
  ultimos.forEach((m, k) => {
    const mx = x + k * (anchoMes + separacion);
    const titulo = pdfFecha(new Date(m.anio, m.mes, 1).getTime(), { month: "long", year: "numeric" });
    pdfLinea(doc, titulo.charAt(0).toUpperCase() + titulo.slice(1), mx, y + 3.4, { tam: 7.8, peso: "bold", color: PDF_C.t2 });
    nombresDias.forEach((nombre, i) => {
      pdfLinea(doc, nombre, mx + celdaW * i + celdaW / 2, y + 8, { tam: 6.2, color: PDF_C.t3, alinear: "center" });
    });
    const desfase = (new Date(m.anio, m.mes, 1).getDay() + 6) % 7;
    const diasMes = new Date(m.anio, m.mes + 1, 0).getDate();
    for (let dia = 1; dia <= diasMes; dia += 1) {
      const pos = desfase + dia - 1;
      const cx = mx + (pos % 7) * celdaW;
      const cy = y + arriba + Math.floor(pos / 7) * celdaH;
      const dato = porDia.get(claveDia(new Date(m.anio, m.mes, dia).getTime()));
      const { fondo, texto } = dato ? pdfColorCambio(dato.pct, CALENDARIO_TOPE) : { fondo: PDF_C.suave, texto: PDF_C.t3 };
      pdfRelleno(doc, fondo);
      doc.roundedRect(cx + 0.35, cy + 0.35, celdaW - 0.7, celdaH - 0.7, 0.8, 0.8, "F");
      if (celdaH >= 4) {
        pdfLinea(doc, String(dia), cx + celdaW / 2, pdfBase(cy, celdaH, 6), { tam: 6, color: dato ? texto : PDF_C.t3, alinear: "center" });
      }
    }
  });
}
