/**
 * La cuenta de la marca junto a cada red en la bandeja (17/12/2026).
 *
 * Pedido para los videos de la revisión de Meta: que junto a «Instagram» se
 * vea el @usuario de la marca y junto a «Messenger» el nombre de su Página.
 *
 * Necesita el banco armado (`armar.sh`), el Meta de mentira en 3144 y la
 * aplicación en 3142 con las variables de `env-banco` (INSTAGRAM_GRAPH_URL y
 * MESSENGER_GRAPH_URL apuntando a 3144).
 */
import { chromium } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";

const sql = (q) => {
  const ruta = path.join(os.tmpdir(), `prueba-cuentas-${process.pid}.sql`);
  fs.writeFileSync(ruta, q, "utf8");
  fs.chmodSync(ruta, 0o644);
  try {
    return execSync(`su postgres -c "psql -h /tmp -p 5511 -d crm -A -t -q -f ${ruta}" 2>&1`, { encoding: "utf8" }).trim();
  } finally {
    fs.rmSync(ruta, { force: true });
  }
};

/*
 * Messenger pregunta por la Página que recibió el último mensaje (17/12/2026):
 * se deja uno reciente, a la Página del banco.
 */
const PSID = "7700000000000991";
const limpiar = () =>
  sql(`delete from public.mensajes where conversacion_id in (select id from public.conversaciones where identificador = '${PSID}');
       delete from public.conversaciones where identificador = '${PSID}';`);
limpiar();
sql(`insert into public.conversaciones (identificador, nombre_perfil, canal, ultimo_mensaje_en, ultimo_texto)
       values ('${PSID}', 'Cuenta de la marca', 'messenger', now(), 'Hola');
     insert into public.mensajes (conversacion_id, wa_id, direccion, tipo, texto, creado_en, payload)
       select id, 'm_cuenta_de_la_marca', 'entrante', 'text', 'Hola', now(),
              '{"recipient": {"id": "107321267900000"}, "sender": {"id": "${PSID}"}}'::jsonb
         from public.conversaciones where identificador = '${PSID}';`);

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
await p.locator('[data-cuenta-canal="instagram"]').waitFor({ timeout: 15000 }).catch(() => {});

console.log("── la cuenta de la marca junto a cada red ──");
const de = async (canal) =>
  (await p.locator(`[data-cuenta-canal="${canal}"]`).count())
    ? (await p.locator(`[data-cuenta-canal="${canal}"]`).innerText()).trim()
    : null;

es("Instagram muestra el @usuario de la marca", await de("instagram"), "@lesarts_banco");
es("Messenger muestra el @usuario de la Página que recibe los mensajes", await de("messenger"), "@lesartsculinaires.banco");
es("WhatsApp no muestra nada nuevo", await de("whatsapp"), null);
es(
  "la cuenta va en la misma fila que la red",
  (await p.locator('[data-canal-seccion="instagram"]').innerText()).includes("@lesarts_banco"),
  true,
);

await p.locator('[data-canal-seccion="instagram"]').screenshot({
  path: (process.env.SP ?? os.tmpdir()) + "/cuentas-fila-instagram.png",
});
await p.locator('[role="list"]').first().screenshot({
  path: (process.env.SP ?? os.tmpdir()) + "/cuentas-de-la-marca.png",
});

console.log("── en inglés también ──");
await p.locator("button", { hasText: /^EN$/ }).first().click().catch(() => {});
await p.waitForTimeout(1200);
es("sigue el @usuario con el CRM en inglés", await de("instagram"), "@lesarts_banco");

es("sin errores en la página", errores, []);
await nav.close();
limpiar();
console.log(f ? `\n${f} falla(s)` : "\ntodo bien");
process.exit(f ? 1 : 0);
