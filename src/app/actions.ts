"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath, revalidateTag } from "next/cache";

import { ETIQUETA_CATALOGO } from "@/lib/supabase/queries";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { getAdminClient } from "@/lib/supabase/admin";
import { env, marcaDelPedido } from "@/lib/marca/servidor";
import { supabasePublico } from "@/lib/supabase/config";
import {
  altaLead,
  anotarCanal,
  contactosConocidos,
  numeroDeCodigo,
  type DatosLead,
} from "@/lib/crm/altaLead";
import {
  agruparEnLeads,
  asignarClientes,
  colgarDeLosQueYaEstan,
  repartir,
} from "@/lib/crm/lotesImportacion";
import { anotarSeguimientoDeNota, filaDeSeguimiento } from "@/lib/crm/notaConSeguimiento";
import { cerrarMiDispositivo } from "@/app/sesiones-actions";
import { buscarDuplicados, type Coincidencia, type DatosContacto } from "@/lib/duplicados";
import {
  COLUMNAS_DE_FUSION,
  ETIQUETA_CAMPO,
  listarCampos,
  planificarFusion,
  type Choque,
  type DatosCliente,
} from "@/lib/fusion";
import {
  COLUMNAS_DE_LEAD,
  ETIQUETA_LEAD,
  cualAbsorbe,
  fundirEntrantes,
  listarCamposDeLead,
  planificarLead,
  type CampoLead,
  type LeadExistente,
  type PorQueNoSeJunta,
} from "@/lib/leadRepetido";
import { traerTodo } from "@/lib/supabase/paginar";
import { getServerClient } from "@/lib/supabase/server";
import { COOKIE_MODULO } from "@/lib/ultimoModulo";
import type { ClientePatch, EventoPatch, OportunidadPatch } from "@/lib/types";

export interface ActionResult {
  ok: boolean;
  error: string | null;
}

/*
 * Ver el gemelo en `inbox-actions.ts`: no se manda a volver a entrar en el
 * primer tropiezo, porque casi nunca es que la sesión no valga.
 */
const NO_SESSION: ActionResult = {
  ok: false,
  error: "No pudimos confirmar tu sesión. Probá de nuevo; si sigue, volvé a iniciar sesión.",
};

/**
 * ¿Este error es «esa columna todavía no existe»?
 *
 * Pasa en la ventana que va entre el despliegue del código y la corrida del
 * SQL, que acá no son el mismo momento: Netlify publica solo y la migración la
 * corre alguien a mano en Supabase. En esa ventana la ficha ya muestra la
 * casilla nueva y la base todavía no la tiene.
 *
 * Sin esto el asesor ve «Could not find the 'correlativo' column of
 * 'oportunidades' in the schema cache», escribe que el CRM se rompió, y quien
 * lo lea no tiene forma de saber que lo único que falta es correr un archivo.
 * Con esto lo dice el mensaje.
 *
 *   PGRST204   PostgREST no la tiene en su caché de esquema (un update).
 *   42703      Postgres dice que la columna no existe (un select).
 */
const faltaLaColumna = (error: { code?: string; message?: string }): string | null => {
  if (error.code !== "PGRST204" && error.code !== "42703") return null;
  const cual = /'([a-z_]+)'|column "?([a-z_]+)"?/i.exec(error.message ?? "");
  const nombre = cual?.[1] ?? cual?.[2];
  return (
    `La base todavía no tiene la columna${nombre ? ` «${nombre}»` : ""}. ` +
    "Falta correr la migración pendiente en Supabase; hasta entonces ese campo " +
    "no se puede guardar. El resto de la ficha funciona igual."
  );
};

/**
 * Persist an edit to one opportunity.
 *
 * The UI updates optimistically and calls this in the background; a failure
 * surfaces as a banner rather than rolling the interface back, so a dropped
 * connection never discards what the user just did.
 */
export async function updateOportunidad(
  id: number,
  patch: OportunidadPatch,
): Promise<ActionResult> {
  if (Object.keys(patch).length === 0) return { ok: true, error: null };

  const supabase = await getServerClient();
  if (!supabase) return NO_SESSION;

  const { error } = await supabase.from("oportunidades").update(patch).eq("id", id);
  if (error) return { ok: false, error: faltaLaColumna(error) ?? error.message };

  revalidatePath("/");
  return { ok: true, error: null };
}

/**
 * Guardar por qué programas preguntó un lead.
 *
 * ---------------------------------------------------------------------------
 * POR QUÉ ESTO NO TOCA `producto_id`
 * ---------------------------------------------------------------------------
 *
 * Son dos preguntas distintas y se contestan por separado. `producto_id` es
 * qué se está vendiendo —uno solo, el que cuenta en el Dashboard y en los
 * montos— y se cambia con `updateOportunidad` como siempre. Esto es por qué
 * preguntó la persona, que pueden ser varios y no mueve ninguna cuenta.
 *
 * Mezclarlos haría que marcar un interés más cambiara sin querer el programa
 * de la venta, y con él el reporte del mes.
 *
 * ---------------------------------------------------------------------------
 * Y POR QUÉ EL PRINCIPAL NO SE PUEDE SACAR
 * ---------------------------------------------------------------------------
 *
 * Porque si se pudiera, un lead quedaría vendiendo Pastelería y diciendo que
 * nunca preguntó por Pastelería. Se filtra acá y además lo sostiene un
 * disparador en la base, que es el que vale cuando el lead se toca desde la
 * importación, el formulario público o el webhook.
 */
export async function guardarProgramasDeInteres(
  oportunidadId: number,
  productoIds: readonly number[],
): Promise<ActionResult> {
  const supabase = await getServerClient();
  if (!supabase) return NO_SESSION;

  const { data: lead, error: errLead } = await supabase
    .from("oportunidades")
    .select("producto_id")
    .eq("id", oportunidadId)
    .maybeSingle();

  if (errLead) return { ok: false, error: errLead.message };
  if (!lead) return { ok: false, error: "Ese lead ya no existe. Recargá la página." };

  const principal = (lead as { producto_id: number | null }).producto_id;
  const quedan = [...new Set(productoIds.filter((id) => Number.isFinite(id)))];
  if (principal != null && !quedan.includes(principal)) quedan.push(principal);

  /*
   * Se borra lo que sobra y se agrega lo que falta, en vez de borrar todo y
   * volver a escribir. Borrar todo dejaría al lead sin ningún programa
   * durante un instante, y en ese instante el disparador de la base y
   * cualquier consulta que pase verían un lead que no preguntó por nada.
   */
  const { data: ahora, error: errAhora } = await supabase
    .from("oportunidad_programas")
    .select("producto_id")
    .eq("oportunidad_id", oportunidadId);

  if (errAhora) return { ok: false, error: errAhora.message };

  const previos = ((ahora ?? []) as { producto_id: number }[]).map((r) => r.producto_id);
  const sobran = previos.filter((id) => !quedan.includes(id));
  const faltan = quedan.filter((id) => !previos.includes(id));

  if (sobran.length > 0) {
    const { error } = await supabase
      .from("oportunidad_programas")
      .delete()
      .eq("oportunidad_id", oportunidadId)
      .in("producto_id", sobran);
    if (error) return { ok: false, error: error.message };
  }

  if (faltan.length > 0) {
    const { error } = await supabase
      .from("oportunidad_programas")
      .insert(faltan.map((producto_id) => ({ oportunidad_id: oportunidadId, producto_id })));
    if (error) return { ok: false, error: error.message };
  }

  revalidatePath("/");
  return { ok: true, error: null };
}

/**
 * Update the client record behind an opportunity.
 *
 * `clientes` is shared across opportunities, so renaming a client or fixing a
 * phone number changes every opportunity that points at it. The drawer says so
 * before the user edits.
 */
export async function updateCliente(
  clienteId: number,
  patch: ClientePatch,
): Promise<ActionResult> {
  if (Object.keys(patch).length === 0) return { ok: true, error: null };

  // The column is `not null`; an empty box would otherwise wipe the name.
  if (patch.nombre !== undefined && patch.nombre.trim() === "") {
    return { ok: false, error: "El nombre del cliente no puede quedar vacío." };
  }

  const supabase = await getServerClient();
  if (!supabase) return NO_SESSION;

  const { error } = await supabase
    .from("clientes")
    .update(patch)
    .eq("id", clienteId);

  if (error) return { ok: false, error: faltaLaColumna(error) ?? error.message };

  revalidatePath("/");
  return { ok: true, error: null };
}

/**
 * Lo que hay que contarle al asesor después de guardar una nota.
 *
 * Casi siempre es nada. Cuando la nota pedía un seguimiento, es la frase que
 * dice qué se entendió: para qué día quedó anotado y cada cuánto se repite.
 */
export interface ResultadoNota extends ActionResult {
  /** «Seguimiento de pago el 15 de cada mes. El próximo, el 15 de septiembre.» */
  seguimiento: string | null;
}

/** Add a note to an opportunity's log. */
export async function addNota(
  oportunidadId: number,
  nota: string,
): Promise<ResultadoNota> {
  const texto = nota.trim();
  if (!texto) return { ok: true, error: null, seguimiento: null };

  const supabase = await getServerClient();
  if (!supabase) return { ...NO_SESSION, seguimiento: null };

  // Queda firmada. Una bitácora sin autor sirve para acordarse de qué pasó,
  // pero no para preguntarle a alguien; y cuando un cliente se pasa de asesor,
  // saber quién escribió cada cosa es la mitad del valor.
  const { data: { user } = { user: null } } = await supabase.auth.getUser();

  const { data: guardada, error } = await supabase
    .from("oportunidad_notas")
    .insert({
      oportunidad_id: oportunidadId,
      nota: texto,
      origen: "comentario",
      autor_id: user?.id ?? null,
    })
    .select("id")
    .maybeSingle();

  if (error) return { ok: false, error: error.message, seguimiento: null };

  const seguimiento = await anotarSeguimientoDeNota(
    supabase,
    oportunidadId,
    texto,
    guardada?.id == null ? null : Number(guardada.id),
    user?.id ?? null,
  );

  revalidatePath("/");
  return { ok: true, error: null, seguimiento };
}


/** Una línea de la bitácora, lista para mostrar. */
export interface NotaRegistrada {
  id: number;
  nota: string;
  /** `comentario` lo escribió alguien; `adjunto` lo dejó el sistema. */
  origen: string;
  creadaEn: string;
  /** Quién la escribió. Null en las viejas y en las automáticas. */
  autor: string | null;
}

