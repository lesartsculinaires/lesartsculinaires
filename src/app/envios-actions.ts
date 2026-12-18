"use server";

import { revalidatePath } from "next/cache";

import { marcaDelPedido } from "@/lib/marca/servidor";
import { MARCAS } from "@/lib/marcas";
import { getServerClient, getUser } from "@/lib/supabase/server";
import { encabezadoParaMeta } from "@/lib/whatsapp/encabezadoParaMeta";
import { enviarPlantilla, esDeLaCuenta, hayWhatsapp } from "@/lib/whatsapp/enviar";
import { conValores } from "@/lib/whatsapp/huecos";
import {
  componentesPara,
  loQueFalta,
  quePide,
  repartirValores,
} from "@/lib/whatsapp/piezas";
import {
  TOPE_DIARIO,
  cuantosQuedan,
  paraMeta,
  repartir,
  valoresPara,
  type Candidato,
  type Descarte,
  type Valor,
} from "@/lib/envios";
import type { ActionResult } from "@/app/actions";
import { limiteDeMeta, type LimiteDeMeta } from "@/lib/whatsapp/limite";

/**
 * Envíos masivos por WhatsApp.
 *
 * ============================================================================
 * POR QUÉ ESTO NO ES «UNA LISTA Y UN BOTÓN»
 * ============================================================================
 *
 * Porque un envío masivo mal hecho no falla: funciona, y a las dos semanas el
 * número de la escuela deja de poder mandar nada. Meta le pone a cada número
 * una calificación de calidad que baja cuando la gente bloquea o reporta, y lo
 * que más hace que alguien bloquee es recibir dos veces el mismo mensaje.
 *
 * De ahí salen las cuatro decisiones que explican todo el archivo:
 *
 *   SE MANDA DE A TANDAS       La pantalla llama una vez por tanda, igual que
 *                              la importación. Una función de Netlify tiene
 *                              diez segundos; trescientos mensajes no entran.
 *                              Y así un corte a la mitad no pierde nada: los
 *                              que faltan siguen en «pendiente».
 *
 *   CADA UNO TIENE SU FILA     Se marca uno por uno al mandarlo. Reanudar es
 *                              seguir por los pendientes, y nadie recibe dos
 *                              veces.
 *
 *   SÓLO PLANTILLAS APROBADAS  Es lo único que WhatsApp deja mandarle a
 *                              alguien que no escribió en las últimas 24
 *                              horas. Un envío masivo por definición le llega
 *                              a gente fuera de esa ventana.
 *
 *   EL «NO MOLESTAR» MANDA     Se comprueba acá y no sólo en la pantalla: la
 *                              lista de destinatarios se arma en el servidor,
 *                              a partir de los ids que llegan, y quien pidió
 *                              que no le escriban queda afuera aunque venga
 *                              seleccionado.
 */

const SIN_SESION: ActionResult = {
  ok: false,
  error: "Sesión no válida. Volvé a iniciar sesión.",
};

/** La tabla todavía no existe: falta correr la migración. */
const faltaLaTabla = (e: { code?: string; message?: string } | null): boolean =>
  e != null &&
  (e.code === "PGRST205" ||
    e.code === "42P01" ||
    e.code === "PGRST202" ||
    /Could not find the (table|function)|does not exist/i.test(e.message ?? ""));

const FALTA_MIGRACION =
  "Falta correr supabase/migrations/20261014120000_envios_masivos.sql en Supabase → SQL Editor.";

// ---------------------------------------------------------------- preparar

export interface Preparado extends ActionResult {
  envioId: number | null;
  /** Cuántos van a recibir el mensaje. */
  van: number;
  /** Cuántos quedaron afuera, por razón. */
  fuera: { porque: Descarte; cuantos: number; ejemplos: string[] }[];
  /** Cuántos destinatarios únicos salieron en las últimas 24 horas. */
  mandadosHoy: number;
  /** El tope del día: el que dice Meta en vivo, o el escrito a mano. */
  tope: number;
  /**
   * Quien manda tiene ficha de vendedor/a, así que puede quedarse con las
   * respuestas. Ver `quedarmeConLasRespuestas`.
   */
  puedeAtender: boolean;
  /**
   * De los que van, cuántos ya recibieron otro envío en los últimos siete
   * días, con algunos nombres. Se les manda igual; la pantalla lo avisa.
   */
  yaRecibieron: { cuantos: number; ejemplos: string[] };
}

const NADA: Preparado = {
  ok: true,
  error: null,
  envioId: null,
  van: 0,
  fuera: [],
  mandadosHoy: 0,
  tope: TOPE_DIARIO,
  puedeAtender: false,
  yaRecibieron: { cuantos: 0, ejemplos: [] },
};

/**
 * Arma el envío con la gente seleccionada, sin mandar nada.
 *
 * Devuelve el reparto para que la pantalla pueda decir a quién se le va a
 * escribir y a quién no antes de que alguien apriete. Un «¿seguro?» sin ese
 * detalle no es una confirmación: mandarle a trescientas personas no se puede
 * deshacer, y la mitad de las veces lo que hay que revisar es justamente
 * quién quedó afuera.
 */
