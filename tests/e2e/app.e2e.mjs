// Pruebas de extremo a extremo de la app en un Chromium real.
//
// Arranca la app con datos de usuario realistas (historial de precios,
// operaciones y alertas de los tres tipos) y recorre pestanas, hojas, temas y
// flujos criticos a 375 y 320 px. Toda la red esta simulada: CoinGecko, el
// feed de noticias, Binance (REST y WebSocket), GeckoTerminal y el CDN, cuyos
// ficheros se sirven desde node_modules con la MISMA version que piden las URL
// de la app en js/ (se comprueba al empezar).
//
// Uso: npm run test:e2e  (necesita Chromium: npx playwright-core install chromium)
// Sale con codigo 1 si falla cualquier paso, para que la integracion continua
// marque el commit en rojo.

import { chromium } from "playwright-core";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MODULOS = path.join(RAIZ, "node_modules");
// La rejilla de tiempo del historial, la misma que usa el servidor.
const REJILLA = createRequire(import.meta.url)(path.join(RAIZ, "api/historial.js"))._internals.rejillaDe;

// ── Servidor estatico minimo de la raiz del repositorio ──
const TIPOS = {
  ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon"
};
function arrancarServidor() {
  const servidor = http.createServer((req, res) => {
    const ruta = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const fichero = path.resolve(RAIZ, "." + (ruta === "/" ? "/index.html" : ruta));
    if (!fichero.startsWith(RAIZ + path.sep) || !fs.existsSync(fichero) || fs.statSync(fichero).isDirectory()) {
      res.writeHead(404); res.end(); return;
    }
    res.writeHead(200, { "content-type": TIPOS[path.extname(fichero)] || "application/octet-stream" });
    fs.createReadStream(fichero).pipe(res);
  });
  return new Promise((ok) => servidor.listen(0, "127.0.0.1", () => ok(servidor)));
}

// ── Las librerias del CDN se sirven desde node_modules, con su version ──
const CDN = [
  { patron: "**/jspdf@*/**", paquete: "jspdf", fichero: "dist/jspdf.umd.min.js" }
];
function comprobarVersionesCdn() {
  const dir = path.join(RAIZ, "js");
  const app = fs.readdirSync(dir).filter((f) => f.endsWith(".js")).map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("\n");
  const desfases = [];
  for (const { paquete } of CDN) {
    const enApp = app.match(new RegExp(`cdn\\.jsdelivr\\.net/npm/${paquete.replace(".", "\\.")}@([\\d.]+)`))?.[1];
    const instalada = JSON.parse(fs.readFileSync(path.join(MODULOS, paquete, "package.json"), "utf8")).version;
    if (enApp !== instalada) desfases.push(`${paquete}: la app pide ${enApp}, package.json instala ${instalada}`);
  }
  return desfases;
}

// ── Datos simulados ──
const MONEDAS = [
  ["bitcoin", "BTC", "Bitcoin", 60000], ["ethereum", "ETH", "Ethereum", 2500], ["solana", "SOL", "Solana", 150],
  ["cardano", "ADA", "Cardano", 0.5], ["chainlink", "LINK", "Chainlink", 15], ["pepe", "PEPE", "Pepe", 0.00001],
  ["usd-coin", "USDC", "USDC", 1]
];
const MERCADO = MONEDAS.map(([id, s, n, p], i) => ({
  id, symbol: s.toLowerCase(), name: n, image: "", current_price: p, market_cap: 1e12 / (i + 1), market_cap_rank: i + 1,
  price_change_percentage_24h: (i % 2 ? -1 : 1) * 2.5, price_change_percentage_24h_in_currency: 2.5,
  price_change_percentage_7d_in_currency: 5, price_change_percentage_1h_in_currency: 0.2,
  high_24h: p * 1.05, low_24h: p * 0.95, total_volume: 1e9,
  sparkline_in_7d: { price: Array.from({ length: 20 }, (_, j) => p * (1 + Math.sin(j) / 20)) }
}));
const NOTICIAS = Array.from({ length: 6 }, (_, i) => ({
  id: "n" + i, ts: Math.floor(Date.now() / 1000) - i * 3600,
  titulo: `Titular ${i} con <b>html</b> & "comillas"`, cuerpo: "Cuerpo <script>window.__xss=1</script>",
  analisis: "Analisis.", cat: i % 2 ? "Mercado" : "Protocolos", tags: ["BTC"], impacto: i + 3
}));
const PEPE = "0x6982508145454ce325ddbe47a25d4ec3d2311933";
// Billetera de prueba. "SOL" falso: token sin listar con el MISMO simbolo que
// Solana; tiene que valorarse por su contrato (0,5) y nunca como SOL (150).
const EVM_ADDR = "0x8ba1f109551bd432803012645ac136ddd64dba72";
const SOL_FALSO = "0x9999999999999999999999999999999999999999";
const USDC_FALSO = "0x1111111111111111111111111111111111111111";
// GeckoTerminal da 0,52 (Alchemy dijo 0,5 al leer la billetera): asi se ve
// que el precio por contrato manda despues de importar.
const PRECIOS_CONTRATO = { [PEPE]: "0.0000123", [SOL_FALSO]: "0.52" };
function activosEvm(version) {
  const lista = [
    { network: "eth", contract: null, symbol: "ETH", name: "Ethereum", amount: version === 1 ? "1.5" : "0.75", priceUsd: 2500, coinId: "ethereum" },
    { network: "base", contract: null, symbol: "ETH", name: "Ethereum", amount: "0.5", priceUsd: 2500, coinId: "ethereum" },
    { network: "base", contract: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", symbol: "USDC", name: "USD Coin", amount: "250", priceUsd: 1, coinId: "usd-coin" },
    { network: "base", contract: SOL_FALSO, symbol: "SOL", name: "Solana de mentira", amount: "100", priceUsd: 0.5, coinId: null },
    { network: "base", contract: USDC_FALSO, symbol: "USDC", name: "<b>Reclama</b> tu premio", amount: "1000000", priceUsd: null, coinId: null },
    { network: "eth", contract: "0x514910771af9ca656af840dff83e8264ecf986ca", symbol: "LINK", name: "Chainlink", amount: "0.0001", priceUsd: 15, coinId: "chainlink" }
  ];
  if (version >= 2) lista.push({ network: "eth", contract: "0xc00e94cb662c3520282e6f5717214004a7f26888", symbol: "ADA", name: "Cardano", amount: "1000", priceUsd: 0.5, coinId: "cardano" });
  return lista;
}

// Datos ampliados de Bitcoin (coins/bitcoin) para la ficha. Con trampas: HTML
// en la descripcion y un enlace javascript: que no debe aparecer.
const FICHA_BTC = {
  id: "bitcoin",
  platforms: {},
  categories: ["Cryptocurrency", "Layer 1 (L1)", "Proof of Work (PoW)"],
  description: {
    en: "Bitcoin is the first <a href=\"https://bitcoin.org\">decentralized</a> digital currency. <script>window.__xssFicha=1</script>" + " It was created in 2009 by Satoshi Nakamoto.".repeat(12),
    es: ""
  },
  links: {
    homepage: ["javascript:alert(1)", "https://bitcoin.org"],
    whitepaper: "https://bitcoin.org/bitcoin.pdf",
    blockchain_site: ["", "https://mempool.space/"],
    twitter_screen_name: "bitcoin",
    subreddit_url: "https://www.reddit.com/r/Bitcoin/",
    repos_url: { github: ["https://github.com/bitcoin/bitcoin"] },
    telegram_channel_identifier: ""
  },
  genesis_date: "2009-01-03",
  hashing_algorithm: "SHA-256",
  market_data: {
    ath: { usd: 120000, eur: 110000 },
    ath_date: { usd: "2025-10-06T00:00:00.000Z", eur: "2025-10-06T00:00:00.000Z" },
    atl: { usd: 67.81, eur: 51.3 },
    atl_date: { usd: "2013-07-06T00:00:00.000Z", eur: "2013-07-06T00:00:00.000Z" },
    fully_diluted_valuation: { usd: 1.26e12, eur: 1.16e12 },
    circulating_supply: 19800000,
    total_supply: 19800000,
    max_supply: 21000000
  }
};

function respuestaCoinGecko(ruta) {
  if (ruta === "coins/markets") return MERCADO;
  if (ruta === "global") return { data: { total_market_cap: { usd: 2.4e12, eur: 2.2e12 }, market_cap_percentage: { btc: 52, eth: 17 }, market_cap_change_percentage_24h_usd: 1.1 } };
  if (ruta === "search") return { coins: [{ id: "solana", name: "Solana", symbol: "SOL", thumb: "", market_cap_rank: 5 }] };
  if (ruta === "simple/price") return { bitcoin: { usd: 60000, eur: 55200 } };
  if (/market_chart/.test(ruta)) return { prices: Array.from({ length: 30 }, (_, j) => [Date.now() - j * 86400000, 100 + j]) };
  // Velas: 40 periodos de 4 h alrededor de 60.000.
  if (/\/ohlc$/.test(ruta)) return Array.from({ length: 40 }, (_, i) => { const o = 60000 * (1 + Math.sin(i / 3) / 30); const c = o * (1 + Math.cos(i) / 50); return [Date.now() - (40 - i) * 4 * 3600000, o, Math.max(o, c) * 1.01, Math.min(o, c) * 0.99, c]; });
  if (/\/history$/.test(ruta)) return { market_data: { current_price: { usd: 58000, eur: 53000 } } };
  if (ruta === "coins/bitcoin") return FICHA_BTC;
  if (/^coins\/[^/]+$/.test(ruta)) return { id: ruta.split("/")[1], platforms: ruta.endsWith("pepe") ? { ethereum: PEPE } : {} };
  return {};
}

async function simularRed(ctx, { proxyCaido = false, historialCaido = false } = {}) {
  const json = (r, body) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  const directas = [];
  const billetera = { version: 1, llamadas: [], claves: [] };
  // Precios pasados (api/historial.js): suben un 25 % a lo largo del periodo
  // hasta el precio actual de cada moneda.
  const historial = { pedidas: [] };
  await ctx.route("**/api/historial?**", (r) => {
    const u = new URL(r.request().url());
    historial.pedidas.push(u.search);
    if (historialCaido) return r.fulfill({ status: 503, contentType: "application/json", body: "{}" });
    const ids = (u.searchParams.get("ids") || "").split(",");
    const g = REJILLA(Number(u.searchParams.get("dias")));
    const actual = Object.fromEntries(MERCADO.map((m) => [m.id, m.current_price]));
    const precios = Object.fromEntries(ids.filter((id) => actual[id]).map((id) => [id, Array.from({ length: g.n }, (_, i) => actual[id] * (0.8 + 0.2 * i / (g.n - 1)))]));
    return json(r, { desde: g.desde, paso: g.paso, n: g.n, precios, faltan: ids.filter((id) => !actual[id]), incompleto: false });
  });
  await ctx.route("**/api/cg/**", (r) => proxyCaido ? r.abort()
    : json(r, respuestaCoinGecko(new URL(r.request().url()).pathname.replace(/^.*\/api\/cg\//, ""))));
  await ctx.route("**api.coingecko.com/**", (r) => {
    const ruta = new URL(r.request().url()).pathname.replace(/^\/api\/v3\//, "");
    directas.push(ruta);
    return json(r, respuestaCoinGecko(ruta));
  });
  await ctx.route("**/cryptoatalaya.com/data/feed.json", (r) => json(r, NOTICIAS));
  await ctx.route("**/api/v3/ticker/price**", (r) => json(r, ["BTCUSDT", "ETHUSDT", "SOLUSDT", "ADAUSDT", "LINKUSDT"].map((symbol) => ({ symbol, price: "1" }))));
  await ctx.route("**api.geckoterminal.com/**", (r) => {
    const pedidas = decodeURIComponent(new URL(r.request().url()).pathname.split("/multi/")[1] || "").toLowerCase().split(",");
    const data = pedidas.filter((a) => PRECIOS_CONTRATO[a]).map((a) => ({ attributes: { address: a, price_usd: PRECIOS_CONTRATO[a], volume_usd: { h24: "1000000" }, market_cap_usd: "5000000" } }));
    return json(r, { data });
  });
  // Lector de billeteras (api/wallet.js) con estado: version 2 = la billetera
  // cambio (vendio ETH y recibio ADA).
  await ctx.route("**/api/wallet?**", (r) => {
    const q = new URL(r.request().url()).searchParams;
    billetera.llamadas.push(`${q.get("chain")}:${q.get("address")}`);
    billetera.claves.push(r.request().headers()["x-coinstats-key"] || "");
    if (q.get("chain") === "solana") return r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "missing_key" }) });
    if (q.get("chain") === "bitcoin") return json(r, { chain: "bitcoin", address: q.get("address"), assets: [{ network: "bitcoin", contract: null, symbol: "BTC", name: "Bitcoin", decimals: 8, amount: "0.25", priceUsd: null, logo: null, coinId: "bitcoin" }], failedNetworks: [] });
    return json(r, { chain: "evm", address: q.get("address"), assets: activosEvm(billetera.version), failedNetworks: [], mode: "public" });
  });
  await ctx.route("**api.alternative.me/**", (r) => json(r, { data: [{ value: "55", value_classification: "Greed", timestamp: String(Math.floor(Date.now() / 1000)) }] }));
  for (const lib of CDN) {
    await ctx.route(lib.patron, (r) => r.fulfill({ path: path.join(MODULOS, lib.paquete, lib.fichero), contentType: "application/javascript" }));
  }
  await ctx.route("**fonts.g*/**", (r) => r.abort());
  return { directas, billetera, historial };
}

async function simularWebSockets(page) {
  await page.routeWebSocket(/stream\.binance\.com/, (ws) => {
    const streams = (new URL(ws.url()).searchParams.get("streams") || "").split("/").filter(Boolean);
    const base = { BTCUSDT: 60000, ETHUSDT: 2500, SOLUSDT: 150, ADAUSDT: 0.5, LINKUSDT: 15 };
    let n = 0;
    const t = setInterval(() => {
      n++;
      for (const st of streams) {
        const par = st.split("@")[0].toUpperCase(); const p = base[par] || 1;
        ws.send(JSON.stringify({ stream: st, data: { e: "24hrMiniTicker", s: par, c: String(p * (1 + n / 1000)), o: String(p * 0.98), h: String(p * 1.05), l: String(p * 0.95), q: "1000000" } }));
      }
    }, 300);
    ws.onClose(() => clearInterval(t));
  });
  await page.routeWebSocket(/ws\.kraken\.com/, (ws) => ws.close({ code: 1006 }));
}

// Cartera realista. Con datos virgenes hay caminos que no se recorren: asi se
// colo un fallo de arranque que dejaba la app en blanco con datos reales.
function sembrarCartera() {
  // Solo la primera vez en la pestana: una recarga debe encontrar lo guardado.
  if (sessionStorage.getItem("e2e-sembrado")) return;
  sessionStorage.setItem("e2e-sembrado", "1");
  const historial = (p) => Array.from({ length: 80 }, (_, j) => ({ at: new Date(Date.now() - j * 3600000).toISOString(), price: p * (1 + Math.sin(j / 5) / 10) }));
  const rows = [
    { id: "r-btc", crypto: "bitcoin", coinId: "bitcoin", symbol: "BTC", resolvedName: "Bitcoin", investment: "3000", tokens: "0.05", tp1: "70000", tp2: "80000", tp3: "90000", favorite: true, note: "nota <img src=x onerror=window.__xss=1>", priceHistory: historial(60000) },
    { id: "r-eth", crypto: "ethereum", coinId: "ethereum", symbol: "ETH", resolvedName: "Ethereum", investment: "2000", tokens: "1", tp1: "3000", priceHistory: historial(2500) },
    { id: "r-sol", crypto: "solana", coinId: "solana", symbol: "SOL", resolvedName: "Solana", investment: "1000", tokens: "8", priceHistory: historial(150) },
    { id: "r-ada", crypto: "cardano", coinId: "cardano", symbol: "ADA", resolvedName: "Cardano", investment: "500", tokens: "1200", tp1: "0.8", priceHistory: historial(0.5) },
    { id: "r-link", crypto: "chainlink", coinId: "chainlink", symbol: "LINK", resolvedName: "Chainlink", investment: "400", tokens: "30", priceHistory: historial(15) },
    { id: "r-pepe", crypto: "pepe", coinId: "pepe", symbol: "PEPE", resolvedName: "Pepe", investment: "100", tokens: "10000000", priceHistory: historial(0.00001) }
  ];
  const trades = [
    { id: "t1", at: Date.now() - 5 * 86400000, type: "buy", rowId: "r-btc", symbol: "BTC", tokens: 0.02, price: 50000, amount: 1000, fee: 1 },
    { id: "t2", at: Date.now() - 3 * 86400000, type: "sell", rowId: "r-eth", symbol: "ETH", tokens: 0.2, price: 2800, amount: 560, fee: 1, realized: 60 },
    { id: "t3", at: Date.now() - 40 * 86400000, type: "buy", rowId: "r-sol", symbol: "SOL", tokens: 4, price: 120, amount: 480, fee: 0 }
  ];
  const alerts = [
    { id: "a1", scope: "asset", rowId: "r-btc", kind: "tp", tp: "tp2", createdAt: Date.now(), fired: {} },
    { id: "a2", scope: "asset", rowId: "r-eth", kind: "price", price: 9999, createdAt: Date.now(), fired: {} },
    { id: "a3", scope: "__all__", kind: "tp", tp: "tp1", createdAt: Date.now(), fired: {} },
    { id: "a4", scope: "portfolio", kind: "price", price: 999999, createdAt: Date.now(), fired: {} }
  ];
  localStorage.setItem("crypto-dashboard-rows-v3", JSON.stringify({ rows, trades, alerts }));
}

// ── Ejecucion ──
const resultados = [];
function anotar(grupo, nombre, error) {
  resultados.push({ grupo, nombre, error });
  console.log(`${error ? "FALLO" : "  ok "} [${grupo}] ${nombre}${error ? "\n        " + error : ""}`);
}

async function abrirApp(navegador, url, { ancho = 375, alto = 780, movil = true, sembrar = true, proxyCaido = false, historialCaido = false } = {}) {
  const ctx = await navegador.newContext({ viewport: { width: ancho, height: alto }, isMobile: movil, hasTouch: movil, serviceWorkers: "block", acceptDownloads: true });
  const { directas, billetera, historial } = await simularRed(ctx, { proxyCaido, historialCaido });
  const page = await ctx.newPage();
  page.setDefaultTimeout(6000);
  const errores = [];
  page.on("pageerror", (e) => errores.push("error de pagina: " + e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|WebSocket|ERR_/.test(m.text())) errores.push("consola: " + m.text().slice(0, 200)); });
  page.on("dialog", (d) => d.accept());
  await simularWebSockets(page);
  if (sembrar) await page.addInitScript(sembrarCartera);
  await page.goto(url);
  await page.waitForTimeout(3500);
  return { ctx, page, errores, directas, billetera, historial };
}

async function paso(grupo, nombre, app, fn) {
  const antes = app.errores.length;
  let error = null;
  // E2E_DETALLE=1: el error completo (con el registro de Playwright) para
  // depurar; por defecto, solo su primera linea.
  try { await fn(app.page); } catch (e) { error = process.env.E2E_DETALLE ? e.message : e.message.split("\n")[0]; }
  await app.page.waitForTimeout(200);
  const nuevos = app.errores.slice(antes);
  if (!error && nuevos.length) error = nuevos.join(" | ");
  anotar(grupo, nombre, error);
}

// Desborde horizontal: el scroll lateral de la pagina y, ademas, cualquier
// elemento visible que se salga del borde. Lo segundo hace falta porque un
// elemento fijo (el dock, una hoja) que no cabe no genera scroll: se corta.
const desborde = (page) => page.evaluate(() => {
  // En un movil, lo que no cabe no siempre da scroll lateral: el navegador
  // ensancha la pagina entera y la aleja (la barra inferior queda fuera).
  const pantalla = window.visualViewport ? Math.round(window.visualViewport.width * window.visualViewport.scale) : window.innerWidth;
  if (window.innerWidth > pantalla + 1) return `la pagina se ensancha a ${window.innerWidth}px en una pantalla de ${pantalla}px`;
  const ancho = document.documentElement.clientWidth;
  const scroll = document.documentElement.scrollWidth - ancho;
  if (scroll > 0) return `scroll lateral de ${scroll}px`;
  const recortaEnX = (el) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      if (getComputedStyle(p).overflowX !== "visible") return true;
    }
    return false;
  };
  for (const el of document.body.querySelectorAll("*")) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || (r.left >= -1 && r.right <= ancho + 1)) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.opacity === "0" || el.closest("[hidden], [aria-hidden='true'], .solo-lector")) continue;
    if (recortaEnX(el)) continue;
    const nombre = el.id ? "#" + el.id : el.tagName.toLowerCase() + (el.classList[0] ? "." + el.classList[0] : "");
    return `${nombre} se sale del borde (${Math.round(r.left)}..${Math.round(r.right)} en ${ancho}px)`;
  }
  return "";
});
// Texto que se sale de su caja (pisa al vecino) e importes partidos en dos
// lineas. El desborde de pagina no lo ve: el texto puede montarse dentro.
const colisiones = (page) => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll(".tab-section *, #assetDetailScreen *")) {
    if (el.children.length || !el.textContent.trim()) continue;
    const caja = el.getBoundingClientRect();
    if (!caja.width || !caja.height || el.closest("[hidden]")) continue;
    const seccion = el.closest(".tab-section");
    if (seccion && getComputedStyle(seccion).display === "none") continue;
    const cs = getComputedStyle(el);
    const texto = el.textContent.trim();
    if (cs.textOverflow === "ellipsis" && el.matches(".segmentado > button") && el.scrollWidth > el.clientWidth + 1) out.push("cortado: " + texto);
    if (el.scrollWidth > el.clientWidth + 2 && cs.overflowX === "visible" && cs.textOverflow !== "ellipsis" && cs.display !== "inline") {
      let recortado = false;
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (getComputedStyle(p).overflowX !== "visible") { recortado = p.scrollWidth > p.clientWidth; break; }
      }
      if (!recortado) out.push("se sale: " + texto.slice(0, 40));
    }
    if (/\d[\d.,]*\s?(US\$|€)$/.test(texto) && texto.length < 22) {
      const linea = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3;
      if (caja.height > linea * 1.6) out.push("partido: " + texto);
    }
  }
  return [...new Set(out)].slice(0, 6).join(" | ");
});
const cerrarHoja = (page) => page.click(".icon-circle-btn[data-trade-close]");
const leerFila = (page, id) => page.evaluate((i) => JSON.parse(localStorage.getItem("crypto-dashboard-rows-v3")).rows.find((r) => r.id === i), id);

