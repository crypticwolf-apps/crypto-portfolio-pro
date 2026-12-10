// =============================================================================
// arranque.js - Arranque y armazon de la interfaz: init(), enlace de eventos,
// pestanas, menu del engranaje, temas, diagnostico y eventos del entorno.
// ULTIMO script de la app: su ultima linea llama a init().
// =============================================================================

function init() {
  loadState();
  loadNewsCache();
  translateStaticContent();
  applyAppearance();
  bindEvents();
  bindHome();
  bindAppearance();
  bindWallets();
  bindCopia();
  bindEscritorio();
  bindEnvironmentEvents();
  applyBalanceVisibility();
  renderAll();
  setActiveTab(state.prefs.activeTab);
  // Pantalla ancha: toda la app en una pagina (escritorio.js).
  if (MQ_ESCRITORIO?.matches) {
    activarEscritorio();
  }
  detectIosInstallCard();
  startAutoRefresh();
  startLivePrices();
  observeHeroForStickyBar();
  document.querySelector(".diag-details")?.addEventListener("toggle", (e) => {
    if (e.target.open) renderDiagnostics();
  });

  // Ticker ligero: refresca las etiquetas "hace X / en X" cada minuto.
  window.setInterval(() => {
    renderStatusCards();
    renderLiveIndicator();
    renderMarketSection();
    // Escritorio: las noticias estan siempre a la vista (fetchNews respeta
    // su tiempo de validez y solo pide si han caducado).
    if (modoEscritorio()) {
      fetchNews(false);
    }
    // Red de seguridad del feed en vivo: si el portafolio cambio de activos
    // (o la conexion se quedo muerta sin avisar) aqui se recompone solo.
    syncLivePrices();
  }, 60000);

  window.setTimeout(() => {
    if (isOffline()) {
      // Sin red al arrancar: se muestran los últimos datos guardados y la
      // fecha real de la última sincronización en lugar de forzar un error.
      setApiState("offline", t("status.offlineMeta"));
      return;
    }
    refreshAllPrices({ silentWhenEmpty: true, force: false });
    // Billeteras: se releen solas si llevan un rato sin actualizarse.
    syncStaleWallets();
  }, 140);

  // El indice del buscador de monedas, ya cargado cuando se abra el editor
  // (tras los precios, para no retrasarlos).
  window.setTimeout(() => cargarIndiceMonedas(), 5000);
}

// ── Pestañas ──
// Orden de los botones de la barra inferior: la pestana nueva entra desde el
// lado en que esta su boton.
const PESTANAS_BARRA = ["news", "plan", "home", "analytics", "more"];
const PESTANA_DESPLAZAMIENTO = 28; // px que recorre al entrar o salir
let pestanaTransicion = 0;

