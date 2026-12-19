/**
 * «Desbloquear agente para contestar», una casilla del rol (19/12/2026).
 *
 * Sin la casilla, la asesora ve bloqueado el chat que atiende el agente. Con la
 * casilla en su rol, entra como dirección: escribe al cliente y puede poner
 * «Necesita atención». Dirección la marca en Usuarios y Roles.
 *
 * Necesita el banco armado, la app en 3142 y `meta-de-mentira.mjs` en 3144.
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

const TEL = "50399887702";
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
     values (${CONV}, 'wamid.DESBLOQUEA.1', 'entrante', 'text', 'Quiero inscribirme', now());`);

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


const ROL_HURI = sql(`select rol_id from public.usuarios where id = '44444444-0000-0000-0000-000000000004'`);
const casilla = (v) => sql(`update public.roles set desbloquea_agente = ${v} where id = ${ROL_HURI};`);
const HURI_G = galletaDe("jwt-huri.txt", "44444444-0000-0000-0000-000000000004", "huri@lac.test");
const JEFA_G = galletaDe("jwt-jefa.txt", "cccccccc-0000-0000-0000-000000000003", "jefa@lac.test");
casilla(false);

try {
  console.log("── sin la casilla: la asesora ve el chat bloqueado ──");
  {
    const { p, ctx } = await abrir(HURI_G);
    es("está bloqueado", await p.locator("[data-chat-bloqueado]").count(), 1);
    es("no ve «Desbloquear»", await p.locator("[data-desbloquear-agente]").count(), 0);
    await ctx.close();
  }

  console.log("\n── dirección marca la casilla en Usuarios y Roles ──");
  {
    const ctx = await nav.newContext({ viewport: { width: 1400, height: 1000 } });
    await ctx.addCookies([{ name: "sb-127-auth-token", value: JEFA_G, domain: "127.0.0.1", path: "/" }]);
    const p = await ctx.newPage();
    p.on("pageerror", (e) => errores.push(e.message));
    await p.goto(`http://127.0.0.1:3142/?mod=${encodeURIComponent("Usuarios y Roles")}`, { waitUntil: "networkidle" });
    for (let i = 0; i < 3; i++) {
      const d = p.locator("[role=dialog]");
      if (!(await d.count())) break;
      const x = d.getByRole("button", { name: /Cerrar|Close|Entendido|Listo|Más tarde/ });
      if (await x.count()) await x.first().click().catch(() => {});
      else await p.keyboard.press("Escape");
      await p.waitForTimeout(300);
    }
    await p.getByRole("button", { name: /Roles y Permisos/ }).click();
    await p.waitForTimeout(800);
    const caja = p.locator(`[data-desbloquea-agente="${ROL_HURI}"]`);
    es("la casilla está en el rol de la asesora", await caja.count(), 1);
    es("con el texto «Desbloquear agente para contestar»",
      /Desbloquear agente para contestar/.test(await p.locator(`label:has([data-desbloquea-agente="${ROL_HURI}"])`).innerText()), true);
    // La casilla se guarda y la pantalla se refresca: cambia después, no al clic.
    await caja.click();
    for (let i = 0; i < 20 && sql(`select desbloquea_agente from public.roles where id = ${ROL_HURI}`) !== "t"; i++) {
      await p.waitForTimeout(300);
    }
    es("queda guardada en el rol", sql(`select desbloquea_agente from public.roles where id = ${ROL_HURI}`), "t");
    await p.waitForFunction((id) => document.querySelector(`[data-desbloquea-agente="${id}"]`)?.checked === true, ROL_HURI, { timeout: 10000 });
    es("y la pantalla la muestra marcada", await caja.isChecked(), true);
    await p.screenshot({ path: `${SP}/desbloquea-rol.png` });
    await ctx.close();
  }

  console.log("\n── con la casilla: la asesora entra como dirección ──");
  {
    const { p, ctx } = await abrir(HURI_G);
    es("ya no está bloqueado", await p.locator("[data-chat-bloqueado]").count(), 0);
    es("puede escribirle al cliente", await casillaNota(p).isDisabled(), false);
    es("ve «Desbloquear para el equipo»", await p.locator("[data-desbloquear-agente]").count(), 1);
    await p.screenshot({ path: `${SP}/desbloquea-asesora.png` });

    // Le escribe al cliente: el servidor la deja pasar (Meta de mentira en 3144).
    await caja(p).fill("Hola, te escribo yo para ayudarte");
    await p.locator('button:has-text("Enviar")').last().click();
    await p.waitForTimeout(2500);
    es("el mensaje sale al cliente", mensajes().split("|")[0], "1");

    await p.locator("[data-desbloquear-agente]").click();
    await p.waitForTimeout(1800);
    es("y puede poner «Necesita atención»",
      sql(`select count(*) from public.conversacion_etiquetas where conversacion_id = ${CONV} and etiqueta_id = ${ATENCION}`), "1");
    await ctx.close();
  }

  console.log("\n── se le quita la casilla: vuelve a estar bloqueado ──");
  sql(`delete from public.conversacion_etiquetas where conversacion_id = ${CONV};`);
  sql(`update public.conversaciones set agente_activo = true where id = ${CONV};`);
  casilla(false);
  {
    const { p, ctx } = await abrir(HURI_G);
    es("bloqueado otra vez", await p.locator("[data-chat-bloqueado]").count(), 1);
    await ctx.close();
  }
  es("sin errores en la página", errores, []);
} finally {
  casilla(false);
  await nav.close();
  limpiar();
}
console.log(f ? `\n${f} falla(s)` : "\ntodo bien");
process.exit(f ? 1 : 0);
