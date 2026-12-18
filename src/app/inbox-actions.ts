"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { NO_CONTESTA, puedeContestar } from "@/lib/supabase/puedeContestar";
import { personaDestacada } from "@/lib/crm/destacada";
import { revalidatePath } from "next/cache";

import { abrirOportunidad, altaLead } from "@/lib/crm/altaLead";
import { normalizarTexto, type Coincidencia } from "@/lib/duplicados";
import { anotarSeguimientoDeNota } from "@/lib/crm/notaConSeguimiento";
import { bloqueoDelAgente, esNotaQueApagaAlAgente } from "@/lib/agente/bloqueo";
import { getServerClient, getUser } from "@/lib/supabase/server";
import { comoLosLee, contarSinLeer, fetchInbox } from "@/lib/supabase/inbox";
import { MAX_HILOS_POR_PEDIDO } from "@/lib/parcheBandeja";
import { leerContactos, type ContactoCompartido } from "@/lib/whatsapp/contactos";
import type { Conversacion, Mensaje, ResultadoRespuesta } from "@/lib/types";
import type { SinLeerPorFicha } from "@/lib/areas";
import {
  BALDE_WHATSAPP,
  CARPETA_SALIENTE,
  esDocumentoAceptado,
  revisarVideo,
  tiposQueSePueden,
} from "@/lib/whatsapp/adjuntos";
import {
  claseDeAdjunto,
  enviarAdjuntoIg,
  enviarTextoIg,
  hayInstagram,
} from "@/lib/instagram/enviar";
import { cuentaDeLaConversacion } from "@/lib/meta/credenciales";
import {
  enviarAdjuntoMsn,
  enviarTextoMsn,
  hayMessenger,
} from "@/lib/messenger/enviar";
import {
  enviarAudio,
  enviarDocumento,
  enviarImagen,
  enviarVideo,
  enviarReaccion,
  enviarTexto,
  hayWhatsapp,
} from "@/lib/whatsapp/enviar";
import type { ActionResult } from "@/app/actions";

/**
 * La bandeja: responder, asignar y cerrar.
 *
 * El CRM habla con Meta directamente. Hubo un tiempo en que podía salir por
 * Chatwoot, mientras se evaluaba dejarlo de puente; esa rama ya no está, y con
 * ella se fue la única razón por la que responder tenía que preguntarse por
 * dónde mandar el mensaje.
 */

/*
 * El aviso NO manda a volver a entrar en el primer tropiezo.
 *
 * Decía «Sesión no válida. Volvé a iniciar sesión.» y eso era mentira la mayor
 * parte de las veces: lo que pasaba era que la base no contestaba en tres
 * segundos y `getUser()` devolvía `null`. La sesión estaba viva, pero el aviso
 * mandaba a cerrarla y abrirla de nuevo —perdiendo el mensaje a medio escribir—.
 *
 * Ahora `getUser()` reintenta antes de rendirse, así que llegar acá es raro. Y
 * cuando se llega, se dice lo que de verdad se sabe: no se pudo confirmar.
 * Volver a entrar sigue estando como última opción, no como primera.
 */
const SIN_SESION: ActionResult = {
  ok: false,
  error: "No pudimos confirmar tu sesión. Probá de nuevo; si sigue, volvé a iniciar sesión.",
};

/**
 * A quién hay que escribirle en este hilo, y por qué canal.
 *
 * ============================================================================
 * POR QUÉ PIDE LA COLUMNA NUEVA Y SABE VIVIR SIN ELLA
 * ============================================================================
 *
 * `identificador` lo agrega la migración de Instagram: es el teléfono en
 * WhatsApp y el IGSID en Instagram, y es lo único que sirve para los dos.
 *
 * El problema es el orden. El CRM se despliega desde Netlify apenas se sube el
 * código, y el SQL lo corre una persona a mano en Supabase, después. En ese
 * rato la columna no existe todavía, y PostgREST no devuelve un hueco cuando se
 * le pide algo que no tiene: rechaza la consulta ENTERA con un 42703. O sea que
 * pedirla sin más dejaría al equipo sin poder contestar NINGÚN mensaje —ni de
 * Instagram ni de WhatsApp— hasta que alguien se acordara de correr el SQL.
 *
 * Así que se pide, y si la base todavía no la tiene se vuelve a preguntar sin
 * ella. Es lo mismo que ya hace la bandeja para cargar los hilos, y por lo
 * mismo: entre desplegar y correr la migración, el CRM tiene que seguir
 * andando como el día anterior.
 */
async function aQuienLeEscribimos(
  supabase: NonNullable<Awaited<ReturnType<typeof getServerClient>>>,
  conversacionId: number,
): Promise<{
  conv: { canal: string; aQuien: string } | null;
  error: string | null;
}> {
  const leer = async (columnas: string) =>
    supabase.from("conversaciones").select(columnas).eq("id", conversacionId).maybeSingle();

  let { data, error } = await leer("id, canal, telefono, identificador");

  // 42703 / PGRST204: falta `identificador`, o sea que falta la migración.
  if (error && (error.code === "42703" || error.code === "PGRST204")) {
    ({ data, error } = await leer("id, canal, telefono"));
  }

  if (error) return { conv: null, error: error.message };
  if (!data) return { conv: null, error: null };

  const fila = data as unknown as Record<string, unknown>;

  return {
    conv: {
      /*
       * El canal tal cual, no un sí/no de Instagram.
       *
       * Acá había un booleano `esInstagram`, y con dos canales alcanzaba. Con
       * tres deja de alcanzar, y el modo en que falla es el peor posible: un
       * hilo de Messenger daría `false` y el mensaje saldría por WhatsApp, a un
       * número que no existe. Con el canal como texto, lo que no se reconoce cae
       * en WhatsApp sólo si de verdad dice «whatsapp».
       */
      canal: String(fila.canal ?? "whatsapp").toLowerCase(),
      /*
       * El identificador, y el teléfono como respaldo.
       *
       * En WhatsApp los dos dicen lo mismo, así que caer al teléfono no cambia
       * nada. En Instagram no hay teléfono, pero tampoco puede haber un hilo de
       * Instagram sin la migración corrida: la columna es la que los hace
       * posibles.
       */
      aQuien: fila.identificador ? String(fila.identificador) : String(fila.telefono ?? ""),
    },
    error: null,
  };
}

/** Si el servidor puede mandar mensajes hoy, por el canal que sea. */
export const salidaDisponible = async (): Promise<boolean> =>
  hayWhatsapp() || hayInstagram();

/**
 * Qué canales tienen sus credenciales puestas en el servidor.
 *
 * ============================================================================
 * NO ES LO MISMO QUE `canales.ts`, Y CONFUNDIRLOS SE VE FEO
 * ============================================================================
 *
 * `canales.ts` dice si el CRM SABE hablar ese canal: si existen el webhook, el
 * envío y la lectura. Esto dice si además está ENCHUFADO: si el token está
 * puesto en Netlify.
 *
 * Son dos cosas distintas y el día que Instagram pasó a `disponible: true` se
 * volvieron visibles. La pestaña se encendió con el despliegue, pero los tokens
 * los carga una persona después, así que en el medio quedaba encendida y
 * filtrando a una lista vacía sin decir nada. Es exactamente lo que `canales.ts`
 * viene evitando desde que se escribió: «una pestaña que no responde y no dice
 * por qué es peor que no tenerla».
 *
 * Tiene que resolverse en el servidor porque los tokens viven ahí y no pueden
 * llegar al navegador. Lo que cruza es un sí o un no por canal, que no es
 * secreto: la escuela ya sabe qué conectó.
 */
export const canalesListos = async (): Promise<Record<string, boolean>> => ({
  whatsapp: hayWhatsapp(),
  instagram: hayInstagram(),
  messenger: hayMessenger(),
});

/**
 * ¿Le faltan credenciales al canal de este hilo?
 *
 * Devuelve el texto que hay que mostrar, o null si está todo puesto. El texto
 * NOMBRA el canal: decir «WhatsApp no está configurado» en un hilo de Messenger
 * manda a revisar la integración equivocada, que es exactamente lo que le pasó a
 * la escuela con Instagram.
 */
function faltaElCanal(canal: string): string | null {
  if (canal === "instagram") {
    return hayInstagram() ? null : "Instagram no está configurado en el servidor.";
  }
  if (canal === "messenger") {
    return hayMessenger() ? null : "Messenger no está configurado en el servidor.";
  }
  return hayWhatsapp() ? null : "WhatsApp no está configurado en el servidor.";
}

/**
 * Cuándo escribió esta persona por última vez.
 *
 * Lo necesitan Instagram y Messenger para decidir si el mensaje sale como
 * respuesta normal o con la etiqueta que estira la ventana a siete días —la
 * que Meta todavía no le aprobó a la escuela—. El porqué está en
 * `@/lib/meta/ventana`.
 *
 * Devuelve null si no se puede averiguar, y eso NO es un problema: la regla
 * trata «no sé» como ventana abierta, que es lo que falla mejor.
 */
async function ultimoEntranteDe(
  supabase: NonNullable<Awaited<ReturnType<typeof getServerClient>>>,
  conversacionId: number,
): Promise<string | null> {
  const { data } = await supabase
    .from("mensajes")
    .select("creado_en")
    .eq("conversacion_id", conversacionId)
    .eq("direccion", "entrante")
    .order("creado_en", { ascending: false })
    .limit(1)
    .maybeSingle();

  const cuando = (data as { creado_en?: unknown } | null)?.creado_en;
  return cuando ? String(cuando) : null;
}

/** Lo que devuelve cualquiera de los tres envíos, con la misma forma. */
interface Salida {
  ok: boolean;
  waId: string | null;
  error: string | null;
}

/**
 * Manda un texto por donde corresponda.
 *
 * ----------------------------------------------------------------------------
 * POR QUÉ WHATSAPP ES EL ÚLTIMO Y NO EL PRIMERO
 * ----------------------------------------------------------------------------
 *
 * Porque es el que se queda con lo que no se reconoce, y eso tiene que ser una
 * decisión y no un descuido. Todas las conversaciones anteriores a que
 * existieran los otros canales dicen «whatsapp», y las poquísimas que quedaron
 * con el campo vacío también son de WhatsApp: era el único. Mandar por ahí lo
 * desconocido es lo correcto hoy.
 *
 * El día que aparezca un cuarto canal hay que agregarlo ACÁ. Si se olvida, sus
 * mensajes van a salir por WhatsApp a un identificador que no es un teléfono, y
 * Meta los va a rechazar con un error que no dice nada de esto.
 */
