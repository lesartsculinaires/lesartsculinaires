/**
 * El chat que atiende el agente, bloqueado para las asesoras (17/12/2026).
 *
 * Mientras el agente lleva el chat y no marcó «Necesita atención», la asesora
 * sólo puede dejar notas internas (y no la de «#agente off»). Con la viñeta,
 * contesta. Dirección entra siempre.
 *
 * Necesita el banco armado (`armar.sh`) y la aplicación en 3142.
 */
import { chromium } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";

const sql = (q) => {
  const ruta = path.join(os.tmpdir(), `prueba-bloqueo-${process.pid}-${Math.random()}.sql`);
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

const TEL = "50399887701";
const limpiar = () =>
  sql(`
    delete from public.conversacion_etiquetas where conversacion_id in (select id from public.conversaciones where telefono = '${TEL}');
    delete from public.mensajes where conversacion_id in (select id from public.conversaciones where telefono = '${TEL}');
    delete from public.conversaciones where telefono = '${TEL}';
  `);
limpiar();

// La viñeta con que el agente pide ayuda, como en producción.
sql(`insert into public.etiquetas (id, nombre)
     select (select coalesce(max(id), 0) + 1 from public.etiquetas), 'Necesita atención'
     where not exists (select 1 from public.etiquetas where lower(nombre) = lower('Necesita atención'));`);
const ATENCION = sql(`select id from public.etiquetas where lower(nombre) = lower('Necesita atención') limit 1`);
const HURI = sql(`select id from public.vendedores where usuario_id = '44444444-0000-0000-0000-000000000004' limit 1`);

const CONV = sql(`
  insert into public.conversaciones (telefono, identificador, nombre_perfil, canal, ultimo_mensaje_en, ultimo_texto, vendedor_id, agente_activo, agente_cambiado_en, agente_motivo)
  values ('${TEL}', '${TEL}', 'Cliente del agente', 'whatsapp', now(), 'Quiero inscribirme', ${HURI}, true, now(), 'prueba: el agente lleva este chat')
  returning id;`).split("\n")[0];
sql(`insert into public.mensajes (conversacion_id, wa_id, direccion, tipo, texto, creado_en)
     values (${CONV}, 'wamid.BLOQUEO.1', 'entrante', 'text', 'Quiero inscribirme', now());`);

const galletaDe = (archivo, id, correo) => {
  const jwt = fs.readFileSync(`/home/user/lesartsculinaires/supabase/pruebas/banco/${archivo}`, "utf8").trim();
  return (
    "base64-" +
    Buffer.from(
      JSON.stringify({
        access_token: jwt, token_type: "bearer", expires_in: 86400,
        expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: "x",
        user: { id, email: correo },
      }),
    ).toString("base64")
  );
};

const nav = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });
const errores = [];
const SP = process.env.SP ?? os.tmpdir();

const abrir = async (galleta) => {
  const ctx = await nav.newContext({ viewport: { width: 1400, height: 1000 } });
  await ctx.addCookies([{ name: "sb-127-auth-token", value: galleta, domain: "127.0.0.1", path: "/" }]);
  await ctx.addInitScript((h) => {
    try { localStorage.setItem("lac.reservas.visto", h); } catch {}
  }, new Date().toISOString().slice(0, 10));
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errores.push(e.message));
  await p.goto("http://127.0.0.1:3142/?mod=x", { waitUntil: "networkidle" });
  await p.waitForTimeout(2500);
  await p.locator('aside button[data-mod="Inbox"]').click();
  await p.waitForTimeout(1800);
  await p.locator(`button.row[data-conv="${CONV}"]`).click();
  await p.waitForTimeout(1500);
  return { p, ctx };
};
const caja = (p) => p.locator("textarea").last();
const casillaNota = (p) => p.locator('label:has-text("Nota interna") input[type="checkbox"]');
const mensajes = () =>
  sql(`select count(*) filter (where not privado) || '|' || count(*) filter (where privado)
         from public.mensajes where conversacion_id = ${CONV} and direccion = 'saliente'`);

