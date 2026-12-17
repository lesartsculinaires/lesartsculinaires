import "server-only";

import { credencialDe } from "@/lib/meta/credenciales";
import {
  anotarFallaDeMeta,
  esFaltaDePermisoHumanAgent,
  esSinPermisoParaEscribir,
  esVentanaCerrada,
  sinPermisoParaEscribir,
  type ErrorDeMeta,
  sobreDeEnvio,
  FALTA_HUMAN_AGENT,
} from "@/lib/meta/ventana";

import {
  limpio,
  motivoDelPerfil,
  perfilPorConversacion,
  sinPerfil,
  type PerfilMeta,
} from "@/lib/meta/perfil";
import { noLlegamosAMeta } from "@/lib/meta/noLlegamosAMeta";
import { env } from "@/lib/marca/servidor";
import { leerDeMeta, preguntarConMemoria, textoLimpio } from "@/lib/meta/cuentaDeLaMarca";

/**
 * Envío por la API de mensajes de Instagram.
 *
 * El gemelo de `src/lib/whatsapp/enviar.ts`. El token vive sólo acá, en el
 * servidor, y sin el prefijo `NEXT_PUBLIC_`: si llegara al navegador,
 * cualquiera que abriera el inspector podría escribir desde la cuenta de la
 * escuela.
 *
 * ============================================================================
 * LO QUE ACÁ NO HAY, Y NO ES QUE FALTE ESCRIBIRLO
 * ============================================================================
 *
 * NO HAY PLANTILLAS. Es la diferencia más grande con WhatsApp y la que más
 * cambia cómo se trabaja. En WhatsApp, pasada la ventana, todavía se puede
 * escribir primero con algo aprobado por Meta. En Instagram no existe nada
 * parecido: pasada la ventana, no hay forma de escribir primero. Hay que
 * esperar a que la persona vuelva a escribir.
 *
 * Por eso `canales.ts` dice `plantillas: "no"` para Instagram, y por eso la
 * bandeja esconde ese botón en los hilos de Instagram en vez de ofrecerlo y
 * fallar.
 *
 * ============================================================================
 * LA VENTANA ES DE SIETE DÍAS, NO DE VEINTICUATRO HORAS
 * ============================================================================
 *
 * Meta abre 24 horas para respuestas automáticas y hasta siete días cuando
 * contesta una persona de verdad, que es lo que llaman «human agent». En esta
 * bandeja siempre contesta una persona, así que corresponde la de siete días
 * —y hay que PEDIRLA: es la etiqueta `HUMAN_AGENT` en el envío—.
 *
 * Sin esa etiqueta, un mensaje del día tres se rechaza aunque el plazo esté
 * abierto, y la asesora vería un error donde en realidad todavía se podía
 * contestar.
 */

/*
 * La versión de Graph.
 *
 * Aparte de la de WhatsApp —que está en `whatsapp/enviar.ts`— a propósito. Son
 * dos integraciones distintas y no tienen por qué subir de versión el mismo
 * día: atar las dos a una constante compartida obligaría a probar WhatsApp
 * entero cada vez que Instagram necesite algo nuevo.
 */
const VERSION = "v21.0";

/**
 * A qué Graph le hablamos: Meta tiene DOS Instagram y no son intercambiables.
 *
 * ============================================================================
 * LOS DOS MODELOS
 * ============================================================================
 *
 * Meta ofrece dos formas de conectar la mensajería de Instagram, y cada una
 * tiene su propio servidor, su propio tipo de token y su propia forma de
 * configurarse:
 *
 *   FACEBOOK LOGIN FOR BUSINESS   `graph.facebook.com`, token DE PÁGINA, y hay
 *                                 que vincular una página de Facebook. El token
 *                                 no expira.
 *
 *   INSTAGRAM BUSINESS LOGIN      `graph.instagram.com`, token DE INSTAGRAM, y
 *                                 no hace falta ninguna página. El token expira
 *                                 a los 60 días y hay que renovarlo.
 *
 * Los dos mandan el MISMO webhook —por eso recibir funciona con cualquiera—,
 * pero para responder hay que pegarle al servidor que corresponde. Con el
 * equivocado, Meta contesta «Invalid OAuth 2.0 Access Token» aunque el token
 * esté perfecto.
 *
 * ============================================================================
 * POR QUÉ ES UNA VARIABLE Y NO SE ADIVINA
 * ============================================================================
 *
 * Se pensó en probar uno y, si falla, probar el otro. No se hizo: un token de
 * verdad vencido daría exactamente el mismo error que un servidor equivocado, y
 * el reintento convertiría «hay que renovar el token» en «probé los dos y
 * ninguno anda», que es peor para quien lo tenga que arreglar.
 *
 * Por omisión `facebook`, que es como estaba antes de que esto existiera: quien
 * ya lo tenía andando no tiene que tocar nada.
 */