export async function prepararEnvio(
  /** Los leads seleccionados en la pantalla. */
  oportunidadIds: number[],
  nombre: string,
): Promise<Preparado> {
  const supabase = await getServerClient();
  const user = await getUser();
  if (!supabase || !user) return { ...NADA, ...SIN_SESION };

  if (oportunidadIds.length === 0) {
    return { ...NADA, ok: false, error: "No hay nadie seleccionado." };
  }

  /*
   * DE A QUINIENTOS (18/12/2026).
   *
   * Esto era una sola consulta con todos los ids, y la base nunca devuelve más
   * de 1.000 filas por consulta: con 1.067 marcados, 67 quedaban afuera sin
   * aviso y el masivo salía a 1.000. Ahora se pregunta en tramos y se juntan.
   */
  const ids = [...new Set(oportunidadIds)];
  const filas: {
    id: number;
    cliente_id: number | null;
    clientes: unknown;
  }[] = [];
  let error: { message?: string } | null = null;
  for (const tramo of enTramos(ids, TRAMO)) {
    const r = await supabase
      .from("oportunidades")
      .select("id, cliente_id, clientes(id, nombre, telefono, no_molestar)")
      .in("id", tramo);
    if (r.error) {
      error = r.error;
      break;
    }
    filas.push(...((r.data ?? []) as typeof filas));
  }

  if (error) {
    if (/no_molestar/.test(error.message ?? "")) {
      return { ...NADA, ok: false, error: FALTA_MIGRACION };
    }
    return { ...NADA, ok: false, error: error.message ?? "No se pudieron leer los leads." };
  }

  const candidatos: Candidato[] = ((filas ?? []) as unknown as Record<string, unknown>[]).map(
    (f) => {
      // PostgREST devuelve la relación como objeto o como arreglo de uno.
      const anidado = f.clientes;
      const c = (Array.isArray(anidado) ? anidado[0] : anidado) as
        | Record<string, unknown>
        | null;
      return {
        clienteId: Number(f.cliente_id),
        oportunidadId: Number(f.id),
        nombre: c?.nombre == null ? null : String(c.nombre),
        telefono: c?.telefono == null ? null : String(c.telefono),
        noMolestar: Boolean(c?.no_molestar),
      };
    },
  );

  // A quiénes les mandamos algo en los últimos siete días. Repetirle a la
  // misma persona es lo que más hace que alguien bloquee el número.
  const recientes = new Set<number>();
  {
    // También de a tramos: con más de mil clientes, la respuesta se cortaba
    // en mil filas y algunos «ya recibieron esta semana» no se avisaban.
    const clientes = [...new Set(candidatos.map((c) => c.clienteId))];
    for (const tramo of enTramos(clientes, TRAMO)) {
      for (let desde = 0; ; desde += 1000) {
        const { data } = await supabase
          .rpc("ya_le_mandamos", { p_clientes: tramo, p_dias: 7 })
          .range(desde, desde + 999);
        const lote = (data ?? []) as { cliente_id: number }[];
        for (const r of lote) recientes.add(Number(r.cliente_id));
        if (lote.length < 1000) break;
      }
    }
  }

  const reparto = repartir(candidatos, recientes);

  if (reparto.van.length === 0) {
    return {
      ...NADA,
      ok: false,
      error: "No queda nadie a quien mandarle: revisá el detalle de abajo.",
      fuera: agrupar(reparto.fuera),
    };
  }

  /*
   * Los borradores que esta persona dejó abandonados —una pestaña cerrada,
   * una recarga en medio de la revisión— se tiran antes de armar el nuevo.
   * Sin esto, cada vez que se abría y cerraba la ventana quedaba un «sin
   * mandar» más en Envíos (29/10/2026). Si la función todavía no existe, se
   * sigue igual.
   */
  await supabase.rpc("descartar_borradores", { p_envio: null });

  const { data: envio, error: errEnvio } = await supabase
    .from("envios")
    .insert({ nombre: nombre.trim() || "Envío sin nombre", creado_por: user.id })
    .select("id")
    .single();

  if (errEnvio) {
    return { ...NADA, ok: false, error: faltaLaTabla(errEnvio) ? FALTA_MIGRACION : errEnvio.message };
  }

  const envioId = Number(envio.id);

  const { error: errDest } = await supabase.from("envio_destinatarios").insert(
    reparto.van.map((c) => ({
      envio_id: envioId,
      cliente_id: c.clienteId,
      oportunidad_id: c.oportunidadId,
      /*
       * Ya normalizado, que es a dónde se va a mandar de verdad.
       *
       * En la ficha el teléfono está escrito de cualquier forma —«7797-2598»,
       * «+503 7797 2598»— y Meta acepta una sola. Guardar acá la versión que
       * sale sirve además para lo que viene después: cuando esa persona
       * conteste, el webhook trae el número en este mismo formato y puede
       * cruzarlo sin volver a normalizar nada.
       */
      telefono: paraMeta(c.telefono ?? ""),
      nombre: c.nombre,
    })),
  );

  if (errDest) {
    // El envío sin destinatarios no sirve para nada y quedaría en la lista
    // confundiendo. Se deshace.
    await supabase.from("envios").delete().eq("id", envioId);
    return { ...NADA, ok: false, error: errDest.message };
  }

  const [{ data: hoy }, miFicha] = await Promise.all([
    supabase.rpc("enviados_hoy"),
    miVendedor(supabase, user.id),
  ]);

  revalidatePath("/");
  return {
    ok: true,
    error: null,
    envioId,
    van: reparto.van.length,
    fuera: agrupar(reparto.fuera),
    mandadosHoy: Number(hoy ?? 0),
    tope: await topeDelDia(),
    puedeAtender: miFicha != null,
    yaRecibieron: {
      cuantos: reparto.yaRecibieron.length,
      ejemplos: reparto.yaRecibieron.slice(0, 3).map((c) => c.nombre ?? c.telefono ?? "sin nombre"),
    },
  };
}

/** La ficha de vendedor/a de quien está usando el CRM, si tiene una activa. */
async function miVendedor(supabase: Cliente, usuarioId: string): Promise<number | null> {
  const { data } = await supabase
    .from("vendedores")
    .select("id, activo")
    .eq("usuario_id", usuarioId)
    .eq("activo", true)
    .limit(1)
    .maybeSingle();
  return data?.id == null ? null : Number(data.id);
}

// ------------------------------------------------------ quién atiende

export interface Atencion extends ActionResult {
  /** Personas sin asesora activa: lo que no tenía dueña quedó a nombre de quien manda. */
  conmigo: number;
  /** Personas con un lead abierto de una asesora: siguen con ella. */
  conSuAsesora: number;
}

/**
 * «Las respuestas las atiendo yo»: lo que no tiene dueña queda a nombre de
 * quien manda el envío.
 *
 * ============================================================================
 * POR QUÉ
 * ============================================================================
 *
 * Pedido el 27/10/2026 para el área académica. Sussy sube una base de
 * egresados, le manda un masivo, y las respuestas caían en «sin asignar»: en
 * el de egresados del 23/10, 112 de 149. Se mezclaban con el trabajo diario de
 * ventas y nadie sabía de quién eran.
 *
 * ============================================================================
 * LO QUE HACE, Y LO QUE NO
 * ============================================================================
 *
 *   SIN ASESORA ACTIVA   Ningún lead abierto con una asesora. El lead del envío
 *                        y los chats de esa persona que no tienen dueña quedan
 *                        a nombre de quien manda. Cuando conteste, la respuesta
 *                        le llega a ella y no a «sin asignar».
 *
 *   CON ASESORA          Tiene un lead abierto con alguien de ventas: NO se
 *                        toca. Es su cliente, y un número de WhatsApp es un
 *                        solo chat. Quien mandó el masivo lo ve igual con el
 *                        filtro «Envío masivo» del Inbox.
 *
 *   NADA SE PISA         Sólo se llenan huecos: un lead o un chat que ya tiene
 *                        dueña lo sigue teniendo.
 *
 * Se llama al apretar «Mandar», antes de la primera tanda: así el hilo que abre
 * el envío ya nace a nombre de quien lo atiende (ver `hiloDeEsteNumero`).
 */
