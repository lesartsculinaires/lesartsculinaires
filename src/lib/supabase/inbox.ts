import "server-only";

import { POR_TANDA, traerTodo } from "@/lib/supabase/paginar";
import { getServerClient } from "@/lib/supabase/server";
import type { Conversacion, Mensaje } from "@/lib/types";
import { areaDe, fichasAcademicas, sinLeerDelArea, type SinLeerPorFicha } from "@/lib/areas";
import type { ClaveMarca } from "@/lib/marcas";
import { personaDestacada, type Destacada } from "@/lib/crm/destacada";

/** El `select` se arma como texto, así que las filas llegan sin tipar. */
type Fila = Record<string, unknown>;

export interface ResultadoInbox {
  conversaciones: Conversacion[];
  mensajes: Mensaje[];
  /** Las tablas todavía no existen: falta correr la migración. */
  faltaMigracion: boolean;
  error: string | null;
}

const VACIO: ResultadoInbox = {
  conversaciones: [],
  mensajes: [],
  faltaMigracion: false,
  error: null,
};

/**
 * La bandeja completa.
 *
 * Se traen los mensajes de todas las conversaciones de una vez en vez de uno
 * por hilo. Con el volumen de una escuela —decenas de conversaciones, no
 * decenas de miles— una sola consulta pesa menos que una por hilo, y permite
 * cambiar de conversación sin esperar.
 */
