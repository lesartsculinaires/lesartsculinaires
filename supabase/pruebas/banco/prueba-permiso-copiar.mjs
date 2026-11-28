/**
 * «Copiar texto del CRM», por rol (28/11/2026).
 *
 *     node supabase/pruebas/banco/prueba-permiso-copiar.mjs
 *
 * Sin la casilla el CRM no deja seleccionar ni copiar (como siempre); con la
 * casilla marcada en el rol, sí. Los administradores pueden siempre. En la
 * pantalla de roles la fila tiene sólo «ver». Al final se deja como estaba.
 */
import fs from "node:fs";
import { execSync } from "node:child_process";
import { chromium } from "playwright";

const BANCO = "/home/user/lesartsculinaires/supabase/pruebas/banco";
const APP = `http://127.0.0.1:${process.env.APP_PUERTO ?? 3142}`;
const FOTOS = process.env.FOTOS;
const sql = (q) =>
  execSync(`su postgres -c "psql -h /tmp -p 5511 -d crm -A -t -q -c \\"${q}\\""`, { encoding: "utf8" }).trim();

let f = 0;
const es = (t, r, e) => {
  const ok = JSON.stringify(r) === JSON.stringify(e);
  if (!ok) {
    f++;
    console.log(`✗ ${t}\n   dio ${JSON.stringify(r)}, esperaba ${JSON.stringify(e)}`);
  } else console.log(`✓ ${t}`);
};

const VENTAS = sql("select id from roles where nombre='Ventas'");
const antes = sql(`select ver from rol_permisos where rol_id=${VENTAS} and modulo='copiar'`);
const poner = (v) => sql(`update rol_permisos set ver=${v} where rol_id=${VENTAS} and modulo='copiar'`);

const galleta = (quien) => {
  const jwt = fs.readFileSync(`${BANCO}/jwt-${quien}.txt`, "utf8").trim();
  const sub = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString()).sub;
  return "base64-" + Buffer.from(JSON.stringify({
    access_token: jwt, token_type: "bearer", expires_in: 86400,
    expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: "x",
    user: { id: sub, email: `${quien}@lac.test` },
  })).toString("base64");
};

const nav = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });
const errores = [];
async function abrir(quien, mod = "Clientes") {
  const ctx = await nav.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx.addCookies([{ name: "sb-127-auth-token", value: galleta(quien), domain: "127.0.0.1", path: "/" }]);
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/El_Salvador" });
  await ctx.addInitScript((h) => { try { localStorage.setItem("lac.reservas.visto", h); } catch {} }, hoy);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errores.push(`${quien}: ${e.message}`));
  await p.goto(`${APP}/?mod=${encodeURIComponent(mod)}`, { waitUntil: "networkidle" });
  const cerrar = p.getByRole("button", { name: /^(Cerrar|Close)$/ });
  if (await cerrar.count()) await cerrar.first().click();
  await p.locator(".lac").first().waitFor({ timeout: 20000 });
  await p.waitForTimeout(800);
  return p;
}

/** ¿Se puede seleccionar y copiar el contenido (no un campo de texto)? */
const puedeCopiar = (p) =>
  p.evaluate(() => {
    const raiz = document.querySelector(".lac");
    const algo = raiz?.querySelector("main h1, main h2, main td, main span") ?? raiz;
    const sel = getComputedStyle(algo).userSelect;
    const ev = new Event("copy", { bubbles: true, cancelable: true });
    algo.dispatchEvent(ev);
    return { seleccion: sel !== "none", copia: !ev.defaultPrevented, clase: raiz?.classList.contains("puede-copiar") ?? false };
  });

try {
  console.log("── 1. SIN LA CASILLA (rol Ventas, Huri) ──");
  poner(false);
  let p = await abrir("huri");
  es("no se puede seleccionar ni copiar", await puedeCopiar(p), { seleccion: false, copia: false, clase: false });
  await p.context().close();

  console.log("\n── 2. CON LA CASILLA MARCADA EN EL ROL (Ale) ──");
  poner(true);
  p = await abrir("ale");
  es("se puede seleccionar y copiar", await puedeCopiar(p), { seleccion: true, copia: true, clase: true });
  await p.context().close();

  console.log("\n── 3. ADMINISTRADORA, SIEMPRE ──");
  poner(false);
  p = await abrir("jefa");
  es("la administradora puede copiar", (await puedeCopiar(p)).copia, true);
  await p.context().close();

  console.log("\n── 4. LA FILA EN USUARIOS Y ROLES ──");
  p = await abrir("jefa", "Usuarios y Roles");
  await p.getByRole("button", { name: /Roles y Permisos/ }).click();
  await p.getByText("Ventas", { exact: true }).first().click().catch(() => {});
  const fila = p.locator("tr", { hasText: "Copiar texto del CRM" });
  await fila.waitFor({ timeout: 15000 });
  es("está la fila «Copiar texto del CRM»", await fila.count(), 1);
  es("con un solo interruptor (ver)", await fila.locator('[role="switch"]').count(), 1);
  es("y «—» en crear, editar y eliminar", (await fila.locator("td").allInnerTexts()).filter((x) => x.trim() === "—").length, 3);
  if (FOTOS) { await fila.scrollIntoViewIfNeeded(); await p.screenshot({ path: `${FOTOS}/permiso-copiar.png` }); }
  await p.context().close();

  es("sin errores en la página", errores, []);
} finally {
  poner(antes === "t");
  await nav.close();
}
console.log(f ? `\n${f} fallaron` : "\nTodo bien");
process.exit(f ? 1 : 0);