async function mandarTextoPor(
  canal: string,
  aQuien: string,
  cuerpo: string,
  /** Sólo lo usan los dos de Meta; WhatsApp resuelve su ventana con plantillas. */
  ultimoEntranteEn: string | null,
  /**
   * Con qué cuenta nuestra se contesta, para los dos canales de Meta.
   *
   * Sale de por dónde entró el hilo. Sin esto, un hilo de una cuenta conectada
   * desde la pantalla se contestaría con el token de la escuela, que no la
   * administra. WhatsApp no lo usa: tiene un número y uno solo.
   */
  cuentaId: string | null,
): Promise<Salida> {
  if (canal === "instagram") {
    const r = await enviarTextoIg(aQuien, cuerpo, ultimoEntranteEn, cuentaId);
    return { ok: r.ok, waId: r.mid, error: r.error };
  }
  if (canal === "messenger") {
    const r = await enviarTextoMsn(aQuien, cuerpo, ultimoEntranteEn, cuentaId);
    return { ok: r.ok, waId: r.mid, error: r.error };
  }
  return enviarTexto(aQuien, cuerpo);
}

/**
 * Responde a un hilo, por el canal que sea.
 *
 * ============================================================================
 * EL CANAL LO DECIDE EL HILO, NO QUIEN ESCRIBE
 * ============================================================================
 *
 * Quien atiende escribe en el mismo cuadro para todos los hilos y no elige por
 * dónde sale: sale por donde llegó. Es lo único que puede ser —a alguien que
 * escribió por Instagram no se le puede contestar por WhatsApp, porque no
 * tenemos su teléfono— y además es lo que hace que la bandeja se sienta una
 * sola bandeja y no dos pegadas.
 *
 * De ahí que acá se lea `canal` e `identificador` en vez del teléfono: el
 * identificador es el teléfono en WhatsApp y el IGSID en Instagram, y cada
 * envío sabe qué hacer con el suyo.
 *
 * ============================================================================
 * PRIMERO SALE, DESPUÉS SE GUARDA
 * ============================================================================
 *
 * Al revés, un fallo de envío dejaría en la bandeja una respuesta que el
 * cliente nunca recibió, y quien atiende creería que ya contestó.
 */
export async function responderConversacion(
  conversacionId: number,
  texto: string,
  privado = false,
): Promise<ResultadoRespuesta> {
  const cuerpo = texto.trim();
  if (!cuerpo) return { ok: true, error: null };

  const supabase = await getServerClient();
  const user = await getUser();
  if (!supabase || !user) return SIN_SESION;

  // Una nota interna no se manda a nadie: es del equipo. Se resuelve antes de
  // buscar la conversación entera porque no necesita el teléfono ni que
  // WhatsApp esté configurado.
  // Chat del agente sin «Necesita atención»: la asesora sólo deja notas, y no
  // puede apagar al agente con una (17/12/2026). Ver `lib/agente/bloqueo`.
  const bloqueo = await bloqueoDelAgente(supabase, conversacionId);
  if (bloqueo && (!privado || esNotaQueApagaAlAgente(cuerpo))) return { ok: false, error: bloqueo };

  if (privado) return await guardarNotaInterna(supabase, conversacionId, cuerpo, user.id);
  if (!(await puedeContestar(supabase))) return { ok: false, error: NO_CONTESTA };

  const { conv, error } = await aQuienLeEscribimos(supabase, conversacionId);

  if (error) return { ok: false, error };
  if (!conv) return { ok: false, error: "No se encontró la conversación." };

  const { canal, aQuien } = conv;
  if (!aQuien) return { ok: false, error: "Este hilo no tiene con quién comunicarse." };

  const falta = faltaElCanal(canal);
  if (falta) return { ok: false, error: falta };

  // Sólo para los de Meta: una consulta más por mensaje no se paga donde no
  // hace falta, y WhatsApp resuelve su ventana con plantillas.
  const esDeMetaEsto = canal === "instagram" || canal === "messenger";
  const ultimoEntranteEn = esDeMetaEsto
    ? await ultimoEntranteDe(supabase, conversacionId)
    : null;
  /*
   * Y por cuál de NUESTRAS cuentas entró este hilo.
   *
   * Lo mismo: sólo para los de Meta, que son los únicos que pueden tener más de
   * una cuenta conectada a la vez —la de la escuela y, mientras dure la
   * revisión, la del revisor de Meta—.
   */
  const cuentaId = esDeMetaEsto ? await cuentaDeLaConversacion(conversacionId) : null;

  const envio = await mandarTextoPor(canal, aQuien, cuerpo, ultimoEntranteEn, cuentaId);

  if (!envio.ok) return { ok: false, error: envio.error };

  /*
   * Guardar el mensaje y actualizar el hilo, LOS DOS A LA VEZ.
   *
   * Eran uno detrás del otro, y no dependen entre sí: el hilo muestra cuál fue
   * el último texto sin importar con qué fila se guardó. Con la base cargada
   * cada ida y vuelta son segundos —se midieron 1,1 s de promedio y 4,4 de p95
   * el 8 de octubre de 2026—, y esto era uno entero de más mientras el cliente
   * ya tenía el mensaje.
   */
  const [guardado] = await Promise.all([
    guardarSaliente(supabase, {
      conversacion_id: conversacionId,
      wa_id: envio.waId,
      direccion: "saliente",
      tipo: "text",
      texto: cuerpo,
      estado: "enviado",
      enviado_por: user.id,
    }),
    supabase
      .from("conversaciones")
      .update({
        ultimo_texto: cuerpo.slice(0, 200),
        ultimo_mensaje_en: new Date().toISOString(),
        sin_leer: 0,
        // Contestar es atenderlo: se apaga también la marca «pendiente».
        no_leida: false,
      })
      .eq("id", conversacionId),
  ]);

  // Si llega acá el mensaje ya salió. Que falle el registro es molesto, pero
  // decir «no se envió» sería mentir y llevaría a mandarlo dos veces.
  if (guardado.error) {
    return {
      ok: false,
      error: `Se envió, pero no se pudo guardar en la ficha: ${guardado.error}`,
      yaSalio: true,
    };
  }

  /*
   * ==========================================================================
   * POR QUÉ ESTO TARDABA, Y POR QUÉ NO ES `revalidatePath`
   * ==========================================================================
   *
   * Lo que se midió, y lo que NO se pudo demostrar:
   *
   * LO QUE SÍ. Contestar le pedía a la base TRES cosas una detrás de otra —buscar
   * el hilo, guardar el mensaje, actualizar el hilo— y la pantalla recién
   * dibujaba la burbuja cuando volvía eso Y el refresco completo que
   * `enviar` pedía a continuación. Con la base como la dejó la tarde del 8 de
   * octubre de 2026 —1,1 s de promedio por consulta y 4,4 de p95— son entre
   * cinco y ocho segundos en los que NO CAMBIA NADA en pantalla: el texto sigue
   * en el recuadro y no hay burbuja. Parece que no salió, y el cliente ya lo
   * tiene.
   *
   * Y quien atiende aprieta Enter otra vez. Pasó desde el 11 de septiembre con
   * Gerencia, Jefatura y Ventas por igual, y la huella es inconfundible: el 3
   * de octubre, el mismo texto tres veces con 5,3 y 5,7 segundos de por medio.
   *
   * LO QUE NO. Se sospechó de `revalidatePath("/")`, que en Next puede obligar a
   * armar la pantalla antes de contestar. Medido en el banco con la base lenta,
   * la respuesta de esta acción llega sin la portada armada tanto con esa línea
   * como sin ella, así que no se puede decir que fuera lo caro.
   *
   * Se quitó igual, y por otra razón: sobra. `enviar` pide su propio refresco
   * apenas vuelve esto, y la portada es dinámica —no hay nada guardado que
   * invalidar—. Una llamada que no aporta, en el camino de lo más usado del CRM,
   * es una que algún día cuesta.
   *
   * Lo que arregla el problema NO está acá sino en la pantalla: la burbuja sale
   * al apretar Enter, sin esperar a nada. Lo de acá achica la espera real —dos
   * consultas a la vez en vez de una detrás de otra— y devuelve el mensaje con
   * su `id`, para que la pantalla cambie la burbuja provisoria por la verdadera.
   */
  return { ok: true, error: null, mensaje: guardado.mensaje ?? undefined };
}

/**
 * Las columnas que hacen falta para dibujar la burbuja que se acaba de guardar.
 *
 * Son las mismas que lee `comoLosLee`, menos las de archivos y reacciones: un
 * texto recién mandado no tiene ni una cosa ni la otra.
 */
const COLUMNAS_DE_LA_BURBUJA =
  "id, conversacion_id, direccion, tipo, texto, estado, error, creado_en, privado, wa_id, enviado_por";

/**
 * Guarda un mensaje saliente y devuelve cómo quedó, o nada si no se pudo leer.
 *
 * ============================================================================
 * POR QUÉ PUEDE DEVOLVER «SIN MENSAJE» Y AUN ASÍ ESTAR BIEN
 * ============================================================================
 *
 * Devolver la fila obliga a la base a comprobar que quien la insertó también
 * puede LEERLA, y las dos políticas no son la misma: insertar sólo pide que el
 * mensaje sea saliente y de quien escribe; leer, que el hilo sea suyo o de
 * nadie. Si el hilo se reasigna a otra persona justo entre que se mira y se
 * guarda, el insert es válido y devolver la fila no.
 *
 * Y la consecuencia sería la peor: el mensaje YA salió a WhatsApp, y la base
 * contesta «viola la seguridad de la fila» como si el envío hubiera fallado. La
 * persona lo manda de nuevo.
 *
 * Por eso, si el error es de ese tipo (42501), se reintenta SIN pedir la fila.
 * Es seguro: una sentencia que falla se deshace entera, así que no puede haber
 * quedado nada guardado, y si el rechazo fuera por la regla de insertar el
 * segundo intento falla igual y devuelve el mismo error de siempre.
 */
async function guardarSaliente(
  supabase: NonNullable<Awaited<ReturnType<typeof getServerClient>>>,
  fila: Record<string, unknown>,
): Promise<{ mensaje: Mensaje | null; error: string | null }> {
  const r = await supabase
    .from("mensajes")
    .insert(fila)
    .select(COLUMNAS_DE_LA_BURBUJA)
    .single();

  if (!r.error) return { mensaje: comoLosLee([r.data], await personaDestacada())[0] ?? null, error: null };

  if (r.error.code === "42501") {
    const plano = await supabase.from("mensajes").insert(fila);
    return { mensaje: null, error: plano.error?.message ?? null };
  }

  return { mensaje: null, error: r.error.message };
}

