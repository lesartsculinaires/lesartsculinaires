/**
 * Una llamada nueva aparece aunque haya una vieja colgada y el websocket esté
 * caído (14/12/2026).
 *
 * Lo que pasó: la llamada del 14/12 a las 11:21 quedó en «sonando» porque el
 * aviso de corte de Meta nunca llegó. La tarjeta la escondía por vieja, pero
 * la pregunta de cada tres segundos la seguía devolviendo y la pantalla se
 * quedaba agarrada a ella: una llamada nueva que no llegaba por websocket no
 * aparecía nunca.
 *
 *     node supabase/pruebas/banco/prueba-llamada-colgada.mjs
 *
 * Necesita el banco armado (`armar.sh`) y la aplicación corriendo en 3142.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { chromium } from "playwright";

const SP = process.env.SP ?? os.tmpdir();
const sql = (q) => {
  const ruta = path.join(os.tmpdir(), `prueba-colgada-${process.pid}-${Math.random()}.sql`);
  fs.writeFileSync(ruta, q, "utf8");
  fs.chmodSync(ruta, 0o644);
  try {
    return execSync(`su postgres -c "psql -h /tmp -p 5511 -d crm -A -t -q -f ${ruta}" 2>&1`, { encoding: "utf8" }).trim();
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

const YO = "11111111-0000-0000-0000-000000000001"; // Ale
const TEL = "50377001122";
const MIA = sql(`select id from public.vendedores where usuario_id = '${YO}'`);

const limpiar = () =>
  sql(`
    delete from public.llamadas where call_id like 'wacid.COLGADA%';
    delete from public.mensajes where conversacion_id in (select id from public.conversaciones where telefono = '${TEL}');
    delete from public.conversaciones where telefono = '${TEL}';
  `);
limpiar();

sql(`insert into public.conversaciones (telefono, nombre_perfil, vendedor_id, ultimo_texto)
     values ('${TEL}', 'Cliente Que Llama', ${MIA}, 'Hola');`);
const CONV = sql(`select id from public.conversaciones where telefono = '${TEL}'`);

const llamada = (callId, haceMinutos) =>
  sql(`insert into public.llamadas
         (call_id, conversacion_id, telefono, vendedor_id, nombre, direccion, estado, sdp_remoto, sdp_tipo, creado_en)
       values ('${callId}', ${CONV}, '${TEL}', ${MIA}, 'Cliente Que Llama', 'entrante', 'sonando',
               'v=0' || chr(13) || chr(10) || 'o=- 1 1 IN IP4 0.0.0.0', 'offer', now() - interval '${haceMinutos} minutes');`);

const jwt = fs.readFileSync("/home/user/lesartsculinaires/supabase/pruebas/banco/jwt-ale.txt", "utf8").trim();
const galleta =
  "base64-" +
  Buffer.from(
    JSON.stringify({
      access_token: jwt, token_type: "bearer", expires_in: 86400,
      expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: "x",
      user: { id: YO, email: "ale@lac.test" },
    }),
  ).toString("base64");

const nav = await chromium.launch({
  executablePath: "/opt/pw-browsers/chromium",
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
});
try {
  const ctx = await nav.newContext({ viewport: { width: 1500, height: 1050 }, permissions: ["microphone"] });
  await ctx.addCookies([{ name: "sb-127-auth-token", value: galleta, domain: "127.0.0.1", path: "/" }]);
  await ctx.addInitScript((h) => {
    try { localStorage.setItem("lac.reservas.visto", h); } catch {}
  }, new Date().toISOString().slice(0, 10));

  // El websocket CAÍDO: como cuando el proxy de la oficina corta el socket.
  let socketsCortados = 0;
  await ctx.routeWebSocket(/realtime/, (ws) => {
    socketsCortados++;
    ws.close();
  });

  const p = await ctx.newPage();
  const errores = [];
  p.on("pageerror", (e) => errores.push(e.message));
  const tarjeta = p.locator('[aria-label="Llamada de WhatsApp"]');

  console.log("── 1. UNA LLAMADA VIEJA QUEDÓ «SONANDO» ──");
  llamada("wacid.COLGADA.VIEJA", 30);
  await p.goto("http://127.0.0.1:3142/", { waitUntil: "networkidle" });
  const cerrar = p.getByRole("button", { name: /^(Cerrar|Close)$/ });
  if (await cerrar.count()) await cerrar.first().click();
  await p.waitForTimeout(5000);
  es("el websocket está caído de verdad", socketsCortados > 0, true);
  es("la vieja no suena en pantalla", await tarjeta.count(), 0);

  console.log("\n── 2. ENTRA UNA NUEVA, SIN AVISO POR WEBSOCKET ──");
  llamada("wacid.COLGADA.NUEVA", 0);
  const t0 = Date.now();
  await tarjeta.waitFor({ timeout: 15_000 }).catch(() => {});
  const tardo = Math.round((Date.now() - t0) / 100) / 10;
  console.log(`   (apareció en ${tardo} s)`);
  es("APARECE EL CUADRO DE LA LLAMADA NUEVA", await tarjeta.count(), 1);
  es("con el botón «Contestar»", await p.getByRole("button", { name: "Contestar" }).count() >= 1, true);
  es("y dice quién llama", (await tarjeta.innerText().catch(() => "")).includes("Cliente Que Llama"), true);
  es("en menos de 10 segundos", tardo < 10, true);
  await p.screenshot({ path: path.join(SP, "llamada-colgada-nueva.png") });
  es("sin errores en la página", errores, []);
} finally {
  await nav.close();
  limpiar();
}

console.log(f ? `\n${f} fallaron` : "\nTodo bien.");
process.exit(f ? 1 : 0);