const base = (): string => {
  /*
   * El desvío al banco de pruebas, igual que en WhatsApp.
   *
   * --------------------------------------------------------------------------
   * POR QUÉ HACÍA FALTA
   * --------------------------------------------------------------------------
   *
   * Sin esto, contestar por Instagram era el único camino del CRM que no se
   * podía probar nunca: el webhook se ejerce mandándole una carga firmada, pero
   * la respuesta sale contra `graph.facebook.com` y no hay forma de interceptarla
   * sin una cuenta real. O sea que la mitad que más importa —«¿puedo
   * contestar?»— se verificaba mirando la pantalla y cruzando los dedos.
   *
   * WhatsApp ya tenía su `WHATSAPP_GRAPH_URL` por exactamente esta razón. Esto
   * es el gemelo, con la misma regla de seguridad.
   *
   * --------------------------------------------------------------------------
   * POR QUÉ SÓLO SE ACEPTA UNA DIRECCIÓN LOCAL
   * --------------------------------------------------------------------------
   *
   * Porque acá viaja el token de Instagram de la escuela. Una variable que
   * redirija a dónde se manda es una variable que, mal puesta —o puesta por
   * alguien que no debía—, le entrega esa credencial a otro servidor.
   *
   * Aceptar sólo `127.0.0.1` o `localhost` cierra eso del todo: el destino tiene
   * que ser la misma máquina donde ya corre el CRM, así que no hay nada que
   * llevarse a ningún lado. Cualquier otro valor se ignora en silencio y se usa
   * el de Meta, que es lo correcto en producción.
   */
  const propuesta = env("INSTAGRAM_GRAPH_URL");
  if (propuesta && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(propuesta.trim())) {
    return `${propuesta.trim()}/${VERSION}`;
  }

  return (env("INSTAGRAM_API") ?? "").trim().toLowerCase() === "instagram"
    ? `https://graph.instagram.com/${VERSION}`
    : `https://graph.facebook.com/${VERSION}`;
};

export interface ResultadoIg {
  ok: boolean;
  /** El `mid` que le puso Meta al mensaje. Sirve para seguirle el estado. */
  mid: string | null;
  error: string | null;
}

/**
 * ¿Está configurado el canal en el servidor?
 *
 * Distinto de que el CRM sepa hablar Instagram —eso lo dice `canales.ts`—:
 * esto es si están puestas las credenciales. La bandeja necesita las dos cosas
 * para decidir si el cuadro de escribir se habilita o se explica por qué no.
 *
 * ============================================================================
 * QUÉ VA EN `INSTAGRAM_ACCOUNT_ID`, QUE NO ES LO QUE EL NOMBRE SUGIERE
 * ============================================================================
 *
 * Con Facebook Login for Business va el ID DE LA PÁGINA de Facebook, no el de
 * la cuenta de Instagram. El nombre de la variable engaña y la documentación de
 * Meta no ayuda, así que queda escrito acá con la prueba que lo demuestra.
 *
 * Probando los dos contra Meta con el mismo token de Página:
 *
 *   POST /v21.0/<id de Instagram>/messages
 *        → «(#3) Application does not have the capability to make this API
 *           call.» O sea: ese camino es el de la Instagram Platform y exige que
 *           la aplicación tenga el producto de Instagram habilitado aparte.
 *
 *   POST /v21.0/<id de la Página>/messages
 *        → «(#100) You cannot send messages to this id», que es el error que
 *           corresponde a un destinatario inventado. El endpoint y los permisos
 *           están bien; sólo faltaba un IGSID de verdad.
 *
 * Ése es el que sirve: la mensajería de Instagram por Facebook Login viaja por
 * la Página, con el IGSID de la persona en `recipient`. Si algún día se cambia
 * de modelo, el error #3 es la señal de que esta variable quedó con el ID
 * equivocado.
 */
export const hayInstagram = (): boolean =>
  Boolean(env("INSTAGRAM_TOKEN") && env("INSTAGRAM_ACCOUNT_ID"));