/**
 * Reacciona a un mensaje del hilo, o le saca la reacción.
 *
 * ============================================================================
 * PRIMERO META, DESPUÉS LA BASE
 * ============================================================================
 *
 * Igual que responder, y por lo mismo: si se guardara primero, un envío
 * fallido dejaría en pantalla un corazón que el cliente nunca vio. Acá importa
 * más de lo que parece, porque una reacción no se relee: la asesora la pone,
 * ve que quedó puesta, y da por hecho que del otro lado se enteró.
 *
 * ============================================================================
 * LO QUE NO SE PUEDE REACCIONAR, Y POR QUÉ
 * ============================================================================
 *
 *   UNA NOTA INTERNA      no existe en WhatsApp. No tiene a quién mandarle la
 *                         reacción y el cliente no la vio nunca.
 *
 *   UN MENSAJE SIN wa_id  un envío que falló, o algo guardado antes de que
 *                         hubiera integración. Meta identifica el mensaje por
 *                         ese id: sin él no hay a qué reaccionar.
 *
 * Y la ventana de 24 horas vale igual que para un mensaje: un 👍 sobre algo de
 * hace tres días lo rechaza Meta. Eso lo contesta el propio envío, con el
 * mismo texto que ya explica la ventana en el resto de la bandeja.
 */
export async function reaccionar(
  mensajeId: number,
  /** Null saca la que haya puesta. */
  emoji: string | null,
): Promise<ActionResult> {
  const supabase = await getServerClient();
  const user = await getUser();
  if (!supabase || !user) return SIN_SESION;
  if (!(await puedeContestar(supabase))) return { ok: false, error: NO_CONTESTA };

  if (!hayWhatsapp()) {
    return { ok: false, error: "WhatsApp no está configurado en el servidor." };
  }

  const { data: mensaje, error } = await supabase
    .from("mensajes")
    .select("id, wa_id, privado, conversacion_id, conversaciones(telefono, canal)")
    .eq("id", mensajeId)
    .maybeSingle();

  if (error) return { ok: false, error: error.message };
  if (!mensaje) return { ok: false, error: "No se encontró el mensaje." };

  if (mensaje.privado) {
    return {
      ok: false,
      error: "Una nota interna no existe en WhatsApp, así que no se le puede reaccionar.",
    };
  }

  // Reaccionar también le llega al cliente: en un chat del agente, no.
  const bloqueoReaccion = await bloqueoDelAgente(supabase, Number(mensaje.conversacion_id));
  if (bloqueoReaccion) return { ok: false, error: bloqueoReaccion };

  const waId = mensaje.wa_id ? String(mensaje.wa_id) : null;
  if (!waId) {
    return {
      ok: false,
      error: "Ese mensaje no llegó a salir por WhatsApp, así que no hay a qué reaccionar.",
    };
  }

  // El teléfono viene anidado; PostgREST lo devuelve como objeto o como
  // arreglo de uno según la relación, así que se aceptan las dos formas.
  const anidado = (mensaje as { conversaciones?: unknown }).conversaciones;
  const conv = (Array.isArray(anidado) ? anidado[0] : anidado) as
    | { telefono?: string | number; canal?: string }
    | null
    | undefined;
  const telefono = conv?.telefono == null ? null : String(conv.telefono);

  /*
   * En Instagram esto no existe.
   *
   * La API de Instagram AVISA de las reacciones que pone la persona —por eso el
   * webhook las guarda y se ven en el hilo— pero no deja poner una desde acá.
   * Es una limitación de Meta, no algo que falte programar: por eso `canales.ts`
   * marca `reaccionar: "confirmar"` para Instagram y la bandeja esconde el
   * botón. Este mensaje es la última red, para el caso de que igual se llame.
   */
  if (String(conv?.canal ?? "whatsapp").toLowerCase() === "instagram") {
    return {
      ok: false,
      error:
        "Instagram no deja reaccionar a un mensaje desde fuera de la aplicación. " +
        "Las reacciones que pone el cliente sí se ven acá.",
    };
  }

  if (!telefono) return { ok: false, error: "No se encontró la conversación del mensaje." };

  const envio = await enviarReaccion(telefono, waId, emoji);
  if (!envio.ok) return { ok: false, error: envio.error };

  /*
   * Borrar y volver a poner, no actualizar.
   *
   * WhatsApp admite una sola reacción por lado y por mensaje: cambiar un ❤️
   * por un 👍 no son dos reacciones sino una que cambió. Hacerlo en dos pasos
   * deja el índice único como única regla y no necesita una política de
   * update, que sería una puerta más sobre una tabla que no la precisa.
   */
  const { error: errBorrado } = await supabase
    .from("reacciones")
    .delete()
    .eq("mensaje_id", mensajeId)
    .eq("direccion", "saliente");

  if (errBorrado) return { ok: false, error: porQueNoSeGuardo(errBorrado) };

  if (emoji) {
    const { error: errAlta } = await supabase.from("reacciones").insert({
      mensaje_id: mensajeId,
      direccion: "saliente",
      emoji,
      puesta_por: user.id,
    });

    if (errAlta) return { ok: false, error: porQueNoSeGuardo(errAlta) };
  }

  // Sin `revalidatePath("/")` (27/10/2026): devolvía la pantalla entera con la
  // respuesta, y la bandeja igual pide después sólo este hilo.
  return { ok: true, error: null };
}

/**
 * Por qué no se pudo guardar la reacción.
 *
 * La reacción ya salió a WhatsApp cuando esto se llama, así que el texto tiene
 * que decir las dos cosas: que del otro lado sí se vio, y qué falta acá. Sin
 * eso, quien lo lea va a volver a apretar creyendo que no pasó nada.
 */
function porQueNoSeGuardo(e: { code?: string; message?: string }): string {
  if (
    e.code === "PGRST205" ||
    e.code === "42P01" ||
    /Could not find the table|does not exist/i.test(e.message ?? "")
  ) {
    return (
      "La reacción le llegó al cliente, pero no se puede guardar en el CRM: falta " +
      "correr supabase/migrations/20261012120000_reacciones.sql en Supabase → SQL Editor."
    );
  }
  return `La reacción se envió, pero no se pudo guardar: ${e.message ?? "error desconocido"}`;
}

/**
 * Nota que sólo ve el equipo. No sale a WhatsApp.
 *
 * ------------------------------------------------------------------------
 * ADEMÁS QUEDA EN LA FICHA
 * ------------------------------------------------------------------------
 *
 * Antes vivía sólo en el hilo de la bandeja. El problema es que el seguimiento
 * de un cliente se lee en su ficha, no en su chat: quien abría la ficha para
 * ver qué se había hablado no encontraba nada, y lo anotado en la bandeja se
 * perdía para todos los que no estuvieran mirando ese hilo.
 *
 * Así que la misma nota se escribe también en la bitácora del lead. Queda en
 * los dos lados a propósito: en el chat para no perder el contexto de la
 * conversación, y en la ficha porque es ahí donde se arma la historia.
 *
 * Y como pasa por la bitácora, hereda lo que ya sabe hacer: una nota interna
 * que diga «recuperación» o «seguimiento de pago» deja su recordatorio igual
 * que si se hubiera escrito desde la ficha. Antes eso no pasaba, y el asesor
 * que lo escribía en la bandeja se quedaba sin el aviso.
 */
async function guardarNotaInterna(
  supabase: NonNullable<Awaited<ReturnType<typeof getServerClient>>>,
  conversacionId: number,
  texto: string,
  autorId: string,
): Promise<ResultadoRespuesta> {
  const guardada = await guardarSaliente(supabase, {
    conversacion_id: conversacionId,
    direccion: "saliente",
    tipo: "text",
    texto,
    privado: true,
    enviado_por: autorId,
  });

  if (guardada.error) return { ok: false, error: guardada.error };

  await copiarNotaALaFicha(supabase, conversacionId, texto, autorId);

  // Sin `revalidatePath("/")`, por lo mismo que `responderConversacion`: la
  // pantalla dibuja la nota con lo que devuelve esto y refresca aparte, en
  // segundo plano, para que la ficha se entere.
  return { ok: true, error: null, mensaje: guardada.mensaje ?? undefined };
}

/**
 * Copia la nota interna a la bitácora del lead de esa conversación.
 *
 * No lanza y no devuelve error. La nota ya está guardada en el hilo, que es lo
 * que la persona vino a hacer; que además no haya llegado a la ficha es un
 * problema menor y decirle «no se guardó» la llevaría a escribirla dos veces.
 *
 * Si la conversación todavía no tiene lead —un número desconocido que nadie
 * convirtió— no hay ficha donde ponerla, y no pasa nada: la nota queda en el
 * hilo hasta que alguien lo convierta.
 */
async function copiarNotaALaFicha(
  supabase: NonNullable<Awaited<ReturnType<typeof getServerClient>>>,
  conversacionId: number,
  texto: string,
  autorId: string,
): Promise<void> {
  try {
    const { data: conv } = await supabase
      .from("conversaciones")
      .select("cliente_id")
      .eq("id", conversacionId)
      .maybeSingle();

    const clienteId = conv?.cliente_id == null ? null : Number(conv.cliente_id);
    if (clienteId == null) return;

    /*
     * El lead más reciente de esa persona.
     *
     * Si tiene varios, la nota va al que se está trabajando ahora, que es el
     * último. Ponerla en todos llenaría de ruido las fichas viejas, y ponerla
     * en el más antiguo la escondería justo donde nadie mira.
     */
    const { data: op } = await supabase
      .from("oportunidades")
      .select("id")
      .eq("cliente_id", clienteId)
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!op) return;

    const { data: guardada } = await supabase
      .from("oportunidad_notas")
      .insert({
        oportunidad_id: Number(op.id),
        nota: texto,
        // Se marca de dónde vino para poder distinguirla en la bitácora: una
        // nota escrita en el chat y una escrita en la ficha se leen igual, y
        // saber cuál es cuál ayuda a reconstruir qué pasó.
        origen: "inbox",
        autor_id: autorId,
      })
      .select("id")
      .maybeSingle();

    await anotarSeguimientoDeNota(
      supabase,
      Number(op.id),
      texto,
      guardada?.id == null ? null : Number(guardada.id),
      autorId,
    );
  } catch {
    // Ver arriba: la nota del hilo vale más que su copia.
  }
}