export async function fetchInbox(
  /**
   * Sólo estos hilos, con sus mensajes más recientes.
   *
   * Para el aviso en vivo (27/10/2026): cuando entra o cambia un mensaje, la
   * pestaña pide el hilo que cambió —unos KB— en vez de la bandeja entera
   * —2,9 MB con mil chats, en cada mensaje y en cada tilde—. Sin esto, todo
   * lo de abajo trae la bandeja completa como siempre.
   */
  soloIds?: readonly number[],
): Promise<ResultadoInbox> {
  const supabase = await getServerClient();
  if (!supabase) return VACIO;
  if (soloIds && soloIds.length === 0) return VACIO;

  /**
   * Las conversaciones, con las marcas de la bandeja si ya están.
   *
   * `conMarcas` existe por lo mismo que abajo con los archivos: mientras la
   * escuela no haya corrido `20261011120000_bandeja_marcas.sql`, esas tres
   * columnas no están, y pedirlas devuelve 42703 —el error se lleva la
   * consulta entera y la bandeja se queda en blanco—. Se reintenta sin ellas
   * para que siga funcionando todo menos fijar, silenciar y marcar sin leer.
   */
  /*
   * La identidad del hilo, de la migración de Instagram.
   *
   * Va en su propia capa porque es la más nueva: entre que se despliega el
   * código y se corre el SQL, la bandeja tiene que seguir mostrando los hilos
   * de WhatsApp en vez de quedarse en blanco.
   */
  const IDENTIDAD = ", identificador, usuario";
  /*
   * `conversaciones.origen` (de qué anuncio vino la persona) NO se trae.
   *
   * Se pedía en cada carga y ninguna pantalla lo usa: la tarjeta del anuncio
   * que se ve en el chat sale de `mensajes.origen`, y el reporte de marketing
   * lo lee con SQL. En LAC eran 2,2 MB de 5,1 por carga —enlaces de imagen de
   * Meta de 600 caracteres— (medido el 14/12/2026, con 4.170 chats), y la
   * oficina tardaba más de un minuto en bajar la página del Inbox.
   */
  /*
   * Si el agente IA lleva el hilo (26/11/2026). Pedido: que la asesora vea en
   * la lista y adentro del chat que el agente está contestando, para no
   * pisarle la conversación. Las columnas existen en las dos bases desde
   * `20261110120000_agente_en_conversaciones.sql`; igual va en su capa, la
   * primera en soltarse, para que una base sin ellas no deje la bandeja vacía.
   */
  const AGENTE = ", agente_activo, agente_cambiado_en";
  /** El modo elegido a mano (10/12/2026). Su propia capa: es la más nueva. */
  const MODO = ", agente_modo";
  /** Solicitud de mensaje (14/12/2026). La capa más nueva: va primera. */
  const SOLICITUD = ", solicitud";
  /** Solicitud oculta de Instagram (17/12/2026). Más nueva todavía: primera. */
  const OCULTA = ", solicitud_oculta";
  const MARCAS = ", no_leida, fijada, silenciada";
  const PERMISO =
    ", llamada_permiso_hasta, llamada_permiso_pedido_en, llamada_permiso_respuesta" +
    ", llamada_permiso_permanente";

  const COLUMNAS =
    "id, telefono, nombre_perfil, cliente_id, ultimo_mensaje_en, ultimo_texto, " +
    "sin_leer, archivada, estado, vendedor_id, canal";

  /*
   * El orden tiene que ser TOTAL, o sea sin empates.
   *
   * Se pide de a tandas, y cada tanda es una consulta nueva. Dos hilos con el
   * mismo `ultimo_mensaje_en` —dos mensajes de la misma campaña, que salen en
   * el mismo segundo— podrían salir en distinto orden en cada tanda: uno
   * aparecería dos veces y otro ninguna. El `id` al final lo desempata.
   */
  /*
   * El `as` es por el `select` armado como texto.
   *
   * supabase-js deduce el tipo de la fila leyendo la lista de columnas cuando
   * es una constante. Acá se arma sumando lo opcional —según qué migraciones
   * estén corridas— así que no puede, y deduce un tipo de error. Las filas ya
   * se leen como `Fila` y se convierten campo por campo más abajo, que es donde
   * de verdad se comprueba qué vino.
   */
  const traerConvs = (extras: string) =>
    (soloIds
      ? supabase.from("conversaciones").select(COLUMNAS + extras).in("id", [...soloIds])
      : supabase.from("conversaciones").select(COLUMNAS + extras))
      .order("ultimo_mensaje_en", { ascending: false })
      .order("id", { ascending: false }) as unknown as {
      range(desde: number, hasta: number): PromiseLike<{
        data: Fila[] | null;
        error: unknown;
      }>;
    };

  /*
   * Se va soltando lo opcional hasta que la consulta entra.
   *
   * Pedir una columna que no existe devuelve 42703, y ese error se lleva la
   * consulta entera: la bandeja quedaría en blanco. Con esto, entre que se
   * despliega el código y se corre el SQL, lo único que falta es la función
   * nueva —fijar y silenciar, o el permiso de llamada—; todo lo demás sigue
   * andando.
   *
   * El orden va de más a menos, y se prueban las combinaciones que existen de
   * verdad: las migraciones se corren en orden, así que nadie tiene el permiso
   * sin tener las marcas.
   */
  /*
   * Primero se averigua QUÉ columnas hay, con una consulta de una fila.
   *
   * Antes esta prueba se hacía con la consulta completa, y estaba bien mientras
   * la consulta fuera una sola. Ahora la bandeja se trae de a tandas, y probar
   * las cuatro combinaciones contra cada tanda multiplicaría las consultas sin
   * ganar nada: las columnas que existen no cambian entre una tanda y la
   * siguiente.
   */
  /*
   * Lo que NO depende de la lista de hilos sale ahora, en paralelo.
   *
   * Antes iba en fila: la prueba de columnas, los hilos de a tandas, recién
   * después las etiquetas, los mensajes y las alertas del agente. Ninguno de
   * esos tres necesita los hilos —con la bandeja entera se piden sin lista, y
   * con `soloIds` la lista ya la tenemos—, así que esperarlos era sumar viajes
   * a la base sin motivo.
   */
  const etiquetasP = traerEtiquetas(supabase, soloIds);
  const mensajesP = traerMensajes(supabase, soloIds);
  const alertasP = alertasDelAgente(supabase, soloIds);

  let extras = "";
  let error = null;
  for (const cand of [
    OCULTA + SOLICITUD + MODO + AGENTE + IDENTIDAD + MARCAS + PERMISO,
    SOLICITUD + MODO + AGENTE + IDENTIDAD + MARCAS + PERMISO,
    MODO + AGENTE + IDENTIDAD + MARCAS + PERMISO,
    AGENTE + IDENTIDAD + MARCAS + PERMISO,
    IDENTIDAD + MARCAS + PERMISO,
    MARCAS + PERMISO,
    MARCAS,
    "",
  ]) {
    const prueba = await supabase
      .from("conversaciones")
      .select("id" + cand)
      .limit(1);
    error = prueba.error;
    if (error?.code !== "42703") {
      extras = cand;
      break;
    }
  }

  if (error) {
    // PGRST205: la tabla no existe en el esquema todavía.
    if (error.code === "PGRST205") return { ...VACIO, faltaMigracion: true };
    return { ...VACIO, error: error.message };
  }

  /*
   * ==========================================================================
   * POR QUÉ DE A TANDAS Y NO CON UN `.limit()`
   * ==========================================================================
   *
   * Acá decía `.limit(300)`. Trescientos hilos alcanzaban cuando la escuela
   * tenía ciento veintitrés; con las campañas de reactivación los pasaron, y a
   * partir de ahí los hilos que sobran no se ven en la bandeja. No aparece
   * ningún error: aparece una lista a la que le faltan conversaciones, siempre
   * las de más abajo.
   *
   * Y subir el número no alcanza, porque PostgREST corta en MIL filas por
   * respuesta y no lo dice —está explicado en `paginar.ts`, que existe por
   * exactamente este problema en el pipeline—. `.limit(4000)` devuelve mil.
   *
   * La única forma de traerlas todas es pedir de a tramos, que es lo que hace
   * `traerTodo`.
   */
  const { data: convs, error: errConvs } = await traerTodo<Fila>(() => traerConvs(extras));
  if (errConvs) return { ...VACIO, error: errConvs };

  const [etiquetasPorConv, resMensajes, alertas] = await Promise.all([etiquetasP, mensajesP, alertasP]);
  if (resMensajes.error) return { ...VACIO, error: resMensajes.error };
  const mensajes = resMensajes.mensajes;

  return {
    conversaciones: ((convs ?? []) as unknown as Fila[]).map((c) => ({
      id: Number(c.id),
      /*
       * Vacío y no «null».
       *
       * `String(null)` da la cadena «null», que en Instagram se mostraría tal
       * cual arriba del hilo: un hilo titulado «null» al lado del nombre de la
       * persona. Un hilo de Instagram no tiene teléfono y eso se dice con nada,
       * que es lo que la pantalla ya sabe esconder.
       */
      telefono: c.telefono ? String(c.telefono) : "",
      // Se cae al teléfono para los hilos guardados antes de la migración: en
      // WhatsApp la identidad ES el número, así que dice lo mismo.
      identificador: c.identificador ? String(c.identificador) : String(c.telefono ?? ""),
      usuario: c.usuario ? String(c.usuario) : null,
      nombrePerfil: c.nombre_perfil ? String(c.nombre_perfil) : null,
      clienteId: c.cliente_id == null ? null : Number(c.cliente_id),
      ultimoMensajeEn: String(c.ultimo_mensaje_en),
      ultimoTexto: c.ultimo_texto ? vistaPrevia(String(c.ultimo_texto)) : null,
      sinLeer: Number(c.sin_leer ?? 0),
      archivada: Boolean(c.archivada),
      // Sin la migración estas tres no vienen, y `undefined` daría false, que
      // es exactamente lo que corresponde: nada fijado, nada silenciado.
      noLeida: Boolean(c.no_leida),
      fijada: Boolean(c.fijada),
      silenciada: Boolean(c.silenciada),
      estado: String(c.estado ?? "open"),
      // Por omisión WhatsApp: es lo que dice la columna y lo que son todas
      // las conversaciones que hay hasta hoy.
      canal: String(c.canal ?? "whatsapp"),
      vendedorId: c.vendedor_id == null ? null : Number(c.vendedor_id),
      // Sin la migración del permiso estas tres vienen `undefined`, y quedan
      // en null: el CRM ofrece pedir el permiso, que es lo correcto cuando no
      // hay forma de saber si lo dio.
      permisoLlamadaHasta: c.llamada_permiso_hasta ? String(c.llamada_permiso_hasta) : null,
      // Sin la migración viene `undefined` y queda en false: el CRM ofrece
      // pedir el permiso, que es lo correcto cuando no hay forma de saberlo.
      permisoLlamadaPermanente: c.llamada_permiso_permanente === true,
      permisoLlamadaPedidoEn: c.llamada_permiso_pedido_en
        ? String(c.llamada_permiso_pedido_en)
        : null,
      permisoLlamadaRespuesta:
        c.llamada_permiso_respuesta === "acepto" || c.llamada_permiso_respuesta === "rechazo"
          ? c.llamada_permiso_respuesta
          : null,
      etiquetaIds: etiquetasPorConv.get(Number(c.id)) ?? [],
      // No se trae: ver arriba, donde se arman las columnas.
      origen: null,
      // Sin las columnas viene `undefined`: el agente no lleva nada.
      agenteActivo: c.agente_activo === true,
      agenteDesde: c.agente_activo === true && c.agente_cambiado_en ? String(c.agente_cambiado_en) : null,
      // Si esta base tiene agente: sin la columna no hay a quién prenderle nada (HC).
      conAgente: "agente_activo" in c,
      agenteModo:
        c.agente_modo === "manual" || c.agente_modo === "sugerencias" || c.agente_modo === "agente"
          ? c.agente_modo
          : null,
      alertaAgente: alertas.get(Number(c.id)) ?? null,
      solicitud: c.solicitud === true,
      solicitudOculta: c.solicitud_oculta === true,
    })),
    mensajes,
    faltaMigracion: false,
    error: null,
  };
}

