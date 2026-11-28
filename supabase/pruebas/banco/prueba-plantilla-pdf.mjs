/**
 * Una plantilla con un PDF de encabezado, desde el hilo y por envío masivo.
 *
 *     node supabase/pruebas/banco/prueba-plantilla-pdf.mjs
 *
 * El 28/11/2026 la escuela aprobó en Meta un comunicado con un PDF arriba. En
 * el CRM salía una miniatura rota, «Va con la imagen aprobada en Meta», y al
 * mandar: «Esa dirección no lleva a una imagen sino a application/pdf».
 *
 * Lo que tiene que pasar ahora:
 *   - la pantalla dice «Va con el PDF aprobado en Meta» y muestra una ficha
 *     PDF, no una imagen rota;
 *   - el PDF se le sube a Meta COMO PDF y el mensaje va con `document` y un
 *     nombre de archivo;
 *   - el hilo guarda la copia como PDF con su nombre;
 *   - el envío masivo hace lo mismo.
 *
 * La plantilla se llama `..._con_header`: con eso el Meta de mentira exige el
 * encabezado y contesta 131008 si falta, como el de verdad.
 *
 * Necesita el banco armado (`armar.sh`) y la aplicación construida.
 */
import { chromium } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";

const RAIZ = "/home/user/lesartsculinaires";
const PUERTO_META = 3149;
const SP = process.env.SP ?? os.tmpdir();

