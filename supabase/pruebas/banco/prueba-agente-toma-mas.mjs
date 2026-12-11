/**
 * El agente toma más chats (11/12/2026): los que llegan de un anuncio, los que
 * preguntan por cursos y el saludo de un contacto nuevo, con los filtros de
 * siempre. Ver `20261216120000_agente_toma_mas_chats.sql`.
 *
 *     node supabase/pruebas/banco/prueba-agente-toma-mas.mjs
 *
 * Necesita el banco armado (`armar.sh`) y la aplicación corriendo en 3142.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";

const APP = "http://127.0.0.1:3142";
const SECRETO = "secreto-de-prueba";

const sql = (q) => {
  const ruta = path.join(os.tmpdir(), `prueba-toma-mas-${process.pid}-${Math.random()}.sql`);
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

async function escribe(tel, nombre, texto, titular = null) {
  const msg = { from: tel, id: "wamid." + crypto.randomUUID(), timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: texto } };
  if (titular) msg.referral = { source_type: "ad", source_id: "123", headline: titular, body: "Anuncio de prueba", source_url: "https://fb.me/x" };
  const carga = {
    object: "whatsapp_business_account",
    entry: [{ id: "222", changes: [{ field: "messages", value: {
      messaging_product: "whatsapp",
      metadata: { phone_number_id: "111" },
      contacts: [{ profile: { name: nombre }, wa_id: tel }],
      messages: [msg],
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

const PREFIJO = "50378" + String(Date.now()).slice(-4);
const tel = (n) => `${PREFIJO}${String(n).padStart(2, "0")}`;
const ALE = "11111111-0000-0000-0000-000000000001";

const limpiar = () => sql(`
  delete from agente_asignaciones where oportunidad_id in (select o.id from oportunidades o join clientes c on c.id=o.cliente_id where c.telefono like '${PREFIJO}%');
  delete from mensajes where conversacion_id in (select id from conversaciones where telefono like '${PREFIJO}%');
  delete from conversaciones where telefono like '${PREFIJO}%';
  delete from seguimientos where oportunidad_id in (select o.id from oportunidades o join clientes c on c.id=o.cliente_id where c.telefono like '${PREFIJO}%');
  delete from oportunidades where cliente_id in (select id from clientes where telefono like '${PREFIJO}%');
  delete from clientes where telefono like '${PREFIJO}%';
`);

// La configuración del agente, como en producción pero con el horario abierto todo el día.
const config = (extra = "") => sql(`
  create table if not exists public.agente_config (clave text primary key, valor text);
  delete from agente_config where clave in ('ampliar_auto','auto_activar','numeros_prueba','ventana_tipo','ventana_diaria_desde','ventana_diaria_hasta','zona_horaria','ignorar_regex','auto_excluir_regex','otros_programas_regex','anuncio_otro_regex');
  insert into agente_config (clave, valor) values
    ('ampliar_auto', 'on'), ('auto_activar', 'on'), ('numeros_prueba', ''),
    ('ventana_tipo', 'diaria'), ('ventana_diaria_desde', '00:00'), ('ventana_diaria_hasta', '23:59'),
    ('zona_horaria', 'America/El_Salvador'),
    ('ignorar_regex', 'carnet'),
    ('auto_excluir_regex', '(ex\\s*alumn|soy\\s+alumn|empleo|queja)'),
    ('otros_programas_regex', 'sommel'),
    ('anuncio_otro_regex', '(WORKSHOP(?!.*(CROQU|NAVIDE))|MASTER ?CLASS|DARK KITCHEN)');
  ${extra}
`);

config(`insert into vendedores (nombre, activo, es_agente) select 'Mathieu (Agente IA)', true, true where not exists (select 1 from vendedores where es_agente);`);
const AGENTE = sql("select id from vendedores where es_agente");

const toma = (t) => sql(`select coalesce(agente_activo::text,'-') || '|' || coalesce(agente_motivo,'-') from conversaciones where telefono='${t}'`);
const lead = (t) => sql(`select coalesce(o.vendedor_id::text,'-') from oportunidades o join clientes c on c.id=o.cliente_id where c.telefono='${t}' order by o.id desc limit 1`);

try {
  limpiar();

  console.log("── 1. LOS TRES CASOS NUEVOS ──");
  await escribe(tel(1), "Del Anuncio", "¿Cuánto cuesta?", "CURSO CORTO");
  es("ANUNCIO DE CURSO CORTO: LO TOMA", toma(tel(1)), "true|auto: ventana programada (ampliación: anuncio)");
  es("y el lead es del agente", lead(tel(1)), AGENTE);

  await escribe(tel(2), "Pregunta Curso", "Buenas, ¿tienen cursos de pastelería para principiantes?");
  es("PREGUNTA POR CURSOS: LO TOMA", toma(tel(2)), "true|auto: ventana programada (ampliación: curso)");

  await escribe(tel(3), "Solo Saluda", "Hola, buenas tardes");
  es("SALUDO DE UN CONTACTO NUEVO: LO TOMA", toma(tel(3)), "true|auto: ventana programada (ampliación: saludo)");
  es("y el lead es del agente", lead(tel(3)), AGENTE);

  console.log("\n── 2. LO QUE NO TOMA ──");
  await escribe(tel(4), "Otro Workshop", "Info", "WORKSHOP DE VERANO");
  es("anuncio que la configuración deja fuera (workshop que no es de Navidad)", toma(tel(4)).split("|")[0], "false");
  await escribe(tel(5), "Navidad", "Info", "WORKSHOP NAVIDEÑO");
  es("el workshop navideño sí", toma(tel(5)).split("|")[0], "true");

  await escribe(tel(6), "Ex Alumna", "Hola, soy alumna y quiero un curso", "CURSO CORTO");
  es("alumna (excluido)", toma(tel(6)).split("|")[0], "false");
  await escribe(tel(7), "Carnet", "Hola, mi carnet del curso");
  es("carnet (ignorado)", toma(tel(7)).split("|")[0], "false");
  await escribe(tel(8), "Algo Más", "Necesito una factura de mi pago");
  es("un mensaje que no es ninguno de los casos", toma(tel(8)).split("|")[0], "false");

  // Un saludo de alguien que ya escribió antes no cuenta como contacto nuevo.
  await escribe(tel(9), "Ya Escribió", "Necesito una constancia");
  await escribe(tel(9), "Ya Escribió", "Hola");
  es("saludo de alguien que ya había escrito", toma(tel(9)).split("|")[0], "false");

  // Si una persona del equipo escribió en los últimos 7 días, no lo toma.
  await escribe(tel(10), "Con Asesora", "Necesito una constancia");
  sql(`insert into mensajes (conversacion_id, direccion, tipo, texto, enviado_por) values ((select id from conversaciones where telefono='${tel(10)}'), 'saliente', 'text', 'Hola, te ayudo', '${ALE}')`);
  await escribe(tel(10), "Con Asesora", "¿Y tienen cursos de cocina?");
  es("con una asesora que ya escribió", toma(tel(10)).split("|")[0], "false");

  // Ex-alumno: alguna venta ganada.
  await escribe(tel(11), "Ganado", "Necesito una constancia");
  sql(`update oportunidades set estado_id=4, etapa_id=7, fecha_cierre=current_date where cliente_id=(select id from clientes where telefono='${tel(11)}')`);
  await escribe(tel(11), "Ganado", "¿Tienen cursos nuevos?");
  es("ex-alumno con venta ganada", toma(tel(11)).split("|")[0], "false");

  // «Mi respuesta» elegido a mano.
  await escribe(tel(12), "Manual", "Necesito una constancia");
  sql(`update conversaciones set agente_modo='manual' where telefono='${tel(12)}'`);
  await escribe(tel(12), "Manual", "¿Tienen cursos de cocina?");
  es("chat en «Mi respuesta»", toma(tel(12)).split("|")[0], "false");

  console.log("\n── 3. HORARIO E INTERRUPTOR ──");
  config(`update agente_config set valor = to_char((now() at time zone 'America/El_Salvador') + interval '2 hours', 'HH24:MI') where clave='ventana_diaria_desde';
          update agente_config set valor = to_char((now() at time zone 'America/El_Salvador') + interval '3 hours', 'HH24:MI') where clave='ventana_diaria_hasta';`);
  await escribe(tel(13), "Fuera De Hora", "¿Cuánto cuesta?", "CURSO CORTO");
  es("fuera del horario del agente no lo toma", toma(tel(13)).split("|")[0], "false");

  config("update agente_config set valor='off' where clave='ampliar_auto';");
  await escribe(tel(14), "Apagado", "¿Cuánto cuesta?", "CURSO CORTO");
  es("con el interruptor apagado no lo toma", toma(tel(14)).split("|")[0], "false");

  config("update agente_config set valor='prueba' where clave='numeros_prueba';");
  config("update agente_config set valor='50300000000' where clave='numeros_prueba';");
  await escribe(tel(15), "Modo Prueba", "¿Cuánto cuesta?", "CURSO CORTO");
  es("en modo prueba no lo toma", toma(tel(15)).split("|")[0], "false");

  console.log("\n── 4. EL MENSAJE ENTRA SIEMPRE ──");
  es("todos los mensajes quedaron guardados",
     sql(`select count(*) from mensajes m join conversaciones c on c.id=m.conversacion_id where c.telefono like '${PREFIJO}%' and m.direccion='entrante'`), "19");
} finally {
  limpiar();
  sql("delete from agente_config where clave in ('ampliar_auto','auto_activar','numeros_prueba','ventana_tipo','ventana_diaria_desde','ventana_diaria_hasta','zona_horaria','ignorar_regex','auto_excluir_regex','otros_programas_regex','anuncio_otro_regex');");
}

console.log(f ? `\n${f} fallaron` : "\nTodo bien.");
process.exit(f ? 1 : 0);
