/**
 * El botón de modos del agente, como en Meta (10/12/2026): «Mi respuesta»,
 * «Sugerencias» y «Agente de IA», y la sugerencia que deja n8n.
 *
 *     node supabase/pruebas/banco/prueba-modo-del-agente.mjs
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
const LLAVE_API = "pruebaModoAgente".padEnd(40, "Q");

const sql = (q) => {
  const ruta = path.join(os.tmpdir(), `prueba-modo-${process.pid}-${Math.random()}.sql`);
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
const TEL = "50377000123";
const NOMBRE = "Modo Agente PRUEBA";
const limpiar = () =>
  sql(`
    delete from public.agente_sugerencias where conversacion_id in (select id from public.conversaciones where telefono = '${TEL}');
    delete from public.mensajes where conversacion_id in (select id from public.conversaciones where telefono = '${TEL}');
    delete from public.conversaciones where telefono = '${TEL}';
  `);
limpiar();
const conv = sql(`
  insert into public.conversaciones (telefono, nombre_perfil, ultimo_mensaje_en, ultimo_texto, sin_leer)
  values ('${TEL}', '${NOMBRE}', now(), 'Quiero info del diplomado', 0) returning id;
  insert into public.mensajes (conversacion_id, direccion, tipo, texto, estado, creado_en)
  select id, 'entrante', 'text', 'Quiero info del diplomado', 'recibido', now() from public.conversaciones where telefono = '${TEL}';
`).split("\n")[0];
const estado = () => sql(`select coalesce(agente_modo,'∅') || '|' || agente_activo from public.conversaciones where id = ${conv};`);

const parar = () => {
  try { execSync("fuser -k 3142/tcp 2>/dev/null || true", { shell: "/bin/bash" }); } catch {}
  execSync("sleep 1");
};
parar();
const base = fs.readFileSync(`${RAIZ}/.env.local`, "utf8").split("\n").filter((l) => l && !/^CRM_API_KEYS/.test(l));
fs.writeFileSync(`${RAIZ}/.env.local`, [...base, `CRM_API_KEYS=n8n:${LLAVE_API}`].join("\n") + "\n");
execSync(`cd ${RAIZ} && (setsid npx next start -p 3142 > /tmp/next-modo.log 2>&1 < /dev/null &)`, { shell: "/bin/bash" });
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

const nav = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });
const errores = [];
const sugerir = async (texto) => {
  const r = await fetch(`${APP}/api/v1/agente-sugerencias`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${LLAVE_API}` },
    body: JSON.stringify({ conversacion_id: Number(conv), texto }),
  });
  return { status: r.status, cuerpo: await r.json() };
};

try {
  const ctx = await nav.newContext({ viewport: { width: 1440, height: 1000 } });
  await ctx.addCookies([{ name: "sb-127-auth-token", value: galleta("jefa"), domain: "127.0.0.1", path: "/" }]);
  await ctx.addInitScript((h) => { try { localStorage.setItem("lac.reservas.visto", h); } catch {} }, hoy);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errores.push(e.message));
  await p.goto(`${APP}/?mod=x`, { waitUntil: "networkidle" });
  await p.waitForTimeout(2000);
  const cerrar = p.getByRole("button", { name: /^(Cerrar|Close)$/ });
  if (await cerrar.count()) await cerrar.first().click();
  await p.locator('aside button[data-mod="Inbox"]').click();
  await p.waitForTimeout(2500);
  await p.getByPlaceholder(/Buscar por nombre/).fill(NOMBRE);
  await p.waitForTimeout(1200);
  await p.getByText(NOMBRE, { exact: false }).first().click();
  await p.locator("[data-boton-modo]").waitFor({ timeout: 20000 });

  console.log("── 1. ARRANCA EN «MI RESPUESTA» ──");
  es("el botón está en el chat", await p.locator("[data-boton-modo]").count(), 1);
  es("y dice «Mi respuesta»", /Mi respuesta/.test(await p.locator("[data-boton-modo]").innerText()), true);

  console.log("\n── 2. SE ABREN LAS TRES OPCIONES ──");
  await p.locator("[data-boton-modo]").click();
  const opciones = (await p.locator("[data-menu-modo]").innerText()).replace(/\s+/g, " ");
  es(
    "las tres, con su explicación",
    ["Mi respuesta", "No hay asistencia de la IA.", "Sugerencias", "La IA sugiere, tú envías", "Agente de IA", "La IA escribe y envía mensajes por ti"].every((x) => opciones.includes(x)),
    true,
  );
  await p.screenshot({ path: `${SP}/modo-1-menu.png` });

  console.log("\n── 3. AGENTE DE IA ──");
  await p.locator('[data-opcion-modo="agente"]').click();
  await p.waitForFunction(() => document.querySelector("[data-modo-agente]")?.getAttribute("data-modo-agente") === "agente", null, { timeout: 15000 });
  es("en la base: modo agente y el agente encendido", estado(), "agente|true");
  es("y aparece el aviso de que contesta el agente", await p.locator("[data-agente-contestando]").count(), 1);

  console.log("\n── 4. SUGERENCIAS ──");
  await p.locator("[data-boton-modo]").click();
  await p.locator('[data-opcion-modo="sugerencias"]').click();
  await p.waitForFunction(() => document.querySelector("[data-modo-agente]")?.getAttribute("data-modo-agente") === "sugerencias", null, { timeout: 15000 });
  es("en la base: modo sugerencias y el agente apagado", estado(), "sugerencias|false");
  const r = await sugerir("¡Hola! El Diplomado de Cocina empieza en enero. ¿Te paso el temario?");
  es("n8n deja la sugerencia", [r.status, r.cuerpo.guardada], [201, true]);
  await p.locator("[data-texto-sugerido]").waitFor({ timeout: 15000 });
  es("APARECE ARRIBA DE LA CAJA", /Diplomado de Cocina empieza en enero/.test(await p.locator("[data-texto-sugerido]").innerText()), true);
  await p.screenshot({ path: `${SP}/modo-2-sugerencia.png` });
  await p.locator("[data-usar-sugerencia]").click();
  await p.waitForTimeout(800);
  const caja = await p.locator("textarea").last().inputValue();
  es("«USAR» LA PASA A LA CAJA, SIN MANDARLA", /Diplomado de Cocina empieza en enero/.test(caja), true);
  es("y queda marcada como usada", sql(`select estado from public.agente_sugerencias where conversacion_id = ${conv} order by id desc limit 1;`), "usada");
  es("no se mandó nada al cliente", sql(`select count(*) from public.mensajes where conversacion_id = ${conv} and direccion = 'saliente';`), "0");

  console.log("\n── 5. MI RESPUESTA ──");
  await p.locator("textarea").last().fill("");
  await p.locator("[data-boton-modo]").click();
  await p.locator('[data-opcion-modo="manual"]').click();
  await p.waitForFunction(() => document.querySelector("[data-modo-agente]")?.getAttribute("data-modo-agente") === "manual", null, { timeout: 15000 });
  es("en la base: modo manual y el agente apagado", estado(), "manual|false");
  const r2 = await sugerir("Esta no tiene que guardarse");
  es("una sugerencia que llega tarde no se guarda", [r2.status, r2.cuerpo.guardada], [200, false]);
  const r3 = await fetch(`${APP}/api/v1/agente-sugerencias`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  es("sin llave, 401", r3.status, 401);

  es("sin errores en la página", errores, []);
  await ctx.close();
} finally {
  await nav.close();
  limpiar();
}

console.log(f ? `\n${f} fallaron` : "\nTodo bien");
process.exit(f ? 1 : 0);