/**
 * Cuánto de la última línea viaja para la lista (14/12/2026).
 *
 * La lista muestra una sola línea y el buscador mira este texto. Los mensajes
 * largos del agente —precios, grupos, requisitos— hacían 788 kB de vista
 * previa en LAC. Trescientos caracteres son varias líneas de pantalla y dejan
 * buscar por el comienzo del mensaje, que es lo que se busca.
 */
const LARGO_VISTA_PREVIA = 300;
const vistaPrevia = (t: string) => (t.length > LARGO_VISTA_PREVIA ? `${t.slice(0, LARGO_VISTA_PREVIA)}…` : t);

/**
 * Cuántos mensajes viajan con la bandeja entera (14/12/2026).
 *
 * Sólo sirven para dibujar al instante el hilo que se abre: el historial
 * completo lo trae `historialDeConversacion`, que corre SIEMPRE al abrirlo.
 * Eran 900 (643 kB en LAC); con 300 el hilo abierto se dibuja igual y la
 * página pesa menos. Al refrescar unos pocos hilos (`soloIds`) se sigue
 * pidiendo la tanda entera.
 */
const MENSAJES_CON_LA_BANDEJA = 300;

type Cliente = NonNullable<Awaited<ReturnType<typeof getServerClient>>>;

/**
 * Las etiquetas puestas, agrupadas por conversación. Si falta la migración
 * se sigue sin ellas: la bandeja funciona igual, sólo que sin etiquetas.
 *
 * ==========================================================================
 * SIN LA LISTA DE IDS EN LA DIRECCIÓN CUANDO SE TRAE LA BANDEJA ENTERA
 * ==========================================================================
 *
 * El 06/12/2026 a las 9:55 a. m. la bandeja de LAC quedó en blanco para
 * todas: con 3.688 chats, `in.(1162,3715,…)` armaba una dirección de más de
 * veinte mil caracteres y Supabase la rechazaba con un 400. El error de los
 * mensajes vaciaba la bandeja entera.
 *
 * Con la bandeja entera los ids no filtran nada —son todos los chats que la
 * persona puede ver, y las políticas de la base ya hacen ese corte—, así que
 * se piden sin lista. Con `soloIds` (refrescar uno o pocos hilos) la lista es
 * corta y se sigue mandando.
 */