export interface ResultadoNotas {
  ok: boolean;
  error: string | null;
  notas: NotaRegistrada[];
}

/**
 * La bitácora de una oportunidad, de lo más nuevo a lo más viejo.
 *
 * El nombre del autor se busca aparte y no con un `join`: la nota apunta a
 * `auth.users`, no a la tabla `usuarios` del CRM, así que PostgREST no puede
 * unirlas solo. Son dos consultas y unas pocas filas.
 */
export async function listarNotas(oportunidadId: number): Promise<ResultadoNotas> {
  const supabase = await getServerClient();
  if (!supabase) return { ...NO_SESSION, notas: [] };

  const { data, error } = await supabase
    .from("oportunidad_notas")
    .select("id, nota, origen, autor_id, created_at")
    .eq("oportunidad_id", oportunidadId)
    .order("created_at", { ascending: false })
    .limit(200);

  if (error) return { ok: false, error: error.message, notas: [] };

  const filas = data ?? [];
  const ids = [...new Set(filas.map((f) => f.autor_id).filter(Boolean))] as string[];

  const nombres = new Map<string, string>();
  if (ids.length > 0) {
    const { data: gente } = await supabase
      .from("usuarios")
      .select("id, nombre, correo")
      .in("id", ids);

    for (const u of gente ?? []) {
      // Sin nombre cargado se usa el correo: peor que un nombre, mucho mejor
      // que no decir nada.
      nombres.set(String(u.id), String(u.nombre || u.correo || ""));
    }
  }

  return {
    ok: true,
    error: null,
    notas: filas.map((f) => ({
      id: Number(f.id),
      nota: String(f.nota ?? ""),
      origen: String(f.origen ?? "comentario"),
      creadaEn: String(f.created_at),
      autor: f.autor_id ? (nombres.get(String(f.autor_id)) ?? null) : null,
    })),
  };
}

export async function updateEvento(
  id: number,
  patch: EventoPatch,
): Promise<ActionResult> {
  if (Object.keys(patch).length === 0) return { ok: true, error: null };

  const supabase = await getServerClient();
  if (!supabase) return NO_SESSION;

  const { error } = await supabase.from("eventos").update(patch).eq("id", id);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/");
  return { ok: true, error: null };
}

export interface NuevoEvento {
  oportunidad_id: number;
  tipo_id: number;
  vendedor_id: number | null;
  inicia_en: string;
  duracion_min: number;
  canal: string;
}

/**
 * Used by "Nuevo evento" and by the follow-up booked when closing one.
 *
 * ------------------------------------------------------------------------
 * QUIÉN LO AGENDÓ NO SE ESCRIBE ACÁ
 * ------------------------------------------------------------------------
 *
 * `eventos.creado_por` tiene como valor por omisión `public.mi_vendedor_id()`
 * —lo pone `20261103120000_quien_agendo_el_evento.sql`—, así que la base lo
 * anota sola con la sesión que está escribiendo.
 *
 * Es a propósito y no es pereza: mandarlo desde acá significaría que el
 * próximo lugar que cree un evento se puede olvidar, y el dato faltaría sin
 * que nadie se entere hasta que alguien no reciba su aviso. Desde la base no
 * se puede olvidar. Y de paso no se puede falsear: un cliente que mandara
 * `creado_por` de otra persona no cambiaría nada, porque la función mira la
 * sesión y no lo que vino en el pedido.
 */
export async function createEvento(
  evento: NuevoEvento,
): Promise<ActionResult & { id: number | null }> {
  const supabase = await getServerClient();
  if (!supabase) return { ...NO_SESSION, id: null };

  const { data, error } = await supabase
    .from("eventos")
    .insert({ ...evento, estado: "Pendiente" })
    .select("id")
    .single();

  if (error) return { ok: false, error: error.message, id: null };

  revalidatePath("/");
  return { ok: true, error: null, id: (data as { id: number }).id };
}

export async function signOut(motivo?: "otro_dispositivo" | "administrador"): Promise<never> {
  const supabase = await getServerClient();

  // crm-peñagroup: la sesión de este dispositivo se da por cerrada en la base
  // (si no la cerró ya otro dispositivo). Fuera del unificado no hace nada.
  if (!motivo) await cerrarMiDispositivo();

  // Revocar en Supabase es lo deseable, pero no puede ser lo que decida si la
  // sesión se cierra: si la red falla o el token ya venció, el usuario quedaría
  // encerrado adentro. Se intenta, y pase lo que pase se borra la cookie.
  try {
    if (supabase) await supabase.auth.signOut();
  } catch {
    // Sin sesión válida no hay nada que revocar del otro lado.
  }

  // La cookie es la única fuente de verdad para el middleware, así que se
  // borra explícitamente. @supabase/ssr la parte en varias cuando es larga
  // (`...auth-token.0`, `.1`), y dejar una sola atrás revive la sesión.
  const cookieStore = await cookies();
  for (const { name } of cookieStore.getAll()) {
    if (name.startsWith("sb-") && name.includes("auth-token")) {
      cookieStore.delete(name);
    }
  }

  // Y se olvida en qué pantalla estaba. No es un dato delicado, pero la
  // siguiente persona que entre en esta computadora no tiene por qué aparecer
  // donde la dejó la anterior.
  cookieStore.delete(COOKIE_MODULO);
  for (const { name } of cookieStore.getAll()) {
    if (name.startsWith("crm.sesion.")) cookieStore.delete(name);
  }

  // Navegar desde el servidor, ya sin cookie: así no depende de que el
  // navegador haga bien su parte.
  redirect(motivo ? `/login?fin=1&motivo=${motivo}` : "/login?fin=1");
}

// ---------------------------------------------------------------- accesos

/**
 * Save the whole permission grid for one role in a single call.
 *
 * The screen edits many toggles before pressing "Guardar permisos", so this
 * upserts every row at once rather than writing on each flip.
 */
export async function guardarPermisos(
  rolId: number,
  filas: { modulo: string; ver: boolean; crear: boolean; editar: boolean; eliminar: boolean }[],
): Promise<ActionResult> {
  const supabase = await getServerClient();
  if (!supabase) return NO_SESSION;

  const { error } = await supabase
    .from("rol_permisos")
    .upsert(
      filas.map((f) => ({ rol_id: rolId, ...f })),
      { onConflict: "rol_id,modulo" },
    );

  if (error) return { ok: false, error: error.message };

  revalidatePath("/");
  return { ok: true, error: null };
}

export async function crearRol(
  nombre: string,
  descripcion: string,
): Promise<ActionResult> {
  const limpio = nombre.trim();
  if (!limpio) return { ok: false, error: "El rol necesita un nombre." };

  const supabase = await getServerClient();
  if (!supabase) return NO_SESSION;

  const { error } = await supabase
    .from("roles")
    .insert({ nombre: limpio, descripcion: descripcion.trim() || null });

  if (error) {
    return {
      ok: false,
      error: error.code === "23505" ? `Ya existe un rol llamado "${limpio}".` : error.message,
    };
  }

  revalidatePath("/");
  return { ok: true, error: null };
}

export async function actualizarRol(
  id: number,
  patch: {
    nombre?: string;
    descripcion?: string | null;
    activo?: boolean;
    ve_todo?: boolean;
    disp_computadora?: number;
    disp_celular?: number;
    disp_tablet?: number;
    solo_sus_envios?: boolean;
    desbloquea_agente?: boolean;
  },
): Promise<ActionResult> {
  const supabase = await getServerClient();
  if (!supabase) return NO_SESSION;

  const { error } = await supabase.from("roles").update(patch).eq("id", id);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/");
  return { ok: true, error: null };
}

/** The database trigger refuses to drop the last administrator role. */
export async function eliminarRol(id: number): Promise<ActionResult> {
  const supabase = await getServerClient();
  if (!supabase) return NO_SESSION;

  const { error } = await supabase.from("roles").delete().eq("id", id);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/");
  return { ok: true, error: null };
}

export async function actualizarUsuario(
  id: string,
  patch: { nombre?: string | null; rol_id?: number | null; activo?: boolean },
): Promise<ActionResult> {
  const supabase = await getServerClient();
  if (!supabase) return NO_SESSION;

  const { error } = await supabase.from("usuarios").update(patch).eq("id", id);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/");
  return { ok: true, error: null };
}

/**
 * Confirm the caller is an administrator.
 *
 * Every action below reaches for the service-role key, which ignores RLS —
 * so the check has to happen here, in the server action, not in the screen
 * that calls it.
 */
async function exigirAdmin(): Promise<string | null> {
  const supabase = await getServerClient();
  if (!supabase) return "Sesión no válida. Volvé a iniciar sesión.";

  const { data, error } = await supabase.rpc("es_admin");
  if (error) return error.message;
  if (data !== true) return "Solo un administrador puede administrar usuarios.";
  return null;
}

const SIN_LLAVE =
  "Falta SUPABASE_SERVICE_ROLE_KEY. Cargala en Netlify → Site configuration → " +
  "Environment variables (y en .env.local para desarrollo) para poder crear cuentas.";

/**
 * Create a login and its application user in one step.
 *
 * The account is created already confirmed: an administrator handing out
 * access should not have to wait for the person to click a link in an email.
 */
