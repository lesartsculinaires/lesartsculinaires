/**
 * Las fechas en el Inbox (18/12/2026): separadores de día en la lista de chats
 * y dentro de la conversación, y la fecha junto a la hora en cada burbuja.
 *
 * Necesita el banco armado (`armar.sh`) y la aplicación en 3142.
 */
import { chromium } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";

const sql = (q) => {
  const ruta = path.join(os.tmpdir(), `prueba-fechas-${process.pid}-${Math.random()}.sql`);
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

const TEL = "50399887704";
const limpiar = () =>
  sql(`
    delete from public.mensajes where conversacion_id in (select id from public.conversaciones where telefono = '${TEL}');
    delete from public.conversaciones where telefono = '${TEL}';
  `);
limpiar();
const CONV = sql(`
  insert into public.conversaciones (telefono, identificador, nombre_perfil, canal, ultimo_mensaje_en, ultimo_texto)
  values ('${TEL}', '${TEL}', 'Chat de varios días', 'whatsapp', now(), 'Hoy escribo')
  returning id;`).split("\n")[0];
sql(`insert into public.mensajes (conversacion_id, wa_id, direccion, tipo, texto, creado_en) values
  (${CONV}, 'wamid.FECHA.1', 'entrante', 'text', 'Hace tres días', now() - interval '3 days'),
  (${CONV}, 'wamid.FECHA.2', 'saliente', 'text', 'Respuesta de hace tres días', now() - interval '3 days' + interval '5 minutes'),
  (${CONV}, 'wamid.FECHA.3', 'entrante', 'text', 'Ayer escribí', now() - interval '1 day'),
  (${CONV}, 'wamid.FECHA.4', 'entrante', 'text', 'Hoy escribo', now());`);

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
const ctx = await nav.newContext({ viewport: { width: 1400, height: 1000 }, timezoneId: "America/El_Salvador" });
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

console.log("── la lista de chats ──");
es("tiene el separador «Hoy»", await p.locator('.bandeja-lista [data-separador-dia="Hoy"]').count(), 1);
await p.locator(`button.row[data-conv="${CONV}"]`).click();
await p.waitForTimeout(1500);

console.log("── la conversación ──");
const enHilo = await p.locator(`[data-hilo="${CONV}"] [data-separador-dia]`).allInnerTexts();
es("un separador por día, en orden", enHilo.length, 3);
es("el último es «Hoy»", enHilo[enHilo.length - 1], "Hoy");
es("el del medio es «Ayer»", enHilo[1], "Ayer");
es("el primero nombra el día de la semana", /^[A-ZÁÉÍÓÚ][a-záéíóú]+,? \d{1,2} de [a-z]+$/.test(enHilo[0] ?? ""), true);
const pie = (await p.locator(`[data-hilo="${CONV}"]`).innerText()).split("\n").join(" ");
es("la burbuja lleva la fecha junto a la hora", /\d{1,2}[- ][a-z]{3}\.? · \d{1,2}:\d{2}/.test(pie), true);
await p.screenshot({ path: `${process.env.SP ?? os.tmpdir()}/fechas-en-el-chat.png` });

es("sin errores en la página", errores, []);
await nav.close();
limpiar();
console.log(f ? `\n${f} falla(s)` : "\ntodo bien");
process.exit(f ? 1 : 0);
