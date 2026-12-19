/**
 * Cambiar MÁS DE 300 leads de una vez desde la barra de Clientes (19/12/2026).
 *
 * Sussy marcó los 874 de una base y la barra dijo «Son demasiadas de una vez:
 * el tope es 300». Ahora el cambio va a `cambiar_oportunidades_en_lote`.
 *
 * Necesita el banco armado (con la migración 20261219120000) y la app en 3142.
 *
 *   1. Dirección marca 1.500 y les cambia el programa: cambian las 1.500 y el
 *      aviso dice 1.500 (antes la cuenta se cortaba en mil).
 *   2. Una asesora sólo cambia lo suyo: la función respeta los permisos.
 *   3. La función no deja tocar otra columna que las cuatro permitidas.
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import fs from "node:fs";

const BANCO = new URL(".", import.meta.url).pathname;
const APP = `http://127.0.0.1:${process.env.APP_PUERTO ?? 3142}`;
const N = 1500;
const sql = (q) =>
  execSync(`su postgres -c "psql -h /tmp -p 5511 -d crm -A -t -q -c \\"${q}\\""`, { encoding: "utf8" }).trim();
const comoUsuario = (sub, q) =>
  sql(`begin; set local role authenticated; select set_config('request.jwt.claims', json_build_object('sub', '${sub}', 'role', 'authenticated')::text, true); ${q}; commit;`)
    .split("\n")
    .filter((x) => x !== "")
    .pop();

let f = 0;
const es = (t, r, e) => {
  const ok = JSON.stringify(r) === JSON.stringify(e);
  if (!ok) {
    f++;
    console.log(`✗ ${t}\n   dio ${JSON.stringify(r)}, esperaba ${JSON.stringify(e)}`);
  } else console.log(`✓ ${t}`);
};

const limpiar = () => {
  sql("delete from oportunidades where codigo like 'LOTE-%'");
  sql("delete from clientes where nombre like 'Loteprueba %'");
};
limpiar();
sql(`insert into clientes (nombre, telefono) select 'Loteprueba ' || lpad(g::text, 4, '0'), '7070' || lpad(g::text, 4, '0') from generate_series(1, ${N}) g`);
sql("insert into oportunidades (codigo, cliente_id, etapa_id, fecha_registro) select 'LOTE-' || c.id, c.id, (select id from etapas order by orden limit 1), current_date from clientes c where c.nombre like 'Loteprueba %'");
const [progId, progNombre] = sql("select id || '|' || nombre from productos order by id limit 1").split("|");

const jwtDe = (q) => fs.readFileSync(`${BANCO}/jwt-${q}.txt`, "utf8").trim();
const subDe = (q) => JSON.parse(Buffer.from(jwtDe(q).split(".")[1], "base64url").toString()).sub;
const galleta = (q) =>
  "base64-" + Buffer.from(JSON.stringify({
    access_token: jwtDe(q), token_type: "bearer", expires_in: 86400,
    expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: "x",
    user: { id: subDe(q), email: `${q}@lac.test` },
  })).toString("base64");

const nav = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium" });
const errores = [];
try {
  console.log(`── 1. DIRECCIÓN CAMBIA ${N} DE UNA VEZ ──`);
  const ctx = await nav.newContext({ viewport: { width: 1500, height: 1050 } });
  await ctx.addCookies([{ name: "sb-127-auth-token", value: galleta("jefa"), domain: "127.0.0.1", path: "/" }]);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errores.push(e.message));
  await p.goto(`${APP}/?mod=Clientes`, { waitUntil: "networkidle" });
  for (let i = 0; i < 3; i++) {
    const d = p.locator("[role=dialog]");
    if (!(await d.count())) break;
    const x = d.getByRole("button", { name: /Cerrar|Close|Entendido|Listo|Más tarde/ });
    if (await x.count()) await x.first().click().catch(() => {});
    else await p.keyboard.press("Escape");
    await p.waitForTimeout(300);
  }
  await p.locator('main input[placeholder*="Buscar nombre"]').first().fill("Loteprueba");
  await p.waitForTimeout(1500);
  await p.locator('main thead input[type="checkbox"]').first().check();
  await p.waitForTimeout(600);
  const texto = async () => (await p.evaluate(() => document.body.innerText)).replace(/\s+/g, " ");
  es(`se marcan las ${N}`, (await texto()).includes(`${N} seleccionadas`), true);

  const sel = p.locator("label", { hasText: "Cambiar programa" }).locator("select");
  await sel.selectOption(progId);
  await p.waitForFunction(
    () => /Cambiar programa: \d+ fichas|demasiadas|No se pudo/.test(document.body.innerText),
    null,
    { timeout: 60000 },
  );
  const t = await texto();
  console.log(`   (${(t.match(/Cambiar programa: [^»]+»|Son demasiadas[^.]+\./) ?? ["—"])[0]})`);
  es("ya no dice «el tope es 300»", /el tope es 300/.test(t), false);
  es(`el aviso dice ${N} fichas`, t.includes(`Cambiar programa: ${N} fichas a «${progNombre}»`), true);
  es(`y en la base cambiaron las ${N}`, Number(sql(`select count(*) from oportunidades where codigo like 'LOTE-%' and producto_id = ${progId}`)), N);
  es("sin errores en la página", errores, []);
  await ctx.close();

  console.log("\n── 2. UNA ASESORA SÓLO CAMBIA LO SUYO ──");
  const vendHuri = sql(`select id from vendedores where usuario_id = '${subDe("huri")}' limit 1`);
  if (!vendHuri) {
    console.log("   (Huri no tiene ficha de vendedora en este banco: se salta)");
  } else {
    // Las 1.490 restantes, de otra asesora: los «sin asignar» los puede tocar
    // cualquiera del equipo (así son los permisos de siempre), así que para
    // probar que no toca lo ajeno tienen que tener dueña.
    const otra = sql(`select id from vendedores where id <> ${vendHuri} order by id limit 1`);
    sql(`update oportunidades set vendedor_id = ${otra} where codigo like 'LOTE-%'`);
    sql(`update oportunidades set vendedor_id = ${vendHuri} where id in (select id from oportunidades where codigo like 'LOTE-%' order by id limit 10)`);
    const antesHuri = Number(comoUsuario(subDe("huri"), "select count(*) from oportunidades where codigo like 'LOTE-%'"));
    console.log(`   (Huri ve ${antesHuri} de las ${N})`);
    const etapa2 = sql("select id from etapas order by orden offset 1 limit 1");
    const ids = sql("select string_agg(id::text, ',') from oportunidades where codigo like 'LOTE-%'");
    const r = Number(comoUsuario(subDe("huri"), `select public.cambiar_oportunidades_en_lote(array[${ids}]::bigint[], jsonb_build_object('etapa_id', ${etapa2}))`));
    const ajenasCambiadas = Number(sql(`select count(*) from oportunidades where codigo like 'LOTE-%' and etapa_id = ${etapa2} and vendedor_id is distinct from ${vendHuri}`));
    console.log(`   (cambió ${r})`);
    es("no tocó ningún lead que no es suyo", ajenasCambiadas, 0);
    es("como mucho sus 10", r <= 10, true);
  }

  console.log("\n── 3. SÓLO LAS CUATRO COLUMNAS ──");
  const un = sql("select min(id) from oportunidades where codigo like 'LOTE-%'");
  const antes = sql(`select valor_oportunidad from oportunidades where id = ${un}`);
  const r3 = Number(comoUsuario(subDe("jefa"), `select public.cambiar_oportunidades_en_lote(array[${un}]::bigint[], jsonb_build_object('valor_oportunidad', 99999, 'producto_id', ${progId}))`) || "-1");
  es("una columna fuera de la lista no se toca", sql(`select valor_oportunidad from oportunidades where id = ${un}`), antes);
  es("y lo permitido sí se aplica", r3, 1);
  let rechazo = "";
  try {
    comoUsuario(subDe("jefa"), `select public.cambiar_oportunidades_en_lote(array[${un}]::bigint[], jsonb_build_object('valor_oportunidad', 1))`);
  } catch (e) {
    rechazo = String(e.stderr ?? e.message);
  }
  es("sin ninguna de las cuatro, dice que no se pidió nada", /No se pidió ningún cambio/.test(rechazo), true);
} finally {
  await nav.close();
  limpiar();
}
console.log(f ? `\n${f} mal.` : "\nTodo bien.");
process.exit(f ? 1 : 0);