/** Una conversación contestada un día, por una persona. */
export interface ContestadaDelDia {
  conversacionId: number;
  /** La ficha de vendedor de quien contestó; null si no tiene o fue automático. */
  vendedorId: number | null;
  quien: string;
  mensajes: number;
}

/**
 * Qué conversaciones se contestaron un día, y quién.
 *
 * Lo pidió la escuela el 14 de octubre de 2026: «el filtro de días para que
 * los de ventas vean qué mensajes contestaron determinado día». Cuenta los
 * mensajes salientes de ese día en hora de El Salvador, sin las notas
 * internas. Corre con la sesión de quien pregunta: cada asesora ve las
 * conversaciones que ya ve en la bandeja.
 */
export async function contestadasDelDia(
  dia: string,
): Promise<{ ok: boolean; error: string | null; filas: ContestadaDelDia[] }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return { ok: false, error: "Fecha inválida.", filas: [] };
  const supabase = await getServerClient();
  if (!supabase) return { ...SIN_SESION, filas: [] };

  const { data, error } = await supabase.rpc("contestadas_del_dia", { p_dia: dia });
  if (error) {
    return {
      ok: false,
      error:
        error.code === "PGRST202"
          ? "El filtro por día todavía no está habilitado en la base."
          : error.message,
      filas: [],
    };
  }
  const filas = ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    conversacionId: Number(r.conversacion_id),
    vendedorId: r.vendedor_id == null ? null : Number(r.vendedor_id),
    quien: String(r.quien ?? ""),
    mensajes: Number(r.mensajes ?? 0),
  }));
  return { ok: true, error: null, filas };
}

/**
 * Asigna la conversación a un vendedor.
 *
 * Es la única acción manual que le queda al asesor: los datos del cliente ya
 * entraron solos. Si la conversación tiene un cliente vinculado, la asignación
 * también se aplica a sus oportunidades abiertas, para que el pipeline y la
 * bandeja no digan cosas distintas sobre quién lleva a esa persona.
 */
export async function asignar(
  conversacionId: number,
  vendedorId: number | null,
): Promise<ActionResult> {
  const supabase = await getServerClient();
  if (!supabase) return SIN_SESION;

  const { data: conv, error: errConv } = await supabase
    .from("conversaciones")
    .select("id, cliente_id")
    .eq("id", conversacionId)
    .maybeSingle();

  if (errConv) return { ok: false, error: errConv.message };

  const { error } = await supabase
    .from("conversaciones")
    .update({ vendedor_id: vendedorId })
    .eq("id", conversacionId);

  if (error) return { ok: false, error: error.message };

  if (conv?.cliente_id != null && vendedorId != null) {
    const { error: errOps } = await supabase
      .from("oportunidades")
      .update({ vendedor_id: vendedorId })
      .eq("cliente_id", conv.cliente_id)
      .is("fecha_cierre", null);

    // Que falle esto no invalida la asignación de la conversación, que es lo
    // que el asesor pidió; se avisa sin deshacer.
    if (errOps) {
      return {
        ok: false,
        error: `Se asignó la conversación, pero no sus oportunidades: ${errOps.message}`,
      };
    }
  }

  revalidatePath("/");
  return { ok: true, error: null };
}

/**
 * Abrir, poner en pendiente o resolver.
 *
 * Los tres nombres vienen de cuando la bandeja se reflejaba en Chatwoot. Se
 * quedan porque describen bien el trabajo —hay hilos abiertos, hilos esperando
 * algo y hilos terminados— y renombrarlos obligaría a migrar las filas que ya
 * están guardadas con esos valores.
 */
export async function resolver(
  conversacionId: number,
  estado: "open" | "pending" | "resolved",
): Promise<ActionResult> {
  const supabase = await getServerClient();
  if (!supabase) return SIN_SESION;

  const { error } = await supabase
    .from("conversaciones")
    .update({ estado })
    .eq("id", conversacionId);

  if (error) return { ok: false, error: error.message };

  revalidatePath("/");
  return { ok: true, error: null };
}

/**
 * Marca que el contacto no era un lead.
 *
 * Con el alta automática van a entrar números equivocados y proveedores. Para
 * dirección, borra el cliente creado —sólo si no tiene oportunidades, para no
 * llevarse por delante trabajo real— y archiva la conversación.
 *
 * ------------------------------------------------------------------------
 * PARA QUIEN NO ES DIRECCIÓN, ARCHIVA Y LO DICE
 * ------------------------------------------------------------------------
 *
 * Borrar es de dirección, y la base lo hace cumplir. El problema era cómo se
 * veía desde acá: el borrado no falla, simplemente no toca ninguna fila, así
 * que sin esta comprobación la asesora apretaba el botón, recibía un «listo» y
 * el lead seguía en Prospectos. Un permiso que se niega en silencio se lee
 * como un error del sistema, y lo que hace la gente es apretar otra vez.
 *
 * Lo útil se hace igual: la conversación se archiva, que es lo que saca el
 * ruido de la bandeja. Lo que queda pendiente se nombra.
 */
export async function noEraLead(conversacionId: number): Promise<ActionResult> {
  const supabase = await getServerClient();
  if (!supabase) return SIN_SESION;

  const { data: conv, error } = await supabase
    .from("conversaciones")
    .select("id, cliente_id")
    .eq("id", conversacionId)
    .maybeSingle();

  if (error) return { ok: false, error: error.message };

  const { data: esAdmin } = await supabase.rpc("es_admin");
  const puedeBorrar = esAdmin === true;

  if (puedeBorrar && conv?.cliente_id != null) {
    await borrarLeadIntacto(supabase, Number(conv.cliente_id));

    const { count } = await supabase
      .from("oportunidades")
      .select("id", { count: "exact", head: true })
      .eq("cliente_id", conv.cliente_id);

    if (!count) {
      await supabase.from("conversaciones").update({ cliente_id: null }).eq("id", conversacionId);
      await supabase.from("clientes").delete().eq("id", conv.cliente_id);
    }
  }

  const { error: errArch } = await supabase
    .from("conversaciones")
    .update({ archivada: true })
    .eq("id", conversacionId);

  if (errArch) return { ok: false, error: errArch.message };

  revalidatePath("/");

  if (!puedeBorrar && conv?.cliente_id != null) {
    // `ok` en falso porque hay algo que la persona quería y no pasó. El texto
    // dice qué sí se hizo, para que no vuelva a intentarlo creyendo que falló
    // todo.
    return {
      ok: false,
      error:
        "La conversación quedó archivada, pero el lead sigue en el tablero: " +
        "borrarlo es de dirección. Pedile a dirección que lo elimine.",
    };
  }

  return { ok: true, error: null };
}

/**
 * Borra el lead que abrió el robot, si nadie lo tocó todavía.
 *
 * Hace falta desde que los leads de WhatsApp se crean solos: sin esto, cada
 * proveedor y cada número equivocado dejaría un lead en Prospectos para
 * siempre, y «No era lead» limpiaría la mitad del desorden que vino a limpiar.
 *
 * «Intacto» es la parte importante, y por eso son cinco condiciones y no una.
 * Si alguien ya lo movió de etapa, le anotó algo, le puso monto o cobró una
 * reserva, entonces no es un número equivocado: es trabajo de una persona, y
 * este botón no puede borrarlo. En la duda no se borra nada y queda el lead,
 * que se arregla mirando; lo contrario se arregla llamando a alguien para
 * preguntarle qué había escrito.
 */
async function borrarLeadIntacto(
  supabase: SupabaseClient,
  clienteId: number,
): Promise<void> {
  const { data: ops } = await supabase
    .from("oportunidades")
    .select("id, etapa_id, valor_oportunidad, venta_cerrada, reserva, estado_id")
    .eq("cliente_id", clienteId);

  if (!ops || ops.length !== 1) return;
  const o = ops[0] as Record<string, unknown>;

  const { data: prospectos } = await supabase
    .from("etapas")
    .select("id")
    .ilike("nombre", "prospectos")
    .limit(1)
    .maybeSingle();

  const enProspectos =
    prospectos != null && Number(o.etapa_id) === Number((prospectos as { id: number }).id);
  const sinPlata =
    !Number(o.valor_oportunidad) && !Number(o.venta_cerrada) && !Number(o.reserva);
  const sinEstado = o.estado_id == null;

  const { count: notas } = await supabase
    .from("oportunidad_notas")
    .select("id", { count: "exact", head: true })
    .eq("oportunidad_id", o.id);

  if (enProspectos && sinPlata && sinEstado && !notas) {
    await supabase.from("oportunidades").delete().eq("id", o.id);
  }
}

/**
 * Los enlaces para ver las fotos y documentos de un hilo.
 *
 * El bucket es privado, así que cada archivo se sirve con una dirección
 * firmada que caduca. Se piden todas juntas al abrir la conversación: firmar
 * de a una sería un viaje por cada foto, y un hilo con diez comprobantes
 * tardaría en abrirse.
 *
 * No se firman al cargar la bandeja entera porque serían cientos de firmas
 * para archivos que nadie va a mirar, y caducarían antes de que alguien
 * llegue a ese hilo.
 */
export async function urlsDeMedia(rutas: string[]): Promise<Record<string, string>> {
  if (rutas.length === 0) return {};

  const supabase = await getServerClient();
  if (!supabase) return {};

  const { data } = await supabase.storage
    .from("whatsapp")
    .createSignedUrls(rutas, VIGENCIA_MEDIA_S);

  const porRuta: Record<string, string> = {};
  for (const f of data ?? []) {
    if (f.path && f.signedUrl) porRuta[f.path] = f.signedUrl;
  }
  return porRuta;
}

/**
 * Una hora. Alcanza de sobra para mirar un hilo y no deja una dirección viva
 * dando vueltas si alguien la copia de la barra del navegador.
 */
const VIGENCIA_MEDIA_S = 60 * 60;