export async function crearUsuario(
  correo: string,
  password: string,
  rolId: number | null,
  nombre: string,
  /**
   * Crearle además su ficha de vendedor, y dejarla enlazada con la cuenta.
   *
   * ==========================================================================
   * POR QUÉ ESTO ESTÁ ACÁ Y NO SE DEJA PARA DESPUÉS
   * ==========================================================================
   *
   * Entrar al CRM y poder atender leads son dos cosas distintas: la cuenta vive
   * en `usuarios` y la ficha en `vendedores`, y las une `vendedores.usuario_id`.
   * Esta función creaba la cuenta y se detenía ahí, así que la persona entraba
   * al CRM sin problema y no se le podía asignar ni un lead. Nada fallaba y
   * nada avisaba.
   *
   * El 7 de octubre de 2026, al revisarlo: de doce cuentas, OCHO estaban así, y
   * el reparto automático terminaba siempre en la misma persona —la única con
   * rol que recibe leads y ficha—. Mil cuarenta leads contra tres, uno y
   * dieciséis.
   *
   * Lo decide quien administra —viene marcada o no según el rol, y se puede
   * cambiar— pero ya no hay que acordarse de un segundo paso en otra pantalla.
   */
  conFicha: boolean,
): Promise<ActionResult & { aviso?: string }> {
  const email = correo.trim().toLowerCase();
  if (!email) return { ok: false, error: "El correo es obligatorio." };
  if (password.length < 8) {
    return { ok: false, error: "La contraseña debe tener al menos 8 caracteres." };
  }

  const problema = await exigirAdmin();
  if (problema) return { ok: false, error: problema };

  const admin = getAdminClient();
  if (!admin) return { ok: false, error: SIN_LLAVE };

  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });

  if (error) {
    return {
      ok: false,
      error: /already been registered|already exists/i.test(error.message)
        ? `Ya existe una cuenta con ${email}.`
        : error.message,
    };
  }

  const id = data.user?.id;
  if (!id) return { ok: false, error: "Supabase no devolvió el usuario creado." };

  // The auth account exists now; if this second write fails the account would
  // be unusable, so it is rolled back rather than left orphaned.
  const { error: errPerfil } = await admin
    .from("usuarios")
    .insert({ id, correo: email, nombre: nombre.trim() || null, rol_id: rolId });

  if (errPerfil) {
    await admin.auth.admin.deleteUser(id);
    return { ok: false, error: errPerfil.message };
  }

  let aviso: string | undefined;

  if (conFicha) {
    const { error: errFicha } = await admin
      .from("vendedores")
      .insert({ nombre: nombre.trim() || email, correo: email, activo: true, usuario_id: id });

    /*
     * Si la ficha falla, la cuenta NO se deshace.
     *
     * Deshacerla sería lo peor de los dos mundos: la persona ya podría estar
     * esperando su contraseña, y lo que falta —poder asignarle leads— se arregla
     * en treinta segundos desde «Usuarios y Roles», donde el enlace ya existe.
     * Lo que no se puede es que falle en silencio, que es justo lo que venía
     * pasando: por eso se devuelve el aviso y la pantalla lo muestra.
     */
    if (errFicha) {
      aviso =
        `La cuenta quedó creada, pero NO se pudo crear su ficha de vendedor` +
        ` (${errFicha.message}). Hasta que tenga una, no se le puede asignar ningún lead:` +
        ` creala en Vendedores y enlazala acá mismo, en «Ficha de vendedor».`;
    } else {
      // El catálogo guardado tiene que enterarse del vendedor nuevo, o la
      // persona no aparecería en «asignar a» hasta dentro de cinco minutos.
      revalidateTag(ETIQUETA_CATALOGO);
    }
  }

  revalidatePath("/");
  return { ok: true, error: null, aviso };
}

/** Change someone's password without knowing the old one. */
export async function cambiarPassword(
  userId: string,
  password: string,
): Promise<ActionResult> {
  if (password.length < 8) {
    return { ok: false, error: "La contraseña debe tener al menos 8 caracteres." };
  }

  const problema = await exigirAdmin();
  if (problema) return { ok: false, error: problema };

  const admin = getAdminClient();
  if (!admin) return { ok: false, error: SIN_LLAVE };

  const { error } = await admin.auth.admin.updateUserById(userId, { password });
  return error ? { ok: false, error: error.message } : { ok: true, error: null };
}

/** Delete the login and, by cascade, its application user. */
export async function eliminarUsuario(userId: string): Promise<ActionResult> {
  const problema = await exigirAdmin();
  if (problema) return { ok: false, error: problema };

  const supabase = await getServerClient();
  const { data: yo } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
  if (yo?.user?.id === userId) {
    return { ok: false, error: "No podés eliminar tu propia cuenta." };
  }

  const admin = getAdminClient();
  if (!admin) return { ok: false, error: SIN_LLAVE };

  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/");
  return { ok: true, error: null };
}

// ------------------------------------------------------- diagnóstico de la llave

export interface Diagnostico {
  /** The variable exists and is not blank. */
  presente: boolean;
  /** Character count. Never the value itself. */
  longitud: number;
  /**
   * Which kind of key was pasted. The two wrong ones are worth naming: the
   * publishable/anon key is the most common mistake, because it sits right
   * next to the service_role key on the same Supabase page.
   */
  formato:
    | "service_role"
    | "secreta"
    | "publicable-o-anon"
    | "desconocido"
    | "ausente";
  /** True when the value is byte-for-byte the public anon key. */
  esLaAnon: boolean;
  /** Result of an actual call to Supabase with the key. */
  prueba: "ok" | "sin-llave" | string;
  /** Project the key points at, so a key from another project is visible. */
  proyecto: string;
}

/**
 * Tell an administrator exactly why account creation is or is not working.
 *
 * "Falta la llave" covers four different problems — not set, set with the
 * wrong scope, wrong key pasted, key from another project — and they need
 * different fixes. This reports which one it is, without ever returning the
 * key: only its length, its shape, and whether Supabase accepts it.
 */
export async function diagnosticarServiceRole(): Promise<
  { ok: true; datos: Diagnostico } | { ok: false; error: string }
> {
  const problema = await exigirAdmin();
  if (problema) return { ok: false, error: problema };

  const bruto = env("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const llave = bruto.trim();
  const publico = supabasePublico(marcaDelPedido());
  const anon = publico.anon || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "";

  const datos: Diagnostico = {
    presente: llave.length > 0,
    longitud: llave.length,
    formato: "ausente",
    esLaAnon: llave.length > 0 && llave === anon.trim(),
    prueba: "sin-llave",
    proyecto: publico.url.replace(/^https:\/\/|\.supabase\.co.*$/g, ""),
  };

  if (llave.startsWith("sb_publishable_")) datos.formato = "publicable-o-anon";
  else if (llave.startsWith("sb_secret_")) datos.formato = "secreta";
  else if (llave.startsWith("eyJ")) {
    // A Supabase JWT carries its role in the payload; anon and service_role
    // look identical from the outside, so the claim is what tells them apart.
    try {
      const carga = JSON.parse(
        Buffer.from(llave.split(".")[1] ?? "", "base64").toString("utf8"),
      );
      datos.formato =
        carga.role === "service_role" ? "service_role" : "publicable-o-anon";
    } catch {
      datos.formato = "desconocido";
    }
  } else if (llave.length > 0) datos.formato = "desconocido";

  const admin = getAdminClient();
  if (admin) {
    const { error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1 });
    datos.prueba = error ? error.message : "ok";
  }

  return { ok: true, datos };
}

// ------------------------------------------------------------ alta de cliente

/** Lo que el formulario de alta manda. Las claves son nombres de columna. */
export type NuevoCliente = DatosLead;

/** Contactos existentes que coinciden con los datos dados. */
export async function revisarDuplicados(
  datos: DatosContacto,
): Promise<{ ok: boolean; error: string | null; coincidencias: Coincidencia[] }> {
  const supabase = await getServerClient();
  if (!supabase) return { ...NO_SESSION, coincidencias: [] };

  return {
    ok: true,
    error: null,
    coincidencias: buscarDuplicados(datos, await contactosConocidos(supabase)),
  };
}

/**
 * Dar de alta un cliente con su primera oportunidad.
 *
 * La pantalla de Clientes lista oportunidades, no clientes: un cliente sin
 * ninguna no aparecería en ningún lado. Por eso el alta crea las dos cosas.
 *
 * El trabajo está en `@/lib/crm/altaLead`, compartido con la API que usa n8n,
 * para que un lead entre igual por el formulario que por la automatización.
 */
export async function crearCliente(
  datos: NuevoCliente,
  /** Crear aunque coincida con un contacto existente. */
  forzar = false,
): Promise<ActionResult & { codigo?: string; coincidencias?: Coincidencia[] }> {
  const supabase = await getServerClient();
  if (!supabase) return NO_SESSION;

  const r = await altaLead(supabase, datos, forzar);
  if (r.ok) revalidatePath("/");

  return { ok: r.ok, error: r.error, codigo: r.codigo, coincidencias: r.coincidencias };
}

// -------------------------------------------------------- importación masiva

/** Una fila lista para insertar, ya validada y resuelta por la pantalla. */
export interface FilaParaImportar {
  /**
   * Cliente existente al que sumar esta oportunidad. Con esto no se crea una
   * ficha nueva: se completan sus huecos y se le agrega la oportunidad.
   */
  unificar_con?: number | null;
  /**
   * Filas del archivo que son la misma persona, todavía sin ficha en el CRM.
   *
   * Las que comparten este valor crean UN solo cliente entre todas y le
   * cuelgan una oportunidad cada una. Sin esto, alguien que en la planilla
   * preguntó por tres programas entraría como tres personas distintas, que es
   * el mismo problema que `unificar_con` resuelve del otro lado.
   *
   * Vacío o ausente: la fila es su propia persona.
   */
  grupo?: string | null;
  /**
   * La fila del archivo, para guardarla en su base (`base_filas`): el número
   * de línea y el nombre tal como venía, antes de unificarlo.
   */
  linea?: number | null;
  nombre_archivo?: string | null;
  nombre: string;
  telefono: string | null;
  correo: string | null;
  vendedor_id: number | null;
  producto_id: number | null;
  territorio_id: number | null;
  canal_id: number | null;
  etapa_id: number | null;
  estado_id: number | null;
  fecha_registro: string;
  fecha_cierre: string | null;
  valor_oportunidad: number | null;
  venta_cerrada: number | null;
  descuento_promocion: string | null;
  /** Datos de la persona: se escriben en la ficha, no en la oportunidad. */
  pais?: string | null;
  fecha_nacimiento?: string | null;
  edad?: number | null;
  /**
   * Lo que traían las columnas que la pantalla marcó «Nota».
   *
   * Queda en la bitácora del lead, con el encabezado de cada columna adelante.
   * Es lo que antes se perdía: la planilla trae «horario que le queda» o «de
   * qué feria vino», el importador no tenía dónde ponerlo y la única opción
   * era no importar esa columna.
   */
  nota?: string | null;
}

interface OportunidadCreada {
  id: number;
  codigo: string | null;
}