async function traerEtiquetas(supabase: Cliente, soloIds?: readonly number[]): Promise<Map<number, number[]>> {
  const porConv = new Map<number, number[]>();
  const { data: puestas } = soloIds
    ? await supabase
        .from("conversacion_etiquetas")
        .select("conversacion_id, etiqueta_id")
        .in("conversacion_id", [...soloIds])
    : await traerTodo<Fila>(
        () =>
          supabase
            .from("conversacion_etiquetas")
            .select("conversacion_id, etiqueta_id")
            .order("conversacion_id", { ascending: true })
            .order("etiqueta_id", { ascending: true }) as unknown as {
            range(desde: number, hasta: number): PromiseLike<{ data: Fila[] | null; error: unknown }>;
          },
      );

  for (const p of (puestas ?? []) as Fila[]) {
    const conv = Number(p.conversacion_id);
    const lista = porConv.get(conv) ?? [];
    lista.push(Number(p.etiqueta_id));
    porConv.set(conv, lista);
  }
  return porConv;
}

/**
 * Los mensajes más recientes de la bandeja (o de los hilos pedidos).
 *
 * Las reacciones vienen anidadas en la misma consulta. La otra manera sería
 * pedirlas aparte con `in('mensaje_id', […])`, y no entra: esa lista de ids
 * en la dirección daría una URL de decenas de miles de caracteres, que el
 * servidor rechaza antes de mirarla. Anidado va por la clave foránea y no
 * cuesta una consulta más.
 */