/**
 * Los contactos que alguien compartió, sacados del cuerpo que mandó Meta.
 *
 * ============================================================================
 * POR QUÉ SE PIDEN APARTE Y NO VIENEN CON EL HILO
 * ============================================================================
 *
 * Porque `payload` es el cuerpo ENTERO del webhook y la consulta de la bandeja
 * trae hasta cuatro mil mensajes. Sumarlo a esa consulta multiplicaría por
 * mucho lo que viaja en cada refresco para un dato que aparece en uno de cada
 * mil mensajes.
 *
 * Así que se pide sólo para los mensajes de tipo `contacts` del hilo abierto,
 * que son un puñado. Es el mismo criterio que `urlsDeMedia`: lo caro se pide
 * cuando alguien de verdad lo va a mirar.
 *
 * Y como el dato ya estaba guardado, esto vale para los contactos que llegaron
 * ANTES de que existiera esta pantalla: no hay que esperar a que manden otro.
 */
export async function contactosDeMensajes(
  ids: number[],
): Promise<Record<number, ContactoCompartido[]>> {
  if (ids.length === 0) return {};

  const supabase = await getServerClient();
  if (!supabase) return {};

  const { data } = await supabase
    .from("mensajes")
    .select("id, payload")
    // Un tope por si un hilo trajera muchos: más que esto no se lee de una
    // sentada, y la lista de ids viaja en la dirección.
    .in("id", ids.slice(0, 200));

  const porMensaje: Record<number, ContactoCompartido[]> = {};
  for (const fila of (data ?? []) as unknown as Record<string, unknown>[]) {
    const leidos = leerContactos(fila.payload);
    if (leidos.length > 0) porMensaje[Number(fila.id)] = leidos;
  }
  return porMensaje;
}

/**
 * Guarda en la ficha del cliente de este chat un número que escribió en un
 * mensaje (ver `@/lib/telefonosEnTexto`).
 *
 * Va al teléfono principal si está vacío —el caso de quien escribió por
 * Instagram o Messenger y da su número—; si no, al secundario. No pisa nada: si
 * los dos están ocupados con otros números, lo dice y no cambia la ficha. Si el
 * número ya es de OTRA persona en la base tampoco lo guarda, por lo mismo que
 * el alta revisa duplicados: dos fichas con el mismo teléfono parten el
 * historial de un cliente en dos.
 */
export async function guardarTelefonoEnFicha(
  conversacionId: number,
  telefono: string,
): Promise<{ ok: boolean; error: string | null; dicho?: string }> {
  const supabase = await getServerClient();
  if (!supabase) return { ok: false, error: SIN_SESION.error };
  if (!(await puedeContestar(supabase))) return { ok: false, error: NO_CONTESTA };

  const numero = telefono.replace(/\D/g, "");
  if (numero.length < 10 || numero.length > 15) {
    return { ok: false, error: "El número tiene que tener código de país y entre 10 y 15 dígitos." };
  }

  const { data: conv } = await supabase
    .from("conversaciones")
    .select("cliente_id")
    .eq("id", conversacionId)
    .maybeSingle();
  const clienteId = (conv as { cliente_id: number | null } | null)?.cliente_id ?? null;
  if (!clienteId) {
    return { ok: false, error: "Este chat todavía no tiene ficha. Usá «Abrir lead» arriba y después guardá el número." };
  }

  const { data: ficha, error: e1 } = await supabase
    .from("clientes")
    .select("telefono, telefono_secundario")
    .eq("id", clienteId)
    .maybeSingle();
  if (e1 || !ficha) return { ok: false, error: e1?.message ?? "No se encontró la ficha." };
  const { telefono: principal, telefono_secundario: secundario } = ficha as {
    telefono: string | null;
    telefono_secundario: string | null;
  };
  const igual = (x: string | null) => (x ?? "").replace(/\D/g, "") === numero;
  if (igual(principal) || igual(secundario)) return { ok: true, error: null, dicho: "Ese número ya está en la ficha." };

  const { data: otros } = await supabase
    .from("clientes")
    .select("id, nombre")
    .or(`telefono.eq.${numero},telefono_secundario.eq.${numero}`)
    .neq("id", clienteId)
    .limit(1);
  const otro = (otros ?? [])[0] as { nombre: string | null } | undefined;
  if (otro) return { ok: false, error: `Ese número ya es de ${otro.nombre ?? "otra ficha"}. No se guardó para no duplicar.` };

  const campo = !principal ? "telefono" : !secundario ? "telefono_secundario" : null;
  if (!campo) {
    return { ok: false, error: "La ficha ya tiene teléfono principal y secundario. Cambialo a mano desde «Ver ficha» si corresponde." };
  }

  const { error: e2 } = await supabase.from("clientes").update({ [campo]: numero }).eq("id", clienteId);
  if (e2) return { ok: false, error: e2.message };
  revalidatePath("/");
  return {
    ok: true,
    error: null,
    dicho: campo === "telefono" ? "Guardado como teléfono de la ficha." : "Guardado como teléfono secundario de la ficha.",
  };
}

/**
 * Abre un chat con alguien que ya está en la base.
 *
 * Es «buscar o crear»: si ese número ya tiene conversación se devuelve la que
 * hay, y si no se abre una. Nunca dos para la misma persona —eso partiría su
 * historia en dos hilos y el asesor leería la mitad.
 *
 * NO manda ningún mensaje. Sólo deja el hilo abierto y listo. Lo que se pueda
 * escribir ahí lo decide WhatsApp: si esa persona nunca escribió, la única
 * salida es una plantilla aprobada, y la bandeja lo dice.
 *
 * El número llega ya armado desde la pantalla, no se saca acá del cliente: la
 * conversión de «7100-2233» a internacional es una suposición, y quien abre el
 * chat tiene que haberla visto antes de que se escriba a nadie.
 */
export async function abrirChat(
  clienteId: number,
  telefono: string,
): Promise<ResultadoChat> {
  const supabase = await getServerClient();
  if (!supabase) return SIN_SESION;
  if (!(await puedeContestar(supabase))) return { ok: false, error: NO_CONTESTA };

  const r = await hiloPara(supabase, clienteId, telefono);
  if (r.ok) revalidatePath("/");
  return r;
}

export interface ResultadoChat {
  ok: boolean;
  error: string | null;
  conversacionId?: number;
  yaExistia?: boolean;
  /** Contactos que ya tienen ese número o ese nombre, cuando frenan el alta. */
  coincidencias?: Coincidencia[];
}

/**
 * Busca el hilo de ese número o lo abre.
 *
 * Está aparte porque lo usan las dos puertas: abrirle el chat a alguien que ya
 * está en la base, y darlo de alta y abrírselo de una. Si cada una lo hiciera
 * por su cuenta, una de las dos terminaría creando el segundo hilo de una
 * persona el día que alguien tocara sólo una.
 */
async function hiloPara(
  supabase: NonNullable<Awaited<ReturnType<typeof getServerClient>>>,
  clienteId: number,
  telefono: string,
): Promise<ResultadoChat> {
  const numero = telefono.replace(/\D/g, "");
  if (numero.length < 8 || numero.length > 15) {
    return { ok: false, error: "El número tiene que tener entre 8 y 15 dígitos, con código de país." };
  }

  /*
   * El hilo se busca por canal.
   *
   * Desde `20261024120000_instagram.sql` la identidad de una conversación es
   * `(canal, identificador)`: la misma persona puede tener su hilo de WhatsApp
   * y el de Instagram, y abrirle el chat desde la ficha significa el de
   * WhatsApp, que es el único al que se puede escribir primero.
   */
  const { data: existente, error: errBuscar } = await supabase
    .from("conversaciones")
    .select("id")
    .eq("canal", "whatsapp")
    .eq("telefono", numero)
    .maybeSingle();

  if (errBuscar) return { ok: false, error: errBuscar.message };

  if (existente) {
    // Si la conversación estaba archivada o suelta, se la trae de vuelta y se
    // la vincula: abrir un chat con alguien es querer atenderlo ahora.
    await supabase
      .from("conversaciones")
      .update({ archivada: false, cliente_id: clienteId })
      .eq("id", Number(existente.id));

    return { ok: true, error: null, conversacionId: Number(existente.id), yaExistia: true };
  }

  const { data: cliente } = await supabase
    .from("clientes")
    .select("nombre")
    .eq("id", clienteId)
    .maybeSingle();

  const { data: creada, error } = await supabase
    .from("conversaciones")
    .insert({
      canal: "whatsapp",
      // En WhatsApp la identidad ES el teléfono. La columna es obligatoria
      // desde la migración de Instagram, así que va escrita y no por defecto.
      identificador: numero,
      telefono: numero,
      // El nombre del CRM, no el del perfil de WhatsApp: todavía no lo sabemos
      // porque esa persona nunca escribió. Cuando escriba, el webhook lo pisa.
      nombre_perfil: cliente?.nombre ? String(cliente.nombre) : null,
      cliente_id: clienteId,
      ultimo_mensaje_en: new Date().toISOString(),
      sin_leer: 0,
    })
    .select("id")
    .single();

  if (error) {
    // 23505: alguien lo abrió al mismo tiempo desde otra sesión.
    if (error.code === "23505") {
      const { data: ya } = await supabase
        .from("conversaciones")
        .select("id")
        .eq("telefono", numero)
        .maybeSingle();
      if (ya) return { ok: true, error: null, conversacionId: Number(ya.id), yaExistia: true };
    }
    // 42501: falta la política que deja abrir chats desde el CRM. Sin esto el
    // asesor leería el error crudo de Postgres, que no dice qué hacer.
    if (error.code === "42501") {
      return {
        ok: false,
        error: "Falta correr la migración 20260901120000_abrir_chat.sql en Supabase.",
      };
    }
    /*
     * Sin la migración de Instagram corrida, `identificador` no existe todavía.
     *
     * Se reintenta sin esa columna en vez de dejar al asesor sin poder abrir un
     * chat: el CRM se despliega antes de que la escuela corra el SQL, y en ese
     * rato abrir conversaciones tiene que seguir funcionando como siempre.
     */
    if (error.code === "PGRST204" || error.code === "42703") {
      const { data: vieja, error: errViejo } = await supabase
        .from("conversaciones")
        .insert({
          telefono: numero,
          nombre_perfil: cliente?.nombre ? String(cliente.nombre) : null,
          cliente_id: clienteId,
          ultimo_mensaje_en: new Date().toISOString(),
          sin_leer: 0,
        })
        .select("id")
        .single();

      if (!errViejo && vieja) {
        return { ok: true, error: null, conversacionId: Number(vieja.id), yaExistia: false };
      }
      return { ok: false, error: errViejo?.message ?? error.message };
    }
    return { ok: false, error: error.message };
  }

  return { ok: true, error: null, conversacionId: Number(creada.id), yaExistia: false };
}