async function recorridoCompleto(navegador, url, ancho) {
  const g = `${ancho}px`;
  const app = await abrirApp(navegador, url, { ancho });
  const { page } = app;

  await paso(g, "arranque con cartera realista", app, async () => {
    const n = await page.evaluate(() => document.querySelectorAll("#portfolioMobileList .fila-activo").length);
    if (n < 6) throw new Error(`se esperaban 6 filas de activo y hay ${n}`);
  });
  for (const tab of ["home", "news", "plan", "analytics", "more"]) {
    await paso(g, `pestana ${tab}: visible y sin desborde`, app, async () => {
      await page.click(`[data-tab-target="${tab}"]`); await page.waitForTimeout(800);
      const alto = await page.evaluate((t) => [...document.querySelectorAll(`.tab-section[data-tab="${t}"]`)].reduce((a, s) => a + s.getBoundingClientRect().height, 0), tab);
      if (!(alto > 0)) throw new Error(`la seccion ${tab} mide 0 de alto`);
      const d = await desborde(page); if (d) throw new Error(d);
      await page.evaluate((t) => document.querySelectorAll(`.tab-section[data-tab="${t}"] details`).forEach((x) => { x.open = true; }), tab);
      await page.waitForTimeout(150);
      const c = await colisiones(page); if (c) throw new Error(c);
    });
  }
  await paso(g, "analitica: anillo de distribucion y leyenda que suma 100 %", app, async () => {
    await page.click('[data-tab-target="analytics"]'); await page.waitForTimeout(500);
    const r = await page.evaluate(() => ({
      segmentos: document.querySelectorAll("#analyticsDonut g circle").length,
      leyenda: document.querySelectorAll("#analyticsDonut .dona-leyenda li").length,
      suma: [...document.querySelectorAll("#analyticsDonut .dona-leyenda strong")].reduce((t, x) => t + parseFloat(x.textContent), 0),
      centro: document.querySelector("#analyticsDonut .dona-centro strong")?.textContent
    }));
    if (r.segmentos !== r.leyenda || r.leyenda < 2 || Math.abs(r.suma - 100) > 0.6 || r.centro !== "6") throw new Error(JSON.stringify(r));
  });
  await paso(g, "analitica: el anillo se toca y el centro dice cual", app, async () => {
    const centro = () => page.evaluate(() => document.querySelector("#analyticsDonut .dona-centro").textContent.replace(/\s+/g, " ").trim());
    await page.locator("#analyticsDonut .dona-item").nth(1).click(); await page.waitForTimeout(250);
    const elegido = await centro();
    const marcados = await page.evaluate(() => [document.querySelectorAll("#analyticsDonut .dona-seg.activo").length, document.querySelectorAll('#analyticsDonut .dona-item[aria-pressed="true"]').length]);
    await page.locator("#analyticsDonut .dona-item").nth(1).click(); await page.waitForTimeout(250);
    // Con raton, el trozo bajo el puntero se sigue viendo: se aparta antes de leer.
    await page.mouse.move(2, 2); await page.waitForTimeout(150);
    const vuelta = await centro();
    const sinMarcar = await page.evaluate(() => document.querySelectorAll('#analyticsDonut .dona-item[aria-pressed="true"]').length);
    if (!/^\d+[.,]\d%/.test(elegido) || !/ETH|Ethereum/.test(elegido) || marcados.join() !== "1,1" || !/^6 /.test(vuelta) || sinMarcar) throw new Error(JSON.stringify({ elegido, marcados, vuelta, sinMarcar }));
  });
  await paso(g, "analitica: mapa de la cartera por peso y color de 24 h; un bloque abre su ficha", app, async () => {
    const r = await page.evaluate(() => {
      const bloques = [...document.querySelectorAll("#mapaCartera .mapa-bloque")];
      const area = bloques.reduce((t, b) => t + parseFloat(b.style.width) * parseFloat(b.style.height), 0) / 100;
      return { n: bloques.length, area, sube: document.querySelectorAll("#mapaCartera .mapa-bloque.sube").length, baja: document.querySelectorAll("#mapaCartera .mapa-bloque.baja").length, primero: bloques[0]?.dataset.assetOpen, escala: !document.getElementById("mapaCarteraEscala").hidden };
    });
    if (r.n !== 6 || Math.abs(r.area - 100) > 0.5 || r.sube + r.baja < 1 || r.primero !== "r-btc" || !r.escala) throw new Error(JSON.stringify(r));
    await page.click("#mapaCartera .mapa-bloque >> nth=0"); await page.waitForTimeout(500);
    const abierta = await page.evaluate(() => !document.getElementById("assetDetailScreen").hidden && state.detailRowId);
    await page.evaluate(() => closeAssetDetail()); await page.waitForTimeout(300);
    if (abierta !== "r-btc") throw new Error("ficha: " + abierta);
  });
  await paso(g, "inicio: esqueletos hasta los primeros precios, y el saldo cuenta hasta su valor", app, async () => {
    await page.click('[data-tab-target="home"]'); await page.waitForTimeout(300);
    const r = await page.evaluate(async () => {
      const guardado = state.rows.map((row) => [row.currentPrice, row.priceStatus]);
      state.rows.forEach((row) => { row.currentPrice = null; row.priceStatus = "loading"; });
      renderSummary(buildSnapshot());
      renderPortfolioMobile(state.rows);
      const cargando = {
        saldo: !!document.querySelector("#mainValue .esqueleto"),
        resumen: document.querySelectorAll("#summaryGrid .esqueleto").length,
        filas: document.querySelectorAll("#portfolioMobileList .fila-activo-cifras .esqueleto").length,
        cero: /0,00/.test(document.getElementById("mainValue").textContent)
      };
      state.rows.forEach((row, i) => { row.currentPrice = guardado[i][0]; row.priceStatus = guardado[i][1]; });
      renderSummary(buildSnapshot());
      renderPortfolioMobile(state.rows);
      const listo = { esqueletos: document.querySelectorAll("#mainValueCard .esqueleto, #summaryGrid .esqueleto, #portfolioMobileList .esqueleto").length, saldo: document.getElementById("mainValue").textContent };
      // Cifras animadas (sin los precios en vivo de por medio): la primera
      // vez se pinta tal cual; despues cuenta y acaba en el valor exacto.
      const vistos = [];
      animarCifra("e2e", 100, (v) => vistos.push(v));
      animarCifra("e2e", 200, (v) => vistos.push(v));
      await new Promise((ok) => setTimeout(ok, 150));
      const aMitad = vistos[vistos.length - 1];
      await new Promise((ok) => setTimeout(ok, 900));
      return { cargando, listo, primero: vistos[0], aMitad, final: vistos[vistos.length - 1], pasos: vistos.length };
    });
    if (!r.cargando.saldo || r.cargando.resumen !== 6 || r.cargando.filas < 2 || r.cargando.cero) throw new Error("cargando: " + JSON.stringify(r.cargando));
    if (r.listo.esqueletos || !/\d/.test(r.listo.saldo)) throw new Error("tras cargar: " + JSON.stringify(r.listo));
    if (r.primero !== 100 || !(r.aMitad > 100 && r.aMitad < 200) || r.final !== 200 || r.pasos < 4) throw new Error("cifras: " + JSON.stringify(r));
  });
  if (ancho >= 360) {
    await paso(g, "inicio: mini grafico de 7 dias en cada activo", app, async () => {
      const r = await page.evaluate(() => ({ minis: document.querySelectorAll("#portfolioMobileList .fila-activo-mini polyline").length, filas: document.querySelectorAll("#portfolioMobileList .fila-activo").length }));
      if (r.minis < 2 || r.minis > r.filas) throw new Error(JSON.stringify(r));
    });
  }
  await paso(g, "noticias cargadas", app, async () => {
    await page.click('[data-tab-target="news"]'); await page.waitForTimeout(600);
    const n = await page.evaluate(() => document.querySelectorAll(".news-card").length);
    if (n !== NOTICIAS_TOTAL) throw new Error(`noticias pintadas: ${n}`);
  });
  await paso(g, "menu del engranaje", app, async () => {
    await page.click('[data-tab-target="home"]'); await page.waitForTimeout(300);
    await page.click("#quickAddBtn"); await page.waitForTimeout(300); await page.click(".fab-cancel");
  });
  for (const q of ["buy", "sell"]) {
    await paso(g, `hoja de ${q === "buy" ? "compra" : "venta"}`, app, async () => {
      await page.click(`[data-quick="${q}"]`); await page.waitForTimeout(400); await cerrarHoja(page); await page.waitForTimeout(300);
    });
  }
  await paso(g, "hoja de alerta con todos sus modos", app, async () => {
    await page.click("#quickAddBtn"); await page.waitForTimeout(300); await page.click('[data-fab-action="alert"]'); await page.waitForTimeout(400);
    for (const k of ["tp1", "tp2", "tp3", "price"]) await page.click(`[data-alert-kind="${k}"]`);
    await page.selectOption("[data-trade-field='rowId']", "__all__"); await cerrarHoja(page); await page.waitForTimeout(300);
  });
  await paso(g, "ficha de activo: secciones, rangos del grafico y sin desborde", app, async () => {
    await page.click("#portfolioMobileList .fila-activo-boton[data-asset-open]");
    await page.waitForTimeout(600);
    const r = await page.evaluate(() => ({
      bloques: document.querySelectorAll("#assetDetailScreen .ficha-bloque").length,
      precio: document.querySelector('#assetDetailScreen [data-detail-role="price"]')?.textContent || "",
      rangos: [...document.querySelectorAll("#assetDetailScreen [data-detail-range]")].map((b) => b.dataset.detailRange),
      botones: [...document.querySelectorAll("#assetDetailScreen .ficha-pie [data-detail-action]")].map((b) => b.dataset.detailAction).join()
    }));
    // Precio y grafico arriba; tu posicion, objetivos, mercado, suministro,
    // sobre la moneda, notas y actividad.
    if (r.bloques !== 7 || !/\d/.test(r.precio) || r.rangos.length !== 6 || r.botones !== "sell,buy") throw new Error(JSON.stringify(r));
    for (const k of r.rangos) {
      await page.click(`[data-detail-range="${k}"]`); await page.waitForTimeout(150);
      const pulsado = await page.evaluate((x) => document.querySelector(`[data-detail-range="${x}"]`).getAttribute("aria-pressed"), k);
      if (pulsado !== "true") throw new Error("rango sin marcar: " + k);
    }
    const d = await desborde(page); if (d) throw new Error(d);
    // Con precios en vivo, los ticks cambian las cifras pero no rehacen los
    // botones (si no, un toque a mitad de tick se perdia).
    const vivo = await page.evaluate(async () => {
      const boton = document.querySelector('#assetDetailScreen .ficha-pie [data-detail-action="buy"]');
      const editar = document.querySelector('#assetDetailScreen .enlace[data-detail-action="edit"]');
      const antes = document.querySelector('#assetDetailScreen [data-detail-role="price"]').textContent;
      await new Promise((ok) => setTimeout(ok, 1500));
      return { boton: boton.isConnected, editar: editar.isConnected, cambia: document.querySelector('#assetDetailScreen [data-detail-role="price"]').textContent !== antes };
    });
    if (!vivo.boton || !vivo.editar || !vivo.cambia) throw new Error("en vivo: " + JSON.stringify(vivo));
    await page.click('#assetDetailScreen [data-detail-action="favorite"]'); await page.waitForTimeout(200);
    const fav = await page.evaluate(() => document.querySelector('#assetDetailScreen [data-detail-action="favorite"]').getAttribute("aria-pressed"));
    await page.click('#assetDetailScreen [data-detail-action="favorite"]');
    if (fav !== "false") throw new Error("favorito no cambia: " + fav);
    await page.click("[data-detail-close]");
  });
  await paso(g, "todas las ordenaciones", app, async () => {
    const ops = await page.evaluate(() => [...document.querySelectorAll("#mobileSortSelect option")].map((o) => o.value));
    for (const o of ops) { await page.selectOption("#mobileSortSelect", o); await page.waitForTimeout(120); }
  });
  await paso(g, "modo privacidad: cifras principales difuminadas, sin el importe real en la pagina", app, async () => {
    await page.click('[data-tab-target="home"]'); await page.waitForTimeout(200);
    const real = await page.evaluate(() => formatCurrency(buildSnapshot().totals.currentValue));
    await page.click("#toggleBalanceBtn"); await page.waitForTimeout(300);
    const r = await page.evaluate((real) => ({
      saldo: !!document.querySelector("#mainValue .cifra-privada"),
      lista: document.querySelectorAll("#portfolioMobileList .fila-activo-valor .cifra-privada").length,
      filtro: getComputedStyle(document.querySelector("#mainValue .cifra-privada")).filter,
      realVisible: document.body.innerText.includes(real),
      lector: document.querySelector("#mainValue .cifra-privada")?.getAttribute("aria-label")
    }), real);
    await page.click("#toggleBalanceBtn"); await page.waitForTimeout(300);
    const vuelta = await page.evaluate(() => !document.querySelector("#mainValue .cifra-privada") && /\d/.test(document.getElementById("mainValue").textContent));
    if (!r.saldo || r.lista < 2 || !/blur/.test(r.filtro) || r.realVisible || !r.lector || !vuelta) throw new Error(JSON.stringify({ ...r, vuelta }));
  });
  await paso(g, "inicio: barra hacia el siguiente objetivo en los activos con TP", app, async () => {
    const r = await page.evaluate(() => [...document.querySelectorAll("#portfolioMobileList .barra-tp")].map((b) => b.title));
    if (!r.length || !r.every((x) => /TP\d|objetivos/.test(x))) throw new Error(JSON.stringify(r));
  });
  await paso(g, "celebracion al alcanzar un objetivo: confeti breve que se quita solo", app, async () => {
    const n = await page.evaluate(() => { celebrarObjetivo(); return document.querySelectorAll(".confeti i").length; });
    await page.waitForTimeout(2700);
    const queda = await page.evaluate(() => !!document.querySelector(".confeti"));
    if (n < 20 || queda) throw new Error(JSON.stringify({ n, queda }));
  });
  await paso(g, "tarjeta para compartir: una imagen PNG sin importes", app, async () => {
    const r = await page.evaluate(async () => { const blob = await crearTarjeta(); return { tipo: blob.type, kb: Math.round(blob.size / 1024) }; });
    if (r.tipo !== "image/png" || r.kb < 15) throw new Error(JSON.stringify(r));
  });
  await paso(g, "apariencia: claro, automatico (sigue al sistema) y oscuro en negro puro", app, async () => {
    await page.click('[data-tab-target="more"]'); await page.waitForTimeout(300);
    const tema = () => page.evaluate(() => [document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor, document.querySelector('meta[name="theme-color"]').content]);
    await page.click('[data-tema-set="light"]'); let r = await tema();
    if (r[0] !== "light" || r[2] !== "#F2F3F5") throw new Error("claro: " + r.join());
    await page.emulateMedia({ colorScheme: "dark" });
    await page.click('[data-tema-set="auto"]'); r = await tema();
    if (r[0] !== "dark") throw new Error("automatico con sistema oscuro: " + r.join());
    await page.emulateMedia({ colorScheme: "light" }); await page.waitForTimeout(200); r = await tema();
    if (r[0] !== "light") throw new Error("automatico no sigue al sistema: " + r.join());
    await page.emulateMedia({ colorScheme: null });
    await page.click('[data-tema-set="dark"]'); r = await tema();
    if (r[0] !== "dark" || r[1] !== "rgb(0, 0, 0)" || r[2] !== "#000000") throw new Error("oscuro en negro puro: " + r.join());
    const retirados = await page.locator('[data-ajuste="oled"], [data-espacio-set]').count();
    if (retirados) throw new Error("siguen los mandos de negro puro o densidad: " + retirados);
  });
  await paso(g, "apariencia: acento y texto grande sin desborde", app, async () => {
    await page.click('[data-acento-set="violeta"]'); await page.click('[data-texto-set="l"]');
    const r = await page.evaluate(() => ({ acento: getComputedStyle(document.documentElement).getPropertyValue("--c-ac").trim(), letra: getComputedStyle(document.documentElement).fontSize }));
    if (r.acento.toUpperCase() !== "#A78BFA" || r.letra !== "17.5px") throw new Error(JSON.stringify(r));
    // Se revisa todo y luego se restaura SIEMPRE: si este paso fallara a
    // medias, los siguientes no deben heredar el texto grande ni la pestana.
    const problemas = [];
    for (const tab of ["more", "home", "news", "plan", "analytics"]) {
      await page.click(`[data-tab-target="${tab}"]`); await page.waitForTimeout(400);
      await page.evaluate((t) => document.querySelectorAll(`.tab-section[data-tab="${t}"] details`).forEach((x) => { x.open = true; }), tab);
      await page.waitForTimeout(150);
      const d = await desborde(page); if (d) problemas.push(`${tab}: ${d}`);
      const c = await colisiones(page); if (c) problemas.push(`${tab}: ${c}`);
    }
    await page.click('[data-tab-target="more"]'); await page.waitForTimeout(300);
    await page.click('[data-acento-set="esmeralda"]'); await page.click('[data-texto-set="m"]');
    const guardado = await page.evaluate(() => JSON.parse(localStorage.getItem("crypto-dashboard-prefs-v2")));
    if (guardado.accent !== "esmeralda" || guardado.textSize !== "m") throw new Error("no se guardo: " + JSON.stringify(guardado));
    if (problemas.length) throw new Error("con texto grande: " + problemas.join(" || "));
  });
  await paso(g, "apariencia: emoji o foto en lugar de las iniciales", app, async () => {
    await page.evaluate(() => { document.getElementById("aparienciaPanel").open = true; });
    await page.click('[data-avatar-tipo="emoji"]'); await page.waitForTimeout(150);
    await page.click('[data-avatar-emoji="🚀"]'); await page.waitForTimeout(150);
    const emoji = await page.evaluate(() => document.getElementById("inicioAvatar").textContent);
    await page.setInputFiles("#avatarArchivo", path.join(RAIZ, "icons/icon-192.png")); await page.waitForTimeout(600);
    const foto = await page.evaluate(() => ({ ancho: document.querySelector("#inicioAvatar img")?.naturalWidth, kb: state.prefs.avatarFoto.length / 1024, tipo: state.prefs.avatarTipo }));
    await page.setInputFiles("#avatarArchivo", { name: "x.txt", mimeType: "text/plain", buffer: Buffer.from("hola") }); await page.waitForTimeout(300);
    const sigue = await page.evaluate(() => state.prefs.avatarTipo);
    await page.click('[data-avatar-foto="quitar"]'); await page.waitForTimeout(150);
    const iniciales = await page.evaluate(() => [document.getElementById("inicioAvatar").textContent, state.prefs.avatarFoto]);
    if (emoji !== "🚀" || foto.ancho !== 128 || !(foto.kb < 40) || foto.tipo !== "foto" || sigue !== "foto" || iniciales[0] !== "MP" || iniciales[1] !== "") {
      throw new Error(JSON.stringify({ emoji, foto, sigue, iniciales: iniciales[0] }));
    }
  });
  await paso(g, "apariencia: ocultar y reordenar bloques de inicio", app, async () => {
    await page.click('[data-bloque-switch="mercado"]');
    const oculto = await page.evaluate(() => getComputedStyle(document.querySelector('#inicioBloques [data-bloque="mercado"]')).display);
    if (oculto !== "none") throw new Error("mercado sigue visible");
    await page.click('[data-bloque-switch="mercado"]');
    await page.focus('#bloquesInicio [data-bloque-id="activos"] [data-asa]');
    await page.keyboard.press("ArrowUp"); await page.keyboard.press("ArrowUp");
    const orden = await page.evaluate(() => [...document.querySelectorAll("#inicioBloques > [data-bloque]")].map((b) => b.dataset.bloque).join());
    if (orden !== "grafico,activos,acciones,resumen,reparto,mercado") throw new Error("orden: " + orden);
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
  });
  await paso(g, "apariencia: arrastrar un bloque y soltar fuera de la lista", app, async () => {
    await page.evaluate(() => document.getElementById("bloquesInicio").scrollIntoView({ block: "center" }));
    await page.waitForTimeout(200);
    const asa = await page.locator('#bloquesInicio [data-bloque-id="mercado"] [data-asa]').boundingBox();
    await page.mouse.move(asa.x + asa.width / 2, asa.y + asa.height / 2); await page.mouse.down();
    await page.mouse.move(asa.x + asa.width / 2, 4, { steps: 10 }); await page.mouse.up(); await page.waitForTimeout(200);
    const r = await page.evaluate(() => ({
      orden: [...document.querySelectorAll("#inicioBloques > [data-bloque]")].map((b) => b.dataset.bloque)[0],
      colgado: document.querySelectorAll("#bloquesInicio .arrastrando").length
    }));
    if (r.orden !== "mercado" || r.colgado) throw new Error(JSON.stringify(r));
    // Se deja como estaba: mercado al final.
    await page.focus('#bloquesInicio [data-bloque-id="mercado"] [data-asa]');
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowDown");
  });
  await paso(g, "apariencia: sin decimales y precio como dato de la lista", app, async () => {
    // Inicio esta oculto mientras se cambia el ajuste: se pinta al volver.
    await page.click('[data-ajuste="decimals"]'); await page.waitForTimeout(200);
    await page.click('[data-tab-target="home"]'); await page.waitForTimeout(300);
    const sin = await page.evaluate(() => document.getElementById("mainValue").textContent);
    if (/,\d\d/.test(sin)) throw new Error("con decimales: " + sin);
    await page.click('[data-tab-target="more"]'); await page.waitForTimeout(300);
    await page.click('[data-ajuste="decimals"]');
    await page.click('[data-metrica-set="precio"]'); await page.waitForTimeout(200);
    const dato = await page.evaluate(() => document.querySelector('#portfolioMobileList [data-role="rowMetric"]').textContent);
    if (!/\$/.test(dato)) throw new Error("dato de la lista: " + dato);
    await page.click('[data-metrica-set="24h"]');
  });
  await paso(g, "plegables de Ajustes abiertos sin desborde", app, async () => {
    await page.evaluate(() => document.querySelectorAll('.tab-section[data-tab="more"] details').forEach((d) => { d.open = true; }));
    await page.waitForTimeout(300);
    const d = await desborde(page); if (d) throw new Error(d);
  });
  await paso(g, "editar y borrar una alerta", app, async () => {
    const antes = await page.evaluate(() => document.querySelectorAll(".alert-item").length);
    await page.click("[data-alert-edit]"); await page.waitForTimeout(400); await cerrarHoja(page); await page.waitForTimeout(300);
    await page.click("[data-alert-delete]"); await page.waitForTimeout(300);
    const despues = await page.evaluate(() => document.querySelectorAll(".alert-item").length);
    if (despues !== antes - 1) throw new Error(`alertas: ${antes} -> ${despues}`);
  });
  await paso(g, "borrar una compra deshace su efecto exacto", app, async () => {
    await page.click('[data-tab-target="analytics"]'); await page.waitForTimeout(600);
    const n = await page.evaluate(() => document.querySelectorAll("#tradesLog .trade-item").length);
    if (n !== 3) throw new Error(`operaciones listadas: ${n}`);
    const antes = await leerFila(page, "r-btc");
    await page.click('#tradesLog [data-trade-delete="t1"]'); await page.waitForTimeout(500);
    const despues = await leerFila(page, "r-btc");
    // La compra t1 sumo 0,02 tokens y 1000 de coste: hay que quitar justo eso.
    const tok = Number(antes.tokens) - Number(despues.tokens), inv = Number(antes.investment) - Number(despues.investment);
    if (Math.abs(tok - 0.02) > 1e-9 || Math.abs(inv - 1000) > 1e-6) throw new Error(`reversion: -${tok} tokens, -${inv} de coste`);
  });
  await paso(g, "el total se mueve con el feed en vivo", app, async () => {
    await page.click('[data-tab-target="home"]'); await page.waitForTimeout(300);
    const a = await page.evaluate(() => document.getElementById("mainValue").textContent);
    await page.waitForTimeout(2500);
    const b = await page.evaluate(() => document.getElementById("mainValue").textContent);
    if (a === b) throw new Error(`el total no cambia: ${a}`);
  });
  await paso(g, "cambio de moneda a euros", app, async () => {
    await page.click('[data-tab-target="more"]'); await page.waitForTimeout(300);
    await page.evaluate(() => { document.querySelector(".more-settings-panel").open = true; });
    await page.selectOption("#currencySelect", "eur"); await page.waitForTimeout(2500);
    await page.click('[data-tab-target="home"]'); await page.waitForTimeout(300);
    const total = await page.evaluate(() => document.getElementById("mainValue").textContent);
    if (!/€/.test(total)) throw new Error(`total sin euros: ${total}`);
  });
  if (ancho === 375) {
    await paso(g, "cambio de pestana: transicion con direccion e indicador de la barra", app, async () => {
      const mirar = () => page.evaluate(() => {
        const ind = document.querySelector("#tabBar .barra-indicador").getBoundingClientRect();
        const ico = document.querySelector("#tabBar .barra-btn.is-active").getBoundingClientRect();
        return {
          activa: document.body.dataset.activeTab,
          vt: document.documentElement.classList.contains("vt-pestana"),
          dir: document.documentElement.dataset.pestanaDir || "",
          desfase: Math.abs((ind.left + ind.width / 2) - (ico.left + ico.width / 2)) + Math.abs((ind.top + ind.height / 2) - (ico.top + ico.height / 2))
        };
      });
      await page.click('#tabBar [data-tab-target="home"]'); await page.waitForTimeout(500);
      await page.click('#tabBar [data-tab-target="analytics"]'); await page.waitForTimeout(40);
      const durante = await mirar();
      if (!durante.vt || durante.dir !== "adelante") throw new Error(`durante: ${JSON.stringify(durante)}`);
      // Cambiar de idea a mitad: el toque llega igual.
      await page.click('#tabBar [data-tab-target="news"]', { force: true }); await page.waitForTimeout(600);
      const despues = await mirar();
      if (despues.activa !== "news" || despues.vt || despues.dir || despues.desfase > 2) throw new Error(`despues: ${JSON.stringify(despues)}`);
      await page.click('#tabBar [data-tab-target="home"]'); await page.waitForTimeout(500);
    });
    await paso(g, "generar el PDF", app, async () => {
      const descarga = page.waitForEvent("download", { timeout: 20000 }).then((d) => d.suggestedFilename()).catch(() => null);
      await page.click('[data-tab-target="home"]'); await page.waitForTimeout(400);
      await page.click("#quickAddBtn"); await page.waitForTimeout(400); await page.click('[data-fab-action="pdf"]');
      await page.waitForTimeout(450);
      const opciones = await page.evaluate(() => [...document.querySelectorAll("#pdfSheet:not([hidden]) [data-pdf-tipo]")].map((b) => b.dataset.pdfTipo).join(","));
      if (opciones !== "simple,completo") throw new Error(`hoja para elegir el PDF: "${opciones}"`);
      await page.click('#pdfSheet [data-pdf-tipo="simple"]');
      if (!(await descarga)) throw new Error("no se genero la descarga");
    });
    await paso(g, "PDF sencillo y completo: hojas llenas, bloques segun los datos y sin errores", app, async () => {
      const r = await page.evaluate(async () => {
        const jsPDF = await ensureJsPdf();
        const probar = (tipo) => {
          const v = pdfVersion(tipo);
          const doc = new jsPDF({ unit: "mm", format: "a4" });
          const d = v.datos(buildSnapshot());
          const paginas = pdfInforme(doc, d, v.bloques(doc, d));
          return {
            hojas: doc.getNumberOfPages(),
            maquetadas: paginas.length,
            libres: paginas.map((p) => PDF_FIN - p.inicio - p.items.reduce((s, it) => s + pdfAltoItem(it), 0)),
            titulos: paginas.flatMap((p) => p.items.map((it) => it.b.titulo || "resumen"))
          };
        };
        return {
          simple: probar("simple"),
          completo: probar("completo"),
          texto: textoPdf("Inversi\u00f3n \u2212 1.234,5\u00a0\u20ac \u2191")
        };
      });
      for (const [tipo, x, bloque] of [["sencillo", r.simple, "Tus activos"], ["completo", r.completo, "Posiciones"]]) {
        if (x.hojas !== x.maquetadas) throw new Error(`${tipo}: hojas ${x.hojas} frente a ${x.maquetadas} maquetadas`);
        const hueco = x.libres.findIndex((libre) => libre > 15);
        if (hueco >= 0) throw new Error(`${tipo}: hoja ${hueco + 1} con ${x.libres[hueco].toFixed(1)} mm libres`);
        if (x.titulos[0] !== "resumen" || !x.titulos.includes(bloque)) throw new Error(`${tipo}: bloques ${x.titulos.join(", ")}`);
      }
      if (r.simple.hojas > r.completo.hojas) throw new Error(`el sencillo (${r.simple.hojas} hojas) ocupa mas que el completo (${r.completo.hojas})`);
      if (r.texto !== "Inversi\u00f3n - 1.234,5 \u20ac") throw new Error(`texto del PDF: ${r.texto}`);
    });
    await paso(g, "buscar una moneda al crear posicion", app, async () => {
      await page.click('[data-tab-target="home"]'); await page.waitForTimeout(300);
      await page.click('[data-quick="new"]'); await page.waitForTimeout(600);
      await page.fill('#positionEditorPortal [data-editor-field="crypto"]', "sol"); await page.waitForTimeout(1500);
      const sug = await page.evaluate(() => document.querySelectorAll("#positionEditorPortal [data-editor-coin]").length);
      if (!sug) throw new Error("no salen sugerencias");
      await page.click("#positionEditorPortal [data-editor-coin]"); await page.waitForTimeout(600);
      const hint = await page.evaluate(() => document.querySelector('#positionEditorPortal [data-editor-role="assetHint"]')?.textContent || "");
      if (!/Solana/.test(hint)) throw new Error(`moneda elegida: ${hint}`);
    });
  }
  await paso(g, "sin HTML inyectado desde noticias ni notas", app, async () => {
    const r = await page.evaluate(() => ({ xss: window.__xss === 1, etiquetas: document.querySelectorAll(".news-card script, .news-card b, img[src='x']").length }));
    if (r.xss || r.etiquetas) throw new Error(`inyeccion: ejecutado=${r.xss}, etiquetas=${r.etiquetas}`);
  });
  await app.ctx.close();
}
const NOTICIAS_TOTAL = NOTICIAS.length;

