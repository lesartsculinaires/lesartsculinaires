/**
 * Los mensajes de la persona destacada de la marca, de otro color y con su
 * nombre (17/12/2026): Alexandra en LAC, Raquel en HC.
 *
 * En el banco la usuaria se llama «Ale»: la prueba la renombra «Alexandra»
 * mientras corre y la deja como estaba. Necesita la aplicación en 3142 recién
 * arrancada (el servidor guarda una hora a quién destaca).
 */
import { chromium } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";

const sql = (q) => {
  const ruta = path.join(os.tmpdir(), `prueba-destacada-${process.pid}-${Math.random()}.sql`);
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

const ALE = "11111111-0000-0000-0000-000000000001";
const JEFA = "cccccccc-0000-0000-0000-000000000003";
const TEL = "50399887702";
const nombreAntes = sql(`select nombre from public.usuarios where id = '${ALE}'`);
const limpiar = () =>
  sql(`
    delete from public.mensajes where conversacion_id in (select id from public.conversaciones where telefono = '${TEL}');
    delete from public.conversaciones where telefono = '${TEL}';
    update public.usuarios set nombre = '${nombreAntes}' where id = '${ALE}';
  `);
limpiar();
sql(`update public.usuarios set nombre = 'Alexandra' where id = '${ALE}';`);

const CONV = sql(`
  insert into public.conversaciones (telefono, identificador, nombre_perfil, canal, ultimo_mensaje_en, ultimo_texto)
  values ('${TEL}', '${TEL}', 'Cliente con Alexandra', 'whatsapp', now(), 'Gracias')
  returning id;`).split("\n")[0];
sql(`insert into public.mensajes (conversacion_id, wa_id, direccion, tipo, texto, creado_en, enviado_por, privado) values
  (${CONV}, 'wamid.DEST.1', 'entrante', 'text', 'Hola, quiero info', now() - interval '5 minutes', null, false),
  (${CONV}, 'wamid.DEST.2', 'saliente', 'text', 'Hola, soy Alexandra', now() - interval '4 minutes', '${ALE}', false),
  (${CONV}, 'wamid.DEST.3', 'saliente', 'text', 'Te escribe dirección', now() - interval '3 minutes', '${JEFA}', false),
  (${CONV}, null, 'saliente', 'text', 'Nota de Alexandra', now() - interval '2 minutes', '${ALE}', true);`);

const jwt = fs.readFileSync("/home/user/lesartsculinaires/supabase/pruebas/banco/jwt-jefa.txt", "utf8").trim();
const galleta =
  "base64-" +
  Buffer.from(
    JSON.stringify({
      access_token: jwt, token_type: "bearer", expires_in: 86400,
      expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: "x",
      user: { id: JEFA, email: "jefa@lac.test" },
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
await p.locator(`button.row[data-conv="${CONV}"]`).click();
await p.waitForTimeout(1500);

// El primer fondo de color que hay subiendo desde el texto: el de la burbuja.
const fondo = async (texto) =>
  p.locator(`text=${texto}`).first().evaluate((el) => {
    for (let n = el; n; n = n.parentElement) {
      const c = getComputedStyle(n).backgroundColor;
      if (c && c !== "rgba(0, 0, 0, 0)" && c !== "transparent") return c;
    }
    return null;
  });

console.log("── los mensajes de Alexandra ──");
es("llevan su nombre arriba", await p.locator('[data-autor-destacado="Alexandra"]').count(), 1);
es("van en verde azulado", await fondo("Hola, soy Alexandra"), "rgb(14, 107, 92)");
es("los de otra persona del equipo, no", await p.locator('text=Te escribe dirección').locator("xpath=ancestor::div[1]").locator("[data-autor-destacado]").count(), 0);
es("y siguen con el color de siempre", (await fondo("Te escribe dirección")) !== "rgb(14, 107, 92)", true);
es("una nota interna de ella sigue siendo nota", (await fondo("Nota de Alexandra")) === "rgb(255, 246, 214)", true);
await p.screenshot({ path: `${process.env.SP ?? os.tmpdir()}/mensajes-destacados.png` });

es("sin errores en la página", errores, []);
await nav.close();
limpiar();
console.log(f ? `\n${f} falla(s)` : "\ntodo bien");
process.exit(f ? 1 : 0);