/**
 * Da de alta a alguien que no está en la base y le abre el chat.
 *
 * POR QUÉ NO ES UN `insert` EN `clientes`
 *
 * El CRM lista oportunidades, no personas: Clientes, Pipeline, Dashboard y
 * todas las métricas salen de `vw_pipeline`. Un cliente sin oportunidad no
 * aparece en ninguna de esas pantallas —existiría sólo en la bandeja—, así que
 * el alta tiene que crear las dos cosas.
 *
 * Por eso se reusa `altaLead`, que es el mismo camino que usan la pantalla de
 * Clientes, la importación y la API de n8n: son cuatro pasos encadenados —
 * revisar duplicados, crear la persona, asignarle su código CRM, colgarle la
 * oportunidad— y hacerlos por separado acá dejaría la base distinta según por
 * dónde entró el lead. Ese es exactamente el problema que `altaLead` existe
 * para evitar.
 */
export async function altaYChat(
  datos: { nombre: string; telefono: string; correo: string | null; vendedorId: number | null },
  /** Dar de alta aunque se parezca a alguien que ya está. */
  forzar = false,
): Promise<ResultadoChat> {
  const supabase = await getServerClient();
  if (!supabase) return SIN_SESION;
  if (!(await puedeContestar(supabase))) return { ok: false, error: NO_CONTESTA };

  const numero = datos.telefono.replace(/\D/g, "");
  if (numero.length < 8 || numero.length > 15) {
    return { ok: false, error: "El número tiene que tener entre 8 y 15 dígitos, con código de país." };
  }

  const catalogo = await porDefecto(supabase);

  const alta = await altaLead(
    supabase,
    {
      nombre: datos.nombre,
      // Se guarda el número ya armado: es el que WhatsApp usa y el que va a
      // llegar en el webhook cuando esa persona conteste. Guardar el local
      // haría que su propio mensaje no encontrara su ficha.
      telefono: numero,
      correo: datos.correo,
      vendedor_id: datos.vendedorId,
      producto_id: null,
      territorio_id: null,
      canal_id: catalogo.canalId,
      etapa_id: catalogo.etapaId,
      estado_id: catalogo.estadoId,
      fecha_registro: new Date().toISOString().slice(0, 10),
      fecha_cierre: null,
      valor_oportunidad: null,
      descuento_promocion: null,
    },
    forzar,
  );

  if (!alta.ok || alta.clienteId == null) {
    return { ok: false, error: alta.error, coincidencias: alta.coincidencias };
  }

  const hilo = await hiloPara(supabase, alta.clienteId, numero);

  // El alta salió bien aunque el hilo falle: decir que no se creó nada haría
  // que se intentara otra vez y quedara la persona duplicada.
  if (!hilo.ok) {
    return {
      ok: false,
      error: `Se dio de alta a ${datos.nombre.trim()}, pero no se pudo abrir el chat: ${hilo.error}`,
    };
  }

  revalidatePath("/");
  return hilo;
}

/**
 * Los valores con que nace una oportunidad abierta desde la bandeja.
 *
 * Se resuelven por nombre y no por id fijo: los catálogos son datos y sus
 * números cambian entre instalaciones. Si alguno no está, queda en null, que
 * la ficha muestra como vacío y se completa después.
 */
async function porDefecto(
  supabase: NonNullable<Awaited<ReturnType<typeof getServerClient>>>,
): Promise<{ canalId: number | null; etapaId: number | null; estadoId: number | null }> {
  const [canales, etapas, estados] = await Promise.all([
    supabase.from("canales").select("id, nombre"),
    supabase.from("etapas").select("id, nombre, orden").order("orden"),
    supabase.from("estados").select("id, nombre, es_final").order("id"),
  ]);

  const porNombre = (filas: { id: unknown; nombre: unknown }[] | null, busca: string) =>
    filas?.find((f) => String(f.nombre).toLowerCase() === busca)?.id ?? null;

  return {
    // Entró por WhatsApp: es lo único que se sabe con certeza de este lead.
    canalId: Number(porNombre(canales.data, "whatsapp")) || null,
    // La primera etapa del embudo, sea cual sea su nombre.
    etapaId: etapas.data?.[0] ? Number(etapas.data[0].id) : null,
    // El primer estado que no cierra la oportunidad.
    estadoId: estados.data?.find((e) => e.es_final !== true)?.id
      ? Number(estados.data.find((e) => e.es_final !== true)!.id)
      : null,
  };
}

export interface ResultadoAbrirLead extends ActionResult {
  /** La oportunidad que quedó abierta. Es lo que la bandeja necesita para
   *  mostrar la ficha sin cambiar de pantalla. */
  oportunidadId: number | null;
}

/**
 * Le abre el lead a un hilo que tiene contacto pero no oportunidad.
 *
 * ============================================================================
 * POR QUÉ HACE FALTA UN BOTÓN PARA ESTO
 * ============================================================================
 *
 * El webhook abre el lead solo cuando entra el primer mensaje de un número
 * nuevo, y está escrito para no tumbarse si eso falla: guarda el mensaje,
 * abre la conversación y sigue. El comentario de ahí dice que el lead «se
 * arregla con un clic desde la bandeja». Ese clic no existía.
 *
 * Cuando falta, la persona queda a medio camino: aparece en la bandeja —la
 * conversación tiene su contacto— pero no en Clientes, ni en el Pipeline, ni
 * en el tablero, porque todas esas pantallas listan oportunidades. Hoy hay dos
 * así en la base de la escuela.
 *
 * Y era justo lo que se veía al apretar «Ver ficha»: no había ficha que abrir,
 * así que la bandeja saltaba a Clientes… donde esa persona tampoco está. El
 * hilo abierto se perdía y no se ganaba nada a cambio.
 *
 * ----------------------------------------------------------------------------
 * VOLVER A APRETARLO NO DUPLICA
 * ----------------------------------------------------------------------------
 *
 * Si el contacto ya tiene una oportunidad se devuelve ésa y no se escribe
 * nada. Dos asesoras mirando el mismo hilo pueden apretar a la vez y las dos
 * terminan en la misma ficha.
 */
export async function abrirLeadDelHilo(
  conversacionId: number,
): Promise<ResultadoAbrirLead> {
  const supabase = await getServerClient();
  if (!supabase) return { ...SIN_SESION, oportunidadId: null };

  const { data: conv, error: errConv } = await supabase
    .from("conversaciones")
    .select("id, telefono, nombre_perfil, cliente_id, vendedor_id")
    .eq("id", conversacionId)
    .maybeSingle();

  if (errConv) return { ok: false, error: errConv.message, oportunidadId: null };
  if (!conv) return { ok: false, error: "No se encontró la conversación.", oportunidadId: null };

  const telefono = String(conv.telefono ?? "");
  const nombre = (conv.nombre_perfil ? String(conv.nombre_perfil) : "").trim() || telefono;
  /*
   * De quién es el lead: de quien ya tiene el hilo.
   *
   * No se sortea. El reparto es para los que entran, y éste ya entró: si
   * alguien viene atendiendo la conversación, mandársela a otra persona al
   * abrirle el lead sería quitárselo sin avisar. Sin dueño, queda sin dueño,
   * que es lo que todo el equipo puede ver y agarrar.
   */
  const vendedorId = conv.vendedor_id == null ? null : Number(conv.vendedor_id);
  const catalogo = await porDefecto(supabase);
  const hoy = new Date().toISOString().slice(0, 10);

  /*
   * Sin contacto hay que resolverlo primero, y buscándolo antes de crearlo.
   *
   * El número es el dato que dice si esta persona ya está en el CRM, y se
   * compara por los últimos ocho dígitos porque los teléfonos guardados están
   * escritos de todas las formas —«7797-2598», «+503 7797 2598»,
   * «50377972598»—. Es el mismo criterio que usa el webhook.
   *
   * Encontrarla no es un problema a resolver: es el caso bueno. La
   * conversación se le cuelga a la ficha que ya tiene, en vez de abrirle una
   * segunda al lado.
   */
  let clienteId: number;

  if (conv.cliente_id != null) {
    clienteId = Number(conv.cliente_id);
  } else {
    const soloDigitos = telefono.replace(/\D/g, "");
    const { data: yaEsta } =
      soloDigitos.length >= 8
        ? await supabase
            .from("clientes")
            .select("id")
            .like("telefono", `%${soloDigitos.slice(-8)}`)
            .limit(1)
            .maybeSingle()
        : { data: null };

    if (yaEsta) {
      clienteId = Number(yaEsta.id);
    } else {
      /*
       * Y si no está, se crea por `altaLead` —el mismo camino del alta de
       * Clientes, de la importación y de la API—, que crea la persona y su
       * oportunidad juntas y le asigna el código CRM.
       *
       * Va forzado a propósito. La búsqueda por número de acá arriba ya
       * descartó que sea alguien que está; lo que `altaLead` frenaría a esta
       * altura es un tocayo, y dejar sin lead a una segunda «Karla» porque ya
       * hay una es peor que tener dos Karlas distintas, que es lo que son.
       */
      const alta = await altaLead(
        supabase,
        {
          nombre,
          telefono: soloDigitos,
          correo: null,
          vendedor_id: vendedorId,
          producto_id: null,
          territorio_id: null,
          canal_id: catalogo.canalId,
          etapa_id: catalogo.etapaId,
          estado_id: catalogo.estadoId,
          fecha_registro: hoy,
          fecha_cierre: null,
          valor_oportunidad: null,
          descuento_promocion: null,
        },
        true,
      );

      if (!alta.ok || alta.clienteId == null || alta.oportunidadId == null) {
        return { ok: false, error: alta.error, oportunidadId: null };
      }

      const { error: errVinculo } = await supabase
        .from("conversaciones")
        .update({ cliente_id: alta.clienteId })
        .eq("id", conversacionId);

      if (errVinculo) return { ok: false, error: errVinculo.message, oportunidadId: null };

      revalidatePath("/");
      return { ok: true, error: null, oportunidadId: alta.oportunidadId };
    }

    const { error: errVinculo } = await supabase
      .from("conversaciones")
      .update({ cliente_id: clienteId })
      .eq("id", conversacionId);

    if (errVinculo) return { ok: false, error: errVinculo.message, oportunidadId: null };
  }

  // La que ya tiene, si tiene. La más nueva, que es la que se está hablando.
  const { data: ya } = await supabase
    .from("oportunidades")
    .select("id")
    .eq("cliente_id", clienteId)
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (ya) return { ok: true, error: null, oportunidadId: Number(ya.id) };

  const r = await abrirOportunidad(supabase, clienteId, {
    vendedor_id: vendedorId,
    producto_id: null,
    territorio_id: null,
    canal_id: catalogo.canalId,
    etapa_id: catalogo.etapaId,
    estado_id: catalogo.estadoId,
    fecha_registro: hoy,
    fecha_cierre: null,
    valor_oportunidad: null,
    descuento_promocion: null,
  });

  if (!r.ok || r.oportunidadId == null) {
    return { ok: false, error: r.error, oportunidadId: null };
  }

  revalidatePath("/");
  return { ok: true, error: null, oportunidadId: r.oportunidadId };
}