export async function quedarmeConLasRespuestas(envioId: number): Promise<Atencion> {
  const vacio = { conmigo: 0, conSuAsesora: 0 };
  const supabase = await getServerClient();
  const user = await getUser();
  if (!supabase || !user) return { ...SIN_SESION, ...vacio };

  const yo = await miVendedor(supabase, user.id);
  if (yo == null) {
    return {
      ok: false,
      error:
        "Para quedarte con las respuestas, tu usuario necesita una ficha de vendedor/a activa " +
        "(se crea en Equipos). Mientras tanto, elegí que las atienda la asesora de cada lead.",
      ...vacio,
    };
  }

  // Los destinatarios: a quiénes y con qué lead.
  const destinos: { cliente_id: number; oportunidad_id: number | null }[] = [];
  for (let desde = 0; desde < 50000; desde += 1000) {
    const { data, error } = await supabase
      .from("envio_destinatarios")
      .select("cliente_id, oportunidad_id")
      .eq("envio_id", envioId)
      .neq("estado", "omitido")
      .order("id")
      .range(desde, desde + 999);
    if (error) return { ok: false, error: error.message, ...vacio };
    destinos.push(...((data ?? []) as { cliente_id: number; oportunidad_id: number | null }[]));
    if ((data ?? []).length < 1000) break;
  }
  const clientes = [...new Set(destinos.map((d) => Number(d.cliente_id)))];
  if (clientes.length === 0) return { ok: true, error: null, ...vacio };

  // Qué estados cierran un lead: con uno de ésos, la asesora ya no está activa.
  const { data: estados } = await supabase.from("estados").select("id, es_final");
  const finales = new Set(
    ((estados ?? []) as { id: number; es_final: boolean }[]).filter((e) => e.es_final).map((e) => Number(e.id)),
  );

  const conAsesora = new Set<number>();
  for (let i = 0; i < clientes.length; i += 200) {
    const { data, error } = await supabase
      .from("oportunidades")
      .select("cliente_id, vendedor_id, estado_id")
      .in("cliente_id", clientes.slice(i, i + 200))
      .not("vendedor_id", "is", null);
    if (error) return { ok: false, error: error.message, ...vacio };
    for (const l of (data ?? []) as { cliente_id: number; vendedor_id: number; estado_id: number | null }[]) {
      const abierto = l.estado_id == null || !finales.has(Number(l.estado_id));
      // Los propios no cuentan como «de otra asesora».
      if (abierto && Number(l.vendedor_id) !== yo) conAsesora.add(Number(l.cliente_id));
    }
  }

  const libres = clientes.filter((c) => !conAsesora.has(c));
  const leadsLibres = [
    ...new Set(
      destinos
        .filter((d) => d.oportunidad_id != null && !conAsesora.has(Number(d.cliente_id)))
        .map((d) => Number(d.oportunidad_id)),
    ),
  ];

  for (let i = 0; i < leadsLibres.length; i += 200) {
    const { error } = await supabase
      .from("oportunidades")
      .update({ vendedor_id: yo })
      .in("id", leadsLibres.slice(i, i + 200))
      .is("vendedor_id", null);
    if (error) return { ok: false, error: error.message, ...vacio };
  }
  for (let i = 0; i < libres.length; i += 200) {
    const { error } = await supabase
      .from("conversaciones")
      .update({ vendedor_id: yo })
      .in("cliente_id", libres.slice(i, i + 200))
      .is("vendedor_id", null);
    if (error) return { ok: false, error: error.message, ...vacio };
  }

  return { ok: true, error: null, conmigo: libres.length, conSuAsesora: conAsesora.size };
}

/** Junta los descartes por razón, con algunos nombres para poder revisarlos. */
function agrupar(
  fuera: { candidato: Candidato; porque: Descarte }[],
): { porque: Descarte; cuantos: number; ejemplos: string[] }[] {
  const m = new Map<Descarte, Candidato[]>();
  for (const f of fuera) {
    const lista = m.get(f.porque) ?? [];
    lista.push(f.candidato);
    m.set(f.porque, lista);
  }
  return [...m.entries()].map(([porque, gente]) => ({
    porque,
    cuantos: gente.length,
    // Tres alcanzan para reconocer si el descarte tiene sentido. La lista
    // entera sería una pantalla de nombres que nadie lee.
    ejemplos: gente.slice(0, 3).map((c) => c.nombre ?? c.telefono ?? "sin nombre"),
  }));
}

/**
 * Tira el borrador de una ventana que se cerró sin mandar.
 *
 * Sólo si nunca salió nada: la función de la base lo comprueba, y si el envío
 * ya empezó no lo toca. Ver `20261124120000_descartar_borradores.sql`.
 */
export async function descartarBorrador(envioId: number): Promise<void> {
  const supabase = await getServerClient();
  if (!supabase) return;
  await supabase.rpc("descartar_borradores", { p_envio: envioId });
}

// ------------------------------------------------------------------ mandar

export interface Tanda extends ActionResult {
  /** Cuántos salieron en esta tanda. */
  enviados: number;
  fallidos: number;
  /** Cuántos quedan pendientes después de ésta. */
  faltan: number;
  /**
   * La tanda se cortó por tiempo, no porque se hayan acabado los pendientes.
   *
   * No es un error: es el funcionamiento normal cuando la base o Meta están
   * lentos. Sirve para poder probar que el corte existe —una prueba que sólo
   * mire los números no distingue «entraron todos» de «se cortó justo»— y para
   * que la pantalla sepa que tiene que volver a llamar.
   */
  porTiempo: boolean;
}

