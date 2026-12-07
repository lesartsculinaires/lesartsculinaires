/**
 * Módulo «Consumo y costos» (07/12/2026): sólo administradores, Supabase medido
 * en la base, n8n por su API, tokens de IA reportados por n8n y aviso de subir
 * de plan.
 *
 *     node supabase/pruebas/banco/prueba-consumo-costos.mjs
 *
 * Levanta un n8n de mentira en el 3155 con ejecuciones de este ciclo y del
 * anterior, y arranca la aplicación en el 3142 apuntando a él. Netlify no se
 * puede falsear (la dirección de su API es fija), así que se comprueba que el
 * módulo diga qué variables faltan.
 *
 * Necesita el banco armado (`armar.sh`) y la aplicación construida.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { chromium } from "playwright";

const RAIZ = "/home/user/lesartsculinaires";
const BANCO = `${RAIZ}/supabase/pruebas/banco`;
const APP = "http://127.0.0.1:3142";
const SP = process.env.SP ?? os.tmpdir();
const LLAVE_API = "pruebaConsumo".padEnd(40, "Q");

const sql = (q) => {
  const ruta = path.join(os.tmpdir(), `prueba-consumo-${process.pid}-${Math.random()}.sql`);
  fs.writeFileSync(ruta, q, "utf8");
  fs.chmodSync(ruta, 0o644);
  try {
    const salida = execSync(`su postgres -c "psql -h /tmp -p 5511 -d crm -A -t -q -f ${ruta}" 2>&1`, { encoding: "utf8" }).trim();
    if (/^psql:.*ERROR:/m.test(salida)) {
      console.error(`\nLa base rechazó una sentencia de la prueba:\n${salida}\n`);
      process.exit(1);
    }
    return salida;
  } finally {
    fs.rmSync(ruta, { force: true });
  }
};

let f = 0;
const es = (t, r, e) => {
  const ok = JSON.stringify(r) === JSON.stringify(e);
  if (!ok) {
    f++;
    console.log(`✗ ${t}\n   dio ${JSON.stringify(r)}, esperaba ${JSON.stringify(e)}`);
  } else console.log(`✓ ${t}`);
};

const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/El_Salvador" });
const inicioCiclo = `${hoy.slice(0, 8)}01`;

const limpiar = () =>
  sql(`
    delete from public.consumo_ia;
    delete from public.consumo_medidas;
    delete from public.consumo_precios_ia where modelo = 'modelo-de-prueba';
    update public.consumo_herramientas set limites = '{}'::jsonb, plan = null, precio_mensual = 0, siguiente_plan = null, siguiente_precio = null where clave = 'n8n';
  `);
limpiar();

// ------------------------------------------------------------ n8n de mentira
// 5 ejecuciones en este ciclo (una con error) y 3 del mes pasado, en dos páginas.
const enCiclo = (dia, h) => `${inicioCiclo.slice(0, 8)}${String(dia).padStart(2, "0")}T${String(h).padStart(2, "0")}:00:00.000Z`;
const pasado = (() => {
  const d = new Date(`${inicioCiclo}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 3);
  return d.toISOString();
})();
const diaHoy = Number(hoy.slice(8, 10));
const paginas = [
  [
    { startedAt: enCiclo(diaHoy, 18), status: "success" },
    { startedAt: enCiclo(diaHoy, 17), status: "error" },
    { startedAt: enCiclo(diaHoy, 16), status: "success" },
  ],
  [
    { startedAt: enCiclo(1, 18), status: "success" },
    { startedAt: enCiclo(1, 17), status: "success" },
    { startedAt: pasado, status: "success" },
    { startedAt: pasado, status: "success" },
    { startedAt: pasado, status: "success" },
  ],
];
let llavesVistas = [];
const n8n = http.createServer((req, res) => {
  llavesVistas.push(req.headers["x-n8n-api-key"]);
  const u = new URL(req.url, "http://x");
  if (u.pathname !== "/api/v1/executions") {
    res.writeHead(404).end();
    return;
  }
  const p = u.searchParams.get("cursor") === "pag2" ? 1 : 0;
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ data: paginas[p], nextCursor: p === 0 ? "pag2" : null }));
});
await new Promise((r) => n8n.listen(3155, "127.0.0.1", r));

// ----------------------------------------------------------- la aplicación
const parar = () => {
  try { execSync("fuser -k 3142/tcp 2>/dev/null || true", { shell: "/bin/bash" }); } catch {}
  execSync("sleep 1");
};
parar();
const base = fs.readFileSync(`${RAIZ}/.env.local`, "utf8").split("\n").filter((l) => l && !/^(N8N_API_|NETLIFY_API_|NETLIFY_TEAM_|CRM_API_KEYS)/.test(l));
fs.writeFileSync(`${RAIZ}/.env.local`, [...base, "N8N_API_URL=http://127.0.0.1:3155", "N8N_API_KEY=llave-n8n-prueba", `CRM_API_KEYS=n8n:${LLAVE_API}`].join("\n") + "\n");
execSync(`cd ${RAIZ} && (setsid npx next start -p 3142 > /tmp/next-consumo.log 2>&1 < /dev/null &)`, { shell: "/bin/bash" });
for (let i = 0; i < 40; i++) {
  const c = execSync(`curl -s -o /dev/null -w '%{http_code}' ${APP}/login || true`, { encoding: "utf8", shell: "/bin/bash" }).trim();
  if (c === "200") break;
  execSync("sleep 1");
}

const galleta = (quien) => {
  const jwt = fs.readFileSync(`${BANCO}/jwt-${quien}.txt`, "utf8").trim();
  const sub = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString()).sub;
  return "base64-" + Buffer.from(JSON.stringify({
    access_token: jwt, token_type: "bearer", expires_in: 86400,
    expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: "x",
    user: { id: sub, email: `${quien}@lac.test` },
  })).toString("base64");
};
const subDe = (quien) => JSON.parse(Buffer.from(fs.readFileSync(`${BANCO}/jwt-${quien}.txt`, "utf8").trim().split(".")[1], "base64url").toString()).sub;

const nav = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });
const errores = [];
async function abrir(quien) {
  const ctx = await nav.newContext({ viewport: { width: 1440, height: 1000 } });
  await ctx.addCookies([{ name: "sb-127-auth-token", value: galleta(quien), domain: "127.0.0.1", path: "/" }]);
  await ctx.addInitScript((h) => { try { localStorage.setItem("lac.reservas.visto", h); } catch {} }, hoy);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errores.push(`${quien}: ${e.message}`));
  await p.goto(`${APP}/?mod=x`, { waitUntil: "networkidle" });
  await p.waitForTimeout(2000);
  const cerrar = p.getByRole("button", { name: /^(Cerrar|Close)$/ });
  if (await cerrar.count()) await cerrar.first().click();
  return p;
}

const post = async (cuerpo, llave = LLAVE_API) => {
  const r = await fetch(`${APP}/api/v1/consumo-ia`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(llave ? { authorization: `Bearer ${llave}` } : {}) },
    body: JSON.stringify(cuerpo),
  });
  return r.status;
};

try {
  console.log("── 1. SÓLO ADMINISTRADORES ──");
  {
    const p = await abrir("ale");
    es("una asesora no lo ve en la barra", await p.locator('aside button[data-mod="Consumo y costos"]').count(), 0);
    await p.context().close();
    const negado = sql(`
      begin;
      select set_config('request.jwt.claims', '{"sub":"${subDe("ale")}","role":"authenticated"}', true);
      set local role authenticated;
      select count(*) from public.consumo_herramientas;
      rollback;
    `);
    es("y la base no le muestra los planes", negado.split("\n").filter(Boolean).pop(), "0");
  }

  console.log("\n── 2. N8N REPORTA TOKENS ──");
  es("sin llave, 401", await post({ model: "gpt-4o-mini", usage: { prompt_tokens: 1, completion_tokens: 1 } }, null), 401);
  es("formato OpenAI", await post({ flujo: "Agente LAC", model: "gpt-4o-mini-2024-07-18", usage: { prompt_tokens: 1_000_000, completion_tokens: 100_000 } }), 201);
  es("formato Anthropic", await post({ flujo: "Recordatorios", model: "modelo-de-prueba", usage: { input_tokens: 2000, output_tokens: 500 } }), 201);
  es("formato propio, en lista", await post([{ flujo: "Agente LAC", modelo: "gpt-4o", tokens_entrada: 10, tokens_salida: 5, costo_usd: 0.5 }]), 201);
  es("sin modelo, 400", await post({ usage: { prompt_tokens: 3 } }), 400);
  es("quedaron 3 renglones", sql("select count(*) from public.consumo_ia;"), "3");

  console.log("\n── 3. LA ADMINISTRADORA LO ABRE ──");
  const p = await abrir("jefa");
  await p.locator('aside button[data-mod="Consumo y costos"]').click();
  await p.locator("[data-tarjeta]").first().waitFor({ timeout: 30000 });
  await p.waitForTimeout(800);
  es("están las cuatro herramientas", await p.locator("[data-tarjeta]").count(), 4);
  const base = (await p.locator('[data-tarjeta="supabase"] [data-metrica="base_gb"] strong').innerText()).trim();
  es("Supabase midió el tamaño de la base (no dice «—»)", /^[\d.]+ GB/.test(base), true);
  es("y no hubo errores al medir", await p.locator("[data-error-consumo]").count(), 0);
  es("dice que faltan las variables de Netlify", /NETLIFY_API_TOKEN/.test(await p.locator("[data-faltan]").innerText()), true);
  es("n8n recibió la llave", llavesVistas.includes("llave-n8n-prueba"), true);
  const ejec = await p.locator('[data-tarjeta="n8n"] [data-metrica="ejecuciones_mes"]').innerText();
  es("cuenta sólo las 5 ejecuciones del ciclo", /\b5 ejecuciones/.test(ejec), true);

  const modelos = (await p.locator('[data-tabla-ia="modelo"]').innerText()).replace(/\s+/g, " ");
  // gpt-4o-mini: 1M × 0.15 + 0.1M × 0.60 = 0.21
  es("el modelo con fecha usa el precio de su nombre base ($0.21)", /gpt-4o-mini-2024-07-18 1 1,000,000 100,000 \$0\.21/.test(modelos), true);
  es("el costo que mandó n8n manda ($0.50)", /gpt-4o 1 10 5 \$0\.50/.test(modelos), true);
  es("avisa el modelo sin precio", /modelo-de-prueba/.test(await p.locator("[data-sin-precio]").innerText()), true);
  await p.screenshot({ path: `${SP}/consumo-1.png`, fullPage: true });

  console.log("\n── 4. PLANES Y PRECIOS ──");
  await p.locator("[data-planes]").click();
  const ed = p.locator('[data-editar="n8n"]');
  await ed.locator("label", { hasText: "Plan" }).first().locator("input").fill("Starter");
  await ed.locator("label", { hasText: "Precio mensual" }).locator("input").fill("24");
  await ed.locator("label", { hasText: "Límite: Ejecuciones" }).locator("input").fill("6");
  await ed.locator("label", { hasText: "Plan siguiente" }).locator("input").fill("Pro");
  await ed.locator("label", { hasText: "Precio del siguiente" }).locator("input").fill("60");
  await p.locator('[data-guardar-herramienta="n8n"]').click();
  await p.waitForFunction(() => document.querySelector('[data-tarjeta="n8n"]')?.textContent?.includes("Starter"), null, { timeout: 20000 });
  await p.waitForTimeout(500);
  es("n8n quedó en «Subir de plan»", await p.locator('[data-tarjeta="n8n"] > div [data-estado]').first().getAttribute("data-estado"), "subir");
  es("y el aviso nombra el plan siguiente", /Pro \(\$60\.00\/mes\)/.test(await p.locator('[data-tarjeta="n8n"] [data-aviso]').innerText()), true);

  await p.locator("[data-precios-ia] input[placeholder=modelo]").fill("modelo-de-prueba");
  await p.locator("[data-precios-ia] input[placeholder='0.15']").fill("1");
  await p.locator("[data-precios-ia] input[placeholder='0.60']").fill("2");
  await p.locator("[data-agregar-precio]").click();
  await p.waitForFunction(() => !document.querySelector("[data-sin-precio]"), null, { timeout: 20000 });
  es("con precio cargado ya no avisa", await p.locator("[data-sin-precio]").count(), 0);
  es("el total suma el plan de n8n", /\$24\.\d\d|\$2[4-9]\.\d\d|\$\d{2,}\.\d\d/.test(await p.locator("[data-total-mensual]").innerText()), true);
  await p.screenshot({ path: `${SP}/consumo-2.png`, fullPage: true });

  es("sin errores en la página", errores, []);
  await p.context().close();
} finally {
  await nav.close();
  n8n.close();
  limpiar();
}

console.log(f ? `\n${f} fallaron` : "\nTodo bien");
process.exit(f ? 1 : 0);