// animar: solo al tocar la barra. Los demas cambios (arranque, "Nueva
// posicion", vuelta de escritorio) deben quedar hechos al volver de la funcion.
function setActiveTab(tab, { animar = false } = {}) {
  const nextTab = APP_TABS.includes(tab) ? tab : "home";
  // Escritorio: no hay pestanas, todo esta en la pagina. Ajustes se abre en su
  // panel lateral; la pestana elegida en movil se conserva para cuando vuelva.
  if (modoEscritorio()) {
    if (nextTab === "more") {
      abrirAjustes();
    }
    return;
  }
  const previa = document.body.dataset.activeTab;
  if (!animar || !previa || previa === nextTab || menosMovimiento?.matches || document.hidden) {
    mostrarPestana(nextTab, Boolean(previa));
    return;
  }
  const adelante = PESTANAS_BARRA.indexOf(nextTab) > PESTANAS_BARRA.indexOf(previa);
  const raiz = document.documentElement;
  if (typeof document.startViewTransition !== "function") {
    // Sin transicion nativa: solo entra la nueva, desde su lado.
    mostrarPestana(nextTab, true);
    document.querySelectorAll(`.tab-section[data-tab="${nextTab}"]`).forEach((seccion) => {
      if (seccion.getClientRects().length) {
        seccion.animate(
          [{ opacity: 0, transform: `translateX(${adelante ? PESTANA_DESPLAZAMIENTO : -PESTANA_DESPLAZAMIENTO}px)` }, { opacity: 1, transform: "none" }],
          { duration: 220, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" }
        );
      }
    });
    return;
  }
  // Transicion nativa: la anterior sale y la nueva entra (css/base.css). Un
  // toque nuevo a mitad corta la anterior; solo la ultima limpia al acabar.
  const turno = ++pestanaTransicion;
  raiz.dataset.pestanaDir = adelante ? "adelante" : "atras";
  raiz.classList.add("vt-pestana");
  const transicion = document.startViewTransition(() => mostrarPestana(nextTab, true));
  const fin = () => {
    if (turno === pestanaTransicion) {
      raiz.classList.remove("vt-pestana");
      delete raiz.dataset.pestanaDir;
    }
  };
  transicion.ready.catch(() => {});
  transicion.finished.then(fin, fin);
}

function mostrarPestana(nextTab, animarIndicador) {
  const previousTab = state.prefs.activeTab;
  if (previousTab && previousTab !== nextTab && document.body.dataset.activeTab) {
    tabScrollPositions[previousTab] = window.scrollY;
  }
  state.prefs.activeTab = nextTab;
  document.body.dataset.activeTab = nextTab;

  document.querySelectorAll("[data-tab-target]").forEach((button) => {
    const active = button.dataset.tabTarget === nextTab;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-current", active ? "page" : "false");
  });
  colocarIndicadorBarra(animarIndicador);

  if (nextTab === "news") {
    renderNews();
    fetchNews(false);
  }

  if (nextTab === "plan") {
    renderPlan();
  }

  if (nextTab === "more") {
    renderDiagnostics();
    renderAlertsPanel();
    renderWalletsPanel();
  }

  // Lo que cambio mientras la pestana estaba oculta se pinta ahora, y la
  // cifra del saldo se mide ya visible (oculta no tiene ancho).
  pintarPendientes();
  refitAmounts();
  savePreferences();
  updateStickyBarVisibility();
  const targetScroll = tabScrollPositions[nextTab] || 0;
  window.scrollTo({ top: targetScroll });
  // Refuerzo tras el layout (rAF no es fiable en segundo plano/PWA oculta).
  window.setTimeout(() => window.scrollTo({ top: targetScroll }), 0);
}

// Indicador de la pestana activa en la barra inferior: una burbuja de vidrio
// detras del icono y el texto que se desliza hasta el boton nuevo (solo
// transform). Se mide al cambiar de pestana y de tamano, nunca con los
// precios en vivo.
function colocarIndicadorBarra(animar = true) {
  const barra = document.getElementById("tabBar");
  const indicador = barra?.querySelector(".barra-indicador");
  const boton = barra?.querySelector(".barra-btn.is-active");
  if (!indicador || !boton) {
    return;
  }
  const rb = barra.getBoundingClientRect();
  const rt = boton.getBoundingClientRect();
  if (!rb.width || !rt.width) {
    return; // barra oculta (escritorio)
  }
  const ancho = Math.min(rt.width, 92);
  const alto = rt.height;
  barra.classList.toggle("sin-animar", !animar || menosMovimiento?.matches);
  indicador.style.setProperty("--ind-w", `${ancho.toFixed(1)}px`);
  indicador.style.setProperty("--ind-h", `${alto.toFixed(1)}px`);
  indicador.style.setProperty("--ind-x", `${(rt.left + rt.width / 2 - rb.left - barra.clientLeft - ancho / 2).toFixed(1)}px`);
  indicador.style.setProperty("--ind-y", `${(rt.top + rt.height / 2 - rb.top - barra.clientTop - alto / 2).toFixed(1)}px`);
  barra.classList.add("con-indicador");
}

// Diagnóstico discreto en "Más": estado real de datos y caches.
function renderDiagnostics() {
  const grid = document.getElementById("diagGrid");
  if (!grid) return;
  let storedBytes = 0;
  try {
    [STORAGE_KEY, PREFS_KEY, HISTORY_KEY, FX_RATE_CACHE_KEY].forEach((key) => {
      const v = localStorage.getItem(key);
      if (v) storedBytes += key.length + v.length;
    });
  } catch (error) {
    storedBytes = -1;
  }
  const assets = state.rows.filter((r) => r.crypto.trim()).length;
  const cells = [
    [t("diag.lastSync"), state.lastRefreshAt ? formatRelativeTime(state.lastRefreshAt) : t("status.noSyncYet")],
    [t("diag.assets"), String(assets)],
    [t("diag.activity"), String(state.activity.length)],
    [t("diag.stored"), storedBytes >= 0 ? `${(storedBytes / 1024).toFixed(1)} KB` : "--"],
    [t("diag.priceCache"), String(state.priceCache.size)],
    [t("diag.historyPoints"), String(state.history.length)],
    // Estado del feed en vivo: es lo primero que hay que mirar cuando los
    // precios "no van" (proveedor bloqueado, sin suscripciones, apagado).
    [t("diag.liveStatus"), liveStatusLabel()],
    [t("diag.liveSymbols"), state.live.covered.length
      ? `${state.live.covered.length}/${state.live.symbols.length}`
      : "0"],
    [t("diag.liveLastTick"), state.live.lastTickAt ? formatRelativeTime(state.live.lastTickAt) : "--"]
  ];
  grid.innerHTML = cells
    .map(([label, value]) => `<div><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`)
    .join("");
}

// Tarjeta "Añadir al iPhone": solo Safari iOS sin instalar.
function detectIosInstallCard() {
  if (!dom.installCard) {
    return;
  }
  const isIOS = /iphone|ipod|ipad/i.test(navigator.userAgent || "");
  const isStandalone = window.matchMedia?.("(display-mode: standalone)")?.matches
    || window.navigator.standalone === true;
  if (isIOS && !isStandalone) {
    dom.installCard.hidden = false;
  }
}

// ── Bottom sheet de acciones (abierto desde las acciones rápidas de Inicio) ──
function bindFab() {
  const sheet = document.getElementById("fabSheet");
  if (sheet) {
    sheet.addEventListener("click", (event) => {
      if (event.target.closest("[data-fab-close]")) {
        closeFabSheet();
        return;
      }
      const action = event.target.closest("[data-fab-action]")?.dataset.fabAction;
      if (action) {
        closeFabSheet();
        handleFabAction(action);
      }
    });
  }

  // Acciones rápidas de la pantalla de Inicio.
  document.getElementById("quickAddBtn")?.addEventListener("click", () => openFabSheet());
  document.querySelectorAll("[data-quick]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const action = btn.dataset.quick;
      if (action === "new") {
        // Nueva posicion directa: ya estamos en Portafolio, asi que se evita
        // pasar por handleFabAction para no forzar el scroll al principio.
        handleAddRow();
      } else {
        handleFabAction(action);
      }
    });
  });
}