const SIN_TANDA: Tanda = {
  ok: true,
  error: null,
  enviados: 0,
  fallidos: 0,
  faltan: 0,
  porTiempo: false,
};

/**
 * Cuántos se traen por llamada, como techo.
 *
 * Es un techo y ya no la medida: quien corta de verdad es `TOPE_MS`. Se sigue
 * limitando la consulta porque traer los trescientos pendientes para usar doce
 * es trabajo de la base que no le sirve a nadie.
 */
const POR_TANDA = 20;

/**
 * Cuánto puede durar una tanda antes de devolver lo que llevaba.
 *
 * ============================================================================
 * ESTO ES LO QUE DEJÓ COLGADA LA CAMPAÑA DE LA ESCUELA
 * ============================================================================
 *
 * 168 destinatarios, 11 enviados, 2 rechazados, 155 «por salir» y la barra
 * girando para siempre. Ni Meta ni los teléfonos: son TRECE de los veinte de la
 * primera tanda, o sea que la llamada se murió a la mitad.
 *
 * Se murió por el reloj. `POR_TANDA` contaba destinatarios dando por hecho que
 * cada uno son «unos cientos de milisegundos», y hace rato que no lo son: hoy
 * cada destinatario es una llamada a Meta MÁS ocho idas y vueltas a la base
 * —marcarlo, buscar su asesora, su nombre, su hilo, crearlo si no está, el
 * mensaje, y subir el hilo en la bandeja—. Medio segundo largo cada uno. Veinte
 * no entran en los diez segundos que da Netlify, y a los trece se acabó el
 * tiempo: la función se cortó en seco, sin contestar.
 *
 * Contar destinatarios era medir con la unidad equivocada. El límite es de
 * TIEMPO, así que el corte es de tiempo: se mira el reloj antes de cada
 * destinatario y, pasado el presupuesto, se devuelve lo que salió. Los que
 * faltan siguen en «pendiente» y la pantalla pide la siguiente tanda.
 *
 * Siete segundos sobre diez dejan margen para el destinatario que ya arrancó
 * —el corte es ANTES de mandar, nunca a mitad de uno— más el recuento final y
 * la respuesta.
 */
const TOPE_MS = 7_000;

/**
 * Manda la siguiente tanda de un envío.
 *
 * ============================================================================
 * PRIMERO META, DESPUÉS LA BASE — Y UNO POR UNO
 * ============================================================================
 *
 * Cada destinatario se marca en el momento en que Meta lo acepta, no al final
 * de la tanda. Marcarlos todos juntos al terminar sería más rápido y estaría
 * mal: si la función se corta a la mitad, los diez que ya salieron quedarían
 * como pendientes y la siguiente tanda se los mandaría de nuevo.
 *
 * ============================================================================
 * UN FALLO NO CORTA LA TANDA
 * ============================================================================
 *
 * Un número que no tiene WhatsApp falla y no dice nada del resto. Se anota el
 * motivo en su fila y se sigue. Lo que sí corta es quedarse sin token, que
 * haría fallar a los trescientos.
 */
