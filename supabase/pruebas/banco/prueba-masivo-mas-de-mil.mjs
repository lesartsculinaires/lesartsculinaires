/**
 * Un masivo de MÁS DE MIL (18/12/2026).
 *
 * Pedido: poder marcar más de 1.000 en un masivo. La base devuelve como mucho
 * mil filas por consulta, y `prepararEnvio` leía los leads marcados en una
 * sola: con 1.100 marcados, el envío se armaba con 1.000 y nadie se enteraba.
 *
 * Necesita el banco armado y la app en 3142. Se crean 1.100 leads, se marcan
 * todos desde Clientes, se arma el envío y tiene que decir 1.100, con 1.100
 * destinatarios en la base. No se manda nada: el borrador se borra al final.
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import fs from "node:fs";

const BANCO = new URL(".", import.meta.url).pathname;
const APP = `http://127.0.0.1:${process.env.APP_PUERTO ?? 3142}`;
const N = 1100;
const sql = (q) =>
  execSync(`su postgres -c "psql -h /tmp -p 5511 -d crm -A -t -q -c \\"${q}\\""`, { encoding: "utf8" }).trim();

let f = 0;
const es = (t, r, e) => {
  const ok = JSON.stringify(r) === JSON.stringify(e);
  if (!ok) {
    f++;
    console.log(`✗ ${t}\n   dio ${JSON.stringify(r)}, esperaba ${JSON.stringify(e)}`);
  } else console.log(`✓ ${t}`);
};

const limpiar = () => {
  sql("delete from envio_destinatarios where envio_id in (select id from envios where nombre = 'PRUEBA Mas de mil')");
  sql("delete from envios where nombre = 'PRUEBA Mas de mil'");
  sql("delete from oportunidades where codigo like 'MIL-%'");
  sql("delete from clientes where nombre like 'Milprueba %'");
};
limpiar();
sql(
  `insert into clientes (nombre, telefono) select 'Milprueba ' || lpad(g::text, 4, '0'), '7060' || lpad(g::text, 4, '0') from generate_series(1, ${N}) g`,
);
sql(
  "insert into oportunidades (codigo, cliente_id, etapa_id, fecha_registro) select 'MIL-' || c.id, c.id, (select id from etapas order by orden limit 1), current_date from clientes c where c.nombre like 'Milprueba %'",
);
sql(
  "insert into plantillas (id, nombre, idioma, estado, categoria, cuerpo, variables) values ('prueba-mil', 'masivo_mil', 'es', 'APPROVED', 'MARKETING', 'Hola, te escribimos de la escuela.', 0) on conflict (id) do update set estado = excluded.estado",
);

const jwt = fs.readFileSync(`${BANCO}/jwt-jefa.txt`, "utf8").trim();
const sub = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString()).sub;
const galleta =
  "base64-" +
  Buffer.from(JSON.stringify({
    access_token: jwt, token_type: "bearer", expires_in: 86400,
    expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: "x",
    user: { id: sub, email: "jefa@lac.test" },
  })).toString("base64");

const nav = await chromium.launch({ executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium" });
const errores = [];
try {
  const ctx = await nav.newContext({ viewport: { width: 1500, height: 1050 } });
  await ctx.addCookies([{ name: "sb-127-auth-token", value: galleta, domain: "127.0.0.1", path: "/" }]);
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
  const texto = async () => (await p.evaluate(() => document.body.innerText)).replace(/\s+/g, " ");

  await p.locator('main input[placeholder*="Buscar nombre"]').first().fill("Milprueba");
  await p.waitForTimeout(1500);
  await p.locator('main thead input[type="checkbox"]').first().check();
  await p.waitForTimeout(800);
  es(`se marcan los ${N}`, (await texto()).includes(`${N} seleccionadas`), true);

  await p.getByRole("button", { name: /Escribirles por WhatsApp/ }).click();
  const dlg = p.getByRole("dialog", { name: "Escribirles por WhatsApp" });
  await dlg.waitFor({ timeout: 10000 });
  es(`la ventana dice ${N} marcados`, (await dlg.innerText()).replace(/\s+/g, " ").includes(`${N} leads marcados`), true);
  await dlg.locator("input").first().fill("PRUEBA Mas de mil");
  await p.getByRole("button", { name: "Ver a quiénes les llega" }).click();
  await p.waitForFunction(() => /Le llega a \d/.test(document.body.innerText), null, { timeout: 60000 });
  const t = await texto();
  console.log(`   (${(t.match(/Le llega a [\d.,]+ personas?/) ?? ["—"])[0]})`);
  es(`LE LLEGA A LOS ${N}, NO A MIL`, new RegExp(`Le llega a ${N} personas`).test(t), true);
  es(`y en la base quedan ${N} destinatarios`, Number(sql("select count(*) from envio_destinatarios d join envios e on e.id = d.envio_id where e.nombre = 'PRUEBA Mas de mil'")), N);
  es("cabe en lo que queda hoy: no avisa que se desborda", /no entra hoy/.test(await dlg.innerText()), false);
  es("sin errores en la página", errores, []);
} finally {
  await nav.close();
  limpiar();
  sql("delete from plantillas where id = 'prueba-mil'");
}
console.log(f ? `\n${f} mal.` : "\nTodo bien.");
process.exit(f ? 1 : 0);
