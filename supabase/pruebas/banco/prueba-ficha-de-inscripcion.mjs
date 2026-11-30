/**
 * La ficha del link de registro con la estructura que pidió la escuela (30/11/2026).
 *
 *     node supabase/pruebas/banco/prueba-ficha-de-inscripcion.mjs
 *
 * Alumno · Contacto · DUI · Correo · Dirección · Horario · Método de pago ·
 * Monto de pago · Promoción · Fecha de pago · Solicita · Medio de inscripción
 *
 * 1. La ficha del lead tiene los campos nuevos, con opciones de un clic, y se
 *    guardan desde la pantalla.
 * 2. Sin datos, el botón del link avisa qué falta.
 * 3. El recibo trae las doce líneas, en ese orden y con esos valores.
 *
 * Necesita el banco armado (`armar.sh`), la migración 20261210120000 y la
 * aplicación corriendo en el 3142.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { chromium } from "playwright";

const BANCO = "/home/user/lesartsculinaires/supabase/pruebas/banco";
const APP = "http://127.0.0.1:3142";
const SP = process.env.SP ?? os.tmpdir();

const sql = (q) => {
  const ruta = path.join(os.tmpdir(), `prueba-ficha-${process.pid}-${Math.random()}.sql`);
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

if (sql(`select count(*) from information_schema.columns where table_name='vw_pipeline' and column_name in ('dui','direccion','metodo_pago','monto_pago','fecha_pago','solicita');`) !== "6") {
  console.error("Falta la migración 20261210120000_ficha_de_inscripcion.sql.");
  process.exit(1);
}

const CLIENTE = "Ana Paola Ficha PRUEBA";
const CODIGO = "FIC-0001";
const TOKEN = "pruebaFICHA" + "F".repeat(28);

const limpiar = () =>
  sql(`
    delete from public.enlaces_pago where oportunidad_id in (select id from public.oportunidades where codigo = '${CODIGO}');
    delete from public.oportunidades where codigo = '${CODIGO}';
    delete from public.contactos_canal where cliente_id in (select id from public.clientes where nombre = '${CLIENTE}');
    delete from public.clientes where nombre = '${CLIENTE}';
  `);
limpiar();

sql(`
  insert into public.clientes (nombre, telefono, correo) values ('${CLIENTE}', '78970259', 'paola.prueba@example.com');
  insert into public.oportunidades (codigo, cliente_id, vendedor_id, etapa_id, fecha_registro, valor_oportunidad, canal_id)
  select '${CODIGO}', c.id,
         (select id from public.vendedores where activo order by id limit 1),
         (select id from public.etapas order by orden limit 1),
         current_date, 750,
         (select id from public.canales where nombre ilike 'whatsapp' limit 1)
    from public.clientes c where c.nombre = '${CLIENTE}';
  insert into public.enlaces_pago (token, oportunidad_id, vence_en)
  select '${TOKEN}', id, now() + interval '30 days' from public.oportunidades where codigo = '${CODIGO}';
`);

const jwt = fs.readFileSync(`${BANCO}/jwt-jefa.txt`, "utf8").trim();
const sub = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString()).sub;
const galleta =
  "base64-" +
  Buffer.from(
    JSON.stringify({
      access_token: jwt, token_type: "bearer", expires_in: 86400,
      expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: "x",
      user: { id: sub, email: "jefa@lac.test" },
    }),
  ).toString("base64");

const nav = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });
const ctx = await nav.newContext({ viewport: { width: 1500, height: 1050 } });
await ctx.addCookies([{ name: "sb-127-auth-token", value: galleta, domain: "127.0.0.1", path: "/" }]);
await ctx.addInitScript((h) => {
  try { localStorage.setItem("lac.reservas.visto", h); } catch {}
}, new Date().toLocaleDateString("en-CA", { timeZone: "America/El_Salvador" }));
const p = await ctx.newPage();
const errores = [];
p.on("pageerror", (e) => errores.push(e.message));
const texto = async (pg = p) => (await pg.evaluate(() => document.body.innerText)).replace(/\s+/g, " ");

try {
  // ════════════════════════════════════════════════════════════════════
  console.log("── 1. LA FICHA DEL LEAD ──");
  // ════════════════════════════════════════════════════════════════════
  await p.goto(`${APP}/?mod=x`, { waitUntil: "networkidle" });
  await p.waitForTimeout(2500);
  const cerrar = p.getByRole("button", { name: /^(Cerrar|Close)$/ });
  if (await cerrar.count()) await cerrar.first().click();
  await p.locator('aside button[data-mod="Clientes"]').click();
  await p.waitForTimeout(2000);
  await p.getByPlaceholder(/Buscar/).first().fill("Ficha PRUEBA");
  await p.waitForTimeout(1500);
  await p.getByText(CLIENTE, { exact: false }).first().click();
  await p.waitForTimeout(2000);

  {
    const t = await texto();
    for (const campo of ["DUI", "Dirección", "Método de pago", "Monto de pago", "Fecha de pago", "Solicita"]) {
      es(`está el campo «${campo}»`, t.includes(campo), true);
    }
    es(
      "el botón avisa qué falta",
      /A este lead le falta: DUI, dirección, horario, método de pago, fecha de pago, qué solicita/.test(t),
      true,
    );
  }

  // El método de pago se elige con un clic.
  const metodo = p.locator('input[placeholder="Ej.: Link de pago"]');
  await metodo.click();
  await p.waitForTimeout(400);
  await p.getByRole("button", { name: "Link de pago", exact: true }).click();
  await p.waitForTimeout(300);
  es("un clic pone «Link de pago»", await metodo.inputValue(), "Link de pago");
  await metodo.blur();

  const dui = p.locator('input[placeholder="00000000-0"]');
  await dui.fill("04909390-1");
  await dui.blur();
  await p.waitForTimeout(500);

  await p.getByRole("button", { name: /Guardar cambios/ }).first().click();
  await p.waitForTimeout(1200);
  const confirmar = p.getByRole("button", { name: /^Guardar$|Confirmar|Aceptar/ });
  if (await confirmar.count()) await confirmar.first().click();
  await p.waitForTimeout(2500);
  await p.screenshot({ path: `${SP}/ficha-1-lead.png` });

  es(
    "SE GUARDARON DESDE LA PANTALLA",
    sql(`select coalesce(o.metodo_pago,'∅') || '|' || coalesce(c.dui,'∅') from public.oportunidades o join public.clientes c on c.id=o.cliente_id where o.codigo='${CODIGO}';`),
    "Link de pago|04909390-1",
  );

  // ════════════════════════════════════════════════════════════════════
  console.log("\n── 2. EL RECIBO, CON LA ESTRUCTURA PEDIDA ──");
  // ════════════════════════════════════════════════════════════════════
  sql(`
    update public.clientes set direccion = 'San Salvador' where nombre = '${CLIENTE}';
    update public.oportunidades set
      horario = 'MIERCOLES de 8:00 a 12:00 pm (enero 2027)',
      monto_pago = 187.50,
      descuento_promocion = 'aplicado 25 % de descuento',
      fecha_pago = '2026-11-20',
      solicita = 'Factura consumidor final'
    where codigo = '${CODIGO}';
  `);

  const recibo = await ctx.newPage();
  await recibo.goto(`${APP}/registro/${TOKEN}`, { waitUntil: "networkidle" });
  await recibo.waitForTimeout(1000);
  const t = await texto(recibo);
  await recibo.screenshot({ path: `${SP}/ficha-2-recibo.png`, fullPage: true });

  const lineas = [
    ["Alumno:", CLIENTE],
    ["Contacto:", "78970259"],
    ["DUI:", "04909390-1"],
    ["Correo:", "paola.prueba@example.com"],
    ["Dirección:", "San Salvador"],
    ["Horario:", "MIERCOLES de 8:00 a 12:00 pm (enero 2027)"],
    ["Método de pago:", "Link de pago"],
    ["Monto de pago:", "$187.50"],
    ["Promoción:", "aplicado 25 % de descuento"],
    ["Fecha de pago:", "20-11-2026"],
    ["Solicita:", "Factura consumidor final"],
    ["Medio de inscripción:", "WHATSAPP"],
  ];
  for (const [etiqueta, valor] of lineas) {
    es(`«${etiqueta} ${valor}»`, t.includes(`${etiqueta} ${valor}`), true);
  }
  const posiciones = lineas.map(([e]) => t.indexOf(e));
  es("Y EN ESE ORDEN", posiciones.every((x, i) => x >= 0 && (i === 0 || x > posiciones[i - 1])), true);
  es("el código sigue arriba como referencia", t.includes(CODIGO), true);
  await recibo.close();

  // Sin monto de pago, el de la venta cerrada.
  sql(`update public.oportunidades set monto_pago = null where codigo = '${CODIGO}';`);
  const r2 = await ctx.newPage();
  await r2.goto(`${APP}/registro/${TOKEN}`, { waitUntil: "networkidle" });
  es("sin monto de pago, muestra la venta cerrada", (await texto(r2)).includes("Monto de pago: $750"), true);
  await r2.close();

  es("sin errores en la página", errores, []);
} finally {
  await nav.close();
  limpiar();
}

console.log(f ? `\n${f} fallaron` : "\nTodo bien");
process.exit(f ? 1 : 0);
