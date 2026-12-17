/**
 * «Principal», «General» y «Solicitudes ocultas» en la sección de Instagram
 * (17/12/2026).
 *
 * Necesita el banco armado (`armar.sh`), el Meta de mentira en 3144 (con la
 * carpeta de ocultas) y la aplicación en 3142 con las variables de
 * `env-banco`.
 */
import { chromium } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";

const sql = (q) => {
  const ruta = path.join(os.tmpdir(), `prueba-ocultas-${process.pid}-${Math.random()}.sql`);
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

const NUEVA = "17841488800000771";
const CONTESTADA = "17841488800000772";
const limpiar = () =>
  sql(`
    delete from public.mensajes where wa_id like 'aWdfZAmid_oculta%'
       or conversacion_id in (select id from public.conversaciones where identificador in ('${NUEVA}','${CONTESTADA}'));
    delete from public.conversaciones where identificador in ('${NUEVA}','${CONTESTADA}');
    delete from public.revision_ocultas;
  `);
limpiar();
await fetch("http://127.0.0.1:3144/__ocultas-falla", { method: "POST" }).then(async (r) => {
  // Se deja apagada la falla, venga como venga.
  if ((await r.json()).falla) await fetch("http://127.0.0.1:3144/__ocultas-falla", { method: "POST" });
});

const fila = (ident) =>
  sql(`select c.id || '|' || c.solicitud || '|' || c.solicitud_oculta || '|' ||
              (select count(*) from public.mensajes m where m.conversacion_id = c.id)
         from public.conversaciones c where c.canal = 'instagram' and c.identificador = '${ident}'`);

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
const SP = process.env.SP ?? os.tmpdir();
const filaConv = (id) => p.locator(`button.row[data-conv="${id}"]`);

await p.goto("http://127.0.0.1:3142/?mod=x", { waitUntil: "networkidle" });
await p.waitForTimeout(2500);
await p.locator('aside button[data-mod="Inbox"]').click();
await p.waitForTimeout(2000);

console.log("── sin Instagram abierto no hay pestañas nuevas ──");
es("no está «General» con todos los canales", await p.locator("[data-pestana-general]").count(), 0);
es("no está «Solicitudes ocultas»", await p.locator("[data-pestana-ocultas]").count(), 0);

console.log("── al abrir Instagram ──");
await p.locator('[data-canal-seccion="instagram"]').click();
await p.locator("[data-pestana-ocultas]").waitFor({ timeout: 10000 });
es("está «General»", await p.locator("[data-pestana-general]").count(), 1);
es("está «Solicitudes ocultas»", await p.locator("[data-pestana-ocultas]").count(), 1);
{
  const t = (await p.evaluate(() => document.body.innerText)).replace(/\s+/g, " ");
  es("«Activas» se llama «Principal» en Instagram", t.includes("Principal"), true);
}

// La revisión con Meta corre sola al abrir Instagram.
let nueva = "";
for (let i = 0; i < 30 && !nueva; i++) {
  await p.waitForTimeout(500);
  nueva = fila(NUEVA);
}
const [idNueva, solNueva, ocuNueva, msjNueva] = nueva.split("|");
es("trajo el chat oculto nuevo con sus 2 mensajes", msjNueva, "2");
es("y quedó como solicitud oculta", `${solNueva}|${ocuNueva}`, "true|true");
es(
  "en modo «Mi respuesta» y sin el agente: no le contesta solo a algo filtrado como spam",
  sql(`select coalesce(agente_modo,'-') || '|' || coalesce(agente_activo,false) from public.conversaciones where id = ${Number(idNueva)}`),
  "manual|false",
);
const [idContestada, , ocuContestada] = fila(CONTESTADA).split("|");
es("el que la marca ya contestó no se esconde", ocuContestada, "false");
es("quedó anotada la revisión", sql(`select ok || '|' || encontradas || '|' || nuevas from public.revision_ocultas order by id desc limit 1`), "true|2|2");

// La bandeja se recarga sola cuando hay nuevas.
await p.waitForTimeout(2500);
es("el contador de ocultas dice 1", await p.locator("[data-ocultas]").getAttribute("data-ocultas").catch(() => null), "1");

console.log("── Principal: la oculta no está ──");
es("no aparece en Principal", await filaConv(idNueva).count(), 0);

console.log("── Solicitudes: tampoco (tiene su pestaña) ──");
await p.locator("[data-pestana-solicitudes]").click();
await p.waitForTimeout(600);
es("no aparece en Solicitudes", await filaConv(idNueva).count(), 0);

console.log("── General: todo Instagram junto ──");
await p.locator('[data-canal-seccion="instagram"]').click().catch(() => {});
if (!(await p.locator("[data-pestana-general]").count())) await p.locator('[data-canal-seccion="instagram"]').click();
await p.locator("[data-pestana-general]").click();
await p.waitForTimeout(600);
es("está la oculta", await filaConv(idNueva).count(), 1);
es("y la contestada", await filaConv(idContestada).count(), 1);
{
  const canales = await p.locator("button.row[data-conv]").count();
  const igTotal = Number(sql(`select count(*) from public.conversaciones where canal = 'instagram'`));
  es("son todas las de Instagram, archivadas y solicitudes incluidas", canales, igTotal);
}

console.log("── Solicitudes ocultas ──");
await p.locator("[data-pestana-ocultas]").click();
await p.waitForTimeout(600);
es("está la oculta", await filaConv(idNueva).count(), 1);
es("no está la contestada", await filaConv(idContestada).count(), 0);
{
  const linea = await p.locator("[data-revision-ocultas]").innerText();
  es("dice qué contestó Meta", /Revisado con Meta .* 2 en la carpeta de ocultas/.test(linea.replace(/\s+/g, " ")), true);
}
await p.screenshot({ path: `${SP}/ocultas-lista.png` });

// La tarjeta del canal (se abre al tocar la sección) empuja la lista: se cierra.
await p.locator('button[aria-label="Cerrar"]').first().click().catch(() => {});
await p.waitForTimeout(400);
await filaConv(idNueva).click();
await p.waitForTimeout(1200);
{
  const aviso = await p.locator("[data-aviso-solicitud]").innerText().catch(() => "");
  es("el chat avisa «Solicitud oculta»", aviso.includes("Solicitud oculta"), true);
}
await p.screenshot({ path: `${SP}/ocultas-chat.png` });
await p.locator("[data-aceptar-solicitud]").click();
await p.waitForTimeout(1500);
es("«Aceptar» la saca de solicitudes y de ocultas", fila(NUEVA).split("|").slice(1, 3).join("|"), "false|false");

console.log("── «Buscar ahora» no duplica ni la vuelve a esconder ──");
await p.locator("[data-buscar-ocultas]").click();
await p.waitForTimeout(3000);
es("siguen 2 mensajes y sigue aceptada", fila(NUEVA).split("|").slice(1).join("|"), "false|false|2");
es("son dos revisiones anotadas", sql(`select count(*) from public.revision_ocultas`), "2");

console.log("── si Meta no las entrega, se dice ──");
await fetch("http://127.0.0.1:3144/__ocultas-falla", { method: "POST" });
await p.locator("[data-buscar-ocultas]").click();
await p.waitForTimeout(3000);
{
  const linea = (await p.locator("[data-revision-ocultas]").innerText()).replace(/\s+/g, " ");
  es("muestra el error de Meta", linea.includes("Meta no entregó las ocultas") && linea.includes("Invalid folder"), true);
}
await fetch("http://127.0.0.1:3144/__ocultas-falla", { method: "POST" });

console.log("── en inglés ──");
await p.locator("button", { hasText: /^EN$/ }).first().click().catch(() => {});
await p.waitForTimeout(800);
{
  const t = (await p.evaluate(() => document.body.innerText)).replace(/\s+/g, " ");
  es("«Hidden requests» y «Primary»", t.includes("Hidden requests") && t.includes("Primary"), true);
}
await p.locator("button", { hasText: /^ES$/ }).first().click().catch(() => {});

es("sin errores en la página", errores, []);
await nav.close();
limpiar();
console.log(f ? `\n${f} falla(s)` : "\ntodo bien");
process.exit(f ? 1 : 0);
