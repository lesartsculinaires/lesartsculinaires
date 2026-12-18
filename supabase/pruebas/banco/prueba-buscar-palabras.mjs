/**
 * El buscador del Inbox encuentra palabras clave en cualquier mensaje, no sólo
 * en el nombre o el último mensaje (18/12/2026).
 *
 * Necesita el banco armado (`armar.sh`, con la migración
 * 20261222120000_buscar_en_mensajes) y la aplicación en 3142.
 */
import { chromium } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";

const sql = (q) => {
  const ruta = path.join(os.tmpdir(), `prueba-buscar-${process.pid}-${Math.random()}.sql`);
  fs.writeFileSync(ruta, q, "utf8");
  fs.chmodSync(ruta, 0o644);
  try {
    const salida = execSync(`su postgres -c "psql -h /tmp -p 5511 -d crm -A -t -q -f ${ruta}" 2>&1`, {
      encoding: "utf8",
    }).trim();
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

const TEL = "50399887703";
const VINETA = "Pidió horario nocturno";
const limpiar = () =>
  sql(`
    delete from public.conversacion_etiquetas where conversacion_id in (select id from public.conversaciones where telefono = '${TEL}');
    delete from public.mensajes where conversacion_id in (select id from public.conversaciones where telefono = '${TEL}');
    delete from public.conversaciones where telefono = '${TEL}';
    delete from public.etiquetas where nombre = '${VINETA}';
  `);
limpiar();

const CONV = sql(`
  insert into public.conversaciones (telefono, identificador, nombre_perfil, canal, ultimo_mensaje_en, ultimo_texto)
  values ('${TEL}', '${TEL}', 'Persona Buscable', 'whatsapp', now(), 'Muchas gracias')
  returning id;`).split("\n")[0];
sql(`insert into public.mensajes (conversacion_id, wa_id, direccion, tipo, texto, creado_en) values
  (${CONV}, 'wamid.BUSCA.1', 'entrante', 'text', 'Buenas, ¿hay BECA para el diplomado de Pastelería? Lo necesito para mi hija', now() - interval '3 days'),
  (${CONV}, 'wamid.BUSCA.2', 'saliente', 'text', 'Sí, tenemos opciones de financiamiento', now() - interval '2 days'),
  (${CONV}, 'wamid.BUSCA.3', 'entrante', 'text', 'Muchas gracias', now());
  insert into public.etiquetas (id, nombre)
    select (select coalesce(max(id), 0) + 1 from public.etiquetas), '${VINETA}';
  insert into public.conversacion_etiquetas (conversacion_id, etiqueta_id)
    select ${CONV}, id from public.etiquetas where nombre = '${VINETA}';`);

const jwt = fs.readFileSync("/home/user/lesartsculinaires/supabase/pruebas/banco/jwt-jefa.txt", "utf8").trim();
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
await p.waitForTimeout(1800);

const caja = p.locator('input[type="search"]').first();
const fila = () => p.locator(`button.row[data-conv="${CONV}"]`);
const buscar = async (q) => {
  await caja.fill(q);
  await p.waitForTimeout(1500);
};

console.log("── una palabra de un mensaje viejo ──");
await buscar("beca");
es("encuentra el chat aunque la palabra no esté en el último mensaje", await fila().count(), 1);
es("y en la fila muestra el mensaje donde aparece", (await fila().innerText()).includes("BECA"), true);
await p.screenshot({ path: `${process.env.SP ?? os.tmpdir()}/buscar-palabras.png` });

console.log("── sin tildes ni mayúsculas ──");
await buscar("PASTELERIA");
es("«PASTELERIA» encuentra «Pastelería»", await fila().count(), 1);

console.log("── varias palabras, en cualquier orden ──");
await buscar("diplomado beca");
es("«diplomado beca» lo encuentra", await fila().count(), 1);
await buscar("beca sabado");
es("«beca sabado» no (falta una)", await fila().count(), 0);

console.log("── por viñeta ──");
await buscar("horario nocturno");
es("encuentra el chat por su viñeta", await fila().count(), 1);

console.log("── lo de antes sigue ──");
await buscar("Persona Buscable");
es("por nombre", await fila().count(), 1);
await buscar("887703");
es("por teléfono", await fila().count(), 1);

es("sin errores en la página", errores, []);
await nav.close();
limpiar();
console.log(f ? `\n${f} falla(s)` : "\ntodo bien");
process.exit(f ? 1 : 0);
