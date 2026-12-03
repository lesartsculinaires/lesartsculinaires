/**
 * Módulo «Llenado del Tablero» (02/12/2026): sólo administradores, día por
 * día, las dos marcas, y PDF del día y del mes.
 *
 *     node supabase/pruebas/banco/prueba-llenado-tablero.mjs
 *
 * La «otra marca» es el mismo banco leído con la llave del sitio, así que cada
 * guardado aparece dos veces: una por marca. Alcanza para probar el camino.
 *
 * Arranca su propia aplicación en el 3142 con las variables de la otra marca.
 * Necesita el banco armado (`armar.sh`) y la aplicación construida.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { chromium } from "playwright";

const RAIZ = "/home/user/lesartsculinaires";
const BANCO = `${RAIZ}/supabase/pruebas/banco`;
const APP = "http://127.0.0.1:3142";
const SP = process.env.SP ?? os.tmpdir();

const sql = (q) => {
  const ruta = path.join(os.tmpdir(), `prueba-llenado-${process.pid}-${Math.random()}.sql`);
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

const LLAVE = "pruebaLlenado".padEnd(48, "Z");
const JEFA = JSON.parse(Buffer.from(fs.readFileSync(`${BANCO}/jwt-jefa.txt`, "utf8").trim().split(".")[1], "base64url").toString()).sub;
const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/El_Salvador" });
const lunes = (() => {
  const d = new Date(`${hoy}T12:00:00Z`);
  const n = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - n - 7);
  return d.toISOString().slice(0, 10);
})();

const limpiar = () =>
  sql(`
    delete from public.tablero_llaves_del_sitio where nota = 'prueba-llenado';
    delete from public.tablero_encargados where correo = 'jefa@lac.test';
    delete from public.tablero_historial where tabla = 'tablero_semanal' and campo in ('mk.pauta_meta', 'mk.alcance') and contexto = 'semana del ${lunes.slice(8, 10)}/${lunes.slice(5, 7)}';
    delete from public.tablero_semanal where semana = '${lunes}' and campo in ('mk.pauta_meta', 'mk.alcance');
  `);
limpiar();

sql(`
  insert into public.tablero_llaves_del_sitio (huella, nota)
  values (encode(sha256(convert_to('${LLAVE}', 'UTF8')), 'hex'), 'prueba-llenado');
  insert into public.tablero_encargados (correo, area, orden) values ('jefa@lac.test', 'Marketing', 0);
  begin;
  select set_config('request.jwt.claims', '{"sub":"${JEFA}","role":"authenticated"}', true);
  set local role authenticated;
  insert into public.tablero_semanal (semana, campo, valor) values ('${lunes}', 'mk.pauta_meta', 223.65);
  insert into public.tablero_semanal (semana, campo, valor) values ('${lunes}', 'mk.alcance', 35123);
  update public.tablero_semanal set valor = 269.67 where semana = '${lunes}' and campo = 'mk.pauta_meta';
  commit;
`);

// La aplicación, con la «otra marca» apuntando a este mismo banco.
const parar = () => {
  try { execSync("fuser -k 3142/tcp 2>/dev/null || true", { shell: "/bin/bash" }); } catch {}
  execSync("sleep 1");
};
parar();
const base = fs.readFileSync(`${RAIZ}/.env.local`, "utf8").split("\n").filter((l) => l && !l.startsWith("TABLERO_OTRA_MARCA_"));
fs.writeFileSync(`${RAIZ}/.env.local`, [
  ...base,
  "TABLERO_OTRA_MARCA_URL=http://127.0.0.1:3141",
  `TABLERO_OTRA_MARCA_ANON=${fs.readFileSync(`${BANCO}/anon.txt`, "utf8").trim()}`,
  `TABLERO_OTRA_MARCA_LLAVE=${LLAVE}`,
  "TABLERO_OTRA_MARCA_NOMBRE=Haute Couture",
].join("\n") + "\n");
execSync(`cd ${RAIZ} && (setsid npx next start -p 3142 > /tmp/next-llenado.log 2>&1 < /dev/null &)`, { shell: "/bin/bash" });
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
async function abrir(quien) {
  const ctx = await nav.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true, deviceScaleFactor: 2 });
  await ctx.addCookies([{ name: "sb-127-auth-token", value: galleta(quien), domain: "127.0.0.1", path: "/" }]);
  await ctx.addInitScript((h) => { try { localStorage.setItem("lac.reservas.visto", h); } catch {} }, hoy);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errores.push(`${quien}: ${e.message}`));
  await p.goto(`${APP}/?mod=x`, { waitUntil: "networkidle" });
  await p.waitForTimeout(2000);
  const cerrar = p.getByRole("button", { name: /^(Cerrar|Close)$/ });
  if (await cerrar.count()) await cerrar.first().click();
  return p;
}

try {
  console.log("── 1. UNA ASESORA NO LO VE ──");
  {
    const p = await abrir("ale");
    es("no está en la barra", await p.locator('aside button[data-mod="Llenado del Tablero"]').count(), 0);
    await p.context().close();
  }

  console.log("\n── 2. LA ADMINISTRADORA LO ABRE ──");
  const p = await abrir("jefa");
  await p.locator('aside button[data-mod="Llenado del Tablero"]').click();
  await p.locator("[data-llenado]").waitFor({ timeout: 20000 });
  await p.waitForTimeout(2500);
  es("no hay errores de marca", await p.locator("[data-error-marca]").count(), 0);

  const tarjeta = p.locator('[data-encargado-resumen="jefa@lac.test"]');
  const t1 = (await tarjeta.innerText()).replace(/\s+/g, " ");
  es("la tarjeta de la encargada dice las dos marcas", /Les Arts Culinaires/.test(t1) && /Haute Couture/.test(t1), true);
  es("con 3 guardados en cada una (pauta, alcance y la corrección)", (t1.match(/3 datos/g) ?? []).length, 2);

  const celda = p.locator(`[data-celda="${hoy}|jefa@lac.test"]`);
  const c1 = (await celda.innerText()).replace(/\s+/g, " ");
  es("hoy dice cuántos datos guardó en cada marca", /Les Arts Culinaires: 3/.test(c1) && /Haute Couture: 3/.test(c1), true);
  await p.screenshot({ path: `${SP}/llenado-1-mes.png` });

  console.log("\n── 3. EL DÍA AL DETALLE ──");
  await p.locator(`tr[data-dia="${hoy}"]`).click();
  await p.locator(`[data-detalle-dia="${hoy}"] [data-detalle-marca]`).first().waitFor({ timeout: 30000 });
  await p.waitForTimeout(800);
  const det = (await p.locator(`[data-detalle-dia="${hoy}"]`).innerText()).replace(/\s+/g, " ");
  es("cada guardado con su nombre legible", det.includes("Pauta Meta (FB/IG) $"), true);
  es("el cambio con su valor de antes", det.includes("$269.67") && det.includes("$223.65"), true);
  es("lo que sigue sin llenar", /LO QUE SIGUE SIN LLENAR/i.test(det), true);
  es("los indicadores del mes", /INDICADORES DEL MES/i.test(det), true);
  await p.locator(`[data-detalle-dia="${hoy}"]`).screenshot({ path: `${SP}/llenado-2-dia.png` });

  console.log("\n── 4. LOS PDF ──");
  const [bajada] = await Promise.all([p.waitForEvent("download", { timeout: 30000 }), p.locator(`[data-pdf-dia="${hoy}"]`).click()]);
  const archivo = `${SP}/${bajada.suggestedFilename()}`;
  await bajada.saveAs(archivo);
  es("el PDF del día se llama por el día", bajada.suggestedFilename(), `Llenado-Tablero-${hoy}.pdf`);
  const texto = execSync(`pdftotext -layout "${archivo}" -`, { encoding: "utf8" });
  es("es un PDF y dice el título", texto.includes("Llenado del Tablero Comercial"), true);
  es("con el nombre del dato", texto.includes("Pauta Meta (FB/IG) $"), true);
  es("y los indicadores", /Indicadores de/i.test(texto), true);

  const [mesPdf] = await Promise.all([p.waitForEvent("download", { timeout: 30000 }), p.locator("[data-pdf-mes]").click()]);
  const archivoMes = `${SP}/${mesPdf.suggestedFilename()}`;
  await mesPdf.saveAs(archivoMes);
  const textoMes = execSync(`pdftotext -layout "${archivoMes}" -`, { encoding: "utf8" });
  es("el PDF del mes tiene el día por día", /Día por día/.test(textoMes), true);
  es("y cada guardado", /Cada guardado del mes/.test(textoMes), true);
  execSync(`pdftoppm -r 60 -png -f 1 -l 1 "${archivo}" "${SP}/llenado-pdf-dia"`);
  execSync(`pdftoppm -r 60 -png -f 1 -l 1 "${archivoMes}" "${SP}/llenado-pdf-mes"`);

  es("sin errores en la página", errores, []);
  await p.context().close();
} finally {
  await nav.close();
  limpiar();
}

console.log(f ? `\n${f} fallaron` : "\nTodo bien");
process.exit(f ? 1 : 0);
