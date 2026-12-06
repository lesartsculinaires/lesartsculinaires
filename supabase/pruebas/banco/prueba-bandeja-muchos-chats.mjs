/**
 * La bandeja con miles de chats (06/12/2026).
 *
 *     node supabase/pruebas/banco/prueba-bandeja-muchos-chats.mjs
 *
 * Con 3.688 chats, la bandeja de LAC pedía los mensajes y las etiquetas con
 * `conversacion_id=in.(…todos los ids…)`: una dirección de más de veinte mil
 * caracteres que Supabase rechazaba con un 400, y la bandeja quedaba en blanco
 * para todas. Acá se siembran 4.000 chats y se comprueba que el de la prueba se
 * ve, con su etiqueta y su mensaje.
 *
 * Necesita el banco armado (`armar.sh`) y la aplicación construida.
 */
import { chromium } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";

const RAIZ = "/home/user/lesartsculinaires";

const sql = (q) => {
  const ruta = path.join(os.tmpdir(), `prueba-pend-${process.pid}-${Math.random()}.sql`);
  fs.writeFileSync(ruta, q, "utf8");
  fs.chmodSync(ruta, 0o644);
  try {
    const salida = execSync(
      `su postgres -c "psql -h /tmp -p 5511 -d crm -A -t -q -f ${ruta}" 2>&1`,
      { encoding: "utf8" },
    ).trim();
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

const NOMBRE = "Muchos Chats PRUEBA";
const limpiar = () =>
  sql(`
    delete from public.conversacion_etiquetas where conversacion_id in (select id from public.conversaciones where telefono like '5039%');
    delete from public.mensajes where conversacion_id in (select id from public.conversaciones where telefono like '5039%');
    delete from public.conversaciones where telefono like '5039%';
    delete from public.etiquetas where nombre = 'Etiqueta PRUEBA muchos';
  `);
limpiar();

sql(`
  insert into public.conversaciones (telefono, nombre_perfil, ultimo_mensaje_en, ultimo_texto, sin_leer)
  select '5039' || lpad(g::text, 7, '0'), 'Relleno ' || g, now() - (g || ' minutes')::interval, 'hola', 0
  from generate_series(1, 4000) g;
  insert into public.conversaciones (telefono, nombre_perfil, ultimo_mensaje_en, ultimo_texto, sin_leer)
  values ('50399999999', '${NOMBRE}', now() - interval '5 days', 'Mensaje de la prueba', 0);
  insert into public.mensajes (conversacion_id, direccion, tipo, texto, estado, creado_en)
  select id, 'entrante', 'text', 'Mensaje de la prueba', 'recibido', now() - interval '5 days'
  from public.conversaciones where telefono = '50399999999';
  insert into public.etiquetas (nombre) values ('Etiqueta PRUEBA muchos');
  insert into public.conversacion_etiquetas (conversacion_id, etiqueta_id)
  select c.id, e.id from public.conversaciones c, public.etiquetas e
  where c.telefono = '50399999999' and e.nombre = 'Etiqueta PRUEBA muchos';
`);
es("hay más de 4.000 chats", Number(sql("select count(*) from public.conversaciones;")) > 4000, true);
// ── la aplicación, con la compilación de ahora ─────────────────────────────

const parar = (puerto) => {
  try {
    execSync(`fuser -k ${puerto}/tcp 2>/dev/null || true`, { shell: "/bin/bash" });
  } catch {
    // No estaba levantado.
  }
  for (let i = 0; i < 20; i++) {
    const ocupado = execSync(`fuser ${puerto}/tcp 2>/dev/null || true`, {
      encoding: "utf8",
      shell: "/bin/bash",
    }).trim();
    if (!ocupado) return;
    execSync("sleep 1");
  }
};

parar(3142);
execSync(
  `cd ${RAIZ} && (setsid npx next start -p 3142 > /tmp/next-pend.log 2>&1 < /dev/null &)`,
  { shell: "/bin/bash" },
);
{
  let vivo = false;
  for (let i = 0; i < 40; i++) {
    const code = execSync(
      "curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3142/login || true",
      { encoding: "utf8", shell: "/bin/bash" },
    ).trim();
    if (code === "200") {
      vivo = true;
      break;
    }
    execSync("sleep 1");
  }
  if (!vivo) throw new Error("La aplicación no levantó en el 3142.");
}

const subDe = (archivo) => {
  const cuerpo = fs
    .readFileSync(`${RAIZ}/supabase/pruebas/banco/${archivo}`, "utf8")
    .trim()
    .split(".")[1];
  return JSON.parse(Buffer.from(cuerpo, "base64url").toString()).sub;
};
const JEFA = subDe("jwt-jefa.txt");

const jwt = fs.readFileSync(`${RAIZ}/supabase/pruebas/banco/jwt-jefa.txt`, "utf8").trim();
const galleta =
  "base64-" +
  Buffer.from(
    JSON.stringify({
      access_token: jwt,
      token_type: "bearer",
      expires_in: 86400,
      expires_at: Math.floor(Date.now() / 1000) + 86400,
      refresh_token: "x",
      user: { id: JEFA, email: "jefa@lac.test" },
    }),
  ).toString("base64");

const nav = await chromium.launch({
  executablePath: "/opt/pw-browsers/chromium",
});
const ctx = await nav.newContext({ viewport: { width: 1500, height: 1050 } });
await ctx.addCookies([
  { name: "sb-127-auth-token", value: galleta, domain: "127.0.0.1", path: "/" },
]);
await ctx.addInitScript((h) => {
  try {
    localStorage.setItem("lac.reservas.visto", h);
  } catch {}
}, new Date().toISOString().slice(0, 10));

const p = await ctx.newPage();
const foto = (n) => p.screenshot({ path: (process.env.SP ?? os.tmpdir()) + `/muchos-chats-${n}.png` });
/** Los nombres de los hilos que se ven en la columna de la izquierda. */
const enLaLista = async (nombre) => await p.getByText(nombre, { exact: false }).count();

await p.goto("http://127.0.0.1:3142/?mod=x", { waitUntil: "networkidle" });
await p.waitForTimeout(2600);
await p.locator('aside button[data-mod="Inbox"]').click({ timeout: 60000 });
await p.waitForTimeout(2500);
await foto("1-activas");

const errores = [];
p.on("pageerror", (e) => errores.push(e.message));

console.log("── 1. LA BANDEJA NO QUEDA EN BLANCO ──");
es("NO DICE «TODAVÍA NO HA ESCRITO NADIE»", await p.getByText("Todavía no ha escrito nadie", { exact: false }).count(), 0);
const busca = p.getByPlaceholder(/Buscar por nombre/);
await busca.fill(NOMBRE);
await p.waitForTimeout(1500);
es("EL CHAT DE LA PRUEBA ESTÁ", (await p.getByText(NOMBRE, { exact: false }).count()) >= 1, true);
es("con su etiqueta", (await p.getByText("Etiqueta PRUEBA muchos", { exact: false }).count()) >= 1, true);
await p.getByText(NOMBRE, { exact: false }).first().click();
await p.waitForTimeout(2500);
es("y al abrirlo se ve su mensaje", (await p.getByText("Mensaje de la prueba", { exact: false }).count()) >= 1, true);
await foto("1");
es("sin errores en la página", errores, []);

await nav.close();
limpiar();
console.log(f === 0 ? "\nTodo bien." : `\n${f} fallaron.`);
process.exit(f ? 1 : 0);