export async function mandarTanda(
  envioId: number,
  plantillaId: string,
  valores: Valor[],
): Promise<Tanda> {
  /*
   * El reloj arranca acá y no en el bucle: lo de arriba también gasta tiempo.
   *
   * Leer la plantilla, comprobar lo que pide y —cuando lleva imagen— bajarla y
   * subirla a Meta pueden ser dos segundos antes del primer mensaje. Medir sólo
   * el bucle daría un presupuesto que en la práctica no existe.
   */
  const arranque = Date.now();

  const supabase = await getServerClient();
  const user = await getUser();
  if (!supabase || !user) return { ...SIN_TANDA, ...SIN_SESION };

  if (!hayWhatsapp()) {
    return { ...SIN_TANDA, ok: false, error: "WhatsApp no está configurado en el servidor." };
  }

  const { data: plantilla, error: errPlantilla } = await supabase
    .from("plantillas")
    .select("id, nombre, idioma, estado, cuerpo, payload")
    .eq("id", plantillaId)
    .maybeSingle();

  if (errPlantilla) return { ...SIN_TANDA, ok: false, error: errPlantilla.message };
  if (!plantilla) return { ...SIN_TANDA, ok: false, error: "No se encontró la plantilla." };

  if (String(plantilla.estado).toUpperCase() !== "APPROVED") {
    return {
      ...SIN_TANDA,
      ok: false,
      error: "Esa plantilla no está aprobada por Meta, así que no se puede mandar.",
    };
  }

  const cuerpo = plantilla.cuerpo == null ? null : String(plantilla.cuerpo);

  /*
   * Todo lo que esta plantilla exige, y no sólo su texto.
   *
   * ==========================================================================
   * ESTO ES LO QUE TUMBÓ LA CAMPAÑA DE LA ESCUELA
   * ==========================================================================
   *
   * Cinco mensajes, cinco rechazados, todos con el mismo error de Meta:
   * «(#131008) Required parameter is missing». No era la cuenta ni eran los
   * números: el CRM armaba sólo el cuerpo, y esa plantilla lleva además una
   * pieza —un encabezado, un botón con parte variable— que Meta exige en cada
   * envío. Falta una y rechaza el mensaje entero.
   *
   * Se comprueba ACÁ, antes de la primera petición. Intentarlo sería mandarle
   * a Meta trescientas peticiones que van a fallar todas, y muchos errores
   * seguidos le bajan la calificación al número de la escuela.
   */
  const pide = quePide(plantilla.payload, cuerpo);

  /*
   * La pantalla manda una lista plana; acá se reparte entre las piezas.
   *
   * El orden es el que espera Meta —encabezado, cuerpo, botones— y lo fija
   * `pedidosDe`, que es lo que la pantalla usó para armar las casillas. Los dos
   * viven en el mismo archivo justamente para que no se separen: si uno cambia
   * sin el otro, los datos van a la pieza equivocada —el nombre del cliente en
   * el botón, la fecha en el texto— y nada falla, sólo sale mal.
   *
   * Se comprueba con los valores DE VERDAD, no con blancos.
   *
   * Era con blancos —sólo se miraba la cantidad— y eso hacía saltar la
   * comprobación del botón de catálogo, que además de contar mira que el código
   * del producto no esté vacío. El envío se frenaba diciendo que faltaba un
   * dato que sí estaba puesto.
   *
   * Lo único que cambia por destinatario es el cuerpo, donde va el nombre de
   * cada quien; el encabezado y los botones son iguales para todos. Así que
   * para comprobar alcanza con resolver el nombre a cualquiera —acá, uno de
   * ejemplo— y lo que se manda de verdad se arma abajo, uno por uno.
   */
  const falta = loQueFalta(pide, repartirValores(pide, valoresPara(valores, "Ejemplo")));
  if (falta) return { ...SIN_TANDA, ok: false, error: falta };

  // Se deja constancia de con qué se mandó, en el propio envío: la plantilla
  // se puede borrar o cambiar en Meta y el historial no puede quedar diciendo
  // «plantilla 47».
  await supabase
    .from("envios")
    .update({
      plantilla_id: plantilla.id,
      plantilla_nombre: plantilla.nombre,
      idioma: plantilla.idioma,
      cuerpo,
      valores,
      estado: "enviando",
      empezado_en: new Date().toISOString(),
    })
    .eq("id", envioId)
    .is("empezado_en", null);

  const { data: pendientes, error: errPend } = await supabase
    .from("envio_destinatarios")
    .select("id, telefono, nombre, cliente_id")
    .eq("envio_id", envioId)
    .eq("estado", "pendiente")
    .order("id")
    .limit(POR_TANDA);

  if (errPend) {
    return { ...SIN_TANDA, ok: false, error: faltaLaTabla(errPend) ? FALTA_MIGRACION : errPend.message };
  }

  let enviados = 0;
  let fallidos = 0;
  let porTiempo = false;

  /*
   * La imagen del encabezado, SUBIDA A META una vez para toda la tanda.
   *
   * ==========================================================================
   * POR QUÉ ACÁ Y NO AL GUARDAR EL ENVÍO
   * ==========================================================================
   *
   * Lo que quedó guardado en `envios.valores` es la RUTA dentro del bucket, no
   * una dirección. Es la diferencia que hace que una campaña larga funcione:
   * una campaña de trescientos sale por tandas y puede quedar a medias durante
   * horas —o días, si Meta corta por la calificación del número—. Lo que Meta
   * devuelve al subir una imagen dura treinta días, así que guardarlo en la
   * columna dejaría la campaña muerta pasado ese plazo, con un error que no
   * menciona ninguna imagen.
   *
   * Con la ruta guardada, cada tanda sube la suya. Una sola vez para las cien
   * de la tanda: subirla por destinatario serían cien llamadas de más a Meta
   * para obtener siempre lo mismo.
   */
  const laImagen = repartirValores(pide, valoresPara(valores, "Ejemplo")).archivoEncabezado;
  const subida = await encabezadoParaMeta(supabase, laImagen, String(plantilla.id), undefined, {
    // Imagen, video o PDF: el 28/11/2026 se aprobó un comunicado con PDF.
    formato: pide.encabezado?.formato,
    plantilla: String(plantilla.nombre),
  });
  if (!subida.ok) return { ...SIN_TANDA, ok: false, error: subida.error };

  for (const d of (pendientes ?? []) as unknown as Record<string, unknown>[]) {
    /*
     * Se corta ANTES de mandar, nunca a mitad de un destinatario.
     *
     * Y siempre sale al menos uno, aunque el presupuesto ya esté gastado —lo
     * que pasa cuando la imagen del encabezado tardó—. Sin esa garantía, una
     * tanda que devuelve cero hace que la pantalla corte el bucle y el envío se
     * queda clavado sin que nadie avance: exactamente el problema que esto
     * viene a arreglar, con otra cara.
     */
    if (enviados + fallidos > 0 && Date.now() - arranque > TOPE_MS) {
      porTiempo = true;
      break;
    }

    const nombre = d.nombre == null ? null : String(d.nombre);
    const suyos = valoresPara(valores, nombre);
    const datos = repartirValores(pide, suyos);

    const envio = await enviarPlantilla(
      // Ya viene normalizado de cuando se armó el envío.
      String(d.telefono),
      String(plantilla.nombre),
      String(plantilla.idioma ?? "es"),
      // Los valores de cada quien: el cuerpo lleva su nombre, el resto de las
      // piezas es igual para todos.
      componentesPara(pide, { ...datos, idEncabezado: subida.id, nombreArchivo: subida.nombre }),
      // Reintentar una falla pasajera de Meta cuesta hasta tres segundos:
      // sólo si todavía entran en la tanda.
      { reintentar: Date.now() - arranque < TOPE_MS - 3_500 },
    );

    if (envio.ok) {
      enviados++;
      await supabase
        .from("envio_destinatarios")
        .update({
          estado: "enviado",
          wa_id: envio.waId,
          enviado_en: new Date().toISOString(),
          motivo: null,
        })
        .eq("id", Number(d.id));

      // Y queda en el hilo de esa persona, si tiene uno abierto: el envío
      // masivo no puede ser invisible desde la conversación, porque quien
      // conteste va a estar contestando algo que la asesora no vio salir.
      await dejarEnElHilo(
        supabase,
        String(d.telefono),
        // Sólo los valores del CUERPO: es el único texto que se ve en el hilo.
        // Con la lista plana, un encabezado con hueco correría todo un lugar y
        // la copia diría cualquier cosa.
        conValores(cuerpo, repartirValores(pide, suyos).cuerpo),
        envio.waId,
        user.id,
        d.cliente_id == null ? null : Number(d.cliente_id),
        // La imagen del encabezado, para que el hilo la muestre igual que
        // cuando se manda desde la conversación.
        { ruta: subida.ruta, mime: subida.mime, nombre: subida.nombre },
      );
    } else {
      /*
       * Un problema de la cuenta corta el envío entero, y no marca a nadie.
       *
       * ----------------------------------------------------------------------
       * ESTO ES LO QUE FALLÓ EN LA PRUEBA DE LA ESCUELA
       * ----------------------------------------------------------------------
       *
       * Cinco mensajes, cinco «no llegaron», y la pantalla mostrando que el
       * problema eran los números. No lo era: cuando falta la forma de pago en
       * Meta, o la plantilla está pausada, fallan TODOS —el primero ya lo dice
       * todo— y no hay nada que revisar en los teléfonos.
       *
       * Antes eso sólo se cortaba si era el token. Ahora corta con cualquiera
       * de esa familia, y sobre todo NO los marca como fallidos: quedan en
       * «pendiente», así el envío se reanuda desde donde estaba cuando el
       * problema se arregle, sin volver a escribirle a nadie ni dejar una lista
       * de trescientos falsos rechazos.
       */
      if (esDeLaCuenta(envio.error)) {
        return {
          ok: false,
          error: envio.error,
          enviados,
          fallidos,
          faltan: await cuantosFaltan(supabase, envioId),
          porTiempo: false,
        };
      }

      fallidos++;
      await supabase
        .from("envio_destinatarios")
        .update({ estado: "fallido", motivo: envio.error })
        .eq("id", Number(d.id));
    }
  }

  const restantes = await cuantosFaltan(supabase, envioId);

  if (restantes === 0) {
    await supabase
      .from("envios")
      .update({ estado: "terminado", terminado_en: new Date().toISOString() })
      .eq("id", envioId);
  }

  revalidatePath("/");
  return { ok: true, error: null, enviados, fallidos, faltan: restantes, porTiempo };
}