async function casosSueltos(navegador, url) {
  const g = "arranque";
  // Primera vez: sin nada guardado, con la cartera de demostracion.
  const virgen = await abrirApp(navegador, url, { sembrar: false });
  await paso(g, "cartera vacia: dibujo y boton para empezar", virgen, async (page) => {
    const r = await page.evaluate(() => {
      const antes = { rows: state.rows, trades: state.trades };
      state.rows = []; state.trades = []; renderAll();
      const res = { dibujo: !!document.querySelector(".lista-vacia .ilustracion"), boton: !!document.querySelector('.lista-vacia [data-action="empty-add"]') };
      state.rows = antes.rows; state.trades = antes.trades; renderAll();
      return res;
    });
    if (!r.dibujo || !r.boton) throw new Error(JSON.stringify(r));
  });
  await paso(g, "primera apertura sin datos guardados", virgen, async (page) => {
    const n = await page.evaluate(() => document.querySelectorAll("#portfolioMobileList .fila-activo").length);
    if (!n) throw new Error("no se pinto ninguna posicion");
  });
  await paso(g, "todas las hojas de estilo de css/ cargan", virgen, async (page) => {
    const r = await page.evaluate(() => {
      const enlaces = [...document.querySelectorAll('link[rel="stylesheet"][href*="css/"]')].map((l) => l.href);
      const cargadas = [...document.styleSheets].filter((h) => h.href && enlaces.includes(h.href)).filter((h) => { try { return h.cssRules.length > 0; } catch { return false; } });
      return { enlaces: enlaces.length, cargadas: cargadas.length };
    });
    if (r.enlaces < 11 || r.cargadas !== r.enlaces) throw new Error(JSON.stringify(r));
  });
  await paso(g, "saldos pequenos agrupados al final y desplegables", virgen, async (page) => {
    await page.evaluate(() => {
      ["a", "b"].forEach((k) => state.rows.push(createRow({ id: "peq-" + k, crypto: "polvo" + k, symbol: "P" + k.toUpperCase(), tokens: "1", investment: "0.5", currentPrice: 0.2 })));
      renderAll();
    });
    const r = await page.evaluate(() => ({ grupo: !!document.querySelector(".grupo-pequenos"), oculto: document.getElementById("grupoPequenosLista")?.hidden, filas: document.querySelectorAll("#grupoPequenosLista .fila-activo").length }));
    if (!r.grupo || !r.oculto || r.filas !== 2) throw new Error(JSON.stringify(r));
    await page.click("[data-grupo-toggle]");
    if (await page.evaluate(() => document.getElementById("grupoPequenosLista").hidden)) throw new Error("no se despliega");
  });
  await paso(g, "cerrar y volver a abrir enseguida: ficha, editor y hoja de compra", virgen, async (page) => {
    await page.evaluate(() => {
      openAssetDetail(state.rows[0].id); closeAssetDetail(); openAssetDetail(state.rows[1].id);
    });
    await page.waitForTimeout(450);
    const ficha = await page.evaluate(() => ({ visible: !document.getElementById("assetDetailScreen").hidden, ficha: !!document.querySelector("#assetDetailScreen .ficha") }));
    await page.evaluate(() => closeAssetDetail()); await page.waitForTimeout(350);
    await page.evaluate(() => { openPositionEditor(state.rows[0].id); closePositionEditor(); openPositionEditor(state.rows[1].id); });
    await page.waitForTimeout(450);
    const editor = await page.evaluate(() => ({ visible: !document.getElementById("positionEditorPortal").hidden, form: !!document.querySelector("#positionEditorPortal form"), bloqueo: document.body.classList.contains("editor-open") }));
    await page.evaluate(() => closePositionEditor()); await page.waitForTimeout(350);
    await page.evaluate(() => { openTradeSheet("buy"); closeTradeSheet(); openTradeSheet("sell"); });
    await page.waitForTimeout(450);
    const hoja = await page.evaluate(() => ({ visible: !document.getElementById("tradeSheet").hidden, modo: document.querySelector("#tradeSheet form")?.dataset.tradeMode, bloqueo: document.body.classList.contains("editor-open") }));
    await page.evaluate(() => closeTradeSheet()); await page.waitForTimeout(350);
    const libre = await page.evaluate(() => document.body.classList.contains("editor-open"));
    if (!ficha.visible || !ficha.ficha || !editor.visible || !editor.form || !editor.bloqueo || !hoja.visible || hoja.modo !== "sell" || !hoja.bloqueo || libre) {
      throw new Error(JSON.stringify({ ficha, editor, hoja, libre }));
    }
  });
  await paso(g, "la hoja de compra no acumula escuchas al reabrirla", virgen, async (page) => {
    const n = await page.evaluate(async () => {
      for (let k = 0; k < 6; k++) { openTradeSheet("buy"); closeTradeSheet(); await new Promise((r) => setTimeout(r, 230)); }
      openTradeSheet("buy"); await new Promise((r) => setTimeout(r, 50));
      let veces = 0; const original = window.updateTradePreview;
      window.updateTradePreview = function (...args) { veces += 1; return original.apply(this, args); };
      document.querySelector("#tradeSheet [data-trade-field='amount']").dispatchEvent(new Event("input", { bubbles: true }));
      window.updateTradePreview = original; closeTradeSheet(); await new Promise((r) => setTimeout(r, 230));
      return veces;
    });
    if (n !== 1) throw new Error(`una tecla recalcula la vista previa ${n} veces`);
  });
  await paso(g, "un aviso no se queda con el toque de lo que tiene debajo", virgen, async (page) => {
    const r = await page.evaluate(() => {
      showToast("Prueba", "Aviso encima de la lista", "positive");
      const caja = document.querySelector("#toastStack .toast").getBoundingClientRect();
      const debajo = document.elementFromPoint(caja.left + caja.width / 2, caja.top + caja.height / 2);
      return debajo?.closest(".toast") ? "el aviso" : "ok";
    });
    if (r !== "ok") throw new Error("el toque lo recibe " + r);
  });
  await paso(g, "saldo enorme (token basura valorado en billones): cabe y la barra se pulsa", virgen, async (page) => {
    await page.evaluate(() => {
      state.rows.push(createRow({ id: "basura", crypto: "basura", symbol: "SCAM", tokens: "1000000000", investment: "0", currentPrice: 98765432.1, priceStatus: "success" }));
      renderAll();
      openAssetDetail("basura");
    });
    await page.waitForTimeout(500);
    const ficha = await desborde(page);
    await page.evaluate(() => closeAssetDetail()); await page.waitForTimeout(350);
    const inicio = await desborde(page);
    const r = await page.evaluate(() => { const v = document.getElementById("mainValue"); return { lineas: Math.round(v.getBoundingClientRect().height / parseFloat(getComputedStyle(v).fontSize)), texto: v.textContent }; });
    // Analitica: la cifra de Rendimiento y la leyenda del anillo.
    await page.click('[data-tab-target="analytics"]', { timeout: 2000 }); await page.waitForTimeout(400);
    const analitica = await desborde(page);
    await page.click('[data-tab-target="home"]', { timeout: 2000 });
    await page.evaluate(() => { state.rows = state.rows.filter((row) => row.id !== "basura"); renderAll(); });
    if (ficha || inicio || analitica || r.lineas > 1) throw new Error(JSON.stringify({ ficha, inicio, analitica, ...r }));
  });
  await paso(g, "ocultar saldos al abrir: la app arranca en privado", virgen, async (page) => {
    await page.evaluate(() => { state.prefs.hideOnOpen = true; state.prefs.hideBalance = false; savePreferences(); });
    await page.reload(); await page.waitForTimeout(2500);
    // En privado el saldo es una cifra de ejemplo difuminada, nunca la real.
    const v = await page.evaluate(() => ({ privada: !!document.querySelector("#mainValue .cifra-privada"), texto: document.getElementById("mainValue").textContent, real: formatCurrency(buildSnapshot().totals.currentValue) }));
    if (!v.privada || v.texto.includes(v.real)) throw new Error("saldo visible: " + JSON.stringify(v));
  });
  await virgen.ctx.close();
  // Proxy propio caido: debe reintentar contra CoinGecko directo y pintar precio.
  const caido = await abrirApp(navegador, url, { proxyCaido: true });
  await paso(g, "proxy caido: respaldo a CoinGecko directo", caido, async (page) => {
    // Binance da precio a casi todo, asi que lo que se comprueba es que el
    // mercado se pidio de verdad a CoinGecko directo al fallar el proxy.
    if (!caido.directas.includes("coins/markets")) throw new Error(`sin peticion directa a coins/markets (directas: ${caido.directas.join(", ") || "ninguna"})`);
    const valor = await page.evaluate(() => document.querySelector('#portfolioMobileList [data-role="rowValue"]')?.textContent || "");
    if (!/[1-9]/.test(valor)) throw new Error(`sin precio: "${valor}"`);
  });
  await caido.ctx.close();

  // Lo que no se ve no se repinta con cada precio: se pinta al aparecer.
  const vivo = await abrirApp(navegador, url);
  await paso(g, "precios en vivo con Analitica oculta: al abrirla esta al dia", vivo, async (page) => {
    await page.waitForTimeout(1500);
    const pendiente = await page.evaluate(() => seccionesPendientes.has("analytics"));
    if (!pendiente) throw new Error("Analitica se repinta estando oculta");
    await page.evaluate(() => stopLivePrices()); await page.waitForTimeout(1300);
    await page.click('[data-tab-target="analytics"]'); await page.waitForTimeout(300);
    const r = await page.evaluate(() => ({ esperado: maskedCurrency(buildSnapshot().totals.currentValue), pintado: document.getElementById("analyticsSummaryGrid").textContent }));
    if (!r.pintado.includes(r.esperado)) throw new Error(`Analitica no muestra ${r.esperado}`);
  });
  await paso(g, "tabla de escritorio: se pinta al ensanchar y sigue los precios", vivo, async (page) => {
    await page.click('[data-tab-target="home"]'); await page.evaluate(() => startLivePrices());
    await page.waitForTimeout(1500);
    if (await page.evaluate(() => !seccionesPendientes.has("tabla"))) throw new Error("la tabla se repinta estando oculta");
    await page.setViewportSize({ width: 1280, height: 800 }); await page.waitForTimeout(400);
    const leer = () => page.evaluate(() => {
      const fila = document.querySelector('#tableBody tr[data-row-id="r-btc"]');
      return { filas: document.querySelectorAll("#tableBody tr[data-row-id]").length, precio: fila?.querySelector("[data-role='rowPrice']")?.textContent, esperado: formatCurrency(getRowById("r-btc").currentPrice, getPriceDigits(getRowById("r-btc").currentPrice)) };
    });
    const a = await leer();
    if (a.filas < 2 || a.precio !== a.esperado) throw new Error("al ensanchar: " + JSON.stringify(a));
    await page.waitForTimeout(1600);
    const b = await leer();
    if (b.precio === a.precio || b.precio !== b.esperado) throw new Error("con precios en vivo: " + JSON.stringify({ a, b }));
  });
  await vivo.ctx.close();
}

