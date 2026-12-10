/**
 * Mathieu, el agente IA, con ficha de asesor (10/12/2026): recibe los leads de
 * los chats que atiende, los pasa a una persona cuando ella toma el chat, ordena
 * su Pipeline, y sus cierres salen en el Dashboard y en el Tablero separados en
 * «agente + asesora» y «solo el agente».
 *
 *     node supabase/pruebas/banco/prueba-agente-ficha.mjs
 *
 * Necesita el banco armado (`armar.sh`) y la aplicación corriendo en 3142.
 * El banco no tiene la regla del agente (vive sólo en producción): acá se pone
 * una de mentira que lo prende cuando el mensaje dice «diplomado».
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { chromium } from "playwright";

const RAIZ = "/home/user/lesartsculinaires";
const BANCO = `${RAIZ}/supabase/pruebas/banco`;
const APP = "http://127.0.0.1:3142";
const SECRETO = "secreto-de-prueba";
const SP = process.env.SP ?? os.tmpdir();

const sql = (q) => {
  const ruta = path.join(os.tmpdir(), `prueba-agente-ficha-${process.pid}-${Math.random()}.sql`);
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

async function escribe(tel, nombre, texto) {
  const carga = {
    object: "whatsapp_business_account",
    entry: [{ id: "222", changes: [{ field: "messages", value: {
      messaging_product: "whatsapp",
      metadata: { phone_number_id: "111" },
      contacts: [{ profile: { name: nombre }, wa_id: tel }],
      messages: [{ from: tel, id: "wamid." + crypto.randomUUID(), timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: texto } }],
    } }] }],
  };
  const crudo = JSON.stringify(carga);
  const firma = crypto.createHmac("sha256", SECRETO).update(crudo).digest("hex");
  const r = await fetch(`${APP}/api/whatsapp/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=" + firma },
    body: crudo,
  });
  await new Promise((s) => setTimeout(s, 700));
  return r.status;
}

const PREFIJO = "50377" + String(Date.now()).slice(-4);
const tel = (n) => `${PREFIJO}${String(n).padStart(2, "0")}`;
const ALE = "11111111-0000-0000-0000-000000000001";

const limpiar = () => sql(`
  delete from agente_asignaciones where oportunidad_id in (select o.id from oportunidades o join clientes c on c.id=o.cliente_id where c.telefono like '${PREFIJO}%');
  delete from mensajes where conversacion_id in (select id from conversaciones where telefono like '${PREFIJO}%');
  delete from conversaciones where telefono like '${PREFIJO}%';
  delete from envio_destinatarios where telefono like '${PREFIJO}%';
  delete from envios where nombre = 'prueba agente ficha';
  delete from seguimientos where oportunidad_id in (select o.id from oportunidades o join clientes c on c.id=o.cliente_id where c.telefono like '${PREFIJO}%');
  delete from oportunidades where cliente_id in (select id from clientes where telefono like '${PREFIJO}%');
  delete from clientes where telefono like '${PREFIJO}%';
`);

// La regla de mentira y la ficha del agente.
sql(`
  create table if not exists public.agente_config (clave text primary key, valor text);
  insert into vendedores (nombre, activo, es_agente)
    select 'Mathieu (Agente IA)', true, true where not exists (select 1 from vendedores where es_agente);
  create or replace function public.prueba_regla_agente() returns trigger language plpgsql security definer set search_path = '' as $$
  begin
    if new.direccion = 'entrante' and coalesce(new.texto, '') ilike '%diplomado%' then
      update public.conversaciones set agente_activo = true, agente_cambiado_en = now(),
             agente_motivo = 'auto: ventana programada (prueba)'
       where id = new.conversacion_id and not agente_activo;
    end if;
    return null;
  end $$;
  drop trigger if exists trg_prueba_regla_agente on public.mensajes;
  create trigger trg_prueba_regla_agente after insert on public.mensajes for each row execute function public.prueba_regla_agente();
`);
const AGENTE = sql("select id from vendedores where es_agente");
const ALE_V = sql(`select id from vendedores where usuario_id = '${ALE}'`);

const dueno = (t) => sql(`select coalesce(o.vendedor_id::text, '-') || '|' || coalesce(c2.vendedor_id::text, '-') from oportunidades o join clientes c on c.id=o.cliente_id left join conversaciones c2 on c2.cliente_id=c.id where c.telefono='${t}' order by o.id desc limit 1`);
const etapa = (t) => sql(`select e.nombre from oportunidades o join clientes c on c.id=o.cliente_id join etapas e on e.id=o.etapa_id where c.telefono='${t}' order by o.id desc limit 1`);
const conv = (t) => sql(`select id from conversaciones where telefono='${t}'`);
const delAgente = (t, texto) => sql(`insert into mensajes (conversacion_id, direccion, tipo, texto, origen) values (${conv(t)}, 'saliente', 'text', '${texto}', '{"agente_ia": true}')`);

const nav = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });
try {
  limpiar();

  console.log("── 1. LEAD NUEVO DE UN CHAT QUE ATIENDE EL AGENTE ──");
  es("el webhook contesta 200", await escribe(tel(1), "Pide Diplomado", "Hola, quiero info del diplomado de cocina"), 200);
  es("el agente quedó atendiendo", sql(`select agente_activo from conversaciones where telefono='${tel(1)}'`), "t");
  es("EL LEAD Y EL CHAT SON DEL AGENTE", dueno(tel(1)), `${AGENTE}|${AGENTE}`);
  es("quedó anotado como asignado", sql(`select count(*) from agente_asignaciones a join oportunidades o on o.id=a.oportunidad_id join clientes c on c.id=o.cliente_id where c.telefono='${tel(1)}' and accion='asignado'`), "1");

  console.log("\n── 2. LO QUE EL AGENTE NO ATIENDE SIGUE EL REPARTO DE SIEMPRE ──");
  await escribe(tel(2), "Otra Cosa", "Hola, busco a la academia por mi carnet");
  const [d2] = dueno(tel(2)).split("|");
  es("el agente no atiende", sql(`select agente_activo from conversaciones where telefono='${tel(2)}'`), "f");
  es("EL LEAD NO ES DEL AGENTE", d2 !== AGENTE && d2 !== "-", true);
  es("es de alguien del reparto", sql(`select count(*) from vendedores_para_reparto() where id=${d2}`), "1");

  console.log("\n── 3. EL AGENTE ORDENA SU PIPELINE ──");
  es("entra en Prospectos", etapa(tel(1)), "Prospectos");
  delAgente(tel(1), "¡Hola! Con gusto te cuento del diplomado.");
  es("su primer mensaje → Primer contacto", etapa(tel(1)), "Primer contacto");
  delAgente(tel(1), "La inversión es de $450 al mes.");
  es("cuando da el precio → Propuesta", etapa(tel(1)), "Propuesta");
  delAgente(tel(1), "¿Te ayudo con algo más?");
  es("y no retrocede", etapa(tel(1)), "Propuesta");
  // En un lead que no es suyo no toca nada.
  sql(`insert into mensajes (conversacion_id, direccion, tipo, texto, origen) values (${conv(tel(2))}, 'saliente', 'text', 'Cuesta $300', '{"agente_ia": true}')`);
  es("en un lead ajeno no mueve la etapa", etapa(tel(2)), "Prospectos");

  console.log("\n── 4. UNA ASESORA TOMA EL CHAT: EL LEAD PASA A ELLA ──");
  sql(`insert into mensajes (conversacion_id, direccion, tipo, texto, enviado_por) values (${conv(tel(1))}, 'saliente', 'text', 'Hola, soy Ale', '${ALE}');
       update conversaciones set agente_activo = false, agente_motivo = 'un asesor respondió a mano' where id = ${conv(tel(1))};`);
  es("EL LEAD Y EL CHAT PASARON A ALE", dueno(tel(1)), `${ALE_V}|${ALE_V}`);
  es("quedó anotado el traspaso a Ale", sql(`select a.vendedor_id from agente_asignaciones a join oportunidades o on o.id=a.oportunidad_id join clientes c on c.id=o.cliente_id where c.telefono='${tel(1)}' and accion='traspaso'`), ALE_V);
  es("la etapa no se tocó", etapa(tel(1)), "Propuesta");

  console.log("\n── 5. SI SE APAGA SIN SABER QUIÉN, VA AL REPARTO ──");
  await escribe(tel(3), "Fin De Horario", "Quiero el diplomado de pastelería");
  es("era del agente", dueno(tel(3)).split("|")[0], AGENTE);
  sql(`update conversaciones set agente_activo = false, agente_motivo = 'auto: terminó la ventana del agente' where id = ${conv(tel(3))}`);
  const d3 = dueno(tel(3)).split("|")[0];
  es("PASÓ A ALGUIEN DEL REPARTO", sql(`select count(*) from vendedores_para_reparto() where id=${d3}`), "1");

  console.log("\n── 6. EL AGENTE TOMA UN LEAD NUEVO QUE NADIE TRABAJÓ ──");
  sql(`update oportunidades set vendedor_id=${ALE_V} where cliente_id=(select id from clientes where telefono='${tel(2)}')`);
  sql(`update conversaciones set agente_activo = true, agente_motivo = 'auto: ventana programada' where id=${conv(tel(2))}`);
  es("PASÓ AL AGENTE", dueno(tel(2)).split("|")[0], AGENTE);
  // Si una persona ya escribió, no se lo quita.
  await escribe(tel(4), "Con Asesora", "Hola, buenas");
  sql(`update oportunidades set vendedor_id=${ALE_V} where cliente_id=(select id from clientes where telefono='${tel(4)}');
       insert into mensajes (conversacion_id, direccion, tipo, texto, enviado_por) values (${conv(tel(4))}, 'saliente', 'text', 'Hola, te ayudo', '${ALE}');
       update conversaciones set agente_activo = true, agente_motivo = 'auto: ventana programada' where id=${conv(tel(4))};`);
  es("CON UNA PERSONA QUE YA ESCRIBIÓ, SIGUE SIENDO DE ALE", dueno(tel(4)).split("|")[0], ALE_V);

  console.log("\n── 7. EL BOTÓN DE MODOS, SIN TOCAR LA REGLA DEL AGENTE ──");
  sql(`update conversaciones set agente_activo=false, agente_modo='manual' where id=${conv(tel(4))};
       update conversaciones set agente_activo=true, agente_motivo='auto: ventana programada' where id=${conv(tel(4))};`);
  es("EN «MI RESPUESTA» EL AGENTE NO SE PRENDE SOLO", sql(`select agente_activo from conversaciones where id=${conv(tel(4))}`), "f");
  sql(`update conversaciones set agente_modo='sugerencias' where id=${conv(tel(4))};
       update conversaciones set agente_activo=true, agente_motivo='auto: ventana programada' where id=${conv(tel(4))};`);
  es("en «Sugerencias» tampoco", sql(`select agente_activo from conversaciones where id=${conv(tel(4))}`), "f");
  sql(`update conversaciones set agente_modo='agente', agente_activo=true, agente_motivo='modo elegido en el CRM: Agente de IA' where id=${conv(tel(4))};`);
  es("elegido a mano sí se prende", sql(`select agente_activo from conversaciones where id=${conv(tel(4))}`), "t");
  sql(`update conversaciones set agente_activo=false, agente_motivo='un asesor respondió a mano' where id=${conv(tel(4))};`);
  es("si responde una persona, el modo elegido se borra", sql(`select coalesce(agente_modo,'(nulo)') from conversaciones where id=${conv(tel(4))}`), "(nulo)");

  console.log("\n── 8. LOS CIERRES: SOLO EL AGENTE Y AGENTE + ASESORA ──");
  const hoy = sql("select (now() at time zone 'America/El_Salvador')::date");
  const mes = hoy.slice(0, 8) + "01";
  const JEFA = sql("select id from usuarios where correo='jefa@lac.test'");
  const como = (sub, q) => sql(`begin; set local role authenticated; set local request.jwt.claims = '{"sub":"${sub}","role":"authenticated"}'; ${q}; commit;`);
  const comoJefa = (q) => como(JEFA, q);
  const antes = JSON.parse(comoJefa(`select agente_resumen_comercial('${mes}', '${hoy}')`));
  // Solo el agente: escribió el agente, y lo único de una persona fue un masivo.
  await escribe(tel(5), "Solo Agente", "Me interesa el diplomado");
  delAgente(tel(5), "¡Claro! Son $400.");
  sql(`insert into envios (nombre, plantilla_nombre, estado) values ('prueba agente ficha', 'x', 'terminado');
       insert into envio_destinatarios (envio_id, cliente_id, telefono, nombre, estado, wa_id) values ((select max(id) from envios where nombre='prueba agente ficha'), (select id from clientes where telefono='${tel(5)}'), '${tel(5)}', 'Solo Agente', 'entregado', 'wamid.masivo-${PREFIJO}');
       insert into mensajes (conversacion_id, wa_id, direccion, tipo, texto, enviado_por) values (${conv(tel(5))}, 'wamid.masivo-${PREFIJO}', 'saliente', 'template', 'Workshop navideño', '${ALE}');`);
  // Agente + asesora: el lead de la sección 4.
  // Y una venta sin el agente, que no entra.
  const ganar = (t, monto) => sql(`update oportunidades set estado_id=4, etapa_id=7, venta_cerrada=${monto}, fecha_cierre='${hoy}', producto_id=(select id from productos order by id limit 1) where cliente_id=(select id from clientes where telefono='${t}')`);
  ganar(tel(5), 400);
  ganar(tel(1), 450);
  await escribe(tel(6), "Sin Agente", "Hola");
  ganar(tel(6), 200);

  const cierres = comoJefa(`select string_agg(c.cliente || '=' || c.tipo, ',' order by c.cliente) from agente_cierres('${mes}', '${hoy}') c join clientes cl on cl.nombre = c.cliente where cl.telefono like '${PREFIJO}%'`);
  console.log(`   (${cierres})`);
  es("SOLO EL AGENTE (el masivo no cuenta como persona)", cierres.includes("Solo Agente=solo_agente"), true);
  es("AGENTE + ASESORA", cierres.includes("Pide Diplomado=agente_asesor"), true);
  es("la venta sin el agente no entra", cierres.includes("Sin Agente"), false);
  const despues = JSON.parse(comoJefa(`select agente_resumen_comercial('${mes}', '${hoy}')`));
  es("el resumen suma uno solo del agente", despues.solo_agente.n - antes.solo_agente.n, 1);
  es("y su monto", Number(despues.solo_agente.monto) - Number(antes.solo_agente.monto), 400);
  es("el resumen suma uno de agente + asesora", despues.agente_asesor.n - antes.agente_asesor.n, 1);
  es("las ventas del mes suman las tres", despues.total_cierres.n - antes.total_cierres.n, 3);
  es("recibió leads este mes", despues.asignados >= 4, true);
  es("pasó leads a una persona", despues.traspasados >= 2, true);
  {
    // En producción el rol Ventas no ve el Tablero; en el banco sí. Se apaga un momento.
    const antes = sql("select string_agg(rol_id||':'||ver, ',') from rol_permisos where modulo='tablero' and rol_id=(select rol_id from usuarios where correo='huri@lac.test')");
    sql("update rol_permisos set ver=false where modulo='tablero' and rol_id=(select rol_id from usuarios where correo='huri@lac.test')");
    try {
      es("una asesora sin el Tablero no ve nada", como("44444444-0000-0000-0000-000000000004", `select coalesce(agente_resumen_comercial('${mes}', '${hoy}')::text, '(nulo)')`), "(nulo)");
      es("ni la lista de cierres", como("44444444-0000-0000-0000-000000000004", `select count(*) from agente_cierres('${mes}', '${hoy}')`), "0");
    } finally {
      for (const x of antes ? antes.split(",") : []) {
        const [rol, ver] = x.split(":");
        sql(`update rol_permisos set ver=${ver === "t" || ver === "true"} where modulo='tablero' and rol_id=${rol}`);
      }
    }
  }

  es("la revisión del equipo no trata al agente como de baja ni sin cuenta",
     comoJefa(`select count(*) from revision_del_equipo() where vendedor_id = ${AGENTE}`), "0");

  console.log("\n── 9. EN PANTALLA ──");
  const galleta = (quien) => {
    const jwt = fs.readFileSync(`${BANCO}/jwt-${quien}.txt`, "utf8").trim();
    const sub = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString()).sub;
    return "base64-" + Buffer.from(JSON.stringify({
      access_token: jwt, token_type: "bearer", expires_in: 86400,
      expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: "x",
      user: { id: sub, email: `${quien}@lac.test` },
    })).toString("base64");
  };
  const errores = [];
  const abrir = async (mod) => {
    const ctx = await nav.newContext({ viewport: { width: 1400, height: 1000 } });
    await ctx.addCookies([{ name: "sb-127-auth-token", value: galleta("jefa"), domain: "127.0.0.1", path: "/" }]);
    const p = await ctx.newPage();
    p.on("pageerror", (e) => errores.push(e.message));
    await p.goto(`${APP}/?mod=${encodeURIComponent(mod)}`, { waitUntil: "networkidle" });
    const cerrar = p.getByRole("button", { name: /^(Cerrar|Close)$/ });
    if (await cerrar.count()) await cerrar.first().click();
    return p;
  };

  for (const mod of ["Tablero Comercial", "Dashboard"]) {
    const p = await abrir(mod);
    const panel = p.locator("[data-trabajo-agente]").first();
    await panel.waitFor({ timeout: 20000 });
    es(`${mod}: está el panel del agente`, await panel.count(), 1);
    const n = async (d) => Number(await panel.locator(`[data-cierres="${d}"] [data-cierres-n]`).innerText());
    es(`${mod}: cierres solo el agente`, await n("solo_agente"), despues.solo_agente.n);
    es(`${mod}: cierres agente + asesora`, await n("agente_asesor"), despues.agente_asesor.n);
    es(`${mod}: la lista tiene la venta de «Solo Agente»`, await panel.locator('[data-cierre="solo_agente"]', { hasText: "Solo Agente" }).count(), 1);
    await panel.screenshot({ path: path.join(SP, `agente-${mod.replace(/\s/g, "-")}.png`) });
    await p.context().close();
  }

  const p = await abrir("Equipos");
  await p.getByRole("button", { name: /Mathieu/ }).first().click();
  await p.locator("[data-ficha-agente]").waitFor({ timeout: 15000 });
  es("Equipos: la ficha del agente lleva su marca", await p.locator("[data-ficha-agente]").count(), 1);
  await p.screenshot({ path: path.join(SP, "agente-ficha-equipos.png") });
  await p.context().close();
  es("sin errores en la página", errores, []);
} finally {
  await nav.close();
  limpiar();
  sql("drop trigger if exists trg_prueba_regla_agente on public.mensajes; drop function if exists public.prueba_regla_agente();");
}

console.log(f ? `\n${f} fallaron` : "\nTodo bien.");
process.exit(f ? 1 : 0);