/**
 * Le escribe a una persona por Instagram.
 *
 * `igsid` es el identificador de esa persona frente a esta cuenta, el mismo que
 * quedó guardado en `conversaciones.identificador`. No es un número de teléfono
 * y no sirve en ninguna otra cuenta.
 */
export async function enviarTextoIg(
  igsid: string,
  texto: string,
  /** Cuándo escribió la persona por última vez. Ver `@/lib/meta/ventana`. */
  ultimoEntranteEn?: string | null,
  /** Con qué cuenta nuestra se contesta. Ver `mandar`. */
  cuentaId?: string | null,
): Promise<ResultadoIg> {
  return mandar(igsid, { text: texto }, ultimoEntranteEn, cuentaId);
}

/**
 * Manda una foto, un video o un documento.
 *
 * Igual que en WhatsApp va por enlace y no subiendo los bytes: el servidor le
 * pasa a Meta una dirección firmada del bucket y Meta la busca por su cuenta,
 * así que mandar veinte megas le cuesta lo mismo que mandar veinte kilos. El
 * razonamiento completo está en `whatsapp/enviar.ts`.
 *
 * `clase` es lo que Meta llama el tipo del adjunto: `image`, `video`, `audio`
 * o `file`. No lo adivina del mime, así que se lo decide quien llama —que es
 * quien sabe qué está mandando— con `claseDeAdjunto`.
 */
export async function enviarAdjuntoIg(
  igsid: string,
  enlace: string,
  clase: "image" | "video" | "audio" | "file",
  ultimoEntranteEn?: string | null,
  /** Con qué cuenta nuestra se contesta. Ver `mandar`. */
  cuentaId?: string | null,
): Promise<ResultadoIg> {
  return mandar(igsid, {
    attachment: {
      type: clase,
      payload: {
        url: enlace,
        /*
         * `is_reusable: false`.
         *
         * Con `true`, Meta se queda con una copia y devuelve un id para
         * reutilizarlo. No sirve acá: cada cotización que se manda es distinta,
         * y guardar copias de los archivos de los clientes en Meta es dejar
         * datos de la escuela donde no hacen falta.
         */
        is_reusable: false,
      },
    },
  }, ultimoEntranteEn, cuentaId);
}

/**
 * Qué clase de adjunto es, según su tipo de archivo.
 *
 * Instagram sólo reconoce cuatro, y lo que no cae en las tres primeras va como
 * `file`. Mandar un PDF marcado como `image` no se rechaza: se entrega roto, y
 * el cliente recibe una foto que no se abre.
 */
export function claseDeAdjunto(mime: string | null): "image" | "video" | "audio" | "file" {
  const m = (mime ?? "").toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  return "file";
}

/**
 * El envío en sí.
 *
 * Uno solo para texto y adjuntos porque a Meta le va el mismo cuerpo con la
 * clave `message` cambiada. Lo que no cambia es lo importante: el destinatario,
 * la etiqueta de agente humano, y el manejo del error.
 */
async function mandar(
  igsid: string,
  mensaje: unknown,
  ultimoEntranteEn?: string | null,
  /**
   * Qué cuenta NUESTRA recibió este hilo, para contestar con su token.
   *
   * Sin esto, una cuenta conectada desde la pantalla —la del revisor de Meta,
   * por ejemplo— recibiría mensajes y el CRM le contestaría con el token de la
   * escuela. Meta lo rechaza, y con razón: esa Página no es suya.
   */
  cuentaId?: string | null,
): Promise<ResultadoIg> {
  const credencial = await credencialDe("instagram", cuentaId);

  if (!credencial) {
    return {
      ok: false,
      mid: null,
      error: "Instagram no está configurado en el servidor.",
    };
  }

  const { token, pageId: cuenta } = credencial;

  try {
    const r = await fetch(`${base()}/${cuenta}/messages`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        recipient: { id: igsid },
        message: mensaje,
        /*
         * El sobre, según cuánto hace que la persona escribió.
         *
         * Antes iba SIEMPRE la etiqueta `HUMAN_AGENT`, que es un permiso que
         * Meta da por App Review. Sin él, el envío rebota con «(#100) No se
         * puede agregar la etiqueta HUMAN_AGENT» incluso dentro de las 24
         * horas, donde no hace ninguna falta. La regla está en
         * `@/lib/meta/ventana`, compartida con Messenger.
         */
        ...sobreDeEnvio(ultimoEntranteEn),
      }),
    });

    const cuerpo = (await r.json().catch(() => null)) as
      | { message_id?: string; error?: ErrorDeMeta }
      | null;

    if (!r.ok) {
      anotarFallaDeMeta("instagram", r.status, cuerpo?.error, igsid);
      return { ok: false, mid: null, error: explicar(cuerpo?.error, r.status) };
    }

    return { ok: true, mid: cuerpo?.message_id ?? null, error: null };
  } catch (e) {
    return {
      ok: false,
      mid: null,
      error: noLlegamosAMeta(e, "Instagram"),
    };
  }
}