/**
 * Las columnas sueltas de la planilla, ya en la bitácora de cada lead.
 *
 * ------------------------------------------------------------------------
 * POR QUÉ ESTO NO PUEDE HACER FALLAR LA IMPORTACIÓN
 * ------------------------------------------------------------------------
 *
 * Porque para cuando corre, los clientes y las oportunidades ya están
 * escritos. Volver atrás trescientas filas porque una nota no entró sería
 * cambiar un problema chico —un dato de contexto que se copia a mano— por uno
 * grande: la base entera sin subir, y nadie sabiendo cuál mitad quedó.
 *
 * Así que no devuelve error: hace lo que puede y sigue. Si algo no entra, el
 * lead está igual y la columna se puede volver a subir.
 *
 * ------------------------------------------------------------------------
 * Y POR QUÉ TAMBIÉN DEJA RECORDATORIOS
 * ------------------------------------------------------------------------
 *
 * Porque una nota importada es una nota. Si la columna «estado de la gestión»
 * de la planilla dice «recuperación», tiene que agendar la llamada para dentro
 * de una semana igual que si la hubiera escrito el asesor en la ficha. Justo
 * ahí está el valor de subir esa columna: la base vieja de recuperaciones
 * entra al CRM ya con su agenda armada.
 */
async function guardarNotasDeLaBase(
  supabase: SupabaseClient,
  filas: readonly FilaParaImportar[],
  /*
   * De qué oportunidad es cada fila.
   *
   * Lo arma quien importa y llega hecho. Antes se resolvía acá por posición
   * —la fila `i` era la oportunidad `i`—, y eso dejó de ser cierto cuando
   * varias filas empezaron a fundirse en un solo lead: la nota de la segunda
   * fila de una persona habría ido a parar al lead de otra.
   */
  porFila: ReadonlyMap<number, number>,
): Promise<void> {
  const conNota = filas
    .map((f, i) => ({ texto: (f.nota ?? "").trim(), i }))
    .filter((x) => x.texto !== "");
  if (conNota.length === 0) return;

  /*
   * Una nota por lead, aunque hayan venido varias filas.
   *
   * Desde que las filas de una misma persona se funden en un solo lead, dos
   * filas con comentario caen en la misma oportunidad. Insertarlas por
   * separado dejaría dos notas —lo que no se pierde está bien— pero rompería
   * lo de abajo, que busca el texto por oportunidad para armar el
   * recordatorio: se quedaría con una y agendaría por la que no era.
   *
   * Se juntan con un punto medio, y las repetidas se dicen una sola vez: la
   * misma planilla suele traer el mismo comentario en las dos filas.
   */
  const textos = new Map<number, string[]>();
  for (const x of conNota) {
    const id = porFila.get(x.i);
    if (id == null) continue;
    const previos = textos.get(id) ?? [];
    if (!previos.includes(x.texto)) previos.push(x.texto);
    textos.set(id, previos);
  }

  const aInsertar = [...textos].map(([oportunidad_id, partes]) => ({
    oportunidad_id,
    nota: partes.join(" · "),
    origen: "importacion",
  }));
  if (aInsertar.length === 0) return;

  const { data: notas, error } = await supabase
    .from("oportunidad_notas")
    .insert(aInsertar)
    .select("id, oportunidad_id");
  if (error) return;

  const { data: { user } = { user: null } } = await supabase.auth.getUser();

  // Un solo insert para todos los recordatorios que hayan salido de las notas.
  // Una planilla de recuperaciones los dispara todos a la vez, y de a uno
  // serían trescientos viajes.
  // El texto se busca por oportunidad y no por posición: cada lead lleva una
  // sola nota en este lote, así que la oportunidad la identifica, y si la base
  // devolviera las filas en otro orden el recordatorio seguiría siendo el de
  // su nota.
  const textoDe = new Map(aInsertar.map((n) => [n.oportunidad_id, n.nota]));

  const filasSeguimiento = (notas ?? [])
    .map((n) =>
      filaDeSeguimiento(n.oportunidad_id, textoDe.get(n.oportunidad_id) ?? "", n.id, user?.id ?? null),
    )
    .filter((f): f is Record<string, unknown> => f != null);

  if (filasSeguimiento.length > 0) {
    await supabase.from("seguimientos").insert(filasSeguimiento);
  }
}

export interface ResultadoImportacion {
  ok: boolean;
  error: string | null;
  /** Cuántos leads quedaron creados. Puede ser menos que las filas enviadas. */
  creados: number;
  /**
   * Filas que no crearon nada porque cayeron sobre un lead que ya existía.
   *
   * Se cuenta aparte para que la pantalla lo pueda decir: sin esto, «300 filas
   * → 280 leads» parece que se perdieron veinte.
   */
  juntados?: number;
  /** Códigos asignados, para que la pantalla los muestre. */
  desde: string | null;
  hasta: string | null;
  /** Base abierta para esta importación, si se pudo registrar. */
  importacionId?: number | null;
}

/**
 * Insertar un lote de clientes con su primera oportunidad.
 *
 * Va en dos inserciones masivas y no fila por fila: 300 clientes serían 600
 * viajes de ida y vuelta, y a mitad de camino un corte dejaría la mitad
 * cargada sin forma de saber cuál.
 */