// ── Escritorio (desde 1100 px): toda la app en una pagina ──
// Huecos: en cada fila de tarjetas todas acaban a la misma altura y en las
// rejillas de bloques (activos del Plan, noticias) la ultima fila llega al
// borde.
const huecosEscritorio = (page) => page.evaluate(() => {
  const out = [];
  for (const fila of document.querySelectorAll(".esc-rejilla, .esc-analisis")) {
    const grupos = new Map();
    [...fila.children].filter((h) => h.getClientRects().length).forEach((h) => {
      const k = Math.round(h.getBoundingClientRect().top);
      grupos.set(k, [...(grupos.get(k) || []), h]);
    });
    grupos.forEach((grupo) => {
      const fondos = grupo.map((h) => {
        const ultimo = h.classList.contains("esc-pila") ? [...h.children].filter((x) => x.getClientRects().length).pop() || h : h;
        return Math.round(ultimo.getBoundingClientRect().bottom);
      });
      if (Math.max(...fondos) - Math.min(...fondos) > 2) out.push(`${fila.className}: ${fondos.join("/")}`);
    });
  }
  for (const caja of document.querySelectorAll(".escritorio .tp-activos, .escritorio .news-list")) {
    const visibles = [...caja.children].filter((h) => h.getClientRects().length);
    if (!visibles.length) continue;
    const hueco = caja.getBoundingClientRect().right - visibles[visibles.length - 1].getBoundingClientRect().right;
    if (hueco > 2) out.push(`${caja.className}: hueco de ${Math.round(hueco)}px al final`);
  }
  return out.join(" | ");
});