const sql = (q) => {
  const ruta = path.join(os.tmpdir(), `prueba-pdf-${process.pid}-${Math.random()}.sql`);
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

const TEL = "50370999088";
const TEL_MASIVO = "50370999089";
const ID = "prueba_comunicado_pdf_con_header_es";
const NOMBRE = "1_prueba_comunicado_pdf_con_header";
const ARCHIVO_ESPERADO = "Prueba comunicado pdf con header.pdf";
const CAMPANA = "PRUEBA Masivo PDF";

const limpiar = () =>
  sql(`
    delete from public.envio_destinatarios where envio_id in
      (select id from public.envios where nombre = '${CAMPANA}');
    delete from public.envios where nombre = '${CAMPANA}';
    delete from public.mensajes where conversacion_id in
      (select id from public.conversaciones where telefono in ('${TEL}', '${TEL_MASIVO}'));
    delete from public.conversaciones where telefono in ('${TEL}', '${TEL_MASIVO}');
    delete from public.oportunidades where cliente_id in
      (select id from public.clientes where nombre = 'Pdf Masivo PRUEBA');
    delete from public.clientes where nombre = 'Pdf Masivo PRUEBA';
    delete from public.plantillas where id = '${ID}';
    delete from storage.objects where name like 'saliente/plantillas/${ID}/%';
  `);
limpiar();

const payload = JSON.stringify({
  id: ID,
  name: NOMBRE,
  language: "es",
  status: "APPROVED",
  components: [
    {
      type: "HEADER",
      format: "DOCUMENT",
      example: { header_handle: [`http://127.0.0.1:${PUERTO_META}/cdn/comunicado.pdf`] },
    },
    { type: "BODY", text: "Comunicado oficial del Instituto. Te compartimos el documento." },
  ],
});

sql(`
  insert into public.plantillas (id, nombre, idioma, estado, categoria, cuerpo, variables, payload)
  values ('${ID}', '${NOMBRE}', 'es', 'APPROVED', 'MARKETING',
          'Comunicado oficial del Instituto. Te compartimos el documento.', 0,
          '${payload.replace(/'/g, "''")}'::jsonb);

  insert into public.conversaciones (telefono, nombre_perfil, ultimo_mensaje_en)
  values ('${TEL}', 'Pdf Prueba', now());

  insert into public.clientes (nombre, telefono) values ('Pdf Masivo PRUEBA', '${TEL_MASIVO}');
  insert into public.oportunidades (codigo, cliente_id, vendedor_id, etapa_id, estado_id, fecha_registro)
  select 'PDF-0001', c.id,
         (select id from public.vendedores order by id limit 1),
         (select id from public.etapas order by orden limit 1),
         (select id from public.estados where nombre = 'Activo'),
         current_date
    from public.clientes c where c.nombre = 'Pdf Masivo PRUEBA';
`);

// ── el Meta de mentira y la aplicación apuntándole ─────────────────────────

const parar = (puerto) => {
  try {
    execSync(`fuser -k ${puerto}/tcp 2>/dev/null || true`, { shell: "/bin/bash" });
  } catch {}
  for (let i = 0; i < 20; i++) {
    const ocupado = execSync(`fuser ${puerto}/tcp 2>/dev/null || true`, {
      encoding: "utf8",
      shell: "/bin/bash",
    }).trim();
    if (!ocupado) return;
    execSync("sleep 1");
  }
};

parar(PUERTO_META);
parar(3142);
execSync(
  `cd ${RAIZ} && (setsid node supabase/pruebas/banco/meta-de-mentira.mjs ${PUERTO_META} > /tmp/meta-pdf.log 2>&1 < /dev/null &)`,
  { shell: "/bin/bash" },
);
fs.writeFileSync(
  `${RAIZ}/.env.local`,
  [
    "NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:3141",
    `NEXT_PUBLIC_SUPABASE_ANON_KEY=${fs.readFileSync(`${RAIZ}/supabase/pruebas/banco/anon.txt`, "utf8").trim()}`,
    `SUPABASE_SERVICE_ROLE_KEY=${fs.readFileSync(`${RAIZ}/supabase/pruebas/banco/jwt-servicio.txt`, "utf8").trim()}`,
    "WHATSAPP_APP_SECRET=secreto-de-prueba",
    "WHATSAPP_VERIFY_TOKEN=verifica-prueba",
    "WHATSAPP_TOKEN=token-de-prueba",
    "WHATSAPP_PHONE_NUMBER_ID=111",
    "WHATSAPP_WABA_ID=222",
    "INSTAGRAM_TOKEN=token-ig-de-prueba",
    "INSTAGRAM_ACCOUNT_ID=999",
    `WHATSAPP_GRAPH_URL=http://127.0.0.1:${PUERTO_META}`,
  ].join("\n") + "\n",
  "utf8",
);
execSync(`cd ${RAIZ} && (setsid npx next start -p 3142 > /tmp/next-pdf.log 2>&1 < /dev/null &)`, {
  shell: "/bin/bash",
});
for (let i = 0; i < 40; i++) {
  const code = execSync("curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3142/login || true", {
    encoding: "utf8",
    shell: "/bin/bash",
  }).trim();
  if (code === "200") break;
  execSync("sleep 1");
}

const jwt = fs.readFileSync(`${RAIZ}/supabase/pruebas/banco/jwt-jefa.txt`, "utf8").trim();
const sub = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString()).sub;
const galleta =
  "base64-" +
  Buffer.from(
    JSON.stringify({
      access_token: jwt,
      token_type: "bearer",
      expires_in: 86400,
      expires_at: Math.floor(Date.now() / 1000) + 86400,
      refresh_token: "x",
      user: { id: sub, email: "jefa@lac.test" },
    }),
  ).toString("base64");

const recibidos = async () => await (await fetch(`http://127.0.0.1:${PUERTO_META}/__recibidos`)).json();

const nav = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });
const ctx = await nav.newContext({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 2 });
await ctx.addCookies([{ name: "sb-127-auth-token", value: galleta, domain: "127.0.0.1", path: "/" }]);
await ctx.addInitScript((h) => {
  try {
    localStorage.setItem("lac.reservas.visto", h);
  } catch {}
}, new Date().toLocaleDateString("en-CA", { timeZone: "America/El_Salvador" }));