/**
 * Traduce el error de Meta a algo que se pueda hacer.
 *
 * El 10 con subcódigo 2534022 es el que más va a aparecer y el más confuso
 * crudo: se acabó la ventana. En WhatsApp ahí se ofrece una plantilla; acá no
 * hay ninguna que ofrecer, y el mensaje tiene que decir eso, porque si no
 * alguien se va a quedar buscando el botón que no existe.
 */
function explicar(
  error: ErrorDeMeta | undefined,
  estado: number,
): string {
  // Antes que los demás: el 100 es genérico y lo que lo identifica es que el
  // texto nombre la etiqueta.
  if (esFaltaDePermisoHumanAgent(error)) return FALTA_HUMAN_AGENT;

  if (esSinPermisoParaEscribir(error)) return sinPermisoParaEscribir("Instagram", error);

  if (esVentanaCerrada(error)) {
    return (
      "Pasaron más de siete días desde el último mensaje de esta persona. " +
      "Instagram ya no deja escribirle: hay que esperar a que vuelva a escribir. " +
      "A diferencia de WhatsApp, no hay plantillas para reabrir la conversación."
    );
  }
  /*
   * El 190 tiene DOS causas y se parecen tanto que confunden a cualquiera.
   *
   * La obvia es que el token venció. La otra, mucho menos obvia, es que el
   * token esté perfecto pero se lo esté mandando al Graph equivocado: Meta
   * tiene dos Instagram —ver `base()` acá arriba— y un token de Instagram
   * contra `graph.facebook.com` devuelve exactamente este mismo error que un
   * token vencido.
   *
   * Pasó de verdad al conectar la cuenta de la escuela. Por eso el mensaje
   * nombra las dos y dice contra cuál se está hablando: sin ese dato, quien lo
   * lea va a renovar el token una y otra vez sin que cambie nada.
   */
  if (error?.code === 190 || estado === 401) {
    const contra = base().includes("graph.instagram.com")
      ? "graph.instagram.com (Instagram Business Login)"
      : "graph.facebook.com (Facebook Login for Business)";
    return (
      `Instagram rechazó el token. Se está hablando contra ${contra}. ` +
      "O el token venció y hay que renovarlo en Meta, o es de la OTRA forma de " +
      "conectar Instagram: en ese caso hay que cambiar la variable INSTAGRAM_API " +
      "(«facebook» o «instagram»), no el token."
    );
  }
  /*
   * 100 con subcódigo 2534014: el IGSID no existe o no es de esta cuenta.
   *
   * Vale la pena distinguirlo porque suele significar algo concreto: la
   * persona borró su cuenta, o el hilo se guardó con el identificador de OTRA
   * cuenta de Instagram. Un IGSID sólo sirve frente a la cuenta que lo emitió.
   */
  if (error?.error_subcode === 2534014) {
    return (
      "Instagram no reconoce a esta persona. Puede que haya borrado su cuenta, " +
      "o que este hilo sea de otra cuenta de Instagram distinta a la conectada."
    );
  }
  if (error?.code === 200 || estado === 403) {
    return (
      "La aplicación no tiene permiso para mandar mensajes por Instagram. " +
      "Faltan los permisos de mensajería o la revisión de Meta todavía no está aprobada."
    );
  }
  return error?.message ?? `Instagram respondió con error ${estado}.`;
}