async function traerMensajes(
  supabase: Cliente,
  soloIds?: readonly number[],
): Promise<{ mensajes: Mensaje[]; error: string | null }> {
  const traer = (conMedia: boolean, conReacciones: boolean, conOrigen = true) => {
    const base = supabase
      .from("mensajes")
      .select(
        "id, conversacion_id, direccion, tipo, texto, estado, error, creado_en, privado, wa_id, enviado_por" +
          (conOrigen ? ", origen" : "") +
          (conMedia ? ", media_ruta, media_mime, media_nombre, media_error" : "") +
          (conReacciones ? ", reacciones(emoji, direccion)" : ""),
      );
    // Sin la lista con la bandeja entera: ver `traerEtiquetas`.
    return (soloIds ? base.in("conversacion_id", [...soloIds]) : base)
      /*
       * Los más NUEVOS, y no los más viejos.
       *
       * ====================================================================
       * ESTO HACÍA DESAPARECER LOS MENSAJES RECIÉN CONTESTADOS
       * ====================================================================
       *
       * Decía `ascending: true` con este mismo tope, o sea que pedía los
       * mensajes MÁS ANTIGUOS de la bandeja. Mientras entraron todos no se
       * notó; al pasar el techo, la consulta dejaba afuera TODO lo nuevo: una
       * asesora contestaba, el cliente lo recibía, y en el hilo no aparecía.
       *
       * Se piden los últimos y se dan vuelta abajo, porque la pantalla los
       * dibuja del más viejo al más nuevo. PostgREST corta en mil filas por
       * respuesta y no avisa: ningún tope de acá puede pasar de eso.
       */
      .order("creado_en", { ascending: false })
      .limit(soloIds ? POR_TANDA : MENSAJES_CON_LA_BANDEJA);
  };

  let { data: msgs, error: errMsg } = await traer(true, true);

  /*
   * La columna del origen es la más nueva, así que se suelta primero.
   *
   * Sin esto, entre el despliegue y la corrida del SQL la bandeja se quedaría
   * SIN NINGÚN MENSAJE: pedir una columna que no existe devuelve 42703 y ese
   * error se lleva la consulta entera.
   */
  if (errMsg?.code === "42703") {
    ({ data: msgs, error: errMsg } = await traer(true, true, false));
  }

  /*
   * Dos migraciones opcionales, dos reintentos. PGRST200 es «no existe esa
   * relación»: falta la tabla `reacciones`. 42703 son las columnas de
   * archivos. Cada una se cae por su lado para que faltar una no arrastre a la
   * otra.
   */
  if (errMsg?.code === "PGRST200") {
    ({ data: msgs, error: errMsg } = await traer(true, false));
  }
  if (errMsg?.code === "42703") {
    ({ data: msgs, error: errMsg } = await traer(false, true));
    if (errMsg?.code === "PGRST200") ({ data: msgs, error: errMsg } = await traer(false, false));
  }

  if (errMsg) return { mensajes: [], error: errMsg.message };

  // Se dan vuelta: la consulta los trajo del más nuevo al más viejo.
  return { mensajes: comoLosLee(msgs ?? [], await personaDestacada()), error: null };
}