async function casosEscritorio(navegador, url) {
  const g = "escritorio";
  const app = await abrirApp(navegador, url, { ancho: 1440, alto: 900, movil: false });
  const { page } = app;
  await paso(g, "toda la app en una pagina, sin pestanas", app, async () => {
    const r = await page.evaluate(() => {
      const ve = (sel) => { const el = document.querySelector(sel); return Boolean(el && el.getClientRects().length && getComputedStyle(el).visibility !== "hidden"); };
      return {
        barra: ve("#tabBar"), ajustes: ve("#ajustesSeccion"),
        piezas: ["#mainValue", "#graficoSaldo", "#summaryGrid", "#analyticsSummaryGrid", "#tableBody tr[data-row-id]", "#analyticsDonut", "#insightsRankingsGrid", "[data-bloque='mercado']", "#analyticsCategory", "#analyticsCompare", "#analyticsActivityStats", ".tp-tabla tbody tr.tp-fila", "#newsList .news-card", ".esc-cabecera [data-quick='buy']"].filter((sel) => !ve(sel))
      };
    });
    if (r.barra || r.ajustes || r.piezas.length) throw new Error(JSON.stringify(r));
  });
  for (const [ancho, alto] of [[1100, 760], [1440, 900], [1920, 1080]]) {
    await paso(g, `${ancho}px: sin desbordes ni huecos`, app, async () => {
      await page.setViewportSize({ width: ancho, height: alto }); await page.waitForTimeout(400);
      const d = await desborde(page); if (d) throw new Error(d);
      const h = await huecosEscritorio(page); if (h) throw new Error(h);
    });
  }
  await paso(g, "Ajustes en panel lateral: el engranaje lo abre y Escape lo cierra", app, async () => {
    await page.click("#escAjustesBtn"); await page.waitForTimeout(350);
    const abierto = await page.evaluate(() => ({ visible: document.getElementById("ajustesSeccion").getClientRects().length > 0, foco: document.activeElement?.id, apariencia: document.getElementById("aparienciaPanel").getBoundingClientRect().height }));
    await page.keyboard.press("Escape"); await page.waitForTimeout(300);
    const cerrado = await page.evaluate(() => ({ visible: document.getElementById("ajustesSeccion").getClientRects().length > 0, foco: document.activeElement?.id }));
    if (!abierto.visible || abierto.foco !== "escAjustesCerrar" || abierto.apariencia < 100 || cerrado.visible || cerrado.foco !== "escAjustesBtn") throw new Error(JSON.stringify({ abierto, cerrado }));
  });
  await paso(g, "la ficha de un activo es un panel lateral y se cierra al pulsar fuera", app, async () => {
    await page.click('#tableBody tr[data-row-id="r-btc"] td.col-value'); await page.waitForTimeout(450);
    const r = await page.evaluate(() => { const f = document.getElementById("assetDetailScreen").getBoundingClientRect(); return { izquierda: Math.round(f.left), derecha: Math.round(f.right), ancho: innerWidth, velo: getComputedStyle(document.getElementById("escVeloFicha")).display }; });
    await page.mouse.click(100, 400); await page.waitForTimeout(400);
    const cerrada = await page.evaluate(() => document.getElementById("assetDetailScreen").hidden);
    if (r.izquierda < 400 || r.derecha !== r.ancho || r.velo !== "block" || !cerrada) throw new Error(JSON.stringify({ ...r, cerrada }));
  });
  await paso(g, "precios en vivo: se mueven la tabla y el saldo", app, async () => {
    const leer = () => page.evaluate(() => [document.querySelector('#tableBody tr[data-row-id="r-btc"] [data-role="rowPrice"]').textContent, document.getElementById("mainValue").textContent]);
    const a = await leer(); await page.waitForTimeout(2200); const b = await leer();
    if (a[0] === b[0] || a[1] === b[1]) throw new Error(JSON.stringify({ a, b }));
  });
  await paso(g, "plan en tabla: una fila por activo con objetivos y se edita en la propia fila", app, async () => {
    const leer = () => page.evaluate(() => ({
      filas: [...document.querySelectorAll(".tp-tabla tbody tr.tp-fila")].map((tr) => tr.dataset.rowId),
      columnas: [...document.querySelectorAll(".tp-tabla thead th.tp-col-tp")].map((th) => th.textContent.trim()),
      btcTp1: document.querySelector('.tp-fila[data-row-id="r-btc"] .tp-col-tp small')?.textContent || "",
      total: document.querySelector(".tp-totales .tp-col-prog strong")?.textContent || "",
      plegables: document.querySelectorAll('[data-esc-hueco="plan"] details.tp-fold').length
    }));
    const a = await leer();
    if (!a.filas.includes("r-btc") || a.columnas.join() !== "TP1,TP2,TP3" || a.plegables) throw new Error("tabla: " + JSON.stringify(a));
    await page.click('.tp-tabla [data-plan-edit="r-btc"]'); await page.waitForTimeout(250);
    const pct = page.locator('.tp-fila-editor [data-tp-field="p1"]');
    await pct.fill("10"); await pct.press("Tab"); await page.waitForTimeout(300);
    const b = await leer();
    await page.click('.tp-tabla [data-plan-edit="r-btc"]'); await page.waitForTimeout(250);
    const editorCerrado = await page.evaluate(() => !document.querySelector(".tp-fila-editor"));
    if (!/vende 10%/.test(b.btcTp1) || b.total === a.total || b.filas.filter((id) => id === "r-btc").length !== 1 || !editorCerrado) throw new Error("edicion: " + JSON.stringify({ a, b, editorCerrado }));
  });
  await paso(g, "noticias en bloques: dos filas y 'Ver todas'", app, async () => {
    const r = await page.evaluate(() => { const lista = document.getElementById("newsList"); const vis = [...lista.querySelectorAll(".news-card")].filter((n) => !n.hidden).length; return { vis, total: lista.querySelectorAll(".news-card").length, cols: Number(lista.style.getPropertyValue("--cols")), boton: !document.getElementById("escNoticiasMas").hidden }; });
    const esperadas = Math.min(r.total, r.cols * 2);
    if (r.cols < 2 || r.vis !== esperadas || r.boton !== (r.total > esperadas)) throw new Error(JSON.stringify(r));
  });
  await paso(g, "al estrechar vuelve el movil con su pestana, y al ensanchar el escritorio", app, async () => {
    await page.setViewportSize({ width: 375, height: 780 }); await page.waitForTimeout(500);
    const movil = await page.evaluate(() => ({ barra: getComputedStyle(document.getElementById("tabBar")).display !== "none", escritorio: !document.getElementById("escritorio").hidden, saldo: !!document.querySelector('.tab-section[data-tab="home"] #mainValueCard'), acciones: !!document.querySelector('#inicioBloques [data-bloque="acciones"]'), ajustesRapido: document.getElementById("quickAddBtn").textContent.trim(), noticiasOcultas: document.querySelectorAll("#newsList .news-card[hidden]").length }));
    const d = await desborde(page);
    await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(500);
    const vuelta = await page.evaluate(() => ({ escritorio: !document.getElementById("escritorio").hidden, saldo: !!document.querySelector(".esc-saldo #mainValueCard"), plan: !!document.querySelector('[data-esc-hueco="plan"] #planContent') }));
    if (!movil.barra || movil.escritorio || !movil.saldo || !movil.acciones || movil.ajustesRapido !== "Mas" || movil.noticiasOcultas || d || !vuelta.escritorio || !vuelta.saldo || !vuelta.plan) throw new Error(JSON.stringify({ movil, d, vuelta }));
  });
  await paso(g, "las tablas de posiciones y del plan caben enteras de 1100 a 1600 px, tambien con millones y nombres largos", app, async () => {
    // Una posicion enorme con nombre largo: lo que antes dejaba columnas fuera.
    await page.evaluate(() => {
      state.rows.push(createRow({ id: "r-largo", crypto: "bitcoin", coinId: "bitcoin", symbol: "WSTETHLARGO", resolvedName: "Wrapped Liquid Staked Ether 2.0 Super Largo", investment: "1234567", tokens: "25", currentPrice: 98765.43, priceStatus: "success", tp1: "150000", tp2: "200000", tp3: "250000" }));
      renderAll();
    });
    const fuera = [];
    for (const ancho of [1100, 1280, 1440, 1600]) {
      await page.setViewportSize({ width: ancho, height: 900 }); await page.waitForTimeout(450);
      const r = await page.evaluate(() => [".seccion-escritorio .table-wrap, [data-esc-hueco=\"posiciones\"] .table-wrap", ".tp-tabla-wrap"].map((sel) => { const w = document.querySelector(sel); return w ? w.scrollWidth - w.clientWidth : -1; }));
      if (r.some((x) => x !== 0)) fuera.push(`${ancho}px: ${r.join(" / ")} px de mas`);
    }
    await page.evaluate(() => { state.rows = state.rows.filter((row) => row.id !== "r-largo"); renderAll(); });
    await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(300);
    if (fuera.length) throw new Error(fuera.join(" | "));
  });
  await paso(g, "boton de ver todas las noticias con su texto centrado y aviso de carga abajo", app, async () => {
    const r = await page.evaluate(() => {
      const b = document.getElementById("escNoticiasMas"); const cs = getComputedStyle(b);
      const loader = getComputedStyle(document.getElementById("appLoader"));
      return { alinea: cs.alignItems, loaderArriba: loader.top, loaderAbajo: loader.bottom };
    });
    if (r.alinea !== "center" || r.loaderAbajo === "auto") throw new Error(JSON.stringify(r));
  });
  await app.ctx.close();
}