console.log("── la asesora, con el agente llevando el chat ──");
{
  const { p, ctx } = await abrir(galletaDe("jwt-huri.txt", "44444444-0000-0000-0000-000000000004", "huri@lac.test"));
  es("dice que el chat está bloqueado", await p.locator("[data-chat-bloqueado]").count(), 1);
  es("la caja queda en nota interna", await casillaNota(p).isChecked(), true);
  es("y no se puede destildar", await casillaNota(p).isDisabled(), true);
  es("no está el selector del modo del agente", await p.locator('button:has-text("Mi respuesta")').count(), 0);
  await p.screenshot({ path: `${SP}/bloqueo-asesora.png` });

  await caja(p).fill("Ojo: pidió precio del diplomado");
  await p.locator('button:has-text("Guardar nota")').click();
  await p.waitForTimeout(1500);
  es("la nota interna se guarda y al cliente no le sale nada", mensajes(), "0|1");

  await caja(p).fill("#agente off");
  await p.locator('button:has-text("Guardar nota")').click();
  await p.waitForTimeout(1500);
  es("la nota «#agente off» no se guarda", mensajes(), "0|1");
  es("y el agente sigue con el chat", sql(`select agente_activo from public.conversaciones where id = ${CONV}`), "t");

  // Aunque se fuerce la pantalla (se le saca el «disabled» a la casilla), el
  // servidor no deja que le llegue nada al cliente.
  await casillaNota(p).evaluate((el) => el.removeAttribute("disabled"));
  await casillaNota(p).click({ force: true });
  await caja(p).fill("Hola, te escribo yo");
  await p.locator('button:has-text("Enviar")').last().click({ force: true }).catch(() => {});
  await p.waitForTimeout(2000);
  es("forzando la pantalla, el servidor tampoco lo manda", mensajes(), "0|1");
  await ctx.close();
}

console.log("── el agente marca «Necesita atención» ──");
sql(`insert into public.conversacion_etiquetas (conversacion_id, etiqueta_id) values (${CONV}, ${ATENCION});`);
{
  const { p, ctx } = await abrir(galletaDe("jwt-huri.txt", "44444444-0000-0000-0000-000000000004", "huri@lac.test"));
  es("ya no está bloqueado", await p.locator("[data-chat-bloqueado]").count(), 0);
  es("se puede escribir al cliente", await casillaNota(p).isDisabled(), false);
  await p.screenshot({ path: `${SP}/bloqueo-desbloqueado.png` });
  await ctx.close();
}
sql(`delete from public.conversacion_etiquetas where conversacion_id = ${CONV};`);

console.log("── dirección entra siempre, y es la única que desbloquea ──");
{
  const { p, ctx } = await abrir(galletaDe("jwt-jefa.txt", "cccccccc-0000-0000-0000-000000000003", "jefa@lac.test"));
  es("para dirección no está bloqueado", await p.locator("[data-chat-bloqueado]").count(), 0);
  es("y puede escribir al cliente", await casillaNota(p).isDisabled(), false);
  es("ve «Desbloquear para el equipo»", await p.locator("[data-desbloquear-agente]").count(), 1);
  await p.screenshot({ path: `${SP}/bloqueo-direccion.png` });
  await p.locator("[data-desbloquear-agente]").click();
  await p.waitForTimeout(1800);
  es("al desbloquear queda puesta «Necesita atención»",
    sql(`select count(*) from public.conversacion_etiquetas where conversacion_id = ${CONV} and etiqueta_id = ${ATENCION}`), "1");
  es("y ofrece «Volver a bloquear»", await p.locator("[data-bloquear-agente]").count(), 1);
  await ctx.close();
}
{
  const { p, ctx } = await abrir(galletaDe("jwt-huri.txt", "44444444-0000-0000-0000-000000000004", "huri@lac.test"));
  es("la asesora ya puede contestar", await p.locator("[data-chat-bloqueado]").count(), 0);
  es("y no ve los botones de dirección", await p.locator("[data-desbloquear-agente], [data-bloquear-agente]").count(), 0);
  await ctx.close();
}
{
  const { p, ctx } = await abrir(galletaDe("jwt-jefa.txt", "cccccccc-0000-0000-0000-000000000003", "jefa@lac.test"));
  await p.locator("[data-bloquear-agente]").click();
  await p.waitForTimeout(1800);
  es("«Volver a bloquear» saca la viñeta",
    sql(`select count(*) from public.conversacion_etiquetas where conversacion_id = ${CONV} and etiqueta_id = ${ATENCION}`), "0");
  await ctx.close();
}