/** Hasta cuántos días atrás se miran las alertas del agente. */
const DIAS_DE_ALERTAS = 7;

/**
 * Las alertas del agente IA que nadie atendió todavía, por chat
 * («Monitoreo Agente», 26/11/2026).
 *
 * Cuando el cliente deja de contestar unos minutos en un momento que importa
 * —ya tiene programa y costo, mandó sus datos, quiere agendar— el agente deja
 * en el chat una nota interna con `origen.tipo` «alerta» o «alerta_urgente».
 * La alerta queda pendiente hasta que alguien del equipo le escribe al cliente
 * DESPUÉS de ella: un mensaje saliente, no privado, que no sea del agente.
 *
 * Se lee de `mensajes` y no de `agente_alertas`, que es la cola del agente y
 * no está abierta a las sesiones del CRM. Así cada asesora ve sólo las de sus
 * chats: las políticas de `mensajes` ya lo resuelven.
 *
 * Si algo falla —una base sin la columna `origen`, por ejemplo— no hay
 * alertas: la pestaña queda vacía y la bandeja sigue andando.
 */
async function alertasDelAgente(
  supabase: Cliente,
  soloIds?: readonly number[],
): Promise<Map<number, NonNullable<Conversacion["alertaAgente"]>>> {
  const fuera = new Map<number, NonNullable<Conversacion["alertaAgente"]>>();
  const desde = new Date(Date.now() - DIAS_DE_ALERTAS * 86_400_000).toISOString();

  let q = supabase
    .from("mensajes")
    .select("conversacion_id, creado_en, texto, origen")
    .eq("privado", true)
    .like("origen->>tipo", "alerta%")
    .gte("creado_en", desde)
    .order("creado_en", { ascending: false })
    .limit(500);
  if (soloIds) q = q.in("conversacion_id", [...soloIds]);
  const { data: notas, error } = await q;
  if (error || !notas?.length) return fuera;

  // La más nueva de cada chat: es la que cuenta.
  const ultima = new Map<number, Fila>();
  for (const n of notas as Fila[]) {
    const id = Number(n.conversacion_id);
    if (!ultima.has(id)) ultima.set(id, n);
  }

  const ids = [...ultima.keys()];
  const masVieja = [...ultima.values()].map((n) => String(n.creado_en)).sort()[0];
  const { data: salidas, error: errSal } = await supabase
    .from("mensajes")
    .select("conversacion_id, creado_en, origen")
    .in("conversacion_id", ids)
    .eq("direccion", "saliente")
    .eq("privado", false)
    .gte("creado_en", masVieja)
    .limit(2000);
  if (errSal) return fuera;

  // La última vez que una PERSONA le escribió al cliente, por chat.
  const persona = new Map<number, number>();
  for (const m of (salidas ?? []) as Fila[]) {
    const o = m.origen as Record<string, unknown> | null;
    if (o && typeof o === "object" && "agente_ia" in o) continue;
    const id = Number(m.conversacion_id);
    const t = Date.parse(String(m.creado_en));
    if (t > (persona.get(id) ?? 0)) persona.set(id, t);
  }

  for (const [id, n] of ultima) {
    const en = String(n.creado_en);
    if ((persona.get(id) ?? 0) > Date.parse(en)) continue;
    const texto = n.texto ? String(n.texto) : "";
    const motivo = /Motivo:\s*(.+)/.exec(texto)?.[1]?.trim() ?? null;
    const tipo = (n.origen as Record<string, unknown> | null)?.tipo;
    fuera.set(id, { en, motivo, urgente: tipo === "alerta_urgente" });
  }
  return fuera;
}