// ── Lector de billeteras ──
const SEED = "abandon ability able about above absent absorb abstract absurd abuse access accident";
const filasBilletera = (page) => page.evaluate(() => state.rows.filter((r) => r.walletId).map((r) => ({
  id: r.id, key: r.walletKey, symbol: r.symbol, tokens: r.tokens, investment: r.investment,
  price: r.currentPrice, source: r.priceSource, dex: r.dexAddress, walletId: r.walletId
})));

async function casosBilletera(navegador, url, ancho) {
  const g = `billetera ${ancho}px`;
  const app = await abrirApp(navegador, url, { ancho });
  const { page } = app;
  const campo = '#walletSheet [data-wallet-field="address"]';
  const aviso = () => page.evaluate(() => {
    const n = document.querySelector('#walletSheet [data-wallet-role="detect"]');
    return { cls: n?.className || "", txt: n?.textContent || "" };
  });
  const paso2 = (nombre, fn) => paso(g, nombre, app, fn);
  const abrirPanel = async () => {
    await page.click('[data-tab-target="more"]'); await page.waitForTimeout(400);
    await page.evaluate(() => { document.querySelector(".wallets-panel").open = true; });
    await page.waitForTimeout(200);
  };

  await paso2("abrir desde el menu del engranaje", async () => {
    await page.click('[data-tab-target="home"]'); await page.waitForTimeout(300);
    await page.click("#quickAddBtn"); await page.waitForTimeout(300);
    await page.click('[data-fab-action="wallet"]'); await page.waitForTimeout(400);
    const alto = await page.evaluate(() => document.querySelector("#walletSheet .editor-panel")?.getBoundingClientRect().height || 0);
    if (!(alto > 0)) throw new Error("la hoja no se ve");
    const d = await desborde(page); if (d) throw new Error(d);
  });
  await paso2("frase semilla: se borra del campo y avisa", async () => {
    await page.fill(campo, SEED);
    const a = await aviso();
    if (await page.inputValue(campo)) throw new Error("la frase sigue escrita en el campo");
    if (!/is-danger/.test(a.cls) || !/semilla/.test(a.txt)) throw new Error(`aviso: "${a.txt}"`);
    if (!(await page.isDisabled("[data-wallet-read]"))) throw new Error("deja leer con una frase semilla");
  });
  await paso2("clave privada: se borra del campo y avisa", async () => {
    await page.fill(campo, "0x" + "4f".repeat(32));
    const a = await aviso();
    if (await page.inputValue(campo)) throw new Error("la clave sigue escrita en el campo");
    if (!/is-danger/.test(a.cls) || !/clave privada/.test(a.txt)) throw new Error(`aviso: "${a.txt}"`);
  });
  await paso2("xpub: aviso de fase 2, sin leer", async () => {
    await page.fill(campo, "xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8");
    if (!/is-warn/.test((await aviso()).cls)) throw new Error("sin aviso");
    if (!(await page.isDisabled("[data-wallet-read]"))) throw new Error("deja leer una xpub");
  });
  await paso2("direccion EVM: se reconoce y se lee", async () => {
    await page.fill(campo, EVM_ADDR.replace(/[a-f]/g, (c) => c.toUpperCase()).replace("0X", "0x"));
    if (!/is-ok/.test((await aviso()).cls)) throw new Error("no la reconoce");
    await page.fill('#walletSheet [data-wallet-field="name"]', "Ledger <img src=x onerror=window.__xss=1>");
    await page.click("[data-wallet-read]"); await page.waitForTimeout(1500);
    if (!(await page.$('#walletSheet [data-wallet-step="preview"]'))) throw new Error("no llega a la vista previa");
  });
  await paso2("vista previa: agrupa redes y oculta la basura", async () => {
    const leer = () => page.evaluate(() => {
      const items = [...document.querySelectorAll("#walletSheet .wallet-asset")];
      const vis = items.filter((li) => li.getBoundingClientRect().height > 0);
      return {
        total: items.length,
        visibles: vis.map((li) => li.querySelector(".wallet-asset-id").textContent.replace(/\s+/g, " ").trim()),
        marcados: vis.filter((li) => li.querySelector("input").checked).length,
        html: document.querySelectorAll("#walletSheet .wallet-asset b").length
      };
    });
    const r = await leer();
    // ETH (Ethereum + Base en una), USDC y el "SOL" sin listar; el USDC falso
    // sin precio y el polvo de LINK quedan ocultos. Lo sin listar sale SIN
    // marcar (suele ser un token regalado para estafar) y con aviso.
    if (r.total !== 5 || r.visibles.length !== 3 || r.marcados !== 2) throw new Error(JSON.stringify(r));
    if (!(await page.$('#walletSheet [data-wallet-role="unlistedNote"]'))) throw new Error("falta el aviso de tokens sin listar");
    if (!r.visibles.some((v) => /Ethereum · Base/.test(v))) throw new Error("ETH no se agrupa: " + r.visibles.join(" / "));
    if (r.html) throw new Error("HTML del nombre de un token pintado");
    // Lectura sin cuenta: avisa de que un token pequeno puede no salir.
    if (!(await page.$('#walletSheet [data-wallet-role="publicNote"]'))) throw new Error("falta el aviso del modo sin cuenta");
    await page.click("[data-wallet-toggle-hidden]"); await page.waitForTimeout(200);
    const r2 = await leer();
    if (r2.visibles.length !== 5 || r2.marcados !== 2) throw new Error("ocultos: " + JSON.stringify(r2));
    const d = await desborde(page); if (d) throw new Error(d);
    await page.click("[data-wallet-toggle-hidden]");
  });
  let ethId = "";
  await paso2("importar al precio de hoy", async () => {
    // El token sin listar se marca a mano (el usuario lo reconoce).
    await page.check(`#walletSheet [data-wallet-pick="base:${SOL_FALSO}"]`); await page.waitForTimeout(200);
    await page.click('[data-wallet-cost="today"]');
    await page.click("[data-wallet-import]"); await page.waitForTimeout(900);
    const filas = await filasBilletera(page);
    if (filas.length !== 3) throw new Error(`posiciones importadas: ${filas.length}`);
    const eth = filas.find((f) => f.key === "cg:ethereum");
    ethId = eth?.id || "";
    if (Number(eth?.tokens) !== 2 || Math.abs(Number(eth?.investment) - 5000) > 1) throw new Error(`ETH: ${eth?.tokens} tokens, coste ${eth?.investment}`);
    const chips = await page.evaluate(() => [...document.querySelectorAll("#portfolioMobileList .wallet-chip")].map((c) => c.textContent.trim()));
    if (chips.length !== 3 || !chips.every((c) => c.startsWith("Ledger"))) throw new Error("etiquetas: " + chips.join(" / "));
  });
  await paso2("token sin listar: precio por contrato, nunca por simbolo", async () => {
    await page.waitForTimeout(2500); // entran ticks de SOLUSDT (150) por el WebSocket
    const falso = (await filasBilletera(page)).find((f) => f.dex === SOL_FALSO);
    if (!falso) throw new Error("no se importo");
    if (Math.abs(Number(falso.price) - 0.52) > 1e-9 || falso.source !== "geckoterminal") throw new Error(`precio ${falso.price} (${falso.source})`);
  });
  await paso2("posicion de billetera: sin comprar ni vender y cantidad bloqueada", async () => {
    await page.click('[data-tab-target="home"]'); await page.waitForTimeout(300);
    const fila = `#portfolioMobileList [data-asset-open="${ethId}"]`;
    await page.click(fila); await page.waitForTimeout(500);
    const acciones = await page.evaluate(() => [...document.querySelectorAll("#assetDetailScreen [data-detail-action]")].map((b) => b.dataset.detailAction));
    if (acciones.includes("buy") || acciones.includes("sell") || !acciones.includes("walletSync")) throw new Error("acciones: " + acciones.join(","));
    await page.click("[data-detail-close]"); await page.waitForTimeout(400);
    await page.click('[data-quick="buy"]'); await page.waitForTimeout(400);
    const opciones = await page.evaluate(() => [...document.querySelectorAll("#tradeSheet [data-trade-field='rowId'] option")].map((o) => o.value));
    const deBilletera = (await filasBilletera(page)).map((f) => f.id);
    if (opciones.some((v) => deBilletera.includes(v))) throw new Error("la compra ofrece posiciones de billetera");
    await cerrarHoja(page); await page.waitForTimeout(300);
    await page.click(fila); await page.waitForTimeout(500);
    await page.click('#assetDetailScreen [data-detail-action="edit"]'); await page.waitForTimeout(500);
    const bloqueo = await page.evaluate(() => ({
      tokens: document.querySelector('#positionEditorPortal [data-editor-field="tokens"]').readOnly,
      crypto: document.querySelector('#positionEditorPortal [data-editor-field="crypto"]').readOnly
    }));
    if (!bloqueo.tokens || !bloqueo.crypto) throw new Error("se puede editar la cantidad o el activo");
    await page.fill('#positionEditorPortal [data-editor-field="investment"]', "4000"); await page.waitForTimeout(200);
    const eth = (await filasBilletera(page)).find((f) => f.id === ethId);
    if (eth.tokens !== "2" || eth.investment !== "4000") throw new Error(`tras editar el coste: ${eth.tokens} / ${eth.investment}`);
    await page.click("#positionEditorPortal [data-editor-close]"); await page.waitForTimeout(400);
    // Se edito desde el detalle: al cerrar el editor se vuelve a el.
    await page.click("[data-detail-close]"); await page.waitForTimeout(400);
  });
  await paso2("actualizar: si bajan los tokens, el coste baja en proporcion", async () => {
    app.billetera.version = 2; // vendio 0,75 ETH y recibio 1000 ADA
    await abrirPanel();
    const meta = await page.evaluate(() => document.querySelector(".wallet-item")?.textContent.replace(/\s+/g, " ") || "");
    if (!/3 activos/.test(meta)) throw new Error("panel: " + meta);
    await page.click("[data-wallet-sync]"); await page.waitForTimeout(1800);
    const eth = (await filasBilletera(page)).find((f) => f.id === ethId);
    // 1,25 de 2 tokens: el coste (4000) baja a 2500, el coste medio no cambia.
    if (Number(eth.tokens) !== 1.25 || Math.abs(Number(eth.investment) - 2500) > 0.01) throw new Error(`ETH: ${eth.tokens} / ${eth.investment}`);
    const nuevo = await page.evaluate(() => document.querySelector(".wallet-item-new")?.textContent || "");
    if (!/1 activos nuevos/.test(nuevo)) throw new Error(`aviso de nuevos: "${nuevo}"`);
    const d = await desborde(page); if (d) throw new Error(d);
  });
  await paso2("revisar: entra lo nuevo y no se duplica lo importado", async () => {
    await page.click("[data-wallet-review]"); await page.waitForTimeout(1500);
    const r = await page.evaluate(() => ({
      ya: document.querySelectorAll("#walletSheet .wallet-asset.is-linked").length,
      marcados: [...document.querySelectorAll("#walletSheet [data-wallet-pick]:checked")].map((i) => i.dataset.walletPick)
    }));
    if (r.ya !== 3 || r.marcados.join() !== "cg:cardano") throw new Error(JSON.stringify(r));
    await page.click("[data-wallet-import]"); await page.waitForTimeout(800);
    const filas = await filasBilletera(page);
    const ada = filas.find((f) => f.key === "cg:cardano");
    if (filas.length !== 4 || !ada || ada.investment !== "") throw new Error(`filas ${filas.length}, ADA coste "${ada?.investment}"`);
  });
  await paso2("red sin clave configurada: aviso claro", async () => {
    await page.click("#addWalletBtn"); await page.waitForTimeout(400);
    await page.fill(campo, "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU");
    await page.click("[data-wallet-read]"); await page.waitForTimeout(1200);
    const txt = await page.evaluate(() => document.querySelector("#walletSheet .editor-body")?.textContent || "");
    if (!/clave de Alchemy/.test(txt)) throw new Error("mensaje: " + txt.trim().slice(0, 120));
    await page.click('#walletSheet .icon-circle-btn[data-wallet-close]'); await page.waitForTimeout(300);
  });
  await paso2("Bitcoin: entra aparte del BTC manual", async () => {
    await page.click("#addWalletBtn"); await page.waitForTimeout(400);
    await page.fill(campo, "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq");
    await page.click("[data-wallet-read]"); await page.waitForTimeout(1500);
    await page.click("[data-wallet-import]"); await page.waitForTimeout(800);
    const btc = await page.evaluate(() => state.rows.filter((r) => r.symbol === "BTC").map((r) => `${r.walletId ? "billetera" : "manual"}:${r.tokens}`));
    if (btc.sort().join() !== "billetera:0.25,manual:0.05") throw new Error(btc.join(" / "));
  });
  const CLAVE = "e2e0123456789abcdef0123456789abcdef0";
  await paso2("clave de CoinStats: solo en este dispositivo, viaja en cada lectura y relee", async () => {
    await abrirPanel();
    const estado = () => page.evaluate(() => ({
      guardada: localStorage.getItem("crypto-dashboard-coinstats-key-v1"),
      on: document.getElementById("coinstatsKeyStatus").classList.contains("is-on"),
      quitar: !document.getElementById("coinstatsKeyClear").hidden,
      campo: document.getElementById("coinstatsKeyInput").value
    }));
    if ((await estado()).on) throw new Error("sale activa sin clave");
    await page.fill("#coinstatsKeyInput", "no es una clave"); await page.click("#coinstatsKeySave"); await page.waitForTimeout(200);
    if ((await estado()).guardada) throw new Error("guardo una clave invalida");
    const antes = app.billetera.claves.length;
    await page.fill("#coinstatsKeyInput", CLAVE); await page.click("#coinstatsKeySave"); await page.waitForTimeout(1800);
    const e = await estado();
    if (e.guardada !== CLAVE || !e.on || !e.quitar || e.campo) throw new Error(JSON.stringify(e));
    // Fuera de las preferencias y de los datos (que se exportan y comparten).
    const fuga = await page.evaluate((k) => ["crypto-dashboard-prefs-v2", "crypto-dashboard-rows-v3"].some((n) => (localStorage.getItem(n) || "").includes(k)), CLAVE);
    if (fuga) throw new Error("la clave se colo en las preferencias o en los datos");
    // Al guardarla se releen las billeteras, y cada lectura la lleva.
    const nuevas = app.billetera.claves.slice(antes);
    if (!nuevas.length || !nuevas.every((k) => k === CLAVE)) throw new Error(`lecturas con clave: ${JSON.stringify(nuevas)}`);
  });
  await paso2("al recargar sigue todo y no se relee de golpe", async () => {
    const antes = app.billetera.llamadas.length;
    await page.reload(); await page.waitForTimeout(3500);
    const r = await page.evaluate(() => ({ billeteras: state.wallets.length, chips: document.querySelectorAll("#portfolioMobileList .wallet-chip").length }));
    if (r.billeteras !== 2 || r.chips !== 5) throw new Error(JSON.stringify(r));
    if (app.billetera.llamadas.length !== antes) throw new Error("se releyo sin haber pasado el tiempo");
  });
  await paso2("quitar una billetera borra solo sus posiciones", async () => {
    await abrirPanel();
    await page.click("[data-wallet-delete]"); await page.waitForTimeout(600);
    const r = await page.evaluate(() => ({ billeteras: state.wallets.length, deBilletera: state.rows.filter((x) => x.walletId).length, manuales: state.rows.filter((x) => !x.walletId).length }));
    if (r.billeteras !== 1 || r.deBilletera !== 1 || r.manuales !== 6) throw new Error(JSON.stringify(r));
  });
  await paso2("quitar la clave de CoinStats", async () => {
    await page.click("#coinstatsKeyClear"); await page.waitForTimeout(300);
    const r = await page.evaluate(() => ({ guardada: localStorage.getItem("crypto-dashboard-coinstats-key-v1"), on: document.getElementById("coinstatsKeyStatus").classList.contains("is-on") }));
    if (r.guardada || r.on) throw new Error(JSON.stringify(r));
  });
  await paso2("sin HTML inyectado en nombres de billetera ni de tokens", async () => {
    const r = await page.evaluate(() => ({ xss: window.__xss === 1, img: document.querySelectorAll("img[src='x']").length }));
    if (r.xss || r.img) throw new Error(JSON.stringify(r));
  });
  await app.ctx.close();
}