function openFabSheet() {
  const sheet = document.getElementById("fabSheet");
  if (sheet) {
    showOverlay(sheet);
    document.body.classList.add("fab-open");
  }
}

function closeFabSheet() {
  const sheet = document.getElementById("fabSheet");
  if (!sheet) {
    return;
  }
  // Si al cerrar ya esta abierta la hoja del PDF, el fondo sigue bloqueado.
  hideOverlay(sheet, 200, () => {
    if (document.getElementById("pdfSheet")?.hidden !== false) {
      document.body.classList.remove("fab-open");
    }
  });
}

function handleFabAction(action) {
  switch (action) {
    case "copia":
      guardarCopia();
      break;
    case "restaurar":
      document.getElementById("copiaArchivo")?.click();
      break;
    case "new":
      setActiveTab("home");
      handleAddRow();
      break;
    case "buy":
      openTradeSheet("buy");
      break;
    case "sell":
      openTradeSheet("sell");
      break;
    case "alert":
      // "Alerta" = objetivos TP de una posición: abre el editor en la
      // posición elegida (o una nueva) donde se fijan TP1/TP2/TP3.
      openTradeSheet("alert");
      break;
    case "pdf":
      // Primero se elige: resumen sencillo o informe completo.
      abrirEleccionPdf("download");
      break;
    case "sharePdf":
      // Igual, pero el PDF va a la hoja de compartir del sistema.
      abrirEleccionPdf("share");
      break;
    case "tarjeta":
      compartirTarjeta();
      break;
    case "wallet":
      openWalletSheet();
      break;
    default:
      break;
  }
}