/** Lo que hace falta saber de un archivo ya subido al bucket. */
export interface ArchivoSubido {
  conversacionId: number;
  /** Ruta dentro del bucket, bajo «saliente/». La devolvió la subida. */
  ruta: string;
  nombre: string;
  mime: string;
  bytes: number;
  /** El mensaje que lo acompaña. Puede ir vacío. */
  pie: string;
}

/**
 * Manda por WhatsApp un archivo que el navegador ya subió al bucket.
 *
 * ------------------------------------------------------------------------
 * POR QUÉ LLEGA UNA RUTA Y NO EL ARCHIVO
 * ------------------------------------------------------------------------
 *
 * Porque el archivo no cabía. Antes venía adentro del formulario, y el cuerpo
 * de una petición a Netlify se corta en 6 MB: con eso el tope real eran 4, muy
 * por debajo de los 100 que acepta WhatsApp. Ahora el navegador sube derecho a
 * Supabase —que no pasa por Netlify— y acá llega nada más la ruta.
 *
 * De acá para adelante el servidor tampoco mueve los bytes: le firma a Meta
 * una dirección que caduca y Meta va a buscar el archivo solo. Por eso mandar
 * un archivo grande tarda lo mismo que uno chico, y por eso no hay riesgo de que la
 * función se pase de los diez segundos que tiene para contestar.
 *
 * ------------------------------------------------------------------------
 * SI ALGO FALLA, NO QUEDA BASURA
 * ------------------------------------------------------------------------
 *
 * El archivo ya está subido cuando esto empieza, así que cualquier salida por
 * error tiene que borrarlo. Son archivos de decenas de megas: los que se
 * dejaran tirados no los ve nadie y no los borra nadie.
 */
export async function enviarArchivo(datos: ArchivoSubido): Promise<ActionResult> {
  const supabase = await getServerClient();
  const user = await getUser();
  if (!supabase || !user) return SIN_SESION;
  if (!(await puedeContestar(supabase))) return { ok: false, error: NO_CONTESTA };

  const limpiar = async () => {
    await supabase.storage.from(BALDE_WHATSAPP).remove([datos.ruta]);
  };

  // La ruta la manda el navegador, así que no se le cree. La política de
  // Supabase ya impide escribir fuera de «saliente/», pero acá se comprueba
  // igual: esta ruta termina guardada en `mensajes.media_ruta`, y desde ahí se
  // firman enlaces. Sin esto, una ruta armada a mano serviría para hacer que
  // el CRM firme cualquier archivo del bucket, incluido lo que mandó un
  // cliente a otra conversación.
  if (!datos.ruta.startsWith(`${CARPETA_SALIENTE}/`)) {
    return { ok: false, error: "Ruta de archivo no válida." };
  }

  // Fotos, documentos y notas de voz: en un chat del agente, no.
  const bloqueoArchivo = await bloqueoDelAgente(supabase, datos.conversacionId);
  if (bloqueoArchivo) {
    await limpiar();
    return { ok: false, error: bloqueoArchivo };
  }

  const esImagen = datos.mime.startsWith("image/");
  // Un video entra sólo si es de los que Meta acepta y no pasa su tope; el
  // navegador ya lo avisó, pero acá no se le cree.
  const esVideo = datos.mime.startsWith("video/");
  const errorDeVideo = esVideo ? revisarVideo({ name: datos.nombre, size: datos.bytes, type: datos.mime }) : null;
  const esDocumento = esDocumentoAceptado(datos.mime);
  // Las notas de voz entran por la misma puerta que las fotos: se graban en el
  // navegador, se suben al bucket y el servidor sólo maneja la ruta. Lo que
  // cambia es qué se le manda a Meta y cómo queda escrito en el hilo.
  const esAudio = datos.mime.startsWith("audio/");

  if (errorDeVideo) {
    await limpiar();
    return { ok: false, error: errorDeVideo };
  }

  if (!esImagen && !esVideo && !esDocumento && !esAudio) {
    await limpiar();
    return {
      ok: false,
      error: `WhatsApp no acepta este tipo de archivo. Se pueden mandar fotos, videos MP4, ${tiposQueSePueden()}.`,
    };
  }

  /*
   * Buscar el hilo y firmar el enlace, A LA VEZ.
   *
   * Iban uno detrás del otro y no dependen entre sí. El 9 de octubre de 2026,
   * con la base cargada, fueron 2,6 s y 3,3 s seguidos en el envío de una
   * imagen de 80 KB que tardó unos 33 segundos en total; juntos cuesta el más
   * lento de los dos. Firmar de más cuando el hilo no existe no le hace nada a
   * nadie: la firma vence sola en cinco minutos y el archivo se borra abajo.
   *
   * Cinco minutos, que es mucho más de lo que Meta tarda y mucho menos de lo
   * que dura un descuido. Meta busca el archivo mientras contesta la llamada,
   * así que la firma está viva apenas el rato necesario y después la dirección
   * no sirve más para nadie.
   */
  const [{ conv }, { data: firmado, error: errFirma }] = await Promise.all([
    aQuienLeEscribimos(supabase, datos.conversacionId),
    supabase.storage.from(BALDE_WHATSAPP).createSignedUrl(datos.ruta, 300),
  ]);

  if (!conv) {
    await limpiar();
    return { ok: false, error: "No se encontró la conversación." };
  }

  const { canal, aQuien } = conv;
  // Instagram y Messenger mandan adjuntos exactamente igual; WhatsApp no. Es la
  // única división que importa en esta función.
  const esDeMeta = canal === "instagram" || canal === "messenger";

  if (!aQuien) {
    await limpiar();
    return { ok: false, error: "Este hilo no tiene con quién comunicarse." };
  }

  const falta = faltaElCanal(canal);
  if (falta) {
    await limpiar();
    return { ok: false, error: falta };
  }

  if (errFirma || !firmado?.signedUrl) {
    await limpiar();
    return { ok: false, error: `No se pudo preparar el archivo: ${errFirma?.message ?? "sin firma"}` };
  }

  /*
   * Instagram y Messenger no distinguen foto de documento con cuerpos distintos.
   *
   * WhatsApp tiene un tipo de mensaje por cada cosa y cada uno acepta lo suyo
   * —el audio no lleva pie, el documento lleva nombre de archivo—. Los dos de
   * Meta tienen uno solo, `attachment`, con la clase adentro. Por eso acá se
   * resuelve con una llamada y allá con tres.
   *
   * Lo que se pierde es el pie: ninguno de los dos lo acepta junto al adjunto.
   * Se manda aparte, en un segundo mensaje, para que no se pierda lo que quien
   * atiende escribió junto a la cotización.
   */
  // Igual que en el texto: sólo los de Meta las necesitan.
  const ultimoEntranteEn = esDeMeta
    ? await ultimoEntranteDe(supabase, datos.conversacionId)
    : null;
  const cuentaId = esDeMeta ? await cuentaDeLaConversacion(datos.conversacionId) : null;

  const envio = esDeMeta
    ? await (canal === "messenger" ? enviarAdjuntoMsn : enviarAdjuntoIg)(
        aQuien,
        firmado.signedUrl,
        claseDeAdjunto(datos.mime),
        ultimoEntranteEn,
        cuentaId,
      ).then((r) => ({
        ok: r.ok,
        waId: r.mid,
        error: r.error,
      }))
    : esAudio
      ? // El audio va sin pie: Meta no lo acepta en este tipo de mensaje.
        await enviarAudio(aQuien, {
          enlace: firmado.signedUrl,
          mime: datos.mime,
          bytes: datos.bytes,
        })
      : await (esVideo ? enviarVideo : esImagen ? enviarImagen : enviarDocumento)(
          aQuien,
          { enlace: firmado.signedUrl, mime: datos.mime, nombre: datos.nombre, bytes: datos.bytes },
          datos.pie,
        );

  // El pie de un adjunto de Meta, como mensaje aparte. Ver arriba.
  if (esDeMeta && envio.ok && !esAudio && datos.pie.trim()) {
    await mandarTextoPor(canal, aQuien, datos.pie.trim(), ultimoEntranteEn, cuentaId);
  }

  if (!envio.ok) {
    await limpiar();
    return { ok: false, error: envio.error };
  }

  // El archivo se queda donde está: es la copia que el hilo muestra. Meta no
  // devuelve lo que uno mismo mandó, así que sin ella el mensaje saliente
  // quedaría como un hueco.
  const { error: errGuardar } = await supabase.from("mensajes").insert({
    conversacion_id: datos.conversacionId,
    wa_id: envio.waId,
    direccion: "saliente",
    // El mismo vocabulario que usa Meta en lo que entra, para que el hilo no
    // tenga que distinguir si el mensaje lo mandamos nosotros o el cliente.
    tipo: esAudio ? "audio" : esVideo ? "video" : esImagen ? "image" : "document",
    texto: esAudio ? null : datos.pie.trim() || null,
    estado: "enviado",
    enviado_por: user.id,
    media_ruta: datos.ruta,
    media_mime: datos.mime,
    media_nombre: datos.nombre,
  });

  // Acá el mensaje ya lo tiene el cliente. El archivo no se borra aunque la
  // fila haya fallado: es lo único que queda de lo que se mandó.
  if (errGuardar) {
    return {
      ok: false,
      error: `Se envió, pero no se pudo guardar en la ficha: ${errGuardar.message}`,
    };
  }

  await supabase
    .from("conversaciones")
    .update({
      // Sin pie, en la lista de chats se lee el nombre del archivo y no un
      // «Documento» a secas: entre cinco hilos, «Lista de precios.pdf» dice
      // cuál es cuál y la palabra sola no dice nada.
      ultimo_texto: (esAudio
        ? "Nota de voz"
        : datos.pie.trim() || (esVideo ? "Video" : esImagen ? "Foto" : datos.nombre)
      ).slice(0, 200),
      ultimo_mensaje_en: new Date().toISOString(),
      sin_leer: 0,
      // Contestar es atenderlo: se apaga también la marca «pendiente».
      no_leida: false,
    })
    .eq("id", datos.conversacionId);

  // Sin `revalidatePath("/")` (27/10/2026): mandar un PDF devolvía además la
  // pantalla entera —3,8 MB— antes de contestar. La bandeja pide sólo el hilo.
  return { ok: true, error: null };
}