console.log("── la asesora no puede desbloquearse sola ──");
{
  // Directo contra la base, como lo haría alguien saltándose la pantalla.
  const comoQuien = (sub) => `
    begin;
    select set_config('request.jwt.claims', '{"sub":"${sub}","role":"authenticated"}', true);
    set local role authenticated;
    insert into public.conversacion_etiquetas (conversacion_id, etiqueta_id) values (${CONV}, ${ATENCION});
    rollback;`;
  const ruta = path.join(os.tmpdir(), `prueba-bloqueo-vineta-${process.pid}.sql`);
  const correr = (q) => {
    fs.writeFileSync(ruta, q, "utf8");
    fs.chmodSync(ruta, 0o644);
    try {
      return execSync(`su postgres -c "psql -h /tmp -p 5511 -d crm -A -t -q -f ${ruta}" 2>&1`, { encoding: "utf8" });
    } finally {
      fs.rmSync(ruta, { force: true });
    }
  };
  es("la base no deja que una asesora ponga «Necesita atención»",
    /puede desbloquear un chat del agente/.test(correr(comoQuien("44444444-0000-0000-0000-000000000004"))), true);
  es("a dirección sí", /ERROR/.test(correr(comoQuien("cccccccc-0000-0000-0000-000000000003"))), false);
  es("ni el agente ni la llave de servicio quedan frenados",
    /ERROR/.test(correr(`begin; insert into public.conversacion_etiquetas (conversacion_id, etiqueta_id) values (${CONV}, ${ATENCION}); rollback;`)), false);

  const { p, ctx } = await abrir(galletaDe("jwt-huri.txt", "44444444-0000-0000-0000-000000000004", "huri@lac.test"));
  // El filtro de la lista también se llama así: se cuenta antes y después de
  // abrir «+ Etiqueta», y no tiene que aparecer ninguno nuevo.
  const antes = await p.locator('button:has-text("Necesita atención")').count();
  await p.locator('button:has-text("+ Etiqueta")').first().click().catch(() => {});
  await p.waitForTimeout(600);
  const despues = await p.locator('button:has-text("Necesita atención")').count();
  es("en «+ Etiqueta» la asesora no ve «Necesita atención»", despues - antes, 0);
  await ctx.close();
}

console.log("── una marca sin la viñeta (HC hoy) no se bloquea ──");
sql(`update public.etiquetas set nombre = 'Necesita atención (prueba)' where id = ${ATENCION};`);
{
  const { p, ctx } = await abrir(galletaDe("jwt-huri.txt", "44444444-0000-0000-0000-000000000004", "huri@lac.test"));
  es("sin la viñeta no hay cómo desbloquear, así que no se bloquea", await p.locator("[data-chat-bloqueado]").count(), 0);
  await ctx.close();
}
sql(`update public.etiquetas set nombre = 'Necesita atención' where id = ${ATENCION};`);

es("sin errores en la página", errores, []);
await nav.close();
limpiar();
console.log(f ? `\n${f} falla(s)` : "\ntodo bien");
process.exit(f ? 1 : 0);