/**
 * La siguiente tanda de un envío que quedó a medias, sin pasar por la ventana.
 *
 * ============================================================================
 * POR QUÉ HACÍA FALTA
 * ============================================================================
 *
 * Porque el bucle vive en el navegador, y todo lo que le pasa al navegador deja
 * la campaña detenida: cerrar la pestaña, dormir la computadora, perder el wifi
 * o —lo que le pasó a la escuela— una tanda que se pasó de los diez segundos.
 * Los que faltan quedan en «pendiente», que era el diseño, pero no había ningún
 * botón para seguir: desde la lista de envíos sólo se podía FRENAR.
 *
 * Así que la campaña de 168 se quedó en 13 y la única salida visible era
 * cancelarla y armar otra, o sea volver a elegir a mano a los 155 que faltaban
 * y arriesgarse a escribirle dos veces a los 13.
 *
 * ============================================================================
 * NO ELIGE A NADIE NI PIDE NADA
 * ============================================================================
 *
 * La plantilla y los valores salen del propio envío —se guardaron al empezar,
 * justamente para esto— y los destinatarios son los que quedaron en
 * «pendiente». Reanudar no puede terminar mandándole a alguien distinto de a
 * quien se aprobó en su momento.
 */
export interface Reanudacion extends Tanda {
  /** Cuántas conversaciones más deja Meta hoy, para que el bucle corte. */
  quedanHoy: number;
}

const SIN_REANUDAR: Reanudacion = { ...SIN_TANDA, quedanHoy: 0 };

export async function reanudarTanda(envioId: number): Promise<Reanudacion> {
  const supabase = await getServerClient();
  const user = await getUser();
  if (!supabase || !user) return { ...SIN_REANUDAR, ...SIN_SESION };

  const { data: envio, error } = await supabase
    .from("envios")
    .select("id, plantilla_id, valores, estado")
    .eq("id", envioId)
    .maybeSingle();

  if (error) {
    return {
      ...SIN_REANUDAR,
      ok: false,
      error: faltaLaTabla(error) ? FALTA_MIGRACION : error.message,
    };
  }
  if (!envio) return { ...SIN_REANUDAR, ok: false, error: "No se encontró ese envío." };

  if (String(envio.estado) === "cancelado") {
    return {
      ...SIN_REANUDAR,
      ok: false,
      error: "Ese envío está frenado. Frenarlo fue una decisión de alguien, así que no se reanuda solo.",
    };
  }
  if (envio.plantilla_id == null) {
    return {
      ...SIN_REANUDAR,
      ok: false,
      error: "Ese envío nunca llegó a mandar nada, así que no hay con qué seguir.",
    };
  }

  /*
   * El tope del día se comprueba ACÁ y no sólo en la pantalla.
   *
   * Reanudar es la puerta por la que más fácil se pasa: son los que quedaron de
   * ayer, y quien aprieta no vio el número del día. Pasarse no da un error
   * claro —Meta empieza a rechazar y la calificación del número baja—, así que
   * el corte tiene que estar donde no se pueda saltar.
   */
  const { data: hoy } = await supabase.rpc("enviados_hoy");
  const quedanHoy = cuantosQuedan(await topeDelDia(), Number(hoy ?? 0));
  if (quedanHoy <= 0) {
    return {
      ...SIN_REANUDAR,
      ok: false,
      error:
        "Ya se llegó al tope de conversaciones que Meta deja abrir por día. " +
        "Reanudalo mañana: los que faltan siguen pendientes y nadie va a recibir dos veces.",
    };
  }

  const r = await mandarTanda(envioId, String(envio.plantilla_id), (envio.valores ?? []) as Valor[]);
  return { ...r, quedanHoy };
}

type Cliente = NonNullable<Awaited<ReturnType<typeof getServerClient>>>;

async function cuantosFaltan(supabase: Cliente, envioId: number): Promise<number> {
  const { count } = await supabase
    .from("envio_destinatarios")
    .select("id", { count: "exact", head: true })
    .eq("envio_id", envioId)
    .eq("estado", "pendiente");
  return count ?? 0;
}