/**
 * Las filas de `mensajes` como las lee la pantalla.
 *
 * ============================================================================
 * POR QUÉ ESTÁ ACÁ Y NO ADENTRO DE `fetchInbox`
 * ============================================================================
 *
 * Porque hay dos caminos que traen mensajes y tienen que dar exactamente lo
 * mismo: la bandeja, que trae los últimos de todos los hilos, y
 * `historialDeConversacion`, que trae los de UNO cuando ése quedó afuera de esa
 * ventana.
 *
 * Con dos copias, agregar un campo en una y no en la otra haría que un mensaje
 * se viera distinto según por dónde llegó —sin foto, sin reacciones, sin
 * acuse— y sólo en las conversaciones viejas, que es donde nadie mira.
 *
 * Recibe las filas ORDENADAS DEL MÁS NUEVO AL MÁS VIEJO, que es como se piden
 * para poder quedarse con las últimas, y las devuelve al revés: la pantalla
 * dibuja el hilo de arriba hacia abajo en orden de conversación.
 */
export function comoLosLee(filas: unknown[], destacada: Destacada | null = null): Mensaje[] {
  return (filas as unknown as Fila[]).reverse().map((m) => ({
    id: Number(m.id),
    conversacionId: Number(m.conversacion_id),
    direccion: m.direccion === "saliente" ? "saliente" : "entrante",
    tipo: String(m.tipo ?? "text"),
    texto: m.texto ? String(m.texto) : null,
    estado: m.estado ? String(m.estado) : null,
    error: m.error ? String(m.error) : null,
    creadoEn: String(m.creado_en),
    privado: Boolean(m.privado),
    // El `wa_id` se lee pero no se manda: al navegador le alcanza con saber
    // si hay a qué reaccionar.
    reaccionable: m.wa_id != null && !m.privado,
    reacciones: (Array.isArray(m.reacciones) ? m.reacciones : []).map((r) => {
      const fila = r as Fila;
      return {
        emoji: String(fila.emoji ?? ""),
        direccion: fila.direccion === "saliente" ? ("saliente" as const) : ("entrante" as const),
      };
    }),
    mediaRuta: m.media_ruta ? String(m.media_ruta) : null,
    mediaMime: m.media_mime ? String(m.media_mime) : null,
    mediaNombre: m.media_nombre ? String(m.media_nombre) : null,
    mediaError: m.media_error ? String(m.media_error) : null,
    // De qué anuncio vino. Nulo sin la migración y nulo en casi todos.
    origen: (m.origen as Mensaje["origen"]) ?? null,
    // Lo mandó la persona destacada de la marca (Alexandra / Raquel).
    autorDestacado:
      destacada && m.direccion === "saliente" && String(m.enviado_por ?? "") === destacada.id
        ? destacada.nombre
        : null,
  }));
}

/**
 * Cuántos mensajes sin leer hay, sin traerse la bandeja entera.
 *
 * ============================================================================
 * POR QUÉ ESTO EXISTE Y NO SE SUMA SOBRE `fetchInbox()`
 * ============================================================================
 *
 * Porque el número rojo de la barra lateral se ve en TODAS las pantallas, y
 * hasta ahora la única forma de calcularlo era cargar la bandeja completa:
 * cada hilo con sus marcas y CADA MENSAJE con su texto, sus reacciones y sus
 * archivos. Eso son las dos consultas más caras del CRM —medidas en
 * producción el 8 de octubre de 2026, 1.080 ms y 680 ms de promedio— pagadas
 * por alguien que está mirando el Pipeline.
 *
 * Acá se piden nada más los hilos que TIENEN algo sin leer, y de ellos una
 * sola columna. En una escuela con novecientas conversaciones eso son unas
 * pocas filas de un número, en vez de cuatro mil mensajes con su texto.
 *
 * Se cuenta por PERSONAS, no por mensajes (08/12/2026). Antes dos hilos con
 * cinco mensajes cada uno daban «10»; se pidió que diga «2»: una persona que
 * manda varios mensajes seguidos es una sola persona por atender, y es lo
 * mismo que ya cuenta la pestaña «Pendientes» de la bandeja.
 *
 * `not(... is true)` y no `eq(false)` porque las dos columnas admiten nulo, y
 * un nulo acá quiere decir «no está archivada»: con `eq(false)` los hilos sin
 * la marca puesta quedarían fuera de la cuenta.
 */
