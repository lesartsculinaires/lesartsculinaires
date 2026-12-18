"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";

import {
  descartarBorrador,
  mandarTanda,
  prepararEnvio,
  quedarmeConLasRespuestas,
  type Preparado,
} from "@/app/envios-actions";
import { useMarca } from "@/components/marca/MarcaContexto";
import { useEnviosEnSegundoPlanoSiHay } from "@/components/envios/EnviosEnSegundoPlano";
import { ImagenDeEncabezado } from "@/components/ui/ImagenDeEncabezado";
import { aprobadas } from "@/components/ui/SelectorPlantilla";
import { MARGEN, POR_QUE, TOPE_DIARIO, cuantosQuedan, type Valor } from "@/lib/envios";
import { T } from "@/lib/theme";
import { conValores } from "@/lib/whatsapp/huecos";
import { pedidosDe, repartirValores } from "@/lib/whatsapp/piezas";
import type { Plantilla } from "@/lib/types";

/**
 * Mandarle una plantilla a los leads seleccionados.
 *
 * ============================================================================
 * TRES PASOS, Y NINGUNO SOBRA
 * ============================================================================
 *
 *   1. A QUIÉNES     Se arma la lista en el servidor y se muestra a quién se
 *                    le va a escribir y a quién NO. «Se van a mandar 240 de
 *                    300» es un número que no se puede revisar; con el detalle
 *                    —sesenta sin teléfono, cuatro que pidieron que no les
 *                    escriban— quien manda puede decidir si eso está bien.
 *
 *   2. QUÉ           Sólo plantillas aprobadas por Meta. Es lo único que
 *                    WhatsApp deja mandarle a alguien que no escribió en las
 *                    últimas 24 horas, y un envío masivo por definición le
 *                    llega a gente fuera de esa ventana.
 *
 *   3. MANDAR        De a tandas, con la barra avanzando. La pantalla llama
 *                    una vez por tanda: una función de Netlify tiene diez
 *                    segundos y trescientos mensajes no entran.
 *
 * ============================================================================
 * EL NOMBRE DE CADA QUIEN
 * ============================================================================
 *
 * Cada hueco de la plantilla se llena con un texto fijo para todos, o con el
 * nombre de la persona. Lo segundo es lo que hace que un envío masivo no se
 * lea como un envío masivo, y es lo que la escuela no podía hacer: su
 * plantilla tiene un hueco para el nombre y hasta ahora no había forma de
 * llenarlo con trescientos nombres distintos.
 */