/**
 * El nombre y el @usuario de una persona.
 *
 * ----------------------------------------------------------------------------
 * POR QUÉ ES UNA CONSULTA APARTE
 * ----------------------------------------------------------------------------
 *
 * En WhatsApp el nombre de perfil viene DENTRO del webhook, junto al mensaje.
 * En Instagram no viene nada: el webhook trae el IGSID y el texto, y punto. Sin
 * esta consulta, la bandeja mostraría hilos titulados con un número de
 * diecisiete dígitos, y la ficha del cliente se llamaría igual.
 *
 * Se hace una sola vez, cuando el hilo es nuevo. Es una llamada más a Meta y
 * hay que pagarla una vez por persona, no una por mensaje.
 *
 * ----------------------------------------------------------------------------
 * PUEDE NO DEVOLVER NADA, Y ESO NO ES UN ERROR
 * ----------------------------------------------------------------------------
 *
 * Meta entrega el @usuario sólo si la persona no lo tiene restringido. Cuando
 * no lo entrega se sigue igual con lo que haya: primero el nombre, después el
 * @usuario, y si no hay ninguno «Contacto de Instagram». Lo que nunca se usa de
 * nombre es el IGSID, que no le dice nada a nadie.
 */
export async function perfilDe(igsid: string): Promise<PerfilMeta> {
  const token = env("INSTAGRAM_TOKEN");
  if (!token) return sinPerfil("Falta INSTAGRAM_TOKEN en el servidor.");

  try {
    const r = await fetch(
      `${base()}/${igsid}?fields=name,username`,
      { headers: { authorization: `Bearer ${token}` } },
    );

    const cuerpo = (await r.json().catch(() => null)) as
      | { name?: string; username?: string; error?: { code?: number; message?: string } }
      | null;

    if (!r.ok) {
      const motivo = motivoDelPerfil("Instagram", r.status, cuerpo);

      /*
       * El segundo camino: preguntar por la conversación.
       *
       * Hoy el de arriba funciona para Instagram —devuelve nombre y @usuario—,
       * así que esto casi nunca corre. Se deja porque el caso en que hace falta
       * es justamente el que dejó a la escuela mirando números: cuando Meta
       * empieza a negar la consulta por persona, sin avisar y sin que cambie
       * nada de este lado. Ver `meta/perfil.ts`.
       */
      const pagina = env("INSTAGRAM_ACCOUNT_ID");
      if (pagina) {
        const porHilo = await perfilPorConversacion(
          "Instagram",
          base(),
          token,
          pagina,
          "instagram",
          igsid,
        );
        if (porHilo.nombre || porHilo.usuario) return porHilo;
      }

      console.warn(`[instagram] no se pudo leer el perfil de ${igsid}: ${motivo}`);
      return sinPerfil(motivo);
    }

    return {
      nombre: limpio(cuerpo?.name),
      usuario: limpio(cuerpo?.username),
      motivo: null,
    };
  } catch (e) {
    // Que no se pueda averiguar el nombre no puede costar el mensaje. El hilo
    // se abre igual y el nombre se completa la próxima vez que escriba.
    const motivo = `No se pudo hablar con Meta para leer el perfil: ${
      e instanceof Error ? e.message : String(e)
    }`;
    console.warn(`[instagram] ${motivo}`);
    return sinPerfil(motivo);
  }
}

/**
 * El @usuario de la cuenta de Instagram de la marca, para mostrarlo en la
 * bandeja (17/12/2026). Ver `meta/cuentaDeLaMarca.ts`.
 *
 * Con Facebook Login la variable guarda el id de la PÁGINA (ver
 * `hayInstagram`), y el @usuario se lee de su cuenta de Instagram vinculada.
 * Con Instagram Business Login el token es de la cuenta y alcanza con `/me`.
 * Si la variable guardara el id de la cuenta de Instagram, el último intento
 * lo lee directo.
 */
export async function usuarioDeLaCuenta(): Promise<string | null> {
  const fijo = textoLimpio(env("INSTAGRAM_USUARIO"));
  if (fijo) return fijo.startsWith("@") ? fijo : `@${fijo}`;

  const token = env("INSTAGRAM_TOKEN");
  const cuenta = env("INSTAGRAM_ACCOUNT_ID");
  if (!token) return null;
  const servidor = base();

  const usuario = await preguntarConMemoria(`ig|${servidor}|${cuenta ?? "me"}`, async () => {
    if (servidor.includes("graph.instagram.com") || !cuenta) {
      return textoLimpio((await leerDeMeta(`${servidor}/me?fields=username`, token))?.username);
    }
    const pagina = await leerDeMeta(
      `${servidor}/${cuenta}?fields=instagram_business_account{username}`,
      token,
    );
    const vinculada = pagina?.instagram_business_account as Record<string, unknown> | undefined;
    return (
      textoLimpio(vinculada?.username) ??
      textoLimpio((await leerDeMeta(`${servidor}/${cuenta}?fields=username`, token))?.username)
    );
  });
  return usuario ? `@${usuario.replace(/^@/, "")}` : null;
}