/**
 * Guarda en la ficha del cliente una foto que llegó por WhatsApp.
 *
 * Es el paso que faltaba entre las dos mitades: la captura de una
 * transferencia llega al chat y ahí se queda, mientras la documentación del
 * cliente vive en los adjuntos de su oportunidad. Sin esto hay que bajar la
 * foto y volver a subirla a mano.
 *
 * Se copia y no se mueve: el hilo tiene que seguir mostrando lo que la persona
 * mandó, en el orden en que lo mandó. Son dos usos distintos del mismo archivo.
 */
export async function guardarEnFicha(
  mensajeId: number,
  oportunidadId: number,
): Promise<ActionResult> {
  const supabase = await getServerClient();
  const user = await getUser();
  if (!supabase || !user) return SIN_SESION;

  const { data: mensaje } = await supabase
    .from("mensajes")
    .select("id, media_ruta, media_mime, media_nombre, creado_en")
    .eq("id", mensajeId)
    .maybeSingle();

  if (!mensaje?.media_ruta) {
    return { ok: false, error: "Ese mensaje no tiene ningún archivo guardado." };
  }

  const { data: archivo, error: errBajar } = await supabase.storage
    .from("whatsapp")
    .download(String(mensaje.media_ruta));

  if (errBajar || !archivo) {
    return { ok: false, error: `No se pudo leer el archivo: ${errBajar?.message ?? "no está"}` };
  }

  const mime = mensaje.media_mime ? String(mensaje.media_mime) : "application/octet-stream";
  // Un nombre que diga de dónde salió: en la ficha, al lado de documentos que
  // alguien eligió y nombró, «foto de WhatsApp del 3 de marzo» ubica.
  const nombre = mensaje.media_nombre
    ? String(mensaje.media_nombre)
    : `WhatsApp ${new Date(String(mensaje.creado_en)).toLocaleDateString("es-SV")}${extensionDeMime(mime)}`;

  const ruta = `${oportunidadId}/${crypto.randomUUID()}${extensionDeMime(mime)}`;

  const { error: errSubir } = await supabase.storage
    .from("adjuntos")
    .upload(ruta, archivo, { contentType: mime });

  if (errSubir) return { ok: false, error: `No se pudo guardar en la ficha: ${errSubir.message}` };

  const { error } = await supabase.from("adjuntos").insert({
    oportunidad_id: oportunidadId,
    ruta,
    nombre: nombre.slice(0, 200),
    tipo_mime: mime,
    tamano_bytes: archivo.size,
    subido_por: user.id,
  });

  if (error) {
    // La fila no entró: el archivo suelto sería basura que nadie ve ni borra.
    await supabase.storage.from("adjuntos").remove([ruta]);
    return { ok: false, error: error.message };
  }

  revalidatePath("/");
  return { ok: true, error: null };
}

/** La extensión que le toca a un tipo, para que el archivo abra bien al bajarlo. */
function extensionDeMime(mime: string): string {
  const tabla: Record<string, string> = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "application/pdf": ".pdf",
    "application/msword": ".doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    "application/vnd.ms-excel": ".xls",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
    "application/vnd.ms-powerpoint": ".ppt",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
    "text/plain": ".txt",
  };
  return tabla[mime.split(";")[0].trim()] ?? "";
}

/**
 * Los mensajes de UN hilo, traídos aparte.
 *
 * ============================================================================
 * PARA QUÉ, SI LA BANDEJA YA TRAE MENSAJES
 * ============================================================================
 *
 * Porque la bandeja trae los últimos 4.000 de TODAS las conversaciones juntas,
 * y eso es una ventana: alcanza de sobra para lo que se está trabajando, y deja
 * afuera lo de un hilo que lleva meses callado.
 *
 * Antes ese tope se aplicaba al revés —traía los 4.000 más VIEJOS— y el efecto
 * era mucho peor: lo recién contestado no aparecía en ningún lado. Arreglado
 * eso, queda el caso contrario, más raro y menos dañino: abrir una conversación
 * vieja y encontrarla vacía.
 *
 * Esto lo cierra. Se llama sólo cuando el hilo abierto no trajo ni un mensaje,
 * así que en el uso normal no corre nunca: lo que se está atendiendo siempre
 * está adentro de la ventana.
 */
export async function historialDeConversacion(
  conversacionId: number,
): Promise<{ ok: boolean; mensajes: Mensaje[]; error: string | null }> {
  const supabase = await getServerClient();
  if (!supabase) return { ok: false, mensajes: [], error: SIN_SESION.error };

  /*
   * Se piden los últimos y se dan vuelta, igual que en la bandeja.
   *
   * Quinientos es más de lo que tiene cualquier conversación de esta escuela y
   * lo suficientemente poco como para que traerlos no se note.
   */
  const traer = (conMedia: boolean, conReacciones: boolean) =>
    supabase
      .from("mensajes")
      .select(
        "id, conversacion_id, direccion, tipo, texto, estado, error, creado_en, privado, wa_id, enviado_por" +
          (conMedia ? ", media_ruta, media_mime, media_nombre, media_error" : "") +
          (conReacciones ? ", reacciones(emoji, direccion)" : ""),
      )
      .eq("conversacion_id", conversacionId)
      .order("creado_en", { ascending: false })
      .limit(500);

  let { data, error } = await traer(true, true);

  // Las mismas dos migraciones opcionales que en la bandeja, por lo mismo.
  if (error?.code === "PGRST200") ({ data, error } = await traer(true, false));
  if (error?.code === "42703") {
    ({ data, error } = await traer(false, true));
    if (error?.code === "PGRST200") ({ data, error } = await traer(false, false));
  }

  if (error) return { ok: false, mensajes: [], error: error.message };

  return { ok: true, mensajes: comoLosLee(data ?? [], await personaDestacada()), error: null };
}

/**
 * Los hilos que cambiaron, con sus mensajes más recientes y el número rojo.
 *
 * Lo pide la bandeja cuando llega un aviso en vivo de un mensaje o de una
 * conversación, y después de mandar algo: unos KB en vez de la pantalla
 * entera. Corre como quien la pide, así que cada persona recibe sólo lo que
 * ya podía ver. Ver `parcheBandeja.ts`.
 */
export async function hilosDeLaBandeja(ids: readonly number[]): Promise<{
  ok: boolean;
  error: string | null;
  conversaciones: Conversacion[];
  mensajes: Mensaje[];
  sinLeer: SinLeerPorFicha | null;
}> {
  const vacio = { conversaciones: [], mensajes: [], sinLeer: null };
  const user = await getUser();
  if (!user) return { ok: false, error: "Sesión no válida. Volvé a iniciar sesión.", ...vacio };

  const pedidos = [...new Set(ids.map(Number).filter((n) => Number.isFinite(n) && n > 0))];
  // Más que eso es una ráfaga —un masivo con sus tildes—, y para eso está el
  // refresco entero. Recortar en silencio sería peor: la bandeja tomaría los
  // hilos que no volvieron como «ya no los ve» y los sacaría de la lista.
  if (pedidos.length > MAX_HILOS_POR_PEDIDO) {
    return { ok: false, error: "Demasiados hilos de una vez.", ...vacio };
  }
  const [bandeja, sinLeer] = await Promise.all([
    pedidos.length ? fetchInbox(pedidos) : Promise.resolve(null),
    contarSinLeer(),
  ]);
  if (bandeja?.error) return { ok: false, error: bandeja.error, ...vacio, sinLeer };
  return {
    ok: true,
    error: null,
    conversaciones: bandeja?.conversaciones ?? [],
    mensajes: bandeja?.mensajes ?? [],
    sinLeer,
  };
}

/**
 * Acepta una solicitud de mensaje (14/12/2026): el chat pasa a la bandeja
 * principal. Contestarle hace lo mismo, lo resuelve la base.
 */
export async function aceptarSolicitud(conversacionId: number): Promise<{ ok: boolean; error: string | null }> {
  const supabase = await getServerClient();
  const user = await getUser();
  if (!supabase || !user) return { ok: false, error: "Sesión no válida. Volvé a iniciar sesión." };
  const { data, error } = await supabase
    .from("conversaciones")
    .update({ solicitud: false, solicitud_oculta: false })
    .eq("id", conversacionId)
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) return { ok: false, error: "No tenés permiso para cambiar este chat." };
  return { ok: true, error: null };
}

/**
 * Busca palabras clave en el texto de TODOS los mensajes (18/12/2026).
 *
 * El buscador de la bandeja ya mira el nombre, el teléfono, el @usuario y el
 * último mensaje de lo que tiene cargado. Esto suma lo que no tiene: cualquier
 * mensaje de cualquier momento, también las notas internas. Lo hace la base
 * (`buscar_en_mensajes`), con los permisos de quien busca.
 *
 * Devuelve, por conversación, el mensaje más nuevo que coincide, para
 * mostrarlo en la fila. Sin la migración, devuelve vacío y el buscador sigue
 * como antes.
 */
export async function buscarEnMensajes(
  termino: string,
): Promise<{ resultados: { conversacionId: number; texto: string }[]; error: string | null }> {
  const palabras = normalizarTexto(termino)
    .split(" ")
    .filter((w) => w.length >= 2)
    .slice(0, 6);
  if (palabras.join("").length < 3) return { resultados: [], error: null };

  const supabase = await getServerClient();
  if (!supabase || !(await getUser())) return { resultados: [], error: null };

  const { data, error } = await supabase.rpc("buscar_en_mensajes", { p_palabras: palabras, p_limite: 300 });
  if (error) {
    // 42883 / PGRST202: la función no está todavía. No es un error para quien busca.
    if (error.code === "42883" || error.code === "PGRST202") return { resultados: [], error: null };
    return { resultados: [], error: error.message };
  }
  return {
    resultados: ((data ?? []) as { conversacion_id: unknown; texto: unknown }[]).map((r) => ({
      conversacionId: Number(r.conversacion_id),
      texto: String(r.texto ?? ""),
    })),
    error: null,
  };
}