export async function importarClientes(
  // `let` porque acá abajo se vuelve a armar: las filas de gente que ya está
  // en el CRM salen apuntando a su ficha en vez de creando una nueva.
  filas: FilaParaImportar[],
  /** Nombre del archivo, para poder encontrar la base después. */
  archivo?: string,
  /**
   * Id de una base ya abierta. La pantalla manda de a 200 filas; sin esto,
   * un archivo grande aparecería como varias bases distintas.
   */
  importacionId?: number | null,
  /**
   * Qué hacer con lo repetido, tal como lo eligió la pantalla.
   *
   * Hace falta acá porque el servidor vuelve a cotejar contra la tabla de
   * clientes entera —ve fichas que la pantalla no ve— y ese cotejo tiene que
   * apagarse cuando alguien eligió «crear». Si no, la salida de emergencia no
   * existiría: se pediría meter la fila tal cual y el servidor la uniría igual.
   */
  modo: "unificar" | "omitir" | "crear" = "unificar",
): Promise<ResultadoImportacion> {
  const vacio = { creados: 0, desde: null, hasta: null };

  if (filas.length === 0) {
    return { ok: false, error: "No hay filas para importar.", ...vacio };
  }
  if (filas.length > 500) {
    return { ok: false, error: "Máximo 500 filas por lote.", ...vacio };
  }

  const supabase = await getServerClient();
  if (!supabase) return { ...NO_SESSION, ...vacio };

  /*
   * Subir una base es de quien tenga la casilla «crear» en Bases.
   *
   * Se pregunta acá y no sólo en la pantalla porque la pantalla se puede
   * saltar: quien tenga la llave pública del proyecto puede llamar a esta
   * acción por su cuenta. La política de `importaciones` lo impide igual; esto
   * está para que el «no» llegue como una frase que se entiende en vez de un
   * error de base de datos a mitad de un archivo de trescientas filas.
   *
   * Si la función todavía no existe —falta correr la migración— se sigue de
   * largo. Es lo mismo que hacía el CRM hasta ahora, y es preferible a que
   * nadie pueda importar hasta que se corra el SQL.
   */
  {
    const { data: autorizado, error } = await supabase.rpc("puede", {
      p_modulo: "bases",
      p_accion: "crear",
    });
    const faltaLaFuncion =
      error != null &&
      (error.code === "PGRST202" ||
        /Could not find the function|does not exist/i.test(error.message ?? ""));

    if (!faltaLaFuncion && autorizado !== true) {
      return {
        ok: false,
        error: "Subir bases es de dirección. Pedile a un administrador que te habilite el permiso.",
        ...vacio,
      };
    }
  }

  // El encabezado se abre en el primer lote y se reutiliza en los siguientes.
  // Si la tabla todavía no existe —falta correr la migración— la importación
  // sigue adelante sin registrar la base: es preferible a no poder importar.
  let baseId: number | null = importacionId ?? null;
  if (baseId == null && archivo) {
    const { data: { user } = { user: null } } = await supabase.auth.getUser();
    const { data: base } = await supabase
      .from("importaciones")
      .insert({ archivo, filas: 0, creado_por: user?.id ?? null })
      .select("id")
      .single();
    baseId = (base?.id as number | undefined) ?? null;
  }

  /*
   * La última comprobación contra duplicados, y la única que ve todo.
   *
   * La pantalla ya comparó, pero contra las oportunidades que el navegador
   * tenía cargadas: le faltan las que no le tocan a esa persona, las que
   * alguien dio de alta mientras se preparaba el archivo, y las fichas sin
   * ningún lead. Acá se lee la tabla de clientes entera, en el momento de
   * importar, así que el resultado no depende de quién esté mirando.
   *
   * Si la lectura falla se sigue sin ella: la pantalla ya hizo su parte, y
   * dejar de importar una base de trescientas filas por no poder cotejar sería
   * peor que arriesgar un repetido que se fusiona después.
   */
  if (modo !== "crear") {
    const { data: yaEstan, error: errConocidos } = await traerTodo<{
      id: number;
      nombre: string | null;
      telefono: string | null;
      correo: string | null;
    }>(() => supabase.from("clientes").select("id, nombre, telefono, correo").order("id"));

    if (errConocidos) {
      console.error("[importar] no se pudo cotejar contra los contactos que ya están", errConocidos);
    }

    filas = colgarDeLosQueYaEstan(
      filas,
      yaEstan.map((c) => ({
        clienteId: Number(c.id),
        nombre: String(c.nombre ?? ""),
        telefono: c.telefono,
        correo: c.correo,
      })),
    );
  }

  // Las filas que se unifican no crean cliente: usan el que ya existe. Las
  // demás se juntan por `grupo`, de modo que tres filas de la misma persona
  // creen una ficha y no tres. El reparto está en `@/lib/crm/lotesImportacion`
  // para poder probarlo aparte.
  const reparto = repartir(filas);

  let creados: { id: number }[] = [];
  if (reparto.grupos.length > 0) {
    // De cada grupo manda su primera fila. Los datos ya vienen unificados
    // desde la pantalla, que eligió el nombre más completo y rellenó los
    // huecos con lo que trajeran las otras filas.
    const cabeceras = reparto.cabeceras.map((i) => filas[i]);

    const { data, error: errClientes } = await supabase
      .from("clientes")
      .insert(
        cabeceras.map((f) => ({
          nombre: f.nombre.trim(),
          telefono: f.telefono,
          correo: f.correo,
          territorio_id: f.territorio_id,
          pais: f.pais ?? null,
          fecha_nacimiento: f.fecha_nacimiento ?? null,
          edad: f.edad ?? null,
        })),
      )
      .select("id");

    if (errClientes) return { ok: false, error: errClientes.message, ...vacio };
    if (!data || data.length !== reparto.grupos.length) {
      return {
        ok: false,
        error: "La base devolvió menos clientes de los enviados; no se importó nada.",
        ...vacio,
      };
    }
    creados = data as { id: number }[];
  }

  // Completar los huecos de los contactos que se unifican. Va de a uno: son
  // pocos comparados con el lote, y cada uno necesita leer lo que ya tiene
  // para no pisarlo.
  /*
   * Lo que llegó distinto en los datos de la PERSONA, por contacto.
   *
   * Se junta acá y se escribe más abajo, cuando ya se sabe qué oportunidad le
   * corresponde a cada fila: la nota va colgada de un lead, y en este punto
   * los leads todavía no existen.
   *
   * Antes esto se calculaba y se tiraba. Los choques del LEAD sí se anotaban
   * —el programa, el monto—, pero los de la persona —el nombre, el teléfono,
   * el correo, que son los que la escuela nombró— se perdían sin dejar
   * rastro: la planilla traía un segundo número y nadie se enteraba nunca de
   * que había llegado.
   */
  const choquesDelContacto = new Map<number, Choque[]>();

  const aUnificar = filas.filter((f) => f.unificar_con != null);
  if (aUnificar.length > 0) {
    const ids = [...new Set(aUnificar.map((f) => f.unificar_con as number))];
    const { data: existentes } = await supabase
      .from("clientes")
      .select(COLUMNAS_DE_FUSION)
      .in("id", ids);

    for (const previo of (existentes ?? []) as unknown as { id: number }[]) {
      /*
       * Todas las filas que caen en el mismo contacto, no la primera.
       *
       * Una base de cumpleaños puede traer a la misma persona dos veces —una
       * por programa que cursó— y sólo una de las dos con la fecha cargada.
       * Quedándose con la primera, el dato de la segunda no se escribía nunca.
       */
      const suyas = aUnificar.filter((f) => f.unificar_con === previo.id);
      if (suyas.length === 0) continue;

      // Se aplica una fila por vez sobre el resultado de la anterior: así lo
      // que completó la primera ya cuenta como ocupado para la segunda, y no
      // se pisa lo que acaba de entrar.
      let estado: Record<string, unknown> = { ...previo };
      const parche: Record<string, unknown> = {};

      for (const fila of suyas) {
        const plan = planificarFusion(estado, {
          nombre: fila.nombre,
          telefono: fila.telefono,
          correo: fila.correo,
          territorio_id: fila.territorio_id,
          pais: fila.pais ?? null,
          fecha_nacimiento: fila.fecha_nacimiento ?? null,
          edad: fila.edad ?? null,
        });
        Object.assign(parche, plan.parche);
        estado = { ...estado, ...plan.parche };

        if (plan.choques.length > 0) {
          choquesDelContacto.set(previo.id, [
            ...(choquesDelContacto.get(previo.id) ?? []),
            ...plan.choques,
          ]);
        }
      }

      if (Object.keys(parche).length > 0) {
        await supabase.from("clientes").update(parche).eq("id", previo.id);
      }
    }
  }

  // Cada fila apunta a su cliente: el que ya existía, o el que se creó para
  // su grupo. Las filas de un mismo grupo apuntan todas al mismo.
  const clientes = asignarClientes(filas, reparto, creados).map((id) => ({ id }));

  const { data: previo } = await supabase
    .from("oportunidades")
    .select("codigo")
    .like("codigo", "CRM-%")
    .order("codigo", { ascending: false })
    .limit(1)
    .maybeSingle();

  const base = numeroDeCodigo(previo?.codigo ?? null);
  const codigo = (i: number) => `CRM-${String(base + 1 + i).padStart(4, "0")}`;

  /*
   * ---------------------------------------------------------------------
   * DE FILAS A LEADS
   * ---------------------------------------------------------------------
   *
   * Acá estaba el duplicado de la importación: se insertaba una oportunidad
   * por FILA. Tres filas de la misma persona creaban una ficha —eso andaba— y
   * tres leads colgando de ella, que es lo que la escuela veía repetido.
   *
   * Ahora las filas se juntan primero en leads por persona y programa, se
   * funden sus datos, y recién entonces se escribe. Una fila que se une a un
   * contacto que ya estaba puede además caer sobre un lead que ese contacto ya
   * tenía, y ahí no se crea nada: se completa el que hay.
   */
  const leads =
    modo === "crear"
      ? // «Crear» es meter todo tal cual: una fila, un lead, sin juntar nada.
        // Hoy en ese modo cada fila es además su propia ficha, así que agrupar
        // no juntaría nada igual; se dice explícito para que siga siendo
        // cierto si mañana la pantalla manda grupos en este modo.
        filas.map((f, i) => ({ filas: [i], clienteId: clientes[i].id, productoId: f.producto_id }))
      : agruparEnLeads(
          clientes.map((c) => c.id),
          filas.map((f) => f.producto_id),
        );

  const comoSeLee = await comoSeLeeUnLead(supabase);
  const finales = await estadosFinales(supabase);

  /** Los leads que ya tienen los contactos a los que se une este lote. */
  const yaTenian = new Map<number, LeadExistente[]>();
  {
    const ids = [...new Set(filas.map((f) => f.unificar_con).filter((v): v is number => v != null))];
    if (ids.length > 0) {
      const { data } = await supabase
        .from("oportunidades")
        .select(COLUMNAS_DE_LEAD + ", cliente_id")
        .in("cliente_id", ids);

      const conProgramas = await conSusProgramas(
        supabase,
        (data ?? []) as unknown as LeadExistente[],
      );
      const clienteDe = new Map(
        ((data ?? []) as unknown as { id: number; cliente_id: number }[]).map((o) => [
          o.id,
          o.cliente_id,
        ]),
      );

      for (const o of conProgramas) {
        const cliente = clienteDe.get(o.id);
        if (cliente == null) continue;
        const suyos = yaTenian.get(cliente) ?? [];
        suyos.push(o);
        yaTenian.set(cliente, suyos);
      }
    }
  }

  const comoEntrante = (f: FilaParaImportar) => ({
    vendedor_id: f.vendedor_id,
    producto_id: f.producto_id,
    territorio_id: f.territorio_id,
    canal_id: f.canal_id,
    etapa_id: f.etapa_id,
    estado_id: f.estado_id,
    fecha_registro: f.fecha_registro,
    fecha_cierre: f.fecha_cierre,
    valor_oportunidad: f.valor_oportunidad,
    descuento_promocion: f.descuento_promocion,
  });

  /** Para cada lead: sus valores fundidos y con qué se junta, si con algo. */
  const resueltos = leads.map((l) => {
    const fundido = fundirEntrantes(
      l.filas.map((i) => comoEntrante(filas[i])),
      comoSeLee,
    );
    const { lead: absorbe } = cualAbsorbe(
      yaTenian.get(l.clienteId) ?? [],
      fundido.valores,
      finales,
    );
    return { ...l, ...fundido, absorbe };
  });

  /** De qué fila salió cada lead que hay que crear, para el `venta_cerrada`. */
  const aCrear = resueltos.filter((r) => r.absorbe == null);

  const { data: opsCreadas, error: errOps } = await supabase.from("oportunidades").insert(
    aCrear.map((r, i) => ({
      codigo: codigo(i),
      importacion_id: baseId,
      cliente_id: r.clienteId,
      ...r.valores,
      // No se funde con las reglas de los otros campos: es plata cobrada, y lo
      // que corresponde entre varias filas del mismo trato es la suma, no la
      // primera. Un lote sin esta columna deja null, como antes.
      venta_cerrada: r.filas.reduce<number | null>((a, i) => {
        const v = filas[i].venta_cerrada;
        return v == null ? a : (a ?? 0) + v;
      }, null),
    })),
  )
    // Hacen falta los ids para colgarles la nota. Se piden en el mismo viaje:
    // una segunda consulta buscando por código traería lo mismo y podría no
    // encontrar una fila si el disparador de la base le cambió el número.
    .select("id, codigo");

  if (errOps) {
    // Los clientes ya entraron. Sin su oportunidad no aparecen en ninguna
    // pantalla, así que se deshacen: es preferible no importar nada a dejar
    // filas invisibles que después nadie encuentra para limpiar.
    // Sólo se deshacen los que creó este lote: borrar un contacto que ya
    // existía se llevaría por delante su historia anterior.
    if (creados.length > 0) {
      await supabase
        .from("clientes")
        .delete()
        .in("id", creados.map((c) => c.id));
    }
    return { ok: false, error: errOps.message, ...vacio };
  }

  /*
   * Los leads que se juntaron con uno que el contacto ya tenía.
   *
   * No crean nada: completan los huecos del que está. Va de a uno porque cada
   * parche es distinto, y son pocos comparados con el lote.
   */
  for (const r of resueltos) {
    if (!r.absorbe) continue;

    const p = planificarLead(r.absorbe, r.valores, comoSeLee);
    if (Object.keys(p.parche).length > 0) {
      await supabase.from("oportunidades").update(p.parche).eq("id", r.absorbe.id);
    }

    // Lo que llegó distinto no se aplica, pero tampoco se tira: queda en la
    // bitácora del lead para que alguien lo mire.
    const choques = [...r.choques, ...p.choques];
    if (choques.length > 0) {
      await supabase.from("oportunidad_notas").insert({
        oportunidad_id: r.absorbe.id,
        origen: "importacion",
        nota:
          "Una base importada traía este mismo lead. Datos que llegaron distintos " +
          "y no se aplicaron: " +
          choques
            .map(
              (c) =>
                `${ETIQUETA_LEAD[c.campo as unknown as CampoLead]}: llegó «${c.entrante}», ` +
                `quedó «${c.actual}»`,
            )
            .join("; ") +
          ".",
      });
    }
  }

  /*
   * De qué oportunidad es cada fila del archivo.
   *
   * Antes era la posición: la fila `i` tenía la oportunidad `i`. Ya no, porque
   * varias filas pueden terminar en el mismo lead y otras en uno que ya
   * existía. Sin este mapa, las notas del archivo se colgarían del lead
   * equivocado.
   */
  const porFila = new Map<number, number>();
  {
    const creadasEnOrden = (opsCreadas ?? []) as unknown as OportunidadCreada[];
    const porCodigo = new Map(creadasEnOrden.map((op) => [op.codigo ?? "", op.id]));

    aCrear.forEach((r, i) => {
      // Lo normal es que vuelvan todas y en orden. Pueden volver menos: quien
      // importa ve sólo las oportunidades que le tocan, así que una asesora
      // subiendo una base repartida entre varios recibiría de vuelta nada más
      // las suyas. Ahí se busca por código, que es lo único que sigue siendo
      // de la fila.
      const id =
        creadasEnOrden.length === aCrear.length
          ? creadasEnOrden[i].id
          : porCodigo.get(codigo(i));
      if (id != null) for (const f of r.filas) porFila.set(f, id);
    });

    for (const r of resueltos) {
      if (r.absorbe) for (const f of r.filas) porFila.set(f, r.absorbe.id);
    }
  }

  await guardarNotasDeLaBase(supabase, filas, porFila);

  /*
   * Todos los de la planilla quedan en la base, también los que ya estaban.
   *
   * Los leads que creó este lote ya quedan anotados solos (un disparador en
   * la base). Faltaban los que se unificaron con alguien que ya existía: no
   * se duplican —bien—, pero tienen que figurar en esta base para poder
   * elegirlos en Clientes y mandarles un masivo. «Base de egresados» (22/10)
   * trajo 285 personas y mostraba 23.
   *
   * Si la tabla no existe —falta la migración— se sigue: la importación ya
   * está escrita y esto no puede tumbarla.
   */
  if (baseId != null && porFila.size > 0) {
    const ids = [...new Set(porFila.values())];
    const { error: errMiembros } = await supabase
      .from("base_leads")
      .upsert(
        ids.map((oportunidad_id) => ({ importacion_id: baseId, oportunidad_id })),
        { onConflict: "importacion_id,oportunidad_id", ignoreDuplicates: true },
      );
    if (errMiembros) console.warn("[importar] no se anotaron todos en la base:", errMiembros.message);

    // Y cada fila del archivo, con el nombre que traía y el lead en que quedó:
    // es lo que la base muestra al desplegarla (las 285, no los 232 leads).
    const conLinea = filas
      .map((f, i) => ({ f, i }))
      .filter(({ f }) => f.linea != null);
    if (conLinea.length > 0) {
      const { error: errFilas } = await supabase.from("base_filas").upsert(
        conLinea.map(({ f, i }) => ({
          importacion_id: baseId,
          linea: f.linea,
          nombre: (f.nombre_archivo ?? f.nombre).trim() || null,
          telefono: f.telefono,
          correo: f.correo,
          oportunidad_id: porFila.get(i) ?? null,
        })),
        { onConflict: "importacion_id,linea", ignoreDuplicates: true },
      );
      if (errFilas) console.warn("[importar] no se guardaron las filas del archivo:", errFilas.message);
    }
  }

  /*
   * Y ahora sí, lo que llegó distinto de la PERSONA.
   *
   * Se escribe acá y no arriba porque recién en este punto se sabe en qué
   * lead cayó cada fila. Va una nota por contacto, colgada del primer lead de
   * sus filas: repetirla en los tres leads de alguien que preguntó por tres
   * programas sería el mismo texto tres veces en tres bitácoras.
   */
  for (const [clienteId, choques] of choquesDelContacto) {
    if (choques.length === 0) continue;

    const suyas = filas
      .map((f, i) => ({ f, i }))
      .filter(({ f }) => f.unificar_con === clienteId)
      .map(({ i }) => porFila.get(i))
      .filter((id): id is number => id != null);

    if (suyas.length === 0) continue;

    // Un mismo dato puede haber chocado en varias filas del archivo; se dice
    // una vez.
    const vistos = new Set<string>();
    const unicos = choques.filter((c) => {
      const clave = `${c.campo}|${c.entrante}|${c.actual}`;
      if (vistos.has(clave)) return false;
      vistos.add(clave);
      return true;
    });

    try {
      await supabase.from("oportunidad_notas").insert({
        oportunidad_id: suyas[0],
        origen: "importacion",
        nota:
          "Una base importada traía a esta persona con datos distintos. No se " +
          "aplicaron —lo cargado no se pisa— pero quedan acá para que no se " +
          "pierdan: " +
          unicos
            .map(
              (c) =>
                `${ETIQUETA_CAMPO[c.campo]}: llegó «${c.entrante}», quedó «${c.actual}»`,
            )
            .join("; ") +
          ".",
      });
    } catch {
      // Una nota que no entra no puede tumbar una importación de trescientas
      // filas que ya está escrita.
    }
  }

  // El contador de la base se acumula lote a lote.
  if (baseId != null) {
    const { data: previo } = await supabase
      .from("importaciones")
      .select("filas")
      .eq("id", baseId)
      .maybeSingle();

    await supabase
      .from("importaciones")
      .update({ filas: ((previo?.filas as number | undefined) ?? 0) + filas.length })
      .eq("id", baseId);
  }

  revalidatePath("/");
  return {
    ok: true,
    error: null,
    // Los leads que quedaron, no las filas que entraron: son distintos desde
    // que las filas repetidas de una persona se funden, y decir «300 creados»
    // cuando quedaron 280 leads es la clase de número que después no cuadra
    // con lo que se ve en la pantalla.
    creados: aCrear.length,
    juntados: resueltos.length - aCrear.length,
    desde: aCrear.length > 0 ? codigo(0) : null,
    hasta: aCrear.length > 0 ? codigo(aCrear.length - 1) : null,
    importacionId: baseId,
  };
}


