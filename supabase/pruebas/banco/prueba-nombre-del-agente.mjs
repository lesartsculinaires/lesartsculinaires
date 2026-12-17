/**
 * El nombre del agente de IA según la marca (17/12/2026): Mathieu en LAC,
 * Miranda en HC.
 *
 * Se corre dos veces: con la aplicación armada como LAC (lo de siempre) y con
 * `NEXT_PUBLIC_MARCA=hc`. Recibe la marca esperada en `MARCA` (lac o hc).
 */
import { chromium } from "playwright";
import fs from "node:fs";
import os from "node:os";

const MARCA = process.env.MARCA ?? "lac";
const NOMBRE = MARCA === "hc" ? "Miranda" : "Mathieu";
const OTRO = MARCA === "hc" ? "Mathieu" : "Miranda";

let f = 0;
const es = (t, r, e) => {
  const ok = JSON.stringify(r) === JSON.stringify(e);
  if (!ok) {
    f++;
    console.log(`✗ ${t}\n   dio ${JSON.stringify(r)}, esperaba ${JSON.stringify(e)}`);
  } else console.log(`✓ ${t}`);
};

const jwt = fs
  .readFileSync("/home/user/lesartsculinaires/supabase/pruebas/banco/jwt-jefa.txt", "utf8")
  .trim();
const galleta =
  "base64-" +
  Buffer.from(
    JSON.stringify({
      access_token: jwt, token_type: "bearer", expires_in: 86400,
      expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: "x",
      user: { id: "cccccccc-0000-0000-0000-000000000003", email: "jefa@lac.test" },
    }),
  ).toString("base64");

const nav = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });
const ctx = await nav.newContext({ viewport: { width: 1400, height: 1000 } });
await ctx.addCookies([{ name: "sb-127-auth-token", value: galleta, domain: "127.0.0.1", path: "/" }]);
await ctx.addInitScript((h) => {
  try { localStorage.setItem("lac.reservas.visto", h); } catch {}
}, new Date().toISOString().slice(0, 10));

const p = await ctx.newPage();
const errores = [];
p.on("pageerror", (e) => errores.push(e.message));

await p.goto("http://127.0.0.1:3142/?mod=x", { waitUntil: "networkidle" });
await p.waitForTimeout(2500);
await p.locator('aside button[data-mod="Inbox"]').click();
await p.locator("[data-fila-conocimientos]").waitFor({ timeout: 15000 }).catch(() => {});
await p.waitForTimeout(800);

console.log(`── marca ${MARCA}: el agente se llama ${NOMBRE} ──`);
// La ficha de vendedor del agente es un dato de la base del banco (que es la de
// LAC): se llama «Mathieu (Agente IA)» y no es texto de la pantalla. La base
// real de HC no tiene esa ficha.
const texto = async () =>
  (await p.evaluate(() => document.body.innerText))
    .replace(/\s+/g, " ")
    .replace(/Mathieu \(Agente IA\)/g, "");
{
  const t = await texto();
  es(`la fila fija dice «Entrenamiento ${NOMBRE}»`, t.includes(`Entrenamiento ${NOMBRE}`), true);
  es(`la fila fija dice «Conocimientos de ${NOMBRE}»`, t.includes(`Conocimientos de ${NOMBRE}`), true);
  es(`y «Lo que sabe ${NOMBRE}»`, t.includes(`Lo que sabe ${NOMBRE}`), true);
  es(`no aparece «${OTRO}» en la bandeja`, t.includes(OTRO), false);
}
await p.locator("[data-fila-conocimientos]").first().screenshot({
  path: (process.env.SP ?? os.tmpdir()) + `/agente-${MARCA}.png`,
}).catch(() => {});

console.log("── dentro de «Conocimientos» ──");
await p.locator("[data-fila-conocimientos]").first().click();
await p.waitForTimeout(1500);
{
  const t = await texto();
  es(`el título dice «Conocimientos de ${NOMBRE}»`, t.includes(`Conocimientos de ${NOMBRE}`), true);
  es(`no aparece «${OTRO}»`, t.includes(OTRO), false);
}

console.log("── en inglés ──");
await p.goto("http://127.0.0.1:3142/?mod=x", { waitUntil: "networkidle" });
await p.waitForTimeout(1500);
await p.locator("button", { hasText: /^EN$/ }).first().click().catch(() => {});
await p.waitForTimeout(800);
await p.locator('aside button[data-mod="Inbox"]').click();
await p.locator("[data-fila-conocimientos]").waitFor({ timeout: 15000 }).catch(() => {});
await p.waitForTimeout(800);
{
  const fila = (await p.locator("[data-fila-conocimientos]").first().innerText()).replace(/\s+/g, " ");
  es(`la fila en inglés nombra a ${NOMBRE}`, fila.includes(NOMBRE), true);
  if (MARCA === "hc") es("y dice «she learned»", fila.includes("she learned"), true);
}
await p.locator("button", { hasText: /^ES$/ }).first().click().catch(() => {});

es("sin errores en la página", errores, []);
await nav.close();
console.log(f ? `\n${f} falla(s)` : "\ntodo bien");
process.exit(f ? 1 : 0);