/**
 * Deja el mensaje en la conversación de esa persona, abriéndola si no la hay.
 *
 * ============================================================================
 * POR QUÉ AHORA SÍ SE ABREN HILOS NUEVOS
 * ============================================================================
 *
 * Antes no: sólo escribía en las conversaciones que ya existían. El argumento
 * era que crear trescientas de golpe llena la bandeja de gente que todavía no
 * contestó nada, y que la bandeja es una fila de trabajo y no un registro de lo
 * que salió.
 *
 * La escuela lo miró en uso y pidió lo contrario, con una razón mejor:
 *
 *     «Al momento que se envíe tiene que salir en mensaje de WhatsApp del
 *      cliente que se envió el masivo, de esa manera podemos darle seguimiento
 *      si contesta el cliente.»
 *
 * Y tienen razón. Sin la copia en el hilo, cuando alguien contesta «sí me
 * interesa» tres días después, la asesora abre una conversación que empieza por
 * esa respuesta: no ve qué se le dijo, ni cuándo, ni con qué plantilla. Tiene
 * que ir a Envíos, encontrar la campaña y leerla ahí. Eso es exactamente el
 * trabajo que la bandeja existe para evitar.
 *
 * ============================================================================
 * LO QUE SE HACE PARA QUE NO SEA UNA INUNDACIÓN
 * ============================================================================
 *
 * La preocupación de antes era real, así que se atiende de tres maneras:
 *
 *   NO SUBE EL CONTADOR ROJO   `sin_leer` queda en cero. Un mensaje que
 *                              mandamos nosotros no es algo pendiente de nadie:
 *                              contarlo pondría trescientos rojos y el número
 *                              de la barra dejaría de significar «acá hay algo
 *                              esperándote».
 *
 *   NO DESARCHIVA              Una conversación archivada la archivó alguien a
 *                              propósito. El mensaje se guarda igual —así queda
 *                              el registro— y si esa persona contesta, el
 *                              webhook la trae de vuelta como con cualquier
 *                              mensaje entrante.
 *
 *   QUEDA DE SU ASESORA        Es la otra mitad de lo que pidió la escuela
 *                              —«y dependiendo de qué asesor»—: el hilo nace
 *                              con el dueño del lead, así el filtro por asesora
 *                              de la bandeja lo agrupa bien desde el minuto
 *                              cero y no queda como «sin asignar».
 *
 * ============================================================================
 * NUNCA LANZA
 * ============================================================================
 *
 * El mensaje ya salió y el cliente ya lo tiene. Que no se haya podido dejar la
 * copia es molesto y se arregla; dar la tanda por fallida haría que la
 * siguiente le vuelva a escribir a la misma gente, que es el error que este
 * archivo entero viene evitando.
 */
async function dejarEnElHilo(
  supabase: Cliente,
  telefono: string,
  texto: string,
  waId: string | null,
  usuarioId: string,
  /** Para que el hilo nazca de quien atiende ese lead. */
  clienteId: number | null,
  /** La imagen del encabezado, cuando la plantilla lleva una. */
  imagen: { ruta: string | null; mime: string | null; nombre?: string | null } = {
    ruta: null,
    mime: null,
  },
) {
  try {
    const numero = paraMeta(telefono);
    if (!numero) return;

    const conversacionId = await hiloDeEsteNumero(supabase, numero, clienteId);
    if (conversacionId == null) return;

    const { error } = await supabase.from("mensajes").insert({
      conversacion_id: conversacionId,
      wa_id: waId,
      direccion: "saliente",
      tipo: imagen.ruta ? "template" : "text",
      texto,
      estado: "enviado",
      enviado_por: usuarioId,
      media_ruta: imagen.ruta,
      media_mime: imagen.ruta ? imagen.mime : null,
      // El nombre del PDF, para que el hilo lo muestre como le llegó a la persona.
      ...(imagen.ruta && imagen.nombre ? { media_nombre: imagen.nombre } : {}),
    });

    // 23505: la tanda se reintentó y este mensaje ya estaba. No es un error.
    if (error && error.code !== "23505") return;

    /*
     * El hilo sube en la lista (en LAC), pero sin ponerse en rojo.
     *
     * `ultimo_mensaje_en` es por lo que se ordena la bandeja: sin tocarlo, el
     * hilo de alguien a quien le acabamos de escribir quedaría hundido entre
     * conversaciones de hace meses. En HC se pidió lo contrario (12/11/2026):
     * la plantilla sale, el chat queda donde estaba y sube cuando el cliente
     * conteste; lo decide `plantillaSubeElChat` de la marca. `sin_leer` NO se
     * toca, por lo de arriba.
     *
     * ------------------------------------------------------------------------
     * Y SE DESARCHIVA, QUE ES LO QUE FALTABA
     * ------------------------------------------------------------------------
     *
     * Acá no se tocaba `archivada`, por no mover algo que alguien había
     * ordenado a mano. Estaba mal, y la escuela lo reportó así: «varios
     * clientes que se reactivaron con la plantilla no aparecen los chats».
     *
     * El caso es justo el que una campaña de reactivación busca. Un lead se
     * enfría, alguien archiva el hilo para sacarlo de la vista, y meses después
     * entra en una campaña. El mensaje sale, el hilo sube en la lista… y sigue
     * marcado como archivado, así que la bandeja lo esconde. El asesor no ve lo
     * que se mandó en su nombre y no puede dar seguimiento.
     *
     * Archivar quiere decir «con esta persona no estoy hablando». Escribirle
     * deja de ser cierto en el momento en que se manda el mensaje, y es la
     * misma regla que ya aplica cuando el cliente contesta: la función
     * `marcar_mensaje_entrante` desarchiva desde siempre. Esto lo único que
     * hace es que el lado saliente se comporte igual que el entrante.
     */
    await supabase
      .from("conversaciones")
      .update({
        ultimo_texto: texto.slice(0, 200),
        ...(MARCAS[marcaDelPedido()].plantillaSubeElChat
          ? { ultimo_mensaje_en: new Date().toISOString() }
          : {}),
        archivada: false,
      })
      .eq("id", conversacionId);
  } catch {
    // Ver arriba: no puede costar la tanda.
  }
}

/**
 * El hilo de WhatsApp de este número: el que hay, o uno nuevo.
 *
 * ----------------------------------------------------------------------------
 * SE BUSCA POR CANAL, COMO EN EL RESTO DEL CRM
 * ----------------------------------------------------------------------------
 *
 * Desde `20261024120000_instagram.sql` la identidad de una conversación es
 * `(canal, identificador)`. Un envío masivo sale por WhatsApp y sólo por ahí
 * —es el único canal con plantillas—, así que el hilo que corresponde es el de
 * WhatsApp aunque esa persona además tenga uno de Instagram.
 *
 * `identificador` se escribe siempre, y acá es el teléfono. Si la migración
 * todavía no se corrió, se reintenta sin esa columna: entre desplegar y correr
 * el SQL, mandar una campaña tiene que seguir funcionando.
 */