export async function contarSinLeer(marca?: ClaveMarca): Promise<SinLeerPorFicha> {
  // Sin marca, la del pedido. crm-peñagroup pasa una puntual para contar la
  // OTRA marca con la sesión que la persona tiene en ella (ver
  // `sinLeerDeLaPersona`).
  const supabase = await getServerClient(marca);
  if (!supabase) return [];

  const pedir = (conSilenciadas: boolean) => {
    let q = supabase
      .from("conversaciones")
      .select("sin_leer, vendedor_id")
      .gt("sin_leer", 0)
      .not("archivada", "is", true);
    // `silenciada` llega con `20261011120000_bandeja_marcas.sql`. Sin esa
    // migración la columna no existe y pedirla devuelve 42703, que se lleva la
    // consulta entera: mejor contar de más que dejar la barra sin número.
    if (conSilenciadas) q = q.not("silenciada", "is", true);
    return q;
  };

  let { data, error } = await pedir(true);
  if (error) ({ data, error } = await pedir(false));

  // Un número que no se pudo calcular es un cero, no una pantalla rota: el
  // globito se apaga y la bandeja sigue mostrando lo suyo al abrirla.
  if (error || !data) return [];

  /*
   * Por ficha y no un total: el número rojo de Sussy cuenta sólo lo del área
   * académica, y el de ventas, lo demás. Ver `@/lib/areas`.
   */
  const porFicha = new Map<number | null, number>();
  for (const c of data as Fila[]) {
    const v = c.vendedor_id == null ? null : Number(c.vendedor_id);
    // Uno por hilo: ya se pidieron sólo los que tienen algo sin leer.
    porFicha.set(v, (porFicha.get(v) ?? 0) + 1);
  }
  return [...porFicha].map(([vendedorId, sinLeer]) => ({ vendedorId, sinLeer }));
}

/**
 * Los mensajes sin leer de una marca, como los vería la persona en su Inbox
 * (18/11/2026, crm-peñagroup).
 *
 * Pedido: que junto a cada logo se vea el número de chats por atender de esa
 * marca, para que las asesoras sepan en el momento dónde les escribieron.
 *
 * Es la misma cuenta que el globito rojo del Inbox —`contarSinLeer` y el área
 * de la persona—, hecha con la sesión que la persona tiene en ESA marca: cada
 * base aplica sus permisos, así que una asesora ve sólo lo suyo y lo sin
 * asignar, y la de «sólo sus envíos», lo de sus envíos.
 *
 * Devuelve `null` si en esa marca no hay sesión (o no se pudo saber): sin
 * sesión no hay número que mostrar, y un cero haría creer que no hay nada.
 */
export async function sinLeerDeLaPersona(marca: ClaveMarca): Promise<number | null> {
  const supabase = await getServerClient(marca);
  if (!supabase) return null;

  const { data: quien } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
  if (!quien?.user) return null;

  const [porFicha, admin, yo, vendedores] = await Promise.all([
    contarSinLeer(marca),
    supabase.rpc("es_admin"),
    supabase.rpc("mi_vendedor_id"),
    // Con `*` por lo mismo que el catálogo: `academico` llega con una migración.
    supabase.from("vendedores").select("*"),
  ]);

  const fichas = ((vendedores.data ?? []) as { id: unknown; academico?: unknown }[]).map((v) => ({
    id: Number(v.id),
    academico: v.academico === true,
  }));
  const miFicha = yo.data == null ? null : Number(yo.data);
  const area = areaDe(admin.data === true, miFicha, fichas);
  return sinLeerDelArea(porFicha, area, fichasAcademicas(fichas));
}