/** Un chat de la carpeta de ocultas, tal como lo devuelve Meta. */
export interface ConversacionOculta {
  /** El IGSID de la persona. */
  igsid: string;
  usuario: string | null;
  mensajes: { mid: string; texto: string | null; deLaMarca: boolean; enviadoEn: Date }[];
}

/**
 * Las «solicitudes ocultas» de Instagram (17/12/2026): las conversaciones que
 * Instagram filtró como posible spam. Meta no avisa por el webhook cuando un
 * mensaje cae ahí, así que se las pide con la lista de conversaciones de la
 * carpeta `spam`.
 *
 * Ese parámetro (`folder`) está en la referencia de Meta sin valores
 * documentados; `spam` es el que reportan quienes lo usan. Si Meta lo rechaza,
 * se devuelve el error tal cual para dejarlo anotado: es la forma de saber,
 * sin adivinar, si Meta entrega las ocultas o no.
 */
export async function conversacionesOcultas(): Promise<{
  ok: boolean;
  conversaciones: ConversacionOculta[];
  error: string | null;
}> {
  const token = env("INSTAGRAM_TOKEN");
  const cuenta = env("INSTAGRAM_ACCOUNT_ID");
  if (!token) return { ok: false, conversaciones: [], error: "Falta INSTAGRAM_TOKEN en el servidor." };
  const servidor = base();
  const conInstagramLogin = servidor.includes("graph.instagram.com") || !cuenta;
  const quien = conInstagramLogin ? "me" : cuenta;

  try {
    // El id de la cuenta de Instagram de la marca, para saber qué mensajes
    // son nuestros y quién es la otra persona de cada chat.
    const propio = conInstagramLogin
      ? textoLimpio((await leerDeMeta(`${servidor}/me?fields=user_id`, token))?.user_id)
      : textoLimpio(
          ((await leerDeMeta(`${servidor}/${cuenta}?fields=instagram_business_account{id}`, token))
            ?.instagram_business_account as Record<string, unknown> | undefined)?.id,
        );

    const url =
      `${servidor}/${quien}/conversations?platform=instagram&folder=spam&limit=50` +
      `&fields=${encodeURIComponent("participants,updated_time,messages.limit(20){id,message,from,created_time}")}`;
    const r = await fetch(url, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    const cuerpo = (await r.json().catch(() => null)) as
      | { data?: unknown[]; error?: { code?: number; message?: string } }
      | null;
    if (!r.ok) {
      return {
        ok: false,
        conversaciones: [],
        error: `Meta contestó ${r.status}: ${cuerpo?.error?.message ?? "sin detalle"}`,
      };
    }

    const salida: ConversacionOculta[] = [];
    for (const crudo of cuerpo?.data ?? []) {
      const c = (crudo ?? {}) as Record<string, unknown>;
      const participantes = ((c.participants as Record<string, unknown> | undefined)?.data ?? []) as Record<
        string,
        unknown
      >[];
      const otro = participantes.find((p) => textoLimpio(p.id) && textoLimpio(p.id) !== propio);
      const igsid = textoLimpio(otro?.id);
      if (!igsid) continue;

      const mensajes = (((c.messages as Record<string, unknown> | undefined)?.data ?? []) as Record<string, unknown>[])
        .map((m) => {
          const de = textoLimpio((m.from as Record<string, unknown> | undefined)?.id);
          const mid = textoLimpio(m.id);
          const cuando = textoLimpio(m.created_time);
          return mid
            ? {
                mid,
                texto: textoLimpio(m.message),
                deLaMarca: de != null && de !== igsid,
                enviadoEn: cuando ? new Date(cuando) : new Date(),
              }
            : null;
        })
        .filter((m): m is NonNullable<typeof m> => m != null)
        // Meta las da de la más nueva a la más vieja; se guardan en orden.
        .sort((a, b) => a.enviadoEn.getTime() - b.enviadoEn.getTime());

      salida.push({ igsid, usuario: textoLimpio(otro?.username), mensajes });
    }
    return { ok: true, conversaciones: salida, error: null };
  } catch (e) {
    return {
      ok: false,
      conversaciones: [],
      error: `No se pudo hablar con Meta: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}