async function hiloDeEsteNumero(
  supabase: Cliente,
  numero: string,
  clienteId: number | null,
): Promise<number | null> {
  const buscar = async () => {
    const { data } = await supabase
      .from("conversaciones")
      .select("id")
      .eq("canal", "whatsapp")
      .eq("telefono", numero)
      .maybeSingle();
    return data ? Number(data.id) : null;
  };

  /*
   * De quién es este lead, para que el hilo tenga dueño.
   *
   * Se toma el más reciente que tenga asesora asignada. Una persona puede tener
   * varios leads; el que importa para contestar es el que alguien está
   * atendiendo, no el más viejo.
   */
  let vendedorId: number | null = null;
  let nombre: string | null = null;

  if (clienteId != null) {
    const { data: lead } = await supabase
      .from("oportunidades")
      .select("vendedor_id")
      .eq("cliente_id", clienteId)
      .not("vendedor_id", "is", null)
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (lead?.vendedor_id != null) vendedorId = Number(lead.vendedor_id);

    const { data: cli } = await supabase
      .from("clientes")
      .select("nombre")
      .eq("id", clienteId)
      .maybeSingle();
    if (cli?.nombre) nombre = String(cli.nombre);
  }

  /*
   * Si el hilo ya estaba pero sin dueño, se le pone el del lead.
   *
   * Es la otra mitad de «y dependiendo de qué asesor». Un hilo viejo sin
   * asignar es lo más común en una base importada: existe porque alguien
   * escribió una vez, nadie lo tomó, y el lead sí tiene asesora. Sin esto, el
   * mensaje de la campaña cae en un hilo que el filtro por asesora no agrupa.
   *
   * Sólo cuando está vacío —`is("vendedor_id", null)`—, igual que hace el
   * webhook: si alguien lo reasignó a mano, esa decisión es de una persona y
   * vale más que la del lead.
   */
  const existente = await buscar();
  if (existente != null) {
    if (vendedorId != null) {
      await supabase
        .from("conversaciones")
        .update({ vendedor_id: vendedorId })
        .eq("id", existente)
        .is("vendedor_id", null);
    }
    return existente;
  }

  const fila = {
    telefono: numero,
    // El nombre del CRM: esa persona nunca escribió, así que no tenemos el de
    // su perfil de WhatsApp. Cuando escriba, el webhook lo pisa.
    nombre_perfil: nombre,
    cliente_id: clienteId,
    vendedor_id: vendedorId,
    ultimo_mensaje_en: new Date().toISOString(),
    // Ver `dejarEnElHilo`: lo que mandamos nosotros no es un pendiente.
    sin_leer: 0,
  };

  const { data: creada, error } = await supabase
    .from("conversaciones")
    .insert({ ...fila, canal: "whatsapp", identificador: numero })
    .select("id")
    .single();

  // Dos tandas a la vez, o alguien abriendo el chat desde la ficha en el mismo
  // momento: el segundo choca con la unicidad y se queda con el que ganó.
  if (error?.code === "23505") return buscar();

  // Sin la migración de Instagram corrida, `identificador` no existe todavía.
  if (error && (error.code === "PGRST204" || error.code === "42703")) {
    const { data: vieja, error: errViejo } = await supabase
      .from("conversaciones")
      .insert(fila)
      .select("id")
      .single();
    if (errViejo?.code === "23505") return buscar();
    if (errViejo) return null;
    return vieja ? Number(vieja.id) : null;
  }

  if (error) return null;
  return creada ? Number(creada.id) : null;
}

/** Frena un envío a mitad de camino. Lo mandado, mandado está. */
export async function cancelarEnvio(envioId: number): Promise<ActionResult> {
  const supabase = await getServerClient();
  if (!supabase) return SIN_SESION;

  const { error } = await supabase
    .from("envios")
    .update({ estado: "cancelado", terminado_en: new Date().toISOString() })
    .eq("id", envioId);

  if (error) return { ok: false, error: error.message };

  // Los que no salieron se marcan para que el resumen no los muestre como
  // pendientes para siempre.
  await supabase
    .from("envio_destinatarios")
    .update({ estado: "omitido", motivo: "se canceló el envío" })
    .eq("envio_id", envioId)
    .eq("estado", "pendiente");

  revalidatePath("/");
  return { ok: true, error: null };
}

/** Marca —o desmarca— que esta persona no quiere recibir envíos. */
export async function noMolestar(clienteId: number, valor: boolean): Promise<ActionResult> {
  const supabase = await getServerClient();
  if (!supabase) return SIN_SESION;

  const { error } = await supabase
    .from("clientes")
    .update({ no_molestar: valor })
    .eq("id", clienteId);

  if (error) {
    return { ok: false, error: faltaLaTabla(error) || /no_molestar/.test(error.message) ? FALTA_MIGRACION : error.message };
  }

  revalidatePath("/");
  return { ok: true, error: null };
}

/**
 * El tope del día: lo que dice Meta ahora (ver @/lib/whatsapp/limite) y, si
 * Meta no contesta, el número escrito a mano en @/lib/envios.
 */
async function topeDelDia(): Promise<number> {
  return (await limiteDeMeta())?.tope ?? TOPE_DIARIO;
}

export interface LimiteEnVivo {
  /** Lo que contestó Meta; null si no se pudo preguntar. */
  meta: LimiteDeMeta | null;
  /** El tope que usa el CRM: el de Meta, o el escrito a mano. */
  tope: number;
  /** Destinatarios únicos de las últimas 24 horas, de esta marca. */
  mandadosHoy: number;
  /** Lo que queda hoy para un masivo, con el margen para el chat normal. */
  quedanHoy: number;
}

/**
 * El cuadro «Límite de Meta» de Envíos (18/12/2026): el límite y la calidad
 * del número leídos de Meta, lo que salió hoy y lo que queda. `forzar` es el
 * botón «Actualizar»: pregunta de nuevo aunque haya una respuesta guardada.
 */
export async function limiteEnVivo(forzar = false): Promise<LimiteEnVivo> {
  const supabase = await getServerClient();
  const meta = await limiteDeMeta(forzar);
  const tope = meta?.tope ?? TOPE_DIARIO;
  let mandadosHoy = 0;
  if (supabase) {
    const { data } = await supabase.rpc("enviados_hoy");
    mandadosHoy = Number(data ?? 0);
  }
  return { meta, tope, mandadosHoy, quedanHoy: cuantosQuedan(tope, mandadosHoy) };
}

/** Cuántos ids por consulta: lejos del tope de mil filas y de una dirección demasiado larga. */
const TRAMO = 500;

function enTramos<T>(lista: T[], tamano: number): T[][] {
  const salida: T[][] = [];
  for (let i = 0; i < lista.length; i += tamano) salida.push(lista.slice(i, i + tamano));
  return salida;
}