// ----------------------------------------------------------------- unificar

/**
 * Los estados que dan por terminada una oportunidad: Ganado y Perdido.
 *
 * Se lee de la tabla y no de una lista de nombres acá porque la escuela puede
 * agregar estados desde el CRM, y `es_final` es la casilla que marca cuando lo
 * hace. Si la consulta falla, el conjunto vuelve vacío: nada se considera
 * cerrado y el peor caso es que se junte con un lead que no debía, que se ve y
 * se arregla. Al revés —dar todo por cerrado— abriría leads nuevos en silencio,
 * que es el problema que se está arreglando.
 */
/**
 * Colgarle a cada lead los programas por los que preguntó.
 *
 * Sin esto, `cualAbsorbe` sólo ve el programa principal y una base que trae a
 * alguien por el segundo programa que consultó le abriría un lead nuevo —que
 * es el duplicado que la escuela viene señalando—.
 *
 * Si la tabla no existe todavía —falta correr la migración— los leads vuelven
 * tal cual y la regla se comporta como antes. Es preferible a no poder
 * importar hasta que se corra el SQL.
 */
async function conSusProgramas(
  supabase: SupabaseClient,
  leads: LeadExistente[],
): Promise<LeadExistente[]> {
  if (leads.length === 0) return leads;

  const { data, error } = await supabase
    .from("oportunidad_programas")
    .select("oportunidad_id, producto_id")
    .in("oportunidad_id", leads.map((l) => l.id));

  if (error) return leads;

  const porLead = new Map<number, number[]>();
  for (const r of (data ?? []) as { oportunidad_id: number; producto_id: number }[]) {
    const suyos = porLead.get(r.oportunidad_id);
    if (suyos) suyos.push(r.producto_id);
    else porLead.set(r.oportunidad_id, [r.producto_id]);
  }

  return leads.map((l) => ({ ...l, programas: porLead.get(l.id) ?? [] }));
}

async function estadosFinales(supabase: SupabaseClient): Promise<Set<number>> {
  const { data } = await supabase.from("estados").select("id, es_final");
  return new Set(
    ((data ?? []) as { id: number; es_final: boolean }[])
      .filter((e) => e.es_final)
      .map((e) => e.id),
  );
}

/**
 * Cómo se lee cada campo del lead en la pantalla, y el orden de las etapas.
 *
 * Los choques se muestran con lo que la persona ve —«Programa: quedó
 * Panadería»— y no con el id de la fila, que no le dice nada a nadie. Y el
 * orden de las etapas es lo que deja saber si la que entra va más adelante que
 * la que está, para no devolver un lead de Propuesta al principio del embudo.
 */
async function comoSeLeeUnLead(supabase: SupabaseClient): Promise<{
  ordenDeEtapa: Map<number, number>;
  comoSeLee: (campo: CampoLead, valor: unknown) => string;
}> {
  const [vend, prod, terr, can, eta, est] = await Promise.all([
    supabase.from("vendedores").select("id, nombre"),
    supabase.from("productos").select("id, nombre"),
    supabase.from("territorios").select("id, nombre"),
    supabase.from("canales").select("id, nombre"),
    supabase.from("etapas").select("id, nombre, orden"),
    supabase.from("estados").select("id, nombre"),
  ]);

  const mapa = (r: { data: unknown }): Map<number, string> =>
    new Map(
      ((r.data ?? []) as { id: number; nombre: string | null }[]).map((x) => [
        x.id,
        x.nombre ?? String(x.id),
      ]),
    );

  const nombres: Partial<Record<CampoLead, Map<number, string>>> = {
    vendedor_id: mapa(vend),
    producto_id: mapa(prod),
    territorio_id: mapa(terr),
    canal_id: mapa(can),
    etapa_id: mapa(eta),
    estado_id: mapa(est),
  };

  return {
    ordenDeEtapa: new Map(
      ((eta.data ?? []) as { id: number; orden: number | null }[]).map((e) => [
        e.id,
        e.orden ?? 0,
      ]),
    ),
    comoSeLee: (campo, valor) =>
      nombres[campo]?.get(Number(valor)) ?? String(valor),
  };
}

export interface ResultadoFusion extends ActionResult {
  /** Código de la oportunidad donde quedó todo. */
  codigo?: string;
  /**
   * Se juntó con un lead que ya existía en vez de abrir uno nuevo.
   *
   * Es lo que la pantalla necesita para no decir «se creó» cuando no se creó
   * nada: el mensaje cambia entero según esto.
   */
  seJunto?: boolean;
  /** Cuando hubo que abrir uno nuevo igual, por qué. */
  porQueNo?: PorQueNoSeJunta | null;
  /** Resumen en castellano de qué se completó de la persona. */
  completados?: string;
  /** Y qué se completó del lead. */
  completadosDelLead?: string;
  /** Datos distintos que se conservaron como estaban. */
  choques?: Choque[];
  /** Los del lead, con sus propias etiquetas. */
  choquesDelLead?: Choque[];
}