// Sirve tanto para el botón "Copiar" como para la propia dirección <code>:
// se guarda el texto original para restaurarlo tras el feedback "Copiado".
async function copyWalletAddress(element) {
  if (element.classList.contains("is-copied")) {
    return;
  }

  const address = element.dataset.copyWallet || "";
  const label = element.dataset.walletLabel || "";
  if (!address) {
    return;
  }

  const copied = await copyTextToClipboard(address);
  if (!copied) {
    showToast(t("wallet.copyErrorTitle"), t("wallet.copyErrorText"), "warning");
    return;
  }

  const originalText = element.textContent;
  element.textContent = t("buttons.copied");
  element.classList.add("is-copied");
  window.setTimeout(() => {
    element.textContent = originalText;
    element.classList.remove("is-copied");
  }, 1800);
  showToast(t("wallet.copiedTitle"), t("wallet.copiedText", { label }), "positive");
}

// Botones "Actualizar" (Inicio y Ajustes): fuerza una lectura de precios.
function refreshPricesManually() {
  refreshAllPrices({ silentWhenEmpty: false, force: true, reason: "manual" });
}

function bindEvents() {
  dom.clearBtn.addEventListener("click", handleResetData);
  dom.downloadPdfBtn.addEventListener("click", () => abrirEleccionPdf("download"));
  bindEleccionPdf();
  bindAnalyticsSummary();
  bindMapaCartera();
  bindDona();
  bindGraficos();
  bindCalendario();
  bindRepartoTiempo();
  bindInsights();
  bindNews();
  dom.portfolioNameInput.addEventListener("input", (event) => {
    savePortfolioName(event.target.value);
  });

  dom.currencySelect.addEventListener("change", async (event) => {
    await handleBaseCurrencyChange(event.target.value);
  });

  dom.autoRefreshSelect.addEventListener("change", (event) => {
    state.prefs.autoRefreshSec = Number.parseInt(event.target.value, 10) || 0;
    savePreferences();
    startAutoRefresh();
    updateSaveMessage(
      state.prefs.autoRefreshSec
        ? t("alerts.autoRefreshEvery", { value: getAutoRefreshLabel(state.prefs.autoRefreshSec) })
        : t("alerts.autoRefreshManual")
    );
  });

  dom.tableHead.addEventListener("click", handleHeaderClick);
  dom.tableBody.addEventListener("keydown", handleTableKeyDown);
  dom.tableBody.addEventListener("click", handleTableClick);
  bindPositionEditor();
  bindFab();
  bindAssetDetail();
  bindPlan();

  document.querySelectorAll("[data-copy-wallet]").forEach((button) => {
    button.addEventListener("click", () => copyWalletAddress(button));
  });

  const moreRefreshBtn = document.getElementById("moreRefreshBtn");
  if (moreRefreshBtn) {
    moreRefreshBtn.addEventListener("click", refreshPricesManually);
  }

  const alertsList = document.getElementById("alertsList");
  if (alertsList) {
    alertsList.addEventListener("click", (event) => {
      const borrar = event.target.closest("[data-alert-delete]");
      if (borrar) {
        deleteAlert(borrar.dataset.alertDelete);
        return;
      }
      const editar = event.target.closest("[data-alert-edit]");
      if (editar) {
        openAlertEdit(editar.dataset.alertEdit);
      }
    });
  }
  document.getElementById("addAlertBtn")?.addEventListener("click", () => handleFabAction("alert"));

  const tradesLog = document.getElementById("tradesLog");
  if (tradesLog) {
    tradesLog.addEventListener("click", (event) => {
      const borrar = event.target.closest("[data-trade-delete]");
      if (borrar) {
        deleteTrade(borrar.dataset.tradeDelete);
        return;
      }
      const editar = event.target.closest("[data-trade-edit]");
      if (editar) {
        openTradeEdit(editar.dataset.tradeEdit);
        return;
      }
      if (event.target.closest("[data-trades-more]")) {
        tradesLogLimit += TRADES_LOG_PAGE;
        renderTradesLog();
      }
    });
  }

  if (dom.livePricesSelect) {
    dom.livePricesSelect.addEventListener("change", (event) => {
      state.prefs.livePrices = event.target.value === "on";
      savePreferences();
      if (state.prefs.livePrices) {
        startLivePrices();
      } else {
        stopLivePrices();
      }
      updateSaveMessage(
        state.prefs.livePrices ? t("live.enabledMsg") : t("live.disabledMsg")
      );
    });
  }

  if (dom.mobileSortSelect) {
    dom.mobileSortSelect.addEventListener("change", (event) => {
      const nextKey = event.target.value;
      if (state.prefs.sortBy !== nextKey) {
        state.prefs.sortBy = nextKey;
        // Misma convención que las cabeceras: texto ascendente, resto descendente.
        state.prefs.sortDir = nextKey === "asset" ? "asc" : "desc";
      }
      savePreferences();
      renderAll();
      const option = SORT_OPTIONS.find((item) => item.key === nextKey);
      updateSaveMessage(t("alerts.sortingBy", { column: option ? t(option.labelKey) : nextKey }));
    });
  }

  if (dom.mobileSortDirBtn) {
    dom.mobileSortDirBtn.addEventListener("click", () => {
      state.prefs.sortDir = state.prefs.sortDir === "desc" ? "asc" : "desc";
      savePreferences();
      renderAll();
    });
  }

  // Pestañas (barra inferior en móvil, superior en escritorio)
  document.querySelectorAll("[data-tab-target]").forEach((button) => {
    button.addEventListener("click", () => setActiveTab(button.dataset.tabTarget, { animar: button.closest("#tabBar") !== null }));
  });
  // El indicador de la barra se recoloca al girar o cambiar el tamano y
  // cuando carga la letra (mueve los iconos).
  let indicadorTimer = null;
  window.addEventListener("resize", () => {
    window.clearTimeout(indicadorTimer);
    indicadorTimer = window.setTimeout(() => colocarIndicadorBarra(false), 150);
  });
  document.fonts?.ready?.then(() => colocarIndicadorBarra(false));
  // Mientras dura la transicion (un cuarto de segundo) el navegador manda los
  // toques a la raiz del documento: un toque en la barra se traduce a su
  // boton por la posicion, para cambiar de idea sin esperar.
  document.addEventListener("click", (event) => {
    if (!document.documentElement.classList.contains("vt-pestana") || event.target !== document.documentElement) {
      return;
    }
    const boton = [...document.querySelectorAll("#tabBar [data-tab-target]")].find((candidato) => {
      const r = candidato.getBoundingClientRect();
      return event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom;
    });
    if (boton) {
      setActiveTab(boton.dataset.tabTarget, { animar: true });
    }
  }, true);

  // Inicio: actualizar y ocultar saldo
  if (dom.homeRefreshBtn) {
    dom.homeRefreshBtn.addEventListener("click", refreshPricesManually);
  }
  if (dom.toggleBalanceBtn) {
    dom.toggleBalanceBtn.addEventListener("click", () => {
      state.prefs.hideBalance = !state.prefs.hideBalance;
      savePreferences();
      applyBalanceVisibility();
      renderAll();
    });
  }

  if (dom.sharePdfBtn) {
    dom.sharePdfBtn.addEventListener("click", () => abrirEleccionPdf("share"));
  }

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (state.rowMenuOpen) {
        closeRowMenu();
      } else if (!document.getElementById("tradeSheet")?.hidden) {
        closeTradeSheet();
      } else if (state.editorRowId) {
        closePositionEditor();
      } else if (state.detailRowId) {
        closeAssetDetail();
      } else if (escEstado.ajustesAbiertos && !document.body.classList.contains("editor-open") && !document.body.classList.contains("fab-open")) {
        cerrarAjustes();
      }
    }
  });
}

