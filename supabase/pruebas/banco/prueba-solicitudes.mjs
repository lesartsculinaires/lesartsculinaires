/**
 * «Solicitudes» en el Inbox, como en Instagram y Messenger (14/12/2026).
 *
 * El primer mensaje de alguien nuevo por Instagram o Messenger que NO viene de
 * un anuncio va a la pestaña «Solicitudes»; lo que viene de un anuncio queda en
 * la bandeja principal, con el anuncio leído del `referral` de Meta. Sale de
 * Solicitudes al aceptarla o al contestarle.
 *
 *     node supabase/pruebas/banco/prueba-solicitudes.mjs
 *
 * Necesita el banco armado (`armar.sh`) y la aplicación corriendo en 3142.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { chromium } from "playwright";

const BANCO = "/home/user/lesartsculinaires/supabase/pruebas/banco";
const APP = "http://127.0.0.1:3142";
const SECRETO = "secreto-de-prueba";
const SP = process.env.SP ?? os.tmpdir();
const CUENTA = "17841400000000001";

const sql = (q) => {
  const ruta = path.join(os.tmpdir(), `solicitudes-${process.pid}-${Math.random()}.sql`);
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

const BASE = "17841499" + String(Date.now()).slice(-7);
const igsid = (n) => `${BASE}${n}`;

const mandar = async (id, texto, referral = null) => {
  const marca = Date.now();
  const cuerpo = {
    object: "instagram",
    entry: [{
      id: CUENTA,
      time: marca,
      messaging: [{
        sender: { id },
        recipient: { id: CUENTA },
        timestamp: marca,
        message: { mid: `mid.${id}.${marca}.${Math.random()}`, text: texto, ...(referral ? { referral } : {}) },
      }],
    }],
  };
  const crudo = JSON.stringify(cuerpo);
  const firma = crypto.createHmac("sha256", SECRETO).update(crudo).digest("hex");
  const r = await fetch(`${APP}/api/instagram/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=" + firma },
    body: crudo,
  });
  await new Promise((s) => setTimeout(s, 700));
  return r.status;
};

const ANUNCIO = {
  type: "OPEN_THREAD",
  ad_id: "120253803928120131",
  source: "ADS",
  ads_context_data: { ad_title: "CURSO CORTO DE PASTELERÍA", photo_url: "https://scontent.example/anuncio.png" },
};

const conv = (id) => sql(`select id from conversaciones where canal = 'instagram' and identificador = '${id}'`);
const solicitud = (id) => sql(`select solicitud from conversaciones where canal = 'instagram' and identificador = '${id}'`);

const limpiar = () => sql(`
  delete from mensajes where conversacion_id in (select id from conversaciones where canal = 'instagram' and identificador like '${BASE}%');
  delete from oportunidades where cliente_id in (select cliente_id from conversaciones where canal = 'instagram' and identificador like '${BASE}%');
  delete from conversaciones where canal = 'instagram' and identificador like '${BASE}%';
`);

const nav = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });
try {
  console.log("── 1. QUÉ ES UNA SOLICITUD ──");
  es("el webhook contesta 200", await mandar(igsid(1), "Hola, buenas tardes"), 200);
  es("PERSONA NUEVA SIN ANUNCIO: VA A SOLICITUDES", solicitud(igsid(1)), "t");

  await mandar(igsid(2), "¿Cuánto cuesta el curso corto?", ANUNCIO);
  es("DESDE UN ANUNCIO: QUEDA EN LA BANDEJA PRINCIPAL", solicitud(igsid(2)), "f");
  es("y el anuncio quedó leído en el mensaje",
     sql(`select origen->>'red' || '|' || (origen->>'titular') || '|' || (origen->>'campana') from mensajes where conversacion_id = ${conv(igsid(2))}`),
     "anuncio|CURSO CORTO DE PASTELERÍA|120253803928120131");

  await mandar(igsid(1), "¿Siguen ahí?");
  es("un segundo mensaje no la cambia: sigue siendo solicitud", solicitud(igsid(1)), "t");

  // Alguien que ya es cliente con un lead de antes no es solicitud.
  await mandar(igsid(3), "Primera vez");
  sql(`update conversaciones set solicitud = false where id = ${conv(igsid(3))};
       delete from mensajes where conversacion_id = ${conv(igsid(3))};
       insert into oportunidades (cliente_id, fecha_registro, created_at) select cliente_id, current_date, now() - interval '30 days' from conversaciones where id = ${conv(igsid(3))};`);
  await mandar(igsid(3), "Hola otra vez");
  es("UN CLIENTE QUE YA CONOCEMOS NO ES SOLICITUD", solicitud(igsid(3)), "f");

  console.log("\n── 2. CONTESTAR LA ACEPTA ──");
  await mandar(igsid(4), "Hola");
  es("entra como solicitud", solicitud(igsid(4)), "t");
  sql(`insert into mensajes (conversacion_id, direccion, tipo, texto, enviado_por) values (${conv(igsid(4))}, 'saliente', 'text', 'Hola, ¿en qué te ayudo?', '11111111-0000-0000-0000-000000000001')`);
  es("AL CONTESTARLE SALE DE SOLICITUDES", solicitud(igsid(4)), "f");
  await mandar(igsid(5), "Hola");
  sql(`insert into mensajes (conversacion_id, direccion, tipo, texto, privado, enviado_por) values (${conv(igsid(5))}, 'saliente', 'text', 'nota', true, '11111111-0000-0000-0000-000000000001')`);
  es("una nota interna no la acepta", solicitud(igsid(5)), "t");

  console.log("\n── 3. EN PANTALLA ──");
  const jwt = fs.readFileSync(`${BANCO}/jwt-jefa.txt`, "utf8").trim();
  const sub = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString()).sub;
  const galleta = "base64-" + Buffer.from(JSON.stringify({
    access_token: jwt, token_type: "bearer", expires_in: 86400,
    expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: "x",
    user: { id: sub, email: "jefa@lac.test" },
  })).toString("base64");
  const ctx = await nav.newContext({ viewport: { width: 1400, height: 1000 } });
  await ctx.addCookies([{ name: "sb-127-auth-token", value: galleta, domain: "127.0.0.1", path: "/" }]);
  const p = await ctx.newPage();
  const errores = [];
  p.on("pageerror", (e) => errores.push(e.message));
  await p.goto(`${APP}/?mod=Inbox`, { waitUntil: "networkidle" });
  const cerrar = p.getByRole("button", { name: /^(Cerrar|Close)$/ });
  if (await cerrar.count()) await cerrar.first().click();
  const pestana = p.locator("[data-pestana-solicitudes]");
  await pestana.waitFor({ timeout: 20000 });
  const total = Number(sql("select count(*) from conversaciones where solicitud and not archivada"));
  es("LA PESTAÑA «SOLICITUDES» CUENTA LAS QUE HAY", Number(await pestana.locator("[data-solicitudes]").getAttribute("data-solicitudes")), total);

  const nombre1 = conv(igsid(1));
  const nombre2 = conv(igsid(2));
  const buscarFila = (id) => p.locator(`button.row[data-conv="${id}"]`);
  await p.waitForTimeout(800);
  es("en «Activas» NO está la solicitud", await buscarFila(nombre1).count(), 0);
  es("en «Activas» SÍ está el del anuncio", await buscarFila(nombre2).count() >= 1, true);

  await pestana.click();
  await p.waitForTimeout(800);
  es("EN «SOLICITUDES» ESTÁ LA SOLICITUD", await buscarFila(nombre1).count(), 1);
  es("y no el del anuncio", await buscarFila(nombre2).count(), 0);
  await buscarFila(nombre1).first().click();
  const aviso = p.locator("[data-aviso-solicitud]");
  await aviso.waitFor({ timeout: 10000 });
  es("el chat abierto avisa que es una solicitud", await aviso.count(), 1);
  await p.screenshot({ path: path.join(SP, "solicitudes.png") });
  await aviso.locator("[data-aceptar-solicitud]").click();
  await p.waitForFunction(() => !document.querySelector("[data-aviso-solicitud]"), null, { timeout: 15000 });
  es("«ACEPTAR» LA PASA A LA BANDEJA", solicitud(igsid(1)), "f");
  es("y sale de la pestaña", await buscarFila(nombre1).count(), 0);
  es("sin errores en la página", errores, []);
  await ctx.close();
} finally {
  await nav.close();
  limpiar();
}

console.log(f ? `\n${f} fallaron` : "\nTodo bien.");
process.exit(f ? 1 : 0);