const p = await ctx.newPage();
const errores = [];
p.on("pageerror", (e) => errores.push(e.message));
const foto = (n, el = p) => el.screenshot({ path: `${SP}/pdf-${n}.png` });
const texto = async () => (await p.evaluate(() => document.body.innerText)).replace(/\s+/g, " ");

const ultimoEnvio = (lista) =>
  [...lista].reverse().find((x) => x?.cuerpo?.template?.name === NOMBRE)?.cuerpo?.template?.components ?? [];

try {
  await p.goto("http://127.0.0.1:3142/?mod=x", { waitUntil: "networkidle" });
  await p.waitForTimeout(2500);
  const cerrar = p.getByRole("button", { name: /^(Cerrar|Close)$/ });
  if (await cerrar.count()) await cerrar.first().click();

  // ════════════════════════════════════════════════════════════════════
  console.log("── 1. EN EL HILO: SE VE COMO PDF, NO COMO IMAGEN ROTA ──");
  // ════════════════════════════════════════════════════════════════════
  await p.locator('aside button[data-mod="Inbox"]').click();
  await p.waitForTimeout(2200);
  await p.getByText("Pdf Prueba", { exact: false }).first().click();
  await p.waitForTimeout(1800);
  await p.locator("main select").last().selectOption(ID);
  await p.waitForTimeout(1200);

  const grupo = p.getByRole("group", { name: "El documento del encabezado" });
  es("está el pedido del documento", await grupo.count(), 1);
  const enGrupo = (await grupo.innerText()).replace(/\s+/g, " ");
  es("dice «Va con el PDF aprobado en Meta.»", /Va con el PDF aprobado en Meta\./.test(enGrupo), true);
  es("con la ficha PDF", await grupo.locator('[data-ficha-encabezado="DOCUMENT"]').count(), 1);
  es("y sin una imagen (que salía rota)", await grupo.locator("img").count(), 0);
  es("el botón dice «Usar otro PDF»", await grupo.getByRole("button", { name: "Usar otro PDF" }).count(), 1);
  es("el selector de archivo pide PDF", await grupo.locator('input[type="file"]').getAttribute("accept"), "application/pdf,.pdf");
  await foto("1-hilo", p.locator("main"));

  const boton = p.getByRole("button", { name: "Mandar", exact: true });
  es("deja mandar sin subir nada", await boton.first().isDisabled(), false);

  const antes = (await recibidos()).length;
  await boton.first().click();
  await p.waitForTimeout(4000);

  // ════════════════════════════════════════════════════════════════════
  console.log("\n── 2. LO QUE LE LLEGÓ A META ──");
  // ════════════════════════════════════════════════════════════════════
  const llegaron = (await recibidos()).slice(antes);
  const subidas = llegaron.filter((x) => /\/media/.test(x.url ?? ""));
  es("se subió UN archivo", subidas.length, 1);
  es("como PDF", subidas[0]?.subida?.tipo, "application/pdf");
  es("con nombre .pdf", subidas[0]?.subida?.archivo, "encabezado.pdf");

  const enc = ultimoEnvio(llegaron).find((c) => c?.type === "header");
  const doc = enc?.parameters?.[0];
  es("el encabezado va como documento", doc?.type, "document");
  es("con el identificador que devolvió Meta", /^media\.FALSO\./.test(doc?.document?.id ?? ""), true);
  es("y SIN dirección", doc?.document?.link, undefined);
  es("con un nombre de archivo legible", doc?.document?.filename, ARCHIVO_ESPERADO);
  es("sin errores en pantalla", /no lleva a una imagen|131008|Required parameter/i.test(await texto()), false);

  // ════════════════════════════════════════════════════════════════════
  console.log("\n── 3. EN EL HILO QUEDA EL PDF CON SU NOMBRE ──");
  // ════════════════════════════════════════════════════════════════════
  const fila = sql(`
    select m.media_mime || '|' || coalesce(m.media_nombre, '') || '|' || (m.media_ruta like '%__${ARCHIVO_ESPERADO}')
      from public.mensajes m join public.conversaciones c on c.id = m.conversacion_id
     where c.telefono = '${TEL}' order by m.id desc limit 1;
  `);
  es("guardado como PDF, con nombre y copia", fila, `application/pdf|${ARCHIVO_ESPERADO}|true`);
  await p.waitForTimeout(1500);
  es("y la burbuja lo nombra", (await texto()).includes(ARCHIVO_ESPERADO), true);
  await foto("2-burbuja", p.locator("main"));

  /*
   * «La segunda vez va la copia guardada» NO se prueba acá: el almacenamiento
   * del banco (pxv.js) tira los bytes y lista vacío. Ese camino es el mismo
   * que ya usan las imágenes en producción; el nombre que sale de la ruta lo
   * cubre encabezadoParaMeta.test.mjs.
   */

  // ════════════════════════════════════════════════════════════════════
  console.log("\n── 4. EL ENVÍO MASIVO ──");
  // ════════════════════════════════════════════════════════════════════
  await p.locator('aside button[data-mod="Clientes"]').click();
  await p.waitForTimeout(2200);
  await p.getByPlaceholder(/Buscar/).first().fill("Pdf Masivo PRUEBA");
  await p.waitForTimeout(1600);
  await p.locator('main tbody tr:has-text("PDF-0001") input[type=checkbox]').first().check();
  await p.getByRole("button", { name: /Escribirles por WhatsApp/ }).first().click();
  await p.waitForTimeout(1400);
  const dlg = p.getByRole("dialog", { name: "Escribirles por WhatsApp" });
  await dlg.locator("input").first().fill(CAMPANA);
  await p.getByRole("button", { name: "Ver a quiénes les llega" }).click();
  await p.waitForTimeout(2500);
  await dlg.locator("select").first().selectOption({ label: `${NOMBRE} (es)` });
  await p.waitForTimeout(2000);

  const grupoM = dlg.getByRole("group", { name: "El documento del encabezado" });
  const enM = (await grupoM.innerText()).replace(/\s+/g, " ");
  es("en el masivo dice «Va con el PDF aprobado en Meta.»", /Va con el PDF aprobado en Meta\./.test(enM), true);
  es("con la ficha PDF", await grupoM.locator('[data-ficha-encabezado="DOCUMENT"]').count(), 1);
  await foto("3-masivo", dlg);

  const antesM = (await recibidos()).length;
  await p.getByRole("button", { name: /^Mandar a 1$/ }).click();
  await p.waitForTimeout(8000);
  const t = await texto();
  es("salió", /1 enviados?/.test(t), true);
  es("sin el error de imagen", /no lleva a una imagen/.test(t), false);

  const llegaronM = (await recibidos()).slice(antesM);
  const subM = llegaronM.filter((x) => /\/media/.test(x.url ?? ""));
  es("se subió una vez, como PDF", subM.map((x) => x.subida?.tipo), ["application/pdf"]);
  const docM = ultimoEnvio(llegaronM).find((c) => c?.type === "header")?.parameters?.[0];
  es("el masivo va con documento", docM?.type, "document");
  es("con el mismo nombre", docM?.document?.filename, ARCHIVO_ESPERADO);
  es(
    "y en su hilo queda el PDF",
    sql(`
      select m.media_mime || '|' || coalesce(m.media_nombre, '')
        from public.mensajes m join public.conversaciones c on c.id = m.conversacion_id
       where c.telefono = '${TEL_MASIVO}' order by m.id desc limit 1;
    `),
    `application/pdf|${ARCHIVO_ESPERADO}`,
  );

  es("sin errores en la página", errores, []);
} finally {
  await nav.close();
  parar(PUERTO_META);
  limpiar();
}

console.log(f === 0 ? "\nTodo bien." : `\n${f} fallaron.`);
process.exit(f ? 1 : 0);
