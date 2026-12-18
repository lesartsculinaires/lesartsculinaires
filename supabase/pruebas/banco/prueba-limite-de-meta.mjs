/**
 * El cuadro «Límite de WhatsApp (Meta)» de Envíos (18/12/2026).
 *
 * Necesita el banco armado, la app en 3142 y `meta-de-mentira.mjs` en 3144.
 *
 *   1. Lee el límite y la calidad de Meta y calcula lo que queda hoy.
 *   2. «Actualizar» pregunta de nuevo: si Meta subió el nivel, se ve.
 *   3. Un Meta que no conoce el campo nuevo: se usa el de antes.
 *   4. Meta no contesta: queda el límite escrito a mano y se dice.
 *   5. Ilimitado se lee «sin tope».
 *   6. El token no llega al navegador.
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import fs from "node:fs";

const BANCO = new URL(".", import.meta.url).pathname;
const APP = `http://127.0.0.1:${process.env.APP_PUERTO ?? 3142}`;
const META = "http://127.0.0.1:3144";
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
const limite = (x) =>
  fetch(`${META}/__limite`, { method: "POST", body: JSON.stringify(x) }).then((r) => r.json());

const galleta = (quien) => {
  const jwt = fs.readFileSync(`${BANCO}/jwt-${quien}.txt`, "utf8").trim();
  const sub = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString()).sub;
  return "base64-" + Buffer.from(JSON.stringify({
    access_token: jwt, token_type: "bearer", expires_in: 86400,
    expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: "x",
    user: { id: sub, email: `${quien}@lac.test` },
  })).toString("base64");
};

await limite({ nivel: "TIER_2K", calidad: "GREEN", falla: false, nuevoCampo: true });
const hoy = Number(sql("select enviados_hoy()") || 0);
const nav = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium" });
const errores = [];
try {
  const ctx = await nav.newContext({ viewport: { width: 1440, height: 950 } });
  await ctx.addCookies([{ name: "sb-127-auth-token", value: galleta("jefa"), domain: "127.0.0.1", path: "/" }]);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errores.push(e.message));
  await p.goto(`${APP}/?mod=${encodeURIComponent("Envíos")}`, { waitUntil: "networkidle" });
  // Los avisos del día («Pendientes para hoy») se cierran: tapan los botones.
  for (let i = 0; i < 3; i++) {
    const d = p.locator("[role=dialog]");
    if (!(await d.count())) break;
    const x = d.getByRole("button", { name: /Cerrar|Close|Entendido|Listo|Más tarde/ });
    if (await x.count()) await x.first().click().catch(() => {});
    else await p.keyboard.press("Escape");
    await p.waitForTimeout(300);
  }
  const caja = p.locator("[data-limite-meta]");
  await caja.waitFor({ timeout: 20000 });
  await p.waitForFunction(() => document.querySelector("[data-limite-tope]"), null, { timeout: 15000 });
  const leer = () =>
    p.evaluate(() => ({
      nivel: document.querySelector("[data-limite-meta]")?.getAttribute("data-limite-meta"),
      tope: document.querySelector("[data-limite-tope]")?.getAttribute("data-limite-tope"),
      quedan: document.querySelector("[data-limite-quedan]")?.getAttribute("data-limite-quedan"),
      calidad: document.querySelector("[data-limite-calidad]")?.getAttribute("data-limite-calidad"),
      texto: document.querySelector("[data-limite-meta]")?.textContent ?? "",
    }));
  const actualizar = async () => {
    await p.locator("[data-limite-actualizar]").click();
    await p.waitForFunction(() => !document.querySelector("[data-limite-actualizar]")?.hasAttribute("disabled"));
    await p.waitForTimeout(200);
  };

  console.log("── 1. LO QUE DICE META ──");
  let d = await leer();
  es("2.000 por día, calidad alta", [d.nivel, d.tope, d.calidad], ["TIER_2K", "2,000", "verde"]);
  es("lo que queda: 90 % menos lo de hoy", d.quedan, Math.max(0, 1800 - hoy).toLocaleString("en-US"));
  es("dice el nombre y el número de la cuenta", /Les Arts Culinaires \(banco\).*\+503 7000 0000/.test(d.texto), true);

  console.log("\n── 2. «ACTUALIZAR» ──");
  await limite({ nivel: "TIER_10K", calidad: "YELLOW" });
  await actualizar();
  d = await leer();
  es("Meta subió a 10.000 y la calidad bajó a media", [d.tope, d.calidad], ["10,000", "amarilla"]);
  es("y explica qué hacer con calidad media", /Conviene mandar menos/.test(d.texto), true);

  console.log("\n── 3. META SIN EL CAMPO NUEVO ──");
  await limite({ nivel: "TIER_250", calidad: "GREEN", nuevoCampo: false });
  await actualizar();
  d = await leer();
  es("lee el campo de antes", [d.nivel, d.tope], ["TIER_250", "250"]);

  console.log("\n── 4. META NO CONTESTA ──");
  await limite({ falla: true, nuevoCampo: true });
  await actualizar();
  d = await leer();
  es("queda el límite anotado a mano y lo dice", [d.nivel, d.tope, /Meta no contestó/.test(d.texto)], ["sin-respuesta", "2,000", true]);

  console.log("\n── 5. ILIMITADO ──");
  await limite({ falla: false, nivel: "TIER_UNLIMITED", calidad: "GREEN" });
  await actualizar();
  d = await leer();
  es("se lee «sin tope»", [d.tope, d.quedan], ["sin tope", "sin tope"]);

  console.log("\n── 6. EL TOKEN ──");
  const html = await p.content();
  es("no aparece en la página", html.includes("token-de-prueba"), false);
  es("sin errores en la página", errores, []);
} finally {
  await limite({ nivel: "TIER_2K", calidad: "GREEN", falla: false, nuevoCampo: true });
  await nav.close();
}
console.log(f ? `\n${f} mal.` : "\nTodo bien.");
process.exit(f ? 1 : 0);