// ── Saldo en el tiempo y copia de seguridad ──
async function casosCopiaHistorial(navegador, url) {
  const g = "historial y copia";
  const app = await abrirApp(navegador, url);
  await paso(g, "historial: una sola peticion con todas las monedas", app, async () => {
    const q = new URLSearchParams(app.historial.pedidas[0] || "");
    if (q.get("ids") !== "bitcoin,cardano,chainlink,ethereum,pepe,solana" || q.get("vs") !== "usd" || q.get("dias") !== "30") {
      throw new Error(`peticion: ${app.historial.pedidas[0] || "ninguna"}`);
    }
  });
  await paso(g, "historial: grafico y cambio del mes sin contar compras ni ventas", app, async (page) => {
    const r = await page.evaluate(() => {
      const s = serieSaldoDelRango("1m", buildSnapshot());
      return {
        puntos: s?.puntos.length,
        flujos: s?.flujos.length,
        pct: s ? CryptoFinance.rentabilidadPeriodo(s.puntos, s.flujos).pct : null,
        chip: document.getElementById("saldoCambioValor").textContent,
        grafico: Boolean(document.querySelector("#graficoSaldo path"))
      };
    });
    if (!(r.puntos > 150) || !r.grafico) throw new Error(`serie de ${r.puntos} puntos, grafico ${r.grafico}`);
    // Precios +25 % en el mes. La compra de BTC (hace 5 dias) y la venta de
    // ETH (hace 3) son dinero que entra y sale, no ganancia ni perdida.
    if (r.flujos !== 2 || !(r.pct > 20 && r.pct < 30)) throw new Error(`flujos ${r.flujos}, rentabilidad ${r.pct}`);
    if (!/%/.test(r.chip)) throw new Error(`cambio: "${r.chip}"`);
  });
  await paso(g, "historial: linea de lo invertido marcada, con su rotulo y su leyenda", app, async (page) => {
    const r = await page.evaluate(() => ({
      segunda: !!document.querySelector("#graficoSaldo path.grafico-segunda"),
      punto: !!document.querySelector("#graficoSaldo circle.grafico-segunda-punto"),
      rotulo: document.querySelector("#graficoSaldo text.grafico-segunda-txt")?.textContent || "",
      leyenda: !document.getElementById("leyendaSaldo").hidden && document.getElementById("leyendaSaldo").textContent
    }));
    if (!r.segunda || !r.punto || !/Invertido .*\d/.test(r.rotulo) || !/Saldo/.test(r.leyenda || "") || !/Invertido/.test(r.leyenda || "")) throw new Error(JSON.stringify(r));
  });
  await paso(g, "historial: la rejilla se guarda entre precios en vivo y coincide con el calculo completo", app, async (page) => {
    const r = await page.evaluate(() => {
      const fila = state.rows.find((x) => x.coinId && x.currentPrice > 0);
      const antes = serieSaldoDelRango("1m", buildSnapshot());
      fila.currentPrice *= 1.01;
      const snap = buildSnapshot();
      const despues = serieSaldoDelRango("1m", snap);
      const e = leerCacheSaldo()[`${state.prefs.currency}|${diasDeRango("1m")}`];
      const ref = CryptoFinance.serieSaldo({ ...e.data, posiciones: posicionesParaHistorial(snap, e.data.precios), ahora: despues.puntos.at(-1).at, valorAhora: snap.totals.currentValue });
      const primero = ref.puntos.findIndex((p) => p.value > 0);
      const dif = Math.max(...ref.puntos.slice(primero).map((p, i) => Math.abs(p.value - despues.puntos[i].value)));
      fila.currentPrice /= 1.01;
      return { reutiliza: antes.puntos[1] === despues.puntos[1], ultimo: Math.abs(despues.puntos.at(-1).value - snap.totals.currentValue), dif };
    });
    if (!r.reutiliza || r.ultimo > 1e-6 || r.dif > 1e-6) throw new Error(JSON.stringify(r));
  });
  await paso(g, "historial: cada rango pide sus dias y no se repite", app, async (page) => {
    await page.click('#rangoSaldo [data-rango="1a"]');
    await page.waitForTimeout(500);
    const ultima = new URLSearchParams(app.historial.pedidas.at(-1)).get("dias");
    if (ultima !== "364") throw new Error(`1A pidio ${ultima} dias`);
    const n = app.historial.pedidas.length;
    await page.click('#rangoSaldo [data-rango="1m"]');
    await page.waitForTimeout(500);
    if (app.historial.pedidas.length !== n) throw new Error("volvio a pedir el mes");
  });
  await paso(g, "grafico tactil: al tocar sale el valor y la fecha, y se va sola", app, async (page) => {
    const tocar = (tipo, fx) => page.evaluate(([tipo, fx]) => {
      const box = document.getElementById("graficoSaldo");
      const r = box.getBoundingClientRect();
      box.dispatchEvent(new PointerEvent(tipo, { pointerType: "touch", bubbles: true, isPrimary: true, clientX: r.left + r.width * fx, clientY: r.top + r.height / 2 }));
    }, [tipo, fx]);
    const etiqueta = () => page.evaluate(() => document.querySelector("#graficoSaldo .grafico-etiqueta")?.textContent.replace(/\s+/g, " ").trim() || null);
    await tocar("pointerdown", 0.7);
    await tocar("pointermove", 0.4);
    const texto = await etiqueta();
    if (!texto || !/US\$/.test(texto) || !/\d{1,2} \w+/.test(texto)) throw new Error(`etiqueta: ${texto}`);
    if (!(await page.evaluate(() => document.querySelector("#graficoSaldo .grafico-cursor-linea")))) throw new Error("sin linea");
    await tocar("pointerup", 0.4);
    await page.waitForTimeout(2800);
    if (await etiqueta()) throw new Error("no se quita al soltar");
  });
  await paso(g, "ficha: precios reales del rango, su cambio y linea verde o roja", app, async (page) => {
    await page.click('#portfolioMobileList [data-card-row="r-btc"]');
    await page.waitForTimeout(600);
    await page.click('[data-detail-range="1mo"]');
    await page.waitForTimeout(600);
    const r = await page.evaluate(() => ({
      chip: document.querySelector(".ficha-precio .chip-cambio").textContent.trim(),
      texto: document.querySelector(".ficha-precio .saldo-cambio-texto").textContent.trim(),
      sube: !!document.querySelector("#assetDetailScreen svg.grafico-sube")
    }));
    const pedida = app.historial.pedidas.some((s) => new URLSearchParams(s).get("ids") === "bitcoin" && new URLSearchParams(s).get("dias") === "30");
    // Los precios simulados suben un 25 % en el periodo.
    if (!pedida || !/\+2\d[.,]\d+%/.test(r.chip) || !/1 mes/.test(r.texto) || !r.sube) throw new Error(JSON.stringify({ pedida, ...r }));
    await page.click("#assetDetailScreen [data-detail-close]");
    await page.waitForTimeout(400);
  });
  await paso(g, "inicio: comparar con BTC y grafico a pantalla completa", app, async (page) => {
    await page.click("#leyendaSaldo [data-comparar-btc]"); await page.waitForTimeout(300);
    const btc = await page.evaluate(() => !!document.querySelector("#graficoSaldo path.grafico-tercera"));
    await page.click("#leyendaSaldo [data-grafico-completo]"); await page.waitForTimeout(400);
    const completo = await page.evaluate(() => { const svg = document.querySelector(".grafico-completo .grafico-completo-caja svg"); return svg ? { alto: Number(svg.getAttribute("height")), btc: !!svg.querySelector(".grafico-tercera") } : null; });
    await page.keyboard.press("Escape"); await page.waitForTimeout(200);
    const cerrado = await page.evaluate(() => !document.querySelector(".grafico-completo"));
    await page.click("#leyendaSaldo [data-comparar-btc]"); await page.waitForTimeout(200);
    if (!btc || !completo || completo.alto < 300 || !completo.btc || !cerrado) throw new Error(JSON.stringify({ btc, completo, cerrado }));
  });
  await paso(g, "ficha: objetivos, rango del dia y velas (tambien a pantalla completa)", app, async (page) => {
    await page.click('#portfolioMobileList [data-card-row="r-btc"]'); await page.waitForTimeout(600);
    try {
      const r = await page.evaluate(() => ({
        objetivo: /TP\d/.test(document.querySelector("#assetDetailScreen [data-detail-role='leyenda']").textContent),
        rango: !!document.querySelector("#assetDetailScreen .rango-dia-barra")
      }));
      await page.click("#assetDetailScreen [data-grafico-velas]");
      await page.waitForFunction(() => document.querySelectorAll("#assetDetailScreen .grafico-velas .vela").length >= 20, null, { timeout: 12000 }).catch(() => {});
      const velas = await page.evaluate(() => document.querySelectorAll("#assetDetailScreen .grafico-velas .vela").length);
      await page.click("#assetDetailScreen [data-grafico-completo]"); await page.waitForTimeout(400);
      const completo = await page.evaluate(() => document.querySelectorAll(".grafico-completo .grafico-velas .vela").length);
      await page.click(".grafico-completo [data-cerrar-completo]"); await page.waitForTimeout(200);
      await page.click("#assetDetailScreen [data-grafico-velas]"); await page.waitForTimeout(200);
      if (!r.objetivo || !r.rango || velas < 20 || completo < 20) throw new Error(JSON.stringify({ ...r, velas, completo }));
    } finally {
      await page.evaluate(() => closeAssetDetail());
      await page.waitForTimeout(400);
    }
  });
  await paso(g, "analitica: calendario de los ultimos 3 meses y reparto en el tiempo", app, async (page) => {
    await page.click('[data-tab-target="analytics"]');
    await page.waitForFunction(() => document.querySelectorAll("#calendarioRendimiento button.cal-dia").length > 30, null, { timeout: 12000 }).catch(() => {});
    const r = await page.evaluate(() => ({
      dias: document.querySelectorAll("#calendarioRendimiento button.cal-dia").length,
      capas: document.querySelectorAll("#repartoTiempo svg.areas-apiladas path").length,
      leyenda: [...document.querySelectorAll("#repartoTiempo .reparto-leyenda strong")].reduce((t, x) => t + parseFloat(x.textContent), 0)
    }));
    await page.locator("#calendarioRendimiento button.cal-dia").last().click(); await page.waitForTimeout(200);
    const detalle = await page.evaluate(() => document.querySelector("#calendarioRendimiento .cal-detalle").textContent);
    await page.click('[data-tab-target="home"]'); await page.waitForTimeout(300);
    if (r.dias < 30 || r.capas < 2 || Math.abs(r.leyenda - 100) > 1 || !/%/.test(detalle)) throw new Error(JSON.stringify({ ...r, detalle }));
  });
  await paso(g, "ficha: tus compras sobre el grafico, con su leyenda", app, async (page) => {
    await page.click('#portfolioMobileList [data-card-row="r-btc"]');
    await page.waitForTimeout(600);
    try {
      await page.click('[data-detail-range="1mo"]');
      await page.waitForTimeout(600);
      const r = await page.evaluate(() => ({
        compras: document.querySelectorAll("#assetDetailScreen circle.grafico-op.compra").length,
        leyenda: document.querySelector('#assetDetailScreen [data-detail-role="leyenda"]')?.hidden === false ? document.querySelector('#assetDetailScreen [data-detail-role="leyenda"]').textContent : ""
      }));
      // La compra de BTC de hace 5 dias cae dentro del mes.
      if (r.compras !== 1 || !/Tus compras/.test(r.leyenda)) throw new Error(JSON.stringify(r));
    } finally {
      await page.evaluate(() => closeAssetDetail());
      await page.waitForTimeout(400);
    }
  });
  await paso(g, "ficha ampliada: maximos, suministro, descripcion y enlaces seguros", app, async (page) => {
    await page.click('#portfolioMobileList [data-card-row="r-btc"]');
    try {
    await page.waitForFunction(() => /Bitcoin is the first/.test(document.querySelector('[data-detail-body="sobre"]')?.textContent || ""), null, { timeout: 15000 });
    const r = await page.evaluate(() => {
      const ficha = document.getElementById("assetDetailScreen");
      const fila = (texto) => [...ficha.querySelectorAll(".ficha-lista > div")].find((d) => d.querySelector("dt")?.textContent === texto)?.querySelector("dd")?.textContent.trim() || null;
      const sobre = ficha.querySelector('[data-detail-body="sobre"]');
      return {
        ath: fila("Maximo historico"),
        atl: fila("Minimo historico"),
        maximo: fila("Maximo"),
        emitido: ficha.querySelector(".ficha-emitido small")?.textContent || "",
        categorias: [...sobre.querySelectorAll(".ficha-categorias li")].map((li) => li.textContent),
        plegada: !!sobre.querySelector(".ficha-descripcion.plegada"),
        etiquetas: sobre.querySelectorAll(".ficha-descripcion a, .ficha-descripcion script").length,
        enlaces: [...sobre.querySelectorAll("a.ficha-enlace")].map((a) => a.href),
        xss: window.__xssFicha || 0
      };
    });
    if (!/120\.000/.test(r.ath || "") || !/-4\d[.,]\d+%/.test(r.ath || "") || !/2025/.test(r.ath || "")) throw new Error("maximo: " + r.ath);
    if (!/67[.,]81/.test(r.atl || "") || !/21\sM/.test(r.maximo || "") || !/^94[.,]3 ?%/.test(r.emitido)) throw new Error(JSON.stringify(r));
    if (r.categorias.length !== 3 || !r.plegada) throw new Error(JSON.stringify(r));
    if (r.etiquetas || r.xss) throw new Error("HTML de la descripcion pintado");
    if (r.enlaces.some((u) => !u.startsWith("https://")) || r.enlaces[0] !== "https://bitcoin.org/" || r.enlaces.length !== 6) throw new Error("enlaces: " + r.enlaces.join(" "));
    await page.click('[data-detail-action="descripcion"]');
    if (await page.evaluate(() => !!document.querySelector(".ficha-descripcion.plegada"))) throw new Error("Leer mas no despliega");
    } finally {
      // Pase lo que pase, la ficha se cierra: si no, tapa los pasos siguientes.
      await page.evaluate(() => closeAssetDetail());
      await page.waitForTimeout(400);
    }
  });
  await paso(g, "menu de acciones: Guardar copia y Restaurar copia (sin CSV)", app, async (page) => {
    await page.click("#quickAddBtn");
    await page.waitForSelector("#fabSheet:not([hidden])");
    const acciones = await page.$$eval("#fabSheet [data-fab-action]", (els) => els.map((el) => el.dataset.fabAction));
    if (!acciones.includes("copia") || !acciones.includes("restaurar") || acciones.some((a) => a === "export" || a === "import")) {
      throw new Error(`opciones: ${acciones.join(", ")}`);
    }
    const [descarga] = await Promise.all([page.waitForEvent("download"), page.click('#fabSheet [data-fab-action="copia"]')]);
    if (!/^crypto-portfolio-pro-copia-.*\.json$/.test(descarga.suggestedFilename())) throw new Error(descarga.suggestedFilename());
    await page.waitForTimeout(300);
    await page.click("#quickAddBtn");
    await page.waitForSelector("#fabSheet:not([hidden])");
    const [selector] = await Promise.all([page.waitForEvent("filechooser"), page.click('#fabSheet [data-fab-action="restaurar"]')]);
    if (selector.isMultiple()) throw new Error("el selector de archivo admite varios");
    if (await page.evaluate(() => document.querySelector("#exportBtn, #importBtn, #importFileInput") !== null)) throw new Error("quedan botones de CSV");
  });
  let archivo = null;
  await paso(g, "copia: guarda todo y sin la clave de CoinStats", app, async (page) => {
    await page.evaluate(() => localStorage.setItem("crypto-dashboard-coinstats-key-v1", "CLAVE-SECRETA-E2E"));
    await page.click('#tabBar [data-tab-target="more"]');
    await page.evaluate(() => { document.getElementById("copiaGuardarBtn").closest("details").open = true; });
    const [descarga] = await Promise.all([page.waitForEvent("download"), page.click("#copiaGuardarBtn")]);
    archivo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "copia-")), descarga.suggestedFilename());
    await descarga.saveAs(archivo);
    const texto = fs.readFileSync(archivo, "utf8");
    const copia = JSON.parse(texto);
    if (copia.formato !== "crypto-portfolio-pro-copia") throw new Error("formato");
    const c = copia.datos.cartera;
    if (c.rows.length !== 6 || c.trades.length !== 3 || c.alerts.length !== 4) throw new Error(`contenido: ${c.rows.length} filas, ${c.trades.length} operaciones, ${c.alerts.length} alertas`);
    if (texto.includes("CLAVE-SECRETA")) throw new Error("la clave de CoinStats va en la copia");
    if (!/hoy/.test(await page.textContent("#copiaEstado"))) throw new Error("no marca la copia como hecha");
  });
  await app.ctx.close();

  const otro = await abrirApp(navegador, url, { sembrar: false });
  await paso(g, "copia: un archivo que no es copia no cambia nada", otro, async (page) => {
    const antes = await page.evaluate(() => state.rows.length);
    const malo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "malo-")), "no.json");
    fs.writeFileSync(malo, JSON.stringify({ hola: 1 }));
    await page.setInputFiles("#copiaArchivo", malo);
    await page.waitForTimeout(500);
    const aviso = await page.evaluate(() => document.getElementById("toastStack").textContent);
    if (!/no es una copia/i.test(aviso)) throw new Error(`aviso: "${aviso.trim()}"`);
    if (await page.evaluate(() => state.rows.length) !== antes) throw new Error("cambio la cartera");
  });
  await paso(g, "copia: restaurar en otro dispositivo", otro, async (page) => {
    if (!archivo) throw new Error("no hay copia que restaurar");
    await Promise.all([page.waitForEvent("load"), page.setInputFiles("#copiaArchivo", archivo)]);
    await page.waitForFunction(() => typeof state !== "undefined" && state.rows.length > 0);
    const r = await page.evaluate(() => ({ filas: state.rows.length, ops: state.trades.length, alertas: state.alerts.length, copia: state.prefs.copiaUltima > 0 }));
    if (r.filas !== 6 || r.ops !== 3 || r.alertas !== 4 || !r.copia) throw new Error(JSON.stringify(r));
  });
  await otro.ctx.close();

  const caido = await abrirApp(navegador, url, { historialCaido: true });
  await paso(g, "historial caido: el grafico sigue con lo guardado y no insiste", caido, async (page) => {
    const n = caido.historial.pedidas.length;
    const r = await page.evaluate(() => ({ serie: serieSaldoDelRango("1m", buildSnapshot()), grafico: document.getElementById("graficoSaldo").innerHTML.length > 0 }));
    await page.evaluate(() => renderDashboardOnly());
    await page.waitForTimeout(200);
    if (!n || r.serie !== null || !r.grafico) throw new Error(`peticiones ${n}, serie ${r.serie}, grafico ${r.grafico}`);
    if (caido.historial.pedidas.length !== n) throw new Error("reintenta en cada repintado");
  });
  await paso(g, "historial caido: la linea de lo invertido sigue saliendo", caido, async (page) => {
    // Con el historial guardado en el dispositivo (alguien que ya usa la app).
    await page.evaluate(() => {
      state.history = Array.from({ length: 40 }, (_, j) => ({ at: new Date(Date.now() - (40 - j) * 6 * 3600000).toISOString(), total: 9000 + j * 40, currency: state.prefs.currency }));
      renderDashboardOnly();
    });
    await page.waitForTimeout(300);
    const r = await page.evaluate(() => ({
      segunda: !!document.querySelector("#graficoSaldo path.grafico-segunda"),
      rotulo: document.querySelector("#graficoSaldo text.grafico-segunda-txt")?.textContent || "",
      leyenda: document.getElementById("leyendaSaldo").textContent
    }));
    if (!r.segunda || !/Invertido/.test(r.rotulo) || !/Invertido/.test(r.leyenda)) throw new Error(JSON.stringify(r));
  });
  await paso(g, "aviso de copia: tras una semana sin copia, y Mas tarde lo pospone", caido, async (page) => {
    await page.evaluate(() => {
      localStorage.setItem("crypto-dashboard-history-v2", JSON.stringify({ points: [{ at: new Date(Date.now() - 10 * 86400000).toISOString(), total: 5000, currency: "usd" }] }));
    });
    await page.reload();
    await page.waitForTimeout(2500);
    const visible = await page.evaluate(() => { const a = document.getElementById("avisoCopia"); return !a.hidden && a.getBoundingClientRect().height > 0; });
    if (!visible) throw new Error("no aparece el aviso");
    const lado = await desborde(page);
    if (lado) throw new Error(lado);
    await page.click('#avisoCopia [data-copia="posponer"]');
    const oculto = await page.evaluate(() => document.getElementById("avisoCopia").hidden && state.prefs.copiaPospuesta > Date.now());
    if (!oculto) throw new Error("Mas tarde no lo oculta");
  });
  await paso(g, "buscador: populares, resultados al instante, Enter elige y Escape solo cierra la lista", caido, async (page) => {
    await page.evaluate(() => handleAddRow());
    await page.waitForTimeout(600);
    const campo = '#positionEditorPortal [data-editor-field="crypto"]';
    const lista = () => page.evaluate(() => [...document.querySelectorAll("#positionEditorPortal [data-editor-coin]")].map((b) => b.dataset.editorCoin));
    await page.click(campo);
    // Con el campo vacio, las populares del indice (se carga a los 5 s de abrir).
    await page.waitForFunction(() => document.querySelectorAll("#positionEditorPortal [data-editor-coin]").length >= 5, null, { timeout: 8000 });
    await page.type(campo, "eth");
    const t0 = Date.now();
    await page.waitForFunction(() => document.querySelector("#positionEditorPortal [data-editor-coin]")?.dataset.editorCoin === "ethereum", null, { timeout: 2000 });
    if (Date.now() - t0 > 400) throw new Error(`tarda ${Date.now() - t0} ms`);
    await page.keyboard.press("Escape");
    const tras = await page.evaluate(() => ({ lista: !document.querySelector("#positionEditorPortal [data-editor-role='suggestions']").hidden, editor: Boolean(state.editorRowId) }));
    if (tras.lista || !tras.editor) throw new Error("Escape: " + JSON.stringify(tras));
    await page.fill(campo, "");
    await page.type(campo, "bit");
    await page.waitForFunction(() => document.querySelector("#positionEditorPortal [data-editor-coin]")?.dataset.editorCoin === "bitcoin", null, { timeout: 2000 });
    await page.keyboard.press("Enter");
    await page.waitForTimeout(500);
    const r = await page.evaluate(() => ({ id: getRowById(state.editorRowId)?.coinId, lista: !document.querySelector("#positionEditorPortal [data-editor-role='suggestions']").hidden }));
    if (r.id !== "bitcoin" || r.lista) throw new Error("Enter: " + JSON.stringify(r) + " " + (await lista()).join(","));
    // Fuera la fila de prueba.
    await page.evaluate(() => { const id = state.editorRowId; closePositionEditor(); state.rows = state.rows.filter((row) => row.id !== id); renderAll(); });
    await page.waitForTimeout(300);
  });
  await paso(g, "iconos: ninguno descomunal en pestanas, editor y hojas", caido, async (page) => {
    const grandes = [];
    const revisar = (donde) => page.evaluate((donde) => [...document.querySelectorAll("svg")].filter((svg) => {
      const r = svg.getBoundingClientRect();
      return r.width && r.height && !svg.closest(".grafico-saldo, #analyticsDonut, .vista-previa, .tp-line, .mini-grafico") && (r.width > 48 || r.height > 48);
    }).map((svg) => `${donde}: ${svg.parentElement.className || svg.parentElement.tagName}`), donde);
    for (const tab of ["home", "analytics", "plan", "news", "more"]) {
      await page.click(`#tabBar [data-tab-target="${tab}"]`);
      await page.waitForTimeout(250);
      grandes.push(...await revisar(tab));
    }
    for (const [nombre, abrir] of [["editor", () => openPositionEditor(state.rows[0].id)], ["menu", () => openFabSheet()], ["comprar", () => openTradeSheet("buy")], ["billetera", () => openWalletSheet()]]) {
      await page.evaluate(abrir);
      await page.waitForTimeout(500);
      grandes.push(...await revisar(nombre));
      await page.keyboard.press("Escape");
      await page.evaluate(() => { try { closeFabSheet(); } catch {} });
      await page.waitForTimeout(350);
    }
    // El editor de una posicion nueva lleva el boton de billetera.
    await page.evaluate(() => handleAddRow());
    await page.waitForTimeout(500);
    grandes.push(...await revisar("editor nuevo"));
    await page.evaluate(() => { const id = state.editorRowId; closePositionEditor(); state.rows = state.rows.filter((row) => row.id !== id); renderAll(); });
    if (grandes.length) throw new Error(grandes.join(" | "));
  });
  await caido.ctx.close();
}