/**
 * Juntar un alta con un contacto que ya existe, sin dejar dos leads.
 *
 * ---------------------------------------------------------------------------
 * LO QUE HACÍA ANTES, Y POR QUÉ ESTABA MAL
 * ---------------------------------------------------------------------------
 *
 * Unificaba la ficha de la persona —eso siempre anduvo— y después abría una
 * oportunidad NUEVA. Quedaba una ficha con dos leads colgando, que en la
 * pantalla de Clientes se ve idéntico a un duplicado porque lo es: CRM-2625 y
 * CRM-2626, la misma persona, el mismo día, los dos vacíos.
 *
 * El comentario que estaba acá decía que el esquema contempla varias
 * oportunidades por persona, y es cierto —una por programa—, pero eso no
 * convierte en dos tratos a la misma carga hecha dos veces.
 *
 * ---------------------------------------------------------------------------
 * LO QUE HACE AHORA
 * ---------------------------------------------------------------------------
 *
 * Le pregunta a `leadRepetido.ts` cuál de los leads que ya tiene el contacto
 * se queda con éste. Si hay uno, lo completa y no crea nada: queda uno solo.
 * Si no lo hay —porque el que tiene es de otro programa, o porque ya está
 * cerrado— abre uno nuevo como antes, pero devuelve el motivo para que la
 * pantalla lo pueda decir en vez de dejar aparecer un código de la nada.
 */
/**
 * Deja escrito en la bitácora del lead lo que llegó distinto y no se aplicó.
 *
 * ============================================================================
 * POR QUÉ ESTO NO PUEDE QUEDAR SÓLO EN LA PANTALLA
 * ============================================================================
 *
 * La regla de la fusión es «completar nunca borra»: un dato que ya está
 * guardado no lo pisa el que llega, porque el guardado pudo haberse corregido
 * a mano y el que llega pudo salir de una planilla vieja. Está bien, y no se
 * toca.
 *
 * Pero el dato que llega tampoco es basura. Es un teléfono al que quizá esa
 * persona sí contesta, o el correo con el que se inscribió, o el nombre
 * completo del que en la ficha está el apodo. Hasta acá se mostraba en la
 * ventana del alta y se perdía al cerrarla.
 *
 * Anotarlo cuesta una fila y lo deja donde alguien lo va a encontrar: en la
 * bitácora del lead, al lado de todo lo demás que se sabe de esa persona.
 *
 * Los dos lados van juntos en una sola nota, y no en dos, porque son un solo
 * hecho: «entró otra carga de esta persona y esto es lo que traía distinto».
 * Partirlo en dos renglones haría leer dos veces la misma historia.
 *
 * No lanza. La unificación ya se hizo y es lo que importa; que falte la nota
 * es un dato menos, no un lead perdido.
 */
async function anotarLoQueNoEntro(
  supabase: NonNullable<Awaited<ReturnType<typeof getServerClient>>>,
  oportunidadId: number,
  delContacto: readonly Choque[],
  delLead: readonly Choque[],
): Promise<void> {
  if (delContacto.length === 0 && delLead.length === 0) return;

  const comoSeLee = (c: Choque, etiqueta: string) =>
    `${etiqueta}: llegó «${c.entrante}», quedó «${c.actual}»`;

  const partes = [
    ...delContacto.map((c) => comoSeLee(c, ETIQUETA_CAMPO[c.campo])),
    ...delLead.map((c) =>
      comoSeLee(c, ETIQUETA_LEAD[c.campo as unknown as CampoLead]),
    ),
  ];

  try {
    await supabase.from("oportunidad_notas").insert({
      oportunidad_id: oportunidadId,
      origen: "unificacion",
      nota:
        "Se unificó otra carga de esta persona. Datos que llegaron distintos y " +
        "no se aplicaron, para que no se pierdan: " +
        partes.join("; ") +
        ".",
    });
  } catch {
    // Ver el comentario de arriba.
  }
}

export async function unificarCliente(
  clienteId: number,
  datos: NuevoCliente,
): Promise<ResultadoFusion> {
  if (!datos.fecha_registro) {
    return { ok: false, error: "La fecha de registro es obligatoria." };
  }

  const supabase = await getServerClient();
  if (!supabase) return NO_SESSION;

  const { data: existente, error: errLeer } = await supabase
    .from("clientes")
    .select(COLUMNAS_DE_FUSION)
    .eq("id", clienteId)
    .maybeSingle();

  if (errLeer) return { ok: false, error: errLeer.message };
  if (!existente) {
    return { ok: false, error: "Ese contacto ya no existe. Recargá y volvé a intentar." };
  }

  /*
   * Todo lo que trajo el alta, no sólo el contacto.
   *
   * Antes iban nombre, teléfono, correo y territorio, y nada más. La edad y
   * los datos del responsable se escribían en el formulario y se perdían al
   * unificar: un menor que ya estaba cargado sin responsable seguía sin él,
   * aunque quien lo dio de alta acabara de escribir el nombre del adulto.
   */
  const plan = planificarFusion(existente as unknown as DatosCliente, {
    nombre: datos.nombre,
    telefono: datos.telefono,
    correo: datos.correo,
    territorio_id: datos.territorio_id,
    // El país faltaba, y era el mismo agujero que ya se había tapado con la
    // edad y el responsable: la casilla existe en el alta, el campo existe en
    // `clientes` y la fusión sabe completarlo, pero nadie se lo pasaba. Un
    // lead extranjero que coincidía con un contacto viejo perdía el país sin
    // decir nada.
    pais: datos.pais ?? null,
    edad: datos.edad ?? null,
    responsable_nombre: datos.responsable_nombre ?? null,
    responsable_telefono: datos.responsable_telefono ?? null,
    responsable_correo: datos.responsable_correo ?? null,
  });

  if (Object.keys(plan.parche).length > 0) {
    const { error } = await supabase
      .from("clientes")
      .update(plan.parche)
      .eq("id", clienteId);
    if (error) return { ok: false, error: error.message };
  }

  /*
   * Acá está el arreglo del duplicado: antes de abrir nada, se mira si alguno
   * de los leads que ya tiene el contacto es este mismo lead.
   */
  const entrante = {
    vendedor_id: datos.vendedor_id,
    producto_id: datos.producto_id,
    territorio_id: datos.territorio_id,
    canal_id: datos.canal_id,
    etapa_id: datos.etapa_id,
    estado_id: datos.estado_id,
    fecha_registro: datos.fecha_registro,
    fecha_cierre: datos.fecha_cierre,
    valor_oportunidad: datos.valor_oportunidad,
    descuento_promocion: datos.descuento_promocion,
  };

  const { data: suyas, error: errSuyas } = await supabase
    .from("oportunidades")
    .select(COLUMNAS_DE_LEAD)
    .eq("cliente_id", clienteId);

  if (errSuyas) return { ok: false, error: errSuyas.message };

  const { lead, porQueNo } = cualAbsorbe(
    await conSusProgramas(supabase, (suyas ?? []) as unknown as LeadExistente[]),
    entrante,
    await estadosFinales(supabase),
  );

  if (lead) {
    const p = planificarLead(lead, entrante, await comoSeLeeUnLead(supabase));

    if (Object.keys(p.parche).length > 0) {
      const { error } = await supabase
        .from("oportunidades")
        .update(p.parche)
        .eq("id", lead.id);
      if (error) return { ok: false, error: error.message };
    }

    await anotarCanal(supabase, clienteId, datos.canal_id, datos.fecha_registro);

    /*
     * Lo que no entró queda escrito en la bitácora del lead.
     *
     * Es la otra mitad de «que la información adicional se agregue»: un dato
     * que choca no se aplica —completar nunca borra— pero tampoco se tira. Se
     * anota, y queda en la ficha para que alguien lo mire.
     *
     * Van los dos lados en la misma nota. Antes se anotaban sólo los del
     * LEAD, y los del CONTACTO —el nombre, el teléfono, el correo, que son
     * justamente los que la escuela nombró— se mostraban en la pantalla del
     * alta y ahí terminaban: quien cerraba la ventana se quedaba sin el
     * teléfono nuevo que traía la carga, sin que en ningún lado quedara que
     * había existido.
     */
    await anotarLoQueNoEntro(supabase, lead.id, plan.choques, p.choques);

    /*
     * Los programas por los que preguntó esta vez se SUMAN a los que ya tenía.
     *
     * `guardarProgramasDeInteres` reemplaza la lista, así que hay que
     * mandarle la unión y no sólo lo nuevo: mandarle lo nuevo a secas
     * borraría los intereses de la carga anterior, que es la manera más
     * silenciosa de perder justo el dato que esta unificación viene a
     * conservar.
     */
    if ((datos.programas_interes ?? []).length > 0) {
      await guardarProgramasDeInteres(lead.id, [
        ...(lead.programas ?? []),
        ...(datos.programas_interes ?? []),
      ]);
    }

    revalidatePath("/");
    return {
      ok: true,
      error: null,
      codigo: lead.codigo ?? undefined,
      seJunto: true,
      porQueNo: null,
      completados: listarCampos(plan.completados),
      completadosDelLead: listarCamposDeLead(p.completados),
      choques: plan.choques,
      choquesDelLead: p.choques,
    };
  }

  // Mismo cálculo de código y mismo reintento que el alta normal.
  let ultimoError = "No se pudo asignar un código.";

  for (let intento = 0; intento < 5; intento += 1) {
    const { data: previo } = await supabase
      .from("oportunidades")
      .select("codigo")
      .like("codigo", "CRM-%")
      .order("codigo", { ascending: false })
      .limit(1)
      .maybeSingle();

    const codigo = `CRM-${String(numeroDeCodigo(previo?.codigo ?? null) + 1 + intento).padStart(4, "0")}`;

    const { data: op, error: errOp } = await supabase.from("oportunidades").insert({
      codigo,
      cliente_id: clienteId,
      vendedor_id: datos.vendedor_id,
      producto_id: datos.producto_id,
      territorio_id: datos.territorio_id,
      canal_id: datos.canal_id,
      etapa_id: datos.etapa_id,
      estado_id: datos.estado_id,
      fecha_registro: datos.fecha_registro,
      fecha_cierre: datos.fecha_cierre,
      valor_oportunidad: datos.valor_oportunidad,
      descuento_promocion: datos.descuento_promocion,
    })
      // El que vale es el que quedó guardado: si el propuesto ya lo tenía
      // otro, el disparador de la base le puso el siguiente libre. El id va
      // al lado porque de él cuelgan la nota de lo que no entró y los
      // programas por los que preguntó.
      .select("id, codigo")
      .single();

    if (!errOp) {
      // El canal por el que llegó esta vez se suma al historial del contacto.
      // Es el punto de todo esto: unificar sin perder que ahora también
      // escribió por otro lado.
      await anotarCanal(supabase, clienteId, datos.canal_id, datos.fecha_registro);

      /*
       * Y por acá también, aunque el lead sea nuevo.
       *
       * Se llega hasta acá cuando el CONTACTO ya estaba pero el lead no se
       * podía juntar con ninguno de los suyos. El contacto igual se fusionó
       * —de ahí `plan.choques`— y esos datos no tenían dónde quedar: el lead
       * viejo no es éste y el nuevo todavía no existía cuando se calcularon.
       * Ahora existe, así que se anotan en él.
       */
      const nuevoId = (op as { id?: number } | null)?.id;
      if (nuevoId != null) {
        await anotarLoQueNoEntro(supabase, nuevoId, plan.choques, []);
      }

      // Y los programas por los que preguntó, que en este camino tampoco
      // tenían dónde ir.
      if (nuevoId != null) {
        await guardarProgramasDeInteres(nuevoId, datos.programas_interes ?? []);
      }

      revalidatePath("/");
      return {
        ok: true,
        error: null,
        codigo: (op as { codigo: string | null } | null)?.codigo ?? codigo,
        // Se abrió uno nuevo: la pantalla tiene que decir por qué, o el código
        // que aparece se lee como el duplicado que se venía de arreglar.
        seJunto: false,
        porQueNo,
        completados: listarCampos(plan.completados),
        choques: plan.choques,
      };
    }

    ultimoError = errOp.message;
    if (!errOp.message.includes("duplicate key") && errOp.code !== "23505") break;
  }

  return { ok: false, error: ultimoError };
}