export function EnvioMasivo({
  oportunidadIds,
  plantillas,
  accent,
  onCerrar,
  onListo,
  atiendoPorOmision = "asesora",
}: {
  /** Los leads marcados en la tabla. */
  oportunidadIds: number[];
  plantillas: Plantilla[];
  accent: string;
  onCerrar: () => void;
  /** Terminó: hay que releer los datos. */
  onListo: (resumen: string) => void;
  /** Con qué opción abre «¿Quién atiende las respuestas?». Académico: «yo». */
  atiendoPorOmision?: "asesora" | "yo";
}) {
  const marca = useMarca();
  const segundoPlano = useEnviosEnSegundoPlanoSiHay();
  const [nombre, setNombre] = useState(
    `Envío del ${new Date().toLocaleDateString("es-SV", { day: "2-digit", month: "long" })}`,
  );
  const [paso, setPaso] = useState<"nombrar" | "revisar" | "mandando">("nombrar");
  const [prep, setPrep] = useState<Preparado | null>(null);
  const [elegida, setElegida] = useState("");
  const [valores, setValores] = useState<Valor[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [avance, setAvance] = useState({ hechos: 0, fallidos: 0, total: 0 });
  /**
   * Cómo terminó, para decirlo al cerrar.
   *
   * Se guarda en vez de avisarle al padre apenas termina el bucle, y ahí está
   * la diferencia: el padre cierra la ventana cuando se le avisa, así que
   * avisarle al terminar hacía desaparecer la pantalla justo cuando aparecía
   * el resultado. Con un error —el token vencido, por ejemplo— eso dejaba a la
   * persona sin saber por qué no salió nada.
   */
  const [resumen, setResumen] = useState<string | null>(null);
  const corriendo = useRef(false);
  /**
   * Quién atiende las respuestas. Por omisión, como siempre: la asesora de cada
   * lead. «Yo» es para el área académica —ver `quedarmeConLasRespuestas`—.
   */
  const [atiendo, setAtiendo] = useState<"asesora" | "yo">(atiendoPorOmision);
  /** Cómo quedó el reparto de «Las atiendo yo», para decirlo mientras sale. */
  const [atendidas, setAtendidas] = useState<string | null>(null);

  /*
   * Cerrar sin mandar tira el borrador (29/10/2026).
   *
   * «Ver a quiénes les llega» ya dejó el envío armado en la base. Si la
   * ventana se cierra antes de mandar, ese borrador no sirve y quedaba en
   * Envíos como «sin mandar». Una vez que empezó a salir no se toca: ahí es
   * un envío de verdad, aunque quede a medias.
   */
  const cerrar = () => {
    if (prep?.envioId && paso === "revisar") void descartarBorrador(prep.envioId).catch(() => {});
    onCerrar();
  };

  const listas = aprobadas(plantillas);
  const plantilla = listas.find((p) => p.id === elegida) ?? null;
  /*
   * Todo lo que la plantilla pide, no sólo los huecos del texto.
   *
   * Antes era `huecosDe(plantilla.cuerpo)`: sólo el cuerpo. Una plantilla con
   * encabezado —o con un botón de dirección con parte variable— exige esas
   * piezas en CADA envío, y sin pedirlas el envío salía incompleto y Meta lo
   * rechazaba entero con «falta un parámetro», sin decir cuál. Es lo que tumbó
   * la primera campaña de la escuela.
   */
  const huecos = plantilla ? pedidosDe(plantilla.pide) : [];

  /*
   * Al cambiar de plantilla se rearman las casillas.
   *
   * El primer hueco DEL CUERPO se propone con el nombre del cliente, que es lo
   * que lleva en casi todas las plantillas de esta escuela. Los del encabezado
   * y los botones no: ahí «el nombre del cliente» casi nunca es lo que va, y en
   * una dirección de imagen no significa nada.
   */
  useEffect(() => {
    const nuevos = plantilla ? pedidosDe(plantilla.pide) : [];
    const primeroDelCuerpo = nuevos.findIndex((h) => h.pieza === "cuerpo");
    setValores(
      nuevos.map((_, i) => (i === primeroDelCuerpo ? { de: "nombre" } : { de: "texto", texto: "" })),
    );
    // Depende del id y no del arreglo: `huecos` se recalcula en cada pintada.
  }, [elegida]); // eslint-disable-line react-hooks/exhaustive-deps

  /*
   * Las opcionales no frenan la campaña.
   *
   * Hoy es una sola: la imagen del encabezado cuando Meta ya tiene una
   * aprobada. Dejándola vacía se manda ésa, así que exigirla dejaba el botón
   * apagado para una plantilla que se puede mandar tal cual.
   */
  const completa =
    plantilla != null &&
    valores.length === huecos.length &&
    valores.every(
      (v, i) => huecos[i]?.opcional || v.de === "nombre" || v.texto.trim() !== "",
    );

  /*
   * Cuántas conversaciones quedan hoy, y si esta campaña se pasa.
   *
   * `mandadosHoy` cuenta TODO lo que salió del número —campañas y chat
   * normal—, porque Meta cuenta lo mismo: el tope es de conversaciones
   * iniciadas por la empresa, venga de donde venga.
   */
  const quedanHoy = cuantosQuedan(prep?.tope ?? TOPE_DIARIO, prep?.mandadosHoy ?? 0);
  const seDesborda = prep != null && prep.van > quedanHoy;

  const preparar = async () => {
    setError(null);
    const r = await prepararEnvio(oportunidadIds, nombre);
    setPrep(r);
    if (!r.ok) {
      setError(r.error);
      // Si igual devolvió el detalle de descartes, se muestra: es la
      // explicación de por qué no queda nadie.
      if (r.fuera.length > 0) setPaso("revisar");
      return;
    }
    setPaso("revisar");
  };

  /**
   * Manda, tanda tras tanda, hasta que no queden.
   *
   * El bucle vive acá y no en el servidor porque una función tiene diez
   * segundos. Cada vuelta es una llamada corta; si el navegador se cierra a la
   * mitad, lo que salió salió y lo que falta queda en «pendiente» para
   * reanudar.
   */
  const mandar = async () => {
    if (!prep?.envioId || !plantilla || corriendo.current) return;
    corriendo.current = true;
    setPaso("mandando");
    setError(null);
    setAvance({ hechos: 0, fallidos: 0, total: prep.van });

    let hechos = 0;
    let fallidos = 0;
    /*
     * Cuántas quedan hoy, congelado al arrancar.
     *
     * El bucle SE PARA acá, y no sólo lo avisa la pantalla: mandar de más no
     * da un error claro —Meta empieza a rechazar y la calificación del número
     * baja— así que el corte tiene que estar en el código y no en la buena
     * memoria de quien lanza la campaña.
     *
     * Lo que no sale queda «pendiente» en el mismo envío, con los
     * destinatarios ya anotados, así que mañana se reanuda sin volver a
     * elegir a nadie ni arriesgar escribirle dos veces al mismo.
     */
    const topeDeHoy = quedanHoy;
    let cortadoPorElTope = false;
    /** Se cortó la comunicación con el servidor, no el envío. */
    let seCorto = false;

    /*
     * «Las atiendo yo» se resuelve ANTES de mandar nada: así el hilo que abre
     * el envío ya nace a nombre de quien lo atiende, y si algo falla no salió
     * ningún mensaje y se puede volver a elegir.
     */
    let atencion = "";
    if (atiendo === "yo") {
      try {
        const a = await quedarmeConLasRespuestas(prep.envioId);
        if (!a.ok) {
          setError(a.error);
          setPaso("revisar");
          corriendo.current = false;
          return;
        }
        atencion =
          ` ${a.conmigo} ${a.conmigo === 1 ? "persona quedó" : "personas quedaron"} a tu nombre` +
          (a.conSuAsesora > 0
            ? `; ${a.conSuAsesora} ${a.conSuAsesora === 1 ? "sigue" : "siguen"} con su asesora.`
            : ".");
        setAtendidas(atencion.trim());
      } catch {
        setError("No se pudo dejar las respuestas a tu nombre. No salió ningún mensaje; probá de nuevo.");
        setPaso("revisar");
        corriendo.current = false;
        return;
      }
    }

    /*
     * En segundo plano (08/12/2026): el bucle pasa al administrador de envíos,
     * que vive en todo el CRM, y esta ventana se cierra. La barra queda abajo a
     * la derecha y en Envíos. Ver `EnviosEnSegundoPlano`.
     */
    if (segundoPlano) {
      const envioId = prep.envioId;
      const lanzado = segundoPlano.lanzar({
        envioId,
        nombre,
        total: prep.van,
        paso: () => mandarTanda(envioId, plantilla.id, valores),
        tope: topeDeHoy,
        nota: atencion.trim() || undefined,
      });
      corriendo.current = false;
      if (lanzado) {
        onListo(
          `«${nombre}» se está enviando en segundo plano: podés seguir trabajando. ` +
            "La barra queda abajo a la derecha y en Envíos; te avisamos al terminar.",
        );
      }
      return;
    }

    try {
      // Un tope de vueltas por si algo devolviera siempre lo mismo: sin esto,
      // un error que no avanza dejaría la pantalla girando para siempre.
      for (let vuelta = 0; vuelta < 500; vuelta++) {
        const r = await mandarTanda(prep.envioId, plantilla.id, valores);

        hechos += r.enviados;
        fallidos += r.fallidos;
        setAvance({ hechos, fallidos, total: prep.van });

        if (!r.ok) {
          setError(r.error);
          break;
        }
        if (r.faltan === 0) break;
        if (r.enviados === 0 && r.fallidos === 0) break;

        // Se corta ANTES de pedir la tanda siguiente. Puede pasarse por unos
        // pocos —la tanda es de veinte y no se parte— y para eso está el
        // margen del 10%.
        if (hechos >= topeDeHoy) {
          cortadoPorElTope = true;
          break;
        }
      }
    } catch (e) {
      /*
       * Una tanda que no contesta NO puede dejar la barra girando para siempre.
       *
       * ======================================================================
       * ESTO ES LO QUE VIO LA ESCUELA
       * ======================================================================
       *
       * Acá había un `try/finally` sin `catch`, así que una llamada que se
       * moría —la función pasada de tiempo, la pestaña suspendida, el wifi—
       * salía volando de esta función: sin mensaje, sin resumen y con el paso
       * en «mandando», que es el único en el que la ventana no se deja cerrar.
       * La campaña de 168 quedó con la barra en 13 y sin nada que apretar.
       *
       * El envío en sí estaba bien: cada destinatario se marca al salir, así
       * que lo que faltaba seguía en «pendiente». Lo único que faltaba era
       * DECIRLO, y decir dónde se sigue.
       */
      seCorto = true;
      setError(
        "Se cortó la comunicación con el servidor a la mitad del envío" +
          (e instanceof Error && e.message ? ` (${e.message})` : "") +
          ". Lo que salió, salió: nadie va a recibir dos veces.",
      );
    } finally {
      corriendo.current = false;
    }

    setResumen(
      `${hechos} ${hechos === 1 ? "mensaje enviado" : "mensajes enviados"}` +
        (fallidos > 0 ? `, ${fallidos} no llegaron` : "") +
        "." +
        (cortadoPorElTope
          ? " Se llegó al tope que Meta deja por día, así que el resto quedó" +
            " pendiente: volvé mañana y reanudá este mismo envío."
          : "") +
        (seCorto
          ? " El resto quedó pendiente: en Envíos, abrí esta campaña y apretá" +
            " «Seguir mandando»."
          : "") +
        atencion,
    );
  };

  return (
    <>
      <div
        onClick={paso === "mandando" ? undefined : cerrar}
        style={{ position: "fixed", inset: 0, background: "rgba(31,29,26,0.35)", zIndex: 90 }}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Escribirles por WhatsApp"
        style={{
          position: "fixed",
          top: "50%",
          left: "50%",
          transform: "translate(-50%, -50%)",
          width: "min(620px, calc(calc(100 * var(--vw, 1vw)) - 32px))",
          maxHeight: "calc(calc(100 * var(--vh, 1vh)) - 48px)",
          overflowY: "auto",
          padding: 22,
          background: T.paper,
          border: `1px solid ${T.border}`,
          borderRadius: 12,
          zIndex: 100,
          boxShadow: "0 12px 40px rgba(31,29,26,0.18)",
        }}
      >
        <p className="dsp" style={{ margin: "0 0 4px", fontSize: 17, fontWeight: 700 }}>
          Escribirles por WhatsApp
        </p>
        <p style={{ margin: "0 0 16px", fontSize: 12.5, color: T.muted, lineHeight: 1.55 }}>
          {oportunidadIds.length} {oportunidadIds.length === 1 ? "lead marcado" : "leads marcados"}.
          Sólo se puede con una plantilla aprobada por Meta: es lo único que WhatsApp deja
          mandarle a alguien que no escribió en las últimas 24 horas.
        </p>

        {/* ------------------------------------------------------- 1. nombrar */}
        {paso === "nombrar" && (
          <>
            <label style={{ display: "block", marginBottom: 16 }}>
              <span style={etiqueta}>Cómo se va a llamar esta campaña</span>
              <input
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder={`${marca.ejemploPrograma} — agosto`}
                style={campo}
              />
              <span style={{ display: "block", marginTop: 4, fontSize: 11, color: T.faint }}>
                Es para encontrarla después en Envíos, junto a sus resultados.
              </span>
            </label>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button type="button" onClick={cerrar} style={secundario}>
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void preparar()}
                style={principal(accent)}
              >
                Ver a quiénes les llega
              </button>
            </div>
          </>
        )}

        {/* ------------------------------------------------------- 2. revisar */}
        {paso === "revisar" && prep && (
          <>
            <div style={caja}>
              <p style={{ margin: "0 0 4px", fontSize: 14, fontWeight: 700, color: T.ink }}>
                Le llega a {prep.van} {prep.van === 1 ? "persona" : "personas"}
              </p>
              {/*
                El tope del día, con el número de verdad.

                Antes acá decía «Meta le pone un tope diario» sin decir cuál, y
                el cálculo que lo sabía —`cuantosQuedan`— estaba escrito pero no
                lo usaba nadie. Así que la pantalla avisaba de un límite que no
                mostraba y no hacía cumplir: se podía lanzar una campaña de mil
                y descubrir a la mitad que Meta empezó a rechazar.
              */}
              <p style={{ margin: "3px 0 0", fontSize: 11.5, color: T.muted }}>
                {prep.mandadosHoy > 0 && `Hoy ya salieron ${prep.mandadosHoy}. `}
                Quedan <strong>{Number.isFinite(quedanHoy) ? quedanHoy.toLocaleString("es-SV") : "sin tope"}</strong>
                {Number.isFinite(prep.tope) ? ` de las ${prep.tope.toLocaleString("es-SV")}` : ""}{" "}
                conversaciones que Meta deja iniciar por día, menos un{" "}
                {Math.round((1 - MARGEN) * 100)}% que se reserva para lo que salga por el
                chat normal.
              </p>

              {seDesborda && (
                <p
                  role="alert"
                  style={{
                    margin: "7px 0 0",
                    padding: "8px 10px",
                    fontSize: 11.5,
                    lineHeight: 1.5,
                    borderRadius: 6,
                    background: "#FFF6D6",
                    color: "#6B5200",
                  }}
                >
                  Esta campaña no entra hoy: son {prep.van} y quedan {quedanHoy}. Van a
                  salir {quedanHoy} y el resto queda pendiente; volvé mañana y seguí desde
                  el mismo envío, que se acuerda a quién ya le escribió. Pasarse del tope
                  no da un error claro: los mensajes empiezan a fallar y la calificación
                  del número baja.
                </p>
              )}
            </div>

            {/*
              Aviso, no descarte (29/10/2026): a quien ya recibió otro envío
              hace poco se le manda igual, venga de la base que venga.
            */}
            {prep.yaRecibieron.cuantos > 0 && (
              <div data-ya-recibieron style={{ ...caja, background: T.paper }}>
                <p style={{ margin: 0, fontSize: 12, lineHeight: 1.55, color: T.muted }}>
                  <strong style={{ color: T.ink }}>{prep.yaRecibieron.cuantos}</strong>{" "}
                  {prep.yaRecibieron.cuantos === 1 ? "ya recibió" : "ya recibieron"} otro envío en
                  los últimos 7 días ({prep.yaRecibieron.ejemplos.join(", ")}
                  {prep.yaRecibieron.cuantos > 3 ? "…" : ""}) y les llega igual. Meta limita
                  cuántas promociones recibe cada persona: si frena alguno, el resultado del
                  envío lo dice.
                </p>
              </div>
            )}

            {prep.fuera.length > 0 && (
              <div style={{ ...caja, background: "#FFF6D6", border: "1px solid #F0CE55" }}>
                <p style={{ margin: "0 0 6px", fontSize: 12.5, fontWeight: 600, color: "#6B5200" }}>
                  Quedan afuera {prep.fuera.reduce((a, f) => a + f.cuantos, 0)}
                </p>
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, lineHeight: 1.7, color: "#6B5200" }}>
                  {prep.fuera.map((f) => (
                    <li key={f.porque}>
                      <strong>{f.cuantos}</strong> {POR_QUE[f.porque]}
                      <span style={{ color: "#8A7020" }}> — {f.ejemplos.join(", ")}…</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {prep.van > 0 && (
              <>
                <label style={{ display: "block", marginBottom: 12 }}>
                  <span style={etiqueta}>Con qué plantilla</span>
                  <select
                    value={elegida}
                    onChange={(e) => setElegida(e.target.value)}
                    style={campo}
                  >
                    <option value="">Elegí una…</option>
                    {listas.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nombre} ({p.idioma})
                      </option>
                    ))}
                  </select>
                  {listas.length === 0 && (
                    <span style={{ display: "block", marginTop: 4, fontSize: 11.5, color: "#9E2F29" }}>
                      No hay ninguna plantilla aprobada. Se sincronizan desde el módulo
                      Plantillas.
                    </span>
                  )}
                </label>

                {plantilla &&
                  huecos.map((h, i) => (
                    <div key={`${h.pieza}-${i}`} style={{ marginBottom: 10 }}>
                      <span style={etiqueta}>{h.etiqueta}</span>
                      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                        {/*
                          En una dirección de archivo no hay nada que elegir.

                          «El nombre del cliente» no significa nada en el enlace
                          de una imagen, y ofrecerlo llevaría a mandar una
                          dirección que no existe.
                        */}
                        {h.esArchivo ? (
                          /*
                            Y se elige, no se escribe. Acá había una casilla de
                            enlace: pedía la dirección pública de la imagen, que
                            quien arma la campaña no tiene. Lo que tiene es el
                            archivo. Sube al bucket y lo que queda guardado en
                            `envios.valores` es la ruta; la dirección que ve Meta
                            se firma en cada tanda, del lado del servidor.
                          */
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <ImagenDeEncabezado
                              valor={valores[i]?.de === "texto" ? valores[i].texto : ""}
                              etiqueta={h.etiqueta}
                              plantillaId={plantilla.id}
                              yaAprobada={h.porOmision}
                              formato={h.formato}
                              onValor={(nuevo) =>
                                setValores((v) =>
                                  v.map((x, k) => (k === i ? { de: "texto", texto: nuevo } : x)),
                                )
                              }
                            />
                          </div>
                        ) : (
                          <>
                        <select
                          value={valores[i]?.de ?? "texto"}
                          onChange={(e) =>
                            setValores((v) =>
                              v.map((x, k) =>
                                k === i
                                  ? e.target.value === "nombre"
                                    ? { de: "nombre" }
                                    : { de: "texto", texto: "" }
                                  : x,
                              ),
                            )
                          }
                          style={{ ...campo, width: 190, flexShrink: 0 }}
                        >
                          <option value="nombre">El nombre del cliente</option>
                          <option value="texto">Un texto fijo</option>
                        </select>

                        {valores[i]?.de === "texto" && (
                          <input
                            value={valores[i].texto}
                            onChange={(e) =>
                              setValores((v) =>
                                v.map((x, k) =>
                                  k === i ? { de: "texto", texto: e.target.value } : x,
                                ),
                              )
                            }
                            placeholder="Lo que va en este hueco"
                            style={campo}
                          />
                        )}
                        </>
                        )}
                      </div>
                    </div>
                  ))}

                {plantilla && (
                  <>
                    <p style={etiqueta}>Cómo le va a llegar</p>
                    <p
                      style={{
                        margin: "0 0 14px",
                        padding: "10px 12px",
                        fontSize: 12.5,
                        lineHeight: 1.55,
                        whiteSpace: "pre-wrap",
                        background: T.surface,
                        border: `1px solid ${T.border}`,
                        borderRadius: 8,
                      }}
                    >
                      {/*
                        La vista previa es del CUERPO, así que sólo se le pasan
                        sus valores. Con la lista plana, un encabezado con hueco
                        correría todo un lugar y la previa mostraría el dato del
                        encabezado dentro del texto.
                      */}
                      {conValores(
                        plantilla.cuerpo,
                        repartirValores(
                          plantilla.pide,
                          valores.map((v) => (v.de === "nombre" ? "María" : v.texto)),
                        ).cuerpo,
                      )}
                    </p>
                    {valores.some((v) => v.de === "nombre") && (
                      <p style={{ margin: "-10px 0 14px", fontSize: 11, color: T.faint }}>
                        «María» es un ejemplo: a cada quien le va a llegar con su propio
                        nombre de pila.
                      </p>
                    )}
                  </>
                )}
              </>
            )}

            {prep.van > 0 && prep.puedeAtender && (
              <fieldset data-quien-atiende style={{ ...caja, margin: "0 0 14px" }}>
                <legend style={{ ...etiqueta, padding: 0 }}>¿Quién atiende las respuestas?</legend>
                {([
                  [
                    "asesora",
                    "La asesora de cada lead",
                    "Como siempre: el chat queda con la asesora del lead, y los que no tienen quedan sin asignar.",
                  ],
                  [
                    "yo",
                    "Las atiendo yo",
                    "Quienes no tienen asesora activa quedan a tu nombre, el lead y el chat. Los que ya tienen un lead abierto con una asesora siguen con ella; los ves con el filtro «Envío masivo» del Inbox.",
                  ],
                ] as const).map(([valor, titulo, detalle]) => (
                  <label
                    key={valor}
                    style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 6, cursor: "pointer" }}
                  >
                    <input
                      type="radio"
                      name="quien-atiende"
                      checked={atiendo === valor}
                      onChange={() => setAtiendo(valor)}
                      style={{ marginTop: 3 }}
                    />
                    <span style={{ fontSize: 12.5, lineHeight: 1.45, color: T.ink }}>
                      <strong>{titulo}.</strong> <span style={{ color: T.muted }}>{detalle}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
            )}

            {error && <p style={malo}>{error}</p>}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button type="button" onClick={cerrar} style={secundario}>
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void mandar()}
                disabled={!completa || prep.van === 0}
                style={{
                  ...principal(accent),
                  background: completa && prep.van > 0 ? accent : T.border,
                  color: completa && prep.van > 0 ? "#fff" : T.faint,
                }}
              >
                Mandar a {prep.van}
              </button>
            </div>
          </>
        )}

        {/* ------------------------------------------------------- 3. mandando */}
        {paso === "mandando" && (
          <>
            <p style={{ margin: "0 0 10px", fontSize: 13.5, color: T.ink }}>
              {resumen != null
                ? error
                  ? "Se cortó."
                  : "Listo."
                : `Mandando… ${avance.hechos + avance.fallidos} de ${avance.total}`}
            </p>
            <div style={{ height: 10, borderRadius: 5, background: T.border, overflow: "hidden" }}>
              <div
                style={{
                  width: `${Math.round(
                    ((avance.hechos + avance.fallidos) / Math.max(avance.total, 1)) * 100,
                  )}%`,
                  height: "100%",
                  background: accent,
                  transition: "width .2s",
                }}
              />
            </div>
            <p style={{ margin: "10px 0 0", fontSize: 12, color: T.muted }}>
              {avance.hechos} enviados
              {avance.fallidos > 0 && `, ${avance.fallidos} no llegaron`}
            </p>
            {atendidas && (
              <p data-atendidas style={{ margin: "6px 0 0", fontSize: 12, color: T.muted }}>
                Respuestas: {atendidas}
              </p>
            )}
            <p style={{ margin: "10px 0 0", fontSize: 11.5, color: T.faint, lineHeight: 1.55 }}>
              No cierres esta ventana. Si se corta, lo que salió no se vuelve a mandar: el
              envío se puede reanudar desde donde quedó.
            </p>

            {error && <p style={malo}>{error}</p>}

            {resumen != null && (
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
                <button
                  type="button"
                  onClick={() => onListo(resumen)}
                  style={principal(accent)}
                >
                  Cerrar
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}

const etiqueta: CSSProperties = {
  display: "block",
  marginBottom: 4,
  fontSize: 11,
  fontWeight: 600,
  color: T.muted,
};

const campo: CSSProperties = {
  width: "100%",
  height: 32,
  padding: "0 9px",
  fontSize: 13,
  border: `1px solid ${T.border}`,
  borderRadius: 7,
  background: T.surface,
  color: T.ink,
};

const caja: CSSProperties = {
  padding: "11px 13px",
  marginBottom: 14,
  borderRadius: 8,
  background: T.surface,
  border: `1px solid ${T.border}`,
};

const secundario: CSSProperties = {
  fontSize: 13,
  color: T.muted,
  padding: "0 10px",
};

const principal = (accent: string): CSSProperties => ({
  height: 36,
  padding: "0 18px",
  fontSize: 13,
  fontWeight: 600,
  borderRadius: 7,
  background: accent,
  color: "#fff",
});

const malo: CSSProperties = {
  margin: "0 0 14px",
  padding: "10px 13px",
  fontSize: 12.5,
  lineHeight: 1.5,
  borderRadius: 7,
  background: "#F7EBE9",
  color: "#8C3B2F",
};
