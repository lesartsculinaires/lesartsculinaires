/**
 * «Conocimientos de Mathieu» (11/12/2026): aprobar o rechazar lo que el
 * aprendizaje diario deja pendiente (con el texto corregido), ver lo aprendido
 * por día, y buscar, editar, activar, desactivar y crear temas. Y quién entra.
 *
 *     node supabase/pruebas/banco/prueba-conocimientos-mathieu.mjs
 *
 * Necesita el banco armado (`armar.sh`) y la aplicación corriendo en 3142.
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
  const ruta = path.join(os.tmpdir(), `prueba-conoc-${process.pid}-${Math.random()}.sql`);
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
const como = (sub, q) => {
  const ruta = path.join(os.tmpdir(), `prueba-conoc-${process.pid}-${Math.random()}.sql`);
  fs.writeFileSync(ruta, `begin; set local role authenticated; set local request.jwt.claims = '{"sub":"${sub}","role":"authenticated"}'; ${q}; commit;`, "utf8");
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

const ALE = "11111111-0000-0000-0000-000000000001";
const HURI = "44444444-0000-0000-0000-000000000004";
const DIARIO = "Aprendido de las asesoras (diario)";

// Lo que dejó el aprendizaje diario, como en producción.
sql(`
  delete from agente_entrenadores where usuario_id in ('${ALE}', '${HURI}');
  delete from agente_aprendizaje_pendiente;
  delete from agente_conocimiento;
  insert into agente_conocimiento (tema, contenido, activo, orden) values
    ('${DIARIO}', E'Conocimiento que Mathieu aprende cada día de los chats.\\n\\n[11/12/2026]\\n- Datos para la inscripción: foto del DUI y nombre completo.\\n- Cursos cortos: por ahora NO hay descuento por varias personas.\\n\\n[10/12/2026]\\n- Barismo: el café de las prácticas está incluido.\\nEso no está sujeto a descuento.', true, 1),
    ('Diplomado Superior de Barismo y Extracción de Café', 'Seis meses, sábados y martes.', true, 10),
    ('Promociones vigentes', 'Viejo, no usar.', false, 20),
    ('Cursos cortos 2027', 'Bowls, Petit Four, Mixología 360.', true, 30);
  insert into agente_aprendizaje_pendiente (fecha, tema, contenido, razon) values
    ('2026-12-11', 'Bono de $100 en matrícula (diplomados)', 'Bono de $100 si se inscribe antes del 11 de diciembre.', 'Promoción con fechas distintas entre asesoras.'),
    ('2026-12-11', 'Membresía Priority Black (exalumnos)', '15% de descuento para exalumnos.', 'Es un descuento: hoy la regla de Mathieu es no dar promociones.');
`);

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
const abrir = async (quien) => {
  const ctx = await nav.newContext({ viewport: { width: 1400, height: 1000 } });
  await ctx.addCookies([{ name: "sb-127-auth-token", value: galleta(quien), domain: "127.0.0.1", path: "/" }]);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errores.push(e.message));
  p.on("dialog", (d) => void d.accept());
  await p.goto(`${APP}/?mod=Inbox`, { waitUntil: "networkidle" });
  const cerrar = p.getByRole("button", { name: /^(Cerrar|Close)$/ });
  if (await cerrar.count()) await cerrar.first().click();
  await p.waitForTimeout(1500);
  return p;
};

try {
  console.log("── 1. QUIÉN ENTRA ──");
  es("Huri (sin ser entrenadora ni admin) no puede leer", /Sin permiso/.test(como(HURI, "select count(*) from agente_conocimiento_listar()")), true);
  sql(`insert into agente_entrenadores (usuario_id) values ('${ALE}') on conflict do nothing`);
  es("ALE, ENTRENADORA DEL AGENTE, SÍ PUEDE (antes sólo los administradores)", como(ALE, "select count(*) from agente_conocimiento_listar()"), "4");
  es("y puede editar", como(ALE, "select agente_puede_conocimientos('editar')"), "t");

  let p = await abrir("huri");
  es("Huri no ve la fila en el Inbox", await p.locator("[data-fila-conocimientos]").count(), 0);
  await p.context().close();

  p = await abrir("ale");
  const fila = p.locator("[data-fila-conocimientos]");
  await fila.waitFor({ timeout: 20000 });
  es("Ale ve la fila «Conocimientos de Mathieu»", await fila.count(), 1);
  es("con los 2 por aprobar", await fila.locator("[data-pendientes-con]").getAttribute("data-pendientes-con"), "2");
  await p.context().close();

  console.log("\n── 2. PENDIENTES DE APROBACIÓN ──");
  p = await abrir("jefa");
  await p.locator("[data-fila-conocimientos]").click();
  await p.locator("[data-conocimientos]").waitFor({ timeout: 15000 });
  await p.locator("[data-pendiente]").first().waitFor({ timeout: 15000 });
  es("se ven los dos pendientes", await p.locator('[data-pendiente][data-estado="pendiente"]').count(), 2);
  const bono = p.locator("[data-pendiente]", { hasText: "Bono de $100" });
  es("cada uno con la razón", (await bono.locator("[data-razon]").innerText()).includes("fechas distintas"), true);
  await p.screenshot({ path: path.join(SP, "conocimientos-pendientes.png") });

  await bono.locator("[data-texto-pendiente]").fill("Bono de $100 en la matrícula si se inscribe antes del 20 de diciembre.");
  await bono.locator("[data-aprobar]").click();
  await p.locator('[data-aviso-con="ok"]').waitFor({ timeout: 15000 });
  es("APROBADO, CON EL TEXTO CORREGIDO",
     sql("select estado || '|' || contenido from agente_aprendizaje_pendiente where tema like 'Bono%'"),
     "aprobado|Bono de $100 en la matrícula si se inscribe antes del 20 de diciembre.");
  const hoy = sql("select to_char((now() at time zone 'America/El_Salvador')::date, 'DD/MM/YYYY')");
  es("Y PASÓ AL CONOCIMIENTO DIARIO, MARCADO «APROBADO»",
     sql(`select position(E'[${hoy} · aprobado]\\n- Bono de $100 en matrícula (diplomados): Bono de $100 en la matrícula si se inscribe antes del 20 de diciembre.' in contenido) > 0 from agente_conocimiento where tema = '${DIARIO}'`), "t");

  await p.locator("[data-pendiente]", { hasText: "Priority Black" }).locator("[data-rechazar]").click();
  await p.waitForFunction(() => document.querySelectorAll('[data-pendiente][data-estado="pendiente"]').length === 0, null, { timeout: 15000 });
  es("rechazado el otro", sql("select estado from agente_aprendizaje_pendiente where tema like 'Membres%'"), "rechazado");
  es("y no entró al conocimiento", sql(`select position('Priority' in contenido) from agente_conocimiento where tema = '${DIARIO}'`), "0");
  es("sin pendientes, el aviso de que no hay nada", await p.locator("[data-sin-pendientes]").count(), 1);
  await p.locator("[data-ver-revisados]").check();
  await p.locator('[data-pendiente][data-estado="aprobado"]').waitFor({ timeout: 15000 });
  es("con «ver revisados» aparecen los dos ya resueltos", await p.locator("[data-pendiente]").count(), 2);

  console.log("\n── 3. APRENDIDO CADA DÍA ──");
  await p.locator('[data-pestana-con="diario"]').click();
  await p.locator("[data-dia]").first().waitFor({ timeout: 10000 });
  const dias = await p.locator("[data-dia]").evaluateAll((xs) => xs.map((x) => x.getAttribute("data-dia")));
  const hoyIso = sql("select (now() at time zone 'America/El_Salvador')::date");
  es("separado por fecha, el más nuevo primero", dias, [...new Set([hoyIso, "2026-12-11", "2026-12-10"])].sort().reverse());
  es("lo aprobado lleva su marca", await p.locator('[data-punto="aprobado"]').count(), 1);
  const dia10 = p.locator('[data-dia="2026-12-10"] [data-punto]');
  es("una línea partida queda dentro de su punto", (await dia10.first().innerText()).includes("no está sujeto a descuento"), true);
  await p.screenshot({ path: path.join(SP, "conocimientos-diario.png") });

  console.log("\n── 4. TODOS LOS CONOCIMIENTOS ──");
  await p.locator('[data-pestana-con="todos"]').click();
  await p.locator("[data-tema]").first().waitFor({ timeout: 10000 });
  es("los desactivados no se ven al principio", await p.locator("[data-tema]").count(), 3);
  await p.locator("[data-con-apagados]").check();
  es("con «mostrar desactivados» están todos", await p.locator("[data-tema]").count(), 4);
  await p.locator("[data-buscar-con]").fill("barismo");
  es("buscar sin acentos ni mayúsculas encuentra el tema y lo del diario", await p.locator("[data-tema]").count(), 2);
  await p.locator("[data-buscar-con]").fill("");

  const idBarismo = sql("select id from agente_conocimiento where tema like 'Diplomado Superior de Barismo%'");
  await p.locator(`[data-editar="${idBarismo}"]`).click();
  await p.locator("[data-editor-contenido]").fill("Seis meses. Sábados 8:00 a 12:00 y martes 8:00 a 12:00.");
  await p.locator("[data-guardar-tema]").click();
  await p.locator(`[data-tema="${idBarismo}"]`).waitFor({ timeout: 15000 });
  es("EDITAR UN TEMA LO GUARDA", sql(`select contenido from agente_conocimiento where id=${idBarismo}`), "Seis meses. Sábados 8:00 a 12:00 y martes 8:00 a 12:00.");
  es("y queda quién lo editó", sql(`select editado_por from agente_conocimiento where id=${idBarismo}`), "cccccccc-0000-0000-0000-000000000003");

  await p.locator(`[data-activar="${idBarismo}"]`).click();
  await p.waitForFunction((id) => document.querySelector(`[data-tema="${id}"]`)?.getAttribute("data-activo") === "false", idBarismo, { timeout: 15000 });
  es("DESACTIVAR", sql(`select activo from agente_conocimiento where id=${idBarismo}`), "f");
  await p.locator(`[data-activar="${idBarismo}"]`).click();
  await p.waitForFunction((id) => document.querySelector(`[data-tema="${id}"]`)?.getAttribute("data-activo") === "true", idBarismo, { timeout: 15000 });
  es("y volver a activar", sql(`select activo from agente_conocimiento where id=${idBarismo}`), "t");

  await p.locator("[data-nuevo-tema]").click();
  await p.locator("[data-editor-tema]").fill("Estacionamiento");
  await p.locator("[data-editor-contenido]").fill("Hay parqueo gratis para alumnos frente al instituto.");
  await p.locator("[data-guardar-tema]").click();
  await p.locator("[data-tema]", { hasText: "Estacionamiento" }).waitFor({ timeout: 15000 });
  es("CREAR UN TEMA NUEVO", sql("select activo || '|' || contenido from agente_conocimiento where tema = 'Estacionamiento'"), "true|Hay parqueo gratis para alumnos frente al instituto.");

  await p.locator('[data-pestana-con="diario"]').click();
  await p.locator("[data-editar-diario]").click();
  await p.locator('[data-editor] [data-editor-tema]').waitFor({ timeout: 10000 });
  es("«Editar este texto» del diario abre su tema en «Todos»", await p.locator("[data-editor-tema]").inputValue(), DIARIO);
  await p.screenshot({ path: path.join(SP, "conocimientos-todos.png") });

  await p.locator("[data-volver-inbox]").click();
  await p.locator("[data-fila-conocimientos]").waitFor({ timeout: 10000 });
  es("volver al Inbox, y la fila ya no dice que hay por aprobar", await p.locator("[data-pendientes-con]").count(), 0);
  await p.context().close();
  es("sin errores en la página", errores, []);
} finally {
  await nav.close();
  sql(`delete from agente_aprendizaje_pendiente; delete from agente_conocimiento; delete from agente_entrenadores where usuario_id = '${ALE}';`);
}

console.log(f ? `\n${f} fallaron` : "\nTodo bien.");
process.exit(f ? 1 : 0);