const desfases = comprobarVersionesCdn();
if (desfases.length) anotar("versiones", "librerias del CDN alineadas con package.json", desfases.join(" | "));
else anotar("versiones", "librerias del CDN alineadas con package.json", null);

// Sin conexion la app sale de la cache del service worker: todo lo que carga
// index.html (estilos, scripts, iconos, manifest) tiene que estar en APP_SHELL.
{
  const html = fs.readFileSync(path.join(RAIZ, "index.html"), "utf8");
  const sw = fs.readFileSync(path.join(RAIZ, "sw.js"), "utf8");
  const shell = new Set(sw.match(/APP_SHELL\s*=\s*\[([\s\S]*?)\]/)[1].match(/"([^"]+)"/g).map((x) => x.slice(1, -1).replace(/^\.\//, "")));
  const locales = [...html.matchAll(/(?:src|href)="\.\/([^"#?]+)"/g)].map((m) => m[1]);
  const faltan = [...new Set(locales)].filter((u) => !shell.has(u));
  const rotos = [...shell].filter((u) => u && !fs.existsSync(path.join(RAIZ, u)));
  anotar("version", "el service worker guarda todo lo que carga la pagina", faltan.length || rotos.length
    ? `faltan en APP_SHELL: ${faltan.join(", ") || "-"} · no existen: ${rotos.join(", ") || "-"}` : null);
}

const servidor = await arrancarServidor();
const url = `http://127.0.0.1:${servidor.address().port}/index.html`;
// CHROMIUM_PATH: para usar un Chromium ya instalado en vez del de playwright.
const navegador = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  await casosSueltos(navegador, url);
  await casosEscritorio(navegador, url);
  await casosCopiaHistorial(navegador, url);
  for (const ancho of [375, 320]) await recorridoCompleto(navegador, url, ancho);
  for (const ancho of [375, 320]) await casosBilletera(navegador, url, ancho);
} finally {
  await navegador.close();
  servidor.close();
}
const fallos = resultados.filter((r) => r.error);
console.log(`\n${resultados.length} comprobaciones · ${resultados.length - fallos.length} correctas · ${fallos.length} fallidas`);
process.exit(fallos.length ? 1 : 0);