/**
 * Cambia un mismo dato en varias oportunidades de una vez.
 *
 * Es para el trabajo que hoy se hace abriendo una ficha tras otra: repartir
 * treinta leads entre asesores, mover a «Perdido» los que no contestaron,
 * corregir el programa de una tanda que se importó mal.
 *
 * LO QUE SE PUEDE CAMBIAR, Y POR QUÉ NADA MÁS
 *
 * Sólo vendedor, etapa, programa y estado: son los cuatro que tienen sentido
 * iguales para un grupo. El valor, la fecha de cierre o el descuento son de
 * cada trato, y ponerlos en masa sería casi siempre un error caro y silencioso.
 * La lista blanca está acá y no en la pantalla: una acción de servidor la puede
 * llamar cualquiera con sesión, así que lo que no está permitido tiene que ser
 * imposible, no sólo estar escondido.
 *
 * Se escribe en un solo `update ... in (...)`: es una sola transacción para la
 * base, así que o quedan todas o no queda ninguna. Media tanda cambiada sería
 * peor que ninguna, porque no habría forma de saber cuál mitad.
 */
export interface CambioEnLote {
  vendedor_id?: number | null;
  etapa_id?: number | null;
  producto_id?: number | null;
  estado_id?: number | null;
}

const CAMPOS_EN_LOTE = ["vendedor_id", "etapa_id", "producto_id", "estado_id"] as const;

/**
 * Cuántas se pueden tocar de una vez.
 *
 * Era 300 porque los ids iban en la dirección del pedido. Desde el 19/12/2026
 * van en el cuerpo, a `cambiar_oportunidades_en_lote` (una sola sentencia en
 * la base), y el tope es el de la función. Si la función todavía no está, se
 * usa el camino de antes y vuelve el tope viejo (`TOPE_SIN_FUNCION`).
 */
const TOPE_LOTE = 20_000;
const TOPE_SIN_FUNCION = 300;

/**
 * Borra los leads seleccionados. Sólo dirección.
 *
 * ------------------------------------------------------------------------
 * POR QUÉ SE COMPRUEBA ACÁ SI LA BASE YA LO HACE CUMPLIR
 * ------------------------------------------------------------------------
 *
 * Porque un borrado que la política niega no falla: no toca ninguna fila y
 * devuelve bien. Sin esta comprobación, una asesora apretaría el botón, vería
 * «listo» y los leads seguirían en la lista. Un permiso que se niega en
 * silencio se lee como una falla del sistema, y lo que hace la gente es
 * intentarlo otra vez.
 *
 * Así que la base sigue siendo la que manda —esto no la reemplaza— y acá se
 * traduce su «no» a algo que se entiende.
 *
 * ------------------------------------------------------------------------
 * LO QUE SE LLEVA
 * ------------------------------------------------------------------------
 *
 * El lead y todo lo que cuelga de él: notas, adjuntos, eventos, links de pago,
 * recordatorios y seguimientos. La ficha del cliente NO se borra: una persona
 * puede tener otros leads, y aunque no los tenga, su ficha es el registro de
 * que existió. Borrar contactos es otra decisión y se hace desde otro lado.
 *
 * Devuelve cuántos se borraron de verdad, contados sobre la base y no sobre lo
 * que se pidió: si alguno ya no estaba —dos personas borrando lo mismo— el
 * número lo dice en vez de afirmar de más.
 */
export async function borrarLeads(
  ids: number[],
): Promise<ActionResult & { cuantos?: number }> {
  const supabase = await getServerClient();
  if (!supabase) return NO_SESSION;

  const limpios = [...new Set(ids.filter((n) => Number.isFinite(n)))];
  if (limpios.length === 0) return { ok: false, error: "No hay ningún lead seleccionado." };

  const { data: esAdmin } = await supabase.rpc("es_admin");
  if (esAdmin !== true) {
    return {
      ok: false,
      error: "Borrar leads es de dirección. Pedile a dirección que los elimine.",
    };
  }

  const { data: borrados, error } = await supabase
    .from("oportunidades")
    .delete()
    .in("id", limpios)
    .select("id");

  if (error) return { ok: false, error: error.message };

  const cuantos = (borrados ?? []).length;
  revalidatePath("/");
  return { ok: true, error: null, cuantos };
}

export async function actualizarVarias(
  ids: number[],
  cambio: CambioEnLote,
): Promise<ActionResult & { cuantas?: number }> {
  const supabase = await getServerClient();
  if (!supabase) return NO_SESSION;

  const limpios = [...new Set(ids.filter((n) => Number.isFinite(n)))];
  if (limpios.length === 0) return { ok: false, error: "No hay ninguna seleccionada." };
  if (limpios.length > TOPE_LOTE) {
    return { ok: false, error: `Son demasiadas de una vez: el tope es ${TOPE_LOTE}.` };
  }

  // Se copia campo por campo desde la lista blanca en vez de pasar el objeto
  // entero: así una clave de más que llegue en la llamada no toca nada.
  const patch: Record<string, number | null> = {};
  for (const campo of CAMPOS_EN_LOTE) {
    if (campo in cambio) patch[campo] = cambio[campo] ?? null;
  }

  if (Object.keys(patch).length === 0) {
    return { ok: false, error: "No se pidió ningún cambio." };
  }

  let cuantas: number;
  const enLote = await supabase.rpc("cambiar_oportunidades_en_lote", { p_ids: limpios, p_cambio: patch });
  if (!enLote.error) {
    cuantas = Number(enLote.data ?? 0);
  } else if (/PGRST202|42883|does not exist|schema cache/i.test(`${enLote.error.code} ${enLote.error.message}`)) {
    // Sin la migración 20261219120000_cambio_en_lote.sql: el camino de antes.
    if (limpios.length > TOPE_SIN_FUNCION) {
      return { ok: false, error: `Son demasiadas de una vez: el tope es ${TOPE_SIN_FUNCION}.` };
    }
    const { data, error } = await supabase
      .from("oportunidades")
      .update(patch)
      .in("id", limpios)
      .select("id");
    if (error) return { ok: false, error: error.message };
    cuantas = (data ?? []).length;
  } else {
    return { ok: false, error: enLote.error.message.split("\n")[0] };
  }

  // Menos de las pedidas quiere decir que a algunas no llegan los permisos de
  // quien está trabajando. Decirlo es mejor que un «listo» que esconde que la
  // mitad quedó igual.
  if (cuantas < limpios.length) {
    revalidatePath("/");
    return {
      ok: true,
      error: `Se cambiaron ${cuantas} de ${limpios.length}. Al resto no llegan tus permisos.`,
      cuantas,
    };
  }

  revalidatePath("/");
  return { ok: true, error: null, cuantas };
}

/**
 * Enlaza una cuenta del CRM con su ficha de vendedor.
 *
 * Es el dato del que depende todo el filtrado por asesor: sin él la base no
 * puede saber que quien entró es el vendedor #1, y esa persona no ve ninguna
 * oportunidad. Se rellena solo por correo al correr la migración; esto es para
 * los que no coincidieron —un correo distinto, un vendedor cargado antes de
 * tener cuenta— y para cambiarlo cuando alguien deja el puesto.
 *
 * Se guarda en `vendedores.usuario_id` y no al revés porque un usuario puede no
 * ser vendedor —dirección entra y no atiende a nadie— mientras que un vendedor
 * sin cuenta sigue siendo un vendedor válido al que asignarle leads.
 */
export async function enlazarVendedor(
  usuarioId: string,
  vendedorId: number | null,
): Promise<ActionResult> {
  const supabase = await getServerClient();
  if (!supabase) return NO_SESSION;

  const { data: esAdmin } = await supabase.rpc("es_admin");
  if (esAdmin !== true) {
    return { ok: false, error: "Sólo dirección puede enlazar cuentas con vendedores." };
  }

  // Primero se suelta el enlace anterior de esta cuenta: la restricción sólo
  // deja una ficha por usuario, y sin soltarlo el cambio chocaría con ella.
  const { error: errSoltar } = await supabase
    .from("vendedores")
    .update({ usuario_id: null })
    .eq("usuario_id", usuarioId);

  if (errSoltar) {
    if (errSoltar.code === "42703") {
      return {
        ok: false,
        error: "Falta correr la migración 20260902120000_cada_quien_lo_suyo.sql en Supabase.",
      };
    }
    return { ok: false, error: errSoltar.message };
  }

  if (vendedorId == null) {
    revalidatePath("/");
    revalidateTag(ETIQUETA_CATALOGO);
    return { ok: true, error: null };
  }

  const { error } = await supabase
    .from("vendedores")
    .update({ usuario_id: usuarioId })
    .eq("id", vendedorId);

  if (error) {
    if (error.code === "23505") {
      return { ok: false, error: "Esa ficha de vendedor ya está enlazada con otra cuenta." };
    }
    return { ok: false, error: error.message };
  }

  revalidatePath("/");
  return { ok: true, error: null };
}