// Tema: claro, oscuro (siempre negro puro) o automatico (sigue al sistema).
// "oled" se acepta como oscuro por compatibilidad con versiones anteriores.
function setTheme(mode) {
  state.prefs.theme = APARIENCIA.temas.includes(mode) ? mode : "dark";
  applyTheme();
  savePreferences();
  renderDashboardOnly();
}

function systemPrefersLight() {
  return typeof window !== "undefined" && Boolean(window.matchMedia)
    && window.matchMedia("(prefers-color-scheme: light)").matches;
}

// Tema que se ve de verdad: resuelve "auto" con el del sistema.
function resolvedTheme() {
  if (state.prefs.theme === "auto") {
    return systemPrefersLight() ? "light" : "dark";
  }
  return state.prefs.theme === "light" ? "light" : "dark";
}

function applyTheme() {
  const theme = resolvedTheme();
  document.documentElement.dataset.theme = theme;
  // El marco del navegador/PWA (barra de estado) casa con el fondo.
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
    meta.setAttribute("content", THEME_COLORS[theme]);
  });
  if (typeof renderAppearanceControls === "function") {
    renderAppearanceControls();
  }
}

function bindEnvironmentEvents() {
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      // El WebSocket no sigue abierto en segundo plano: gasta bateria y datos
      // para nada, y al volver se reconecta con precios frescos.
      if (document.visibilityState === "visible") {
        startLivePrices();
      } else {
        stopLivePrices();
      }
      if (document.visibilityState !== "visible" || !state.prefs.autoRefreshSec) {
        return;
      }
      // Al volver a primer plano (clave en PWA de iOS): solo se refresca si
      // ya pasó el intervalo configurado desde la última actualización.
      const elapsed = Date.now() - (state.lastRefreshAt || 0);
      if (elapsed >= state.prefs.autoRefreshSec * 1000) {
        refreshAllPrices({ silentWhenEmpty: true, force: false, reason: "auto" });
      }
      renderStatusCards();
    });
  }
  if (typeof window !== "undefined") {
    window.addEventListener("online", () => {
      setApiState("connected", t("status.lastSyncLong", { time: formatClock(new Date()) }));
      // Al recuperar conexión se sincroniza siempre una vez, con force para
      // saltar la caché y no seguir mostrando los precios de la sesión offline.
      refreshAllPrices({ silentWhenEmpty: true, force: true, reason: "auto" });
      startLivePrices();
    });
    window.addEventListener("offline", () => {
      setApiState("offline", t("status.offlineMeta"));
      stopLivePrices();
    });
    // Pantalla ancha <-> estrecha: la app pasa a una pagina o vuelve a las
    // pestanas, y se pinta lo que estuviera pendiente.
    if (MQ_ESCRITORIO?.addEventListener) {
      MQ_ESCRITORIO.addEventListener("change", cambioDeAncho);
    } else if (MQ_ESCRITORIO?.addListener) {
      MQ_ESCRITORIO.addListener(cambioDeAncho);
    }

  }
}

// ── Arranque ──
// init() va en la ULTIMA linea del ULTIMO script a proposito. Las funciones se
// elevan, pero las const/let no: si init() corriera antes de que se evaluase
// alguna, el primer acceso lanzaria un ReferenceError (zona muerta temporal) y
// la app se quedaria en blanco. Paso cuatro veces mientras init() estaba a
// mitad del antiguo app.js. Aqui ya se han cargado todos los ficheros, asi que
// no puede pasar, se declare cada cosa donde se declare.
init();
