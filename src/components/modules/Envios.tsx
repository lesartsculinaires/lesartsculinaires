"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import { cancelarEnvio, reanudarTanda } from "@/app/envios-actions";
import { BarraDeEnvio, useEnviosEnSegundoPlanoSiHay } from "@/components/envios/EnviosEnSegundoPlano";
import { LimiteDeMeta } from "@/components/envios/LimiteDeMeta";
import { T } from "@/lib/theme";
import { comoSeLlama } from "@/lib/envios";
import { conValores } from "@/lib/whatsapp/huecos";
import { repartirValores } from "@/lib/whatsapp/piezas";
import type { Envio } from "@/lib/supabase/envios";
import { enSalvador } from "@/lib/format";

/**
 * Los envíos masivos y cómo les fue.
 *
 * ============================================================================
 * LO QUE ESTA PANTALLA TIENE QUE CONTESTAR
 * ============================================================================
 *
 * La escuela lo pidió así: «un total análisis y métricas de quiénes
 * contestaron a ese mensaje masivo». Una campaña se juzga por una sola cosa
 * —cuánta gente contestó— y todo lo demás está para explicar ese número
 * cuando es bajo:
 *
 *   NO LLEGÓ            teléfonos malos, números sin WhatsApp. Se arregla
 *                       limpiando la base.
 *   LLEGÓ Y NO SE LEYÓ  la hora a la que se mandó, o el mensaje no interesó
 *                       lo suficiente ni para abrirlo.
 *   SE LEYÓ Y NO CONTESTÓ  el mensaje no pedía nada, o pedía demasiado.
 *
 * Son tres problemas distintos con tres soluciones distintas, y un número solo
 * de «respuestas» no los separa.
 *
 * ============================================================================
 * EL EMBUDO BAJA SIEMPRE
 * ============================================================================
 *
 * Cada número incluye a los que avanzaron más: quien contestó también está
 * contado en «entregado» y en «leído». Sin eso, un envío que anduvo bien
 * mostraría «2 entregados» —los únicos que no avanzaron— y parecería un
 * desastre. La explicación de por qué está en `@/lib/supabase/envios`.
 */

export function Envios({
  envios,
  faltaMigracion,
  accent,
  onRefrescar,
}: {
  envios: Envio[];
  faltaMigracion: boolean;
  accent: string;
  onRefrescar: () => void;
}) {
  const [abierto, setAbierto] = useState<number | null>(null);
  const segundoPlano = useEnviosEnSegundoPlanoSiHay();

  /*
   * Mientras haya una campaña mandándose —en esta pestaña o en otra
   * computadora— la lista se refresca sola cada cinco segundos, para que la
   * barra avance sin tocar nada.
   */
  const hayEnCurso =
    envios.some((e) => e.estado === "enviando" && e.pendientes > 0) ||
    (segundoPlano?.envios.some((x) => x.estado === "mandando") ?? false);
  const refrescar = useRef(onRefrescar);
  refrescar.current = onRefrescar;
  useEffect(() => {
    if (!hayEnCurso) return;
    const reloj = window.setInterval(() => refrescar.current(), 5000);
    return () => window.clearInterval(reloj);
  }, [hayEnCurso]);

  if (faltaMigracion) {
    return (
      <p style={aviso}>
        Los envíos masivos todavía no tienen sus tablas. Corré{" "}
        <code>supabase/migrations/20261014120000_envios_masivos.sql</code> en Supabase →
        SQL Editor y recargá.
      </p>
    );
  }

  if (envios.length === 0) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <LimiteDeMeta />
      <div style={{ ...aviso, background: T.surface, color: T.muted }}>
        <p style={{ margin: "0 0 8px", fontSize: 13.5, fontWeight: 600, color: T.ink }}>
          Todavía no se mandó ninguna campaña.
        </p>
        <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.6 }}>
          Los envíos se arman desde <strong>Clientes</strong>: se filtra a quién se le
          quiere escribir —por programa, por etapa, por vendedor—, se marcan las filas
          con la casilla y aparece el botón «Escribirles por WhatsApp».
        </p>
        <p style={{ margin: "8px 0 0", fontSize: 12, lineHeight: 1.6, color: T.faint }}>
          Se arma desde ahí y no desde acá a propósito: elegir a quién escribirle es un
          trabajo de filtrar, y esos filtros ya están en Clientes. Repetirlos en otra
          pantalla sería mantener dos buscadores que se van a ir pareciendo cada vez
          menos.
        </p>
      </div>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <LimiteDeMeta />
      {envios.map((e) => (
        <Tarjeta
          key={e.id}
          envio={e}
          accent={accent}
          abierto={abierto === e.id}
          onAbrir={() => setAbierto(abierto === e.id ? null : e.id)}
          onRefrescar={onRefrescar}
        />
      ))}
    </div>
  );
}

function Tarjeta({
  envio: e,
  accent,
  abierto,
  onAbrir,
  onRefrescar,
}: {
  envio: Envio;
  accent: string;
  abierto: boolean;
  onAbrir: () => void;
  onRefrescar: () => void;
}) {
  const [cancelando, setCancelando] = useState(false);
  const [siguiendo, setSiguiendo] = useState<{ hechos: number; fallidos: number } | null>(null);
  const [resultado, setResultado] = useState<string | null>(null);
  const corriendo = useRef(false);
  const segundoPlano = useEnviosEnSegundoPlanoSiHay();
  const vivo = segundoPlano?.enCurso(e.id) ?? null;
  const mandandoAca = vivo?.estado === "mandando";

  /** De los que recibieron, cuántos contestaron. */
  const tasa = useMemo(() => {
    if (e.entregados === 0) return null;
    return Math.round((e.respondieron / e.entregados) * 100);
  }, [e.entregados, e.respondieron]);

  const enCurso = e.estado === "enviando" && e.pendientes > 0;

  /**
   * Seguir mandando los que quedaron pendientes.
   *
   * ==========================================================================
   * POR QUÉ ESTE BOTÓN NO EXISTÍA, Y POR QUÉ TENÍA QUE EXISTIR
   * ==========================================================================
   *
   * Porque el bucle vive en el navegador de quien lanzó la campaña, así que
   * cualquier cosa que le pase a esa pestaña la deja detenida: cerrarla, que se
   * duerma la computadora, el wifi, o una tanda que se pasó de los diez
   * segundos que da Netlify. El diseño ya contemplaba eso —cada destinatario se
   * marca al salir y el resto queda en «pendiente»—, pero desde acá lo único
   * que se podía hacer era FRENAR.
   *
   * A la escuela le pasó: una campaña de 168 quedó en 13, con 155 «por salir» y
   * ningún botón para continuar. La única salida visible era cancelarla y armar
   * otra, o sea volver a elegir a mano a los 155 y arriesgarse a escribirle dos
   * veces a los 13.
   *
   * ==========================================================================
   * NO VUELVE A PREGUNTAR NADA
   * ==========================================================================
   *
   * La plantilla, los valores y los destinatarios salen del envío guardado. No
   * hay forma de que «seguir» termine mandándole a alguien distinto, ni con
   * otro texto, del que se aprobó cuando se armó la campaña.
   */
  const seguir = async () => {
    // En segundo plano, igual que al lanzar la campaña (08/12/2026).
    if (segundoPlano) {
      segundoPlano.lanzar({
        envioId: e.id,
        nombre: e.nombre,
        total: e.pendientes,
        paso: () => reanudarTanda(e.id),
        alTerminar: onRefrescar,
      });
      return;
    }
    if (corriendo.current) return;
    corriendo.current = true;
    setResultado(null);
    setSiguiendo({ hechos: 0, fallidos: 0 });

    let hechos = 0;
    let fallidos = 0;
    let dicho: string | null = null;

    try {
      // El mismo tope de vueltas que la ventana de envío: si algo devolviera
      // siempre lo mismo, esto giraría para siempre.
      for (let vuelta = 0; vuelta < 500; vuelta++) {
        const r = await reanudarTanda(e.id);

        hechos += r.enviados;
        fallidos += r.fallidos;
        setSiguiendo({ hechos, fallidos });

        /*
         * El tope del día lo pone el servidor, no esta cuenta.
         *
         * Cuando se llega, `reanudarTanda` contesta que no con el motivo, y por
         * acá se muestra. Repetir la resta en la pantalla sería un segundo
         * lugar donde equivocarse, y el que manda de verdad es el otro.
         */
        if (!r.ok) {
          dicho = r.error;
          break;
        }
        if (r.faltan === 0) break;
        if (r.enviados === 0 && r.fallidos === 0) break;
      }
    } catch (err) {
      // Igual que en la ventana de envío: una llamada que se muere no puede
      // dejar esto girando sin decir nada.
      dicho =
        "Se cortó la comunicación con el servidor" +
        (err instanceof Error && err.message ? ` (${err.message})` : "") +
        ". Lo que salió, salió: apretá de nuevo y sigue desde donde quedó.";
    } finally {
      corriendo.current = false;
      setSiguiendo(null);
    }

    setResultado(
      `${hechos} ${hechos === 1 ? "mensaje enviado" : "mensajes enviados"}` +
        (fallidos > 0 ? `, ${fallidos} no llegaron` : "") +
        "." +
        (dicho ? ` ${dicho}` : ""),
    );
    onRefrescar();
  };

  return (
    <div
      style={{
        background: T.surface,
        border: `1px solid ${T.border}`,
        borderRadius: 10,
        overflow: "hidden",
      }}
    >
      <button
        type="button"
        onClick={onAbrir}
        className="row"
        style={{
          display: "block",
          width: "100%",
          textAlign: "left",
          padding: "13px 16px",
          background: "transparent",
        }}
      >
        <span style={{ display: "flex", alignItems: "baseline", gap: 9, flexWrap: "wrap" }}>
          <span className="dsp" style={{ fontSize: 15, fontWeight: 700, color: T.ink }}>
            {e.nombre}
          </span>
          <span className="pill" style={pastilla(e.estado, accent)}>
            {COMO_SE_DICE[e.estado] ?? e.estado}
          </span>
          {e.plantillaNombre && (
            <span className="mono" style={{ fontSize: 11, color: T.faint }}>
              {e.plantillaNombre}
            </span>
          )}
          <span style={{ flex: 1 }} />
          <span className="mono" style={{ fontSize: 11, color: T.faint }}>
            {cuando(e.creadoEn)}
          </span>
        </span>

        {/*
          El embudo, en una línea.

          «De 300 se entregaron 288, se leyeron 210 y contestaron 34» se lee de
          corrido y dice dónde se cayó. Cuatro números sueltos con sus rótulos
          ocuparían el doble y habría que compararlos a ojo.
        */}
        <span
          style={{
            display: "flex",
            gap: 14,
            marginTop: 7,
            fontSize: 12.5,
            color: T.muted,
            flexWrap: "wrap",
          }}
        >
          <Dato n={e.total} que="destinatarios" />
          <Dato n={e.entregados} que="entregados" />
          <Dato n={e.leidos} que="leídos" />
          <Dato n={e.respondieron} que="contestaron" fuerte accent={accent} />
          {tasa != null && (
            <span style={{ color: T.faint }}>
              ({tasa}% de los que recibieron)
            </span>
          )}
          {e.fallidos > 0 && <Dato n={e.fallidos} que="no llegaron" malo />}
          {enCurso && <Dato n={e.pendientes} que="por salir" />}
        </span>
        {/*
          La barra del envío en curso (08/12/2026), la misma que queda abajo a
          la derecha. Con el envío corriendo en esta pestaña usa su cuenta en
          vivo; si no —otra pestaña, otra computadora— la de la base.
        */}
        {(enCurso || mandandoAca) && (
          <span data-progreso-envio={e.id} style={{ display: "block", marginTop: 9 }}>
            {mandandoAca && vivo ? (
              <>
                <BarraDeEnvio hechos={vivo.hechos} fallidos={vivo.fallidos} total={vivo.total} color={accent} />
                <span style={{ display: "block", marginTop: 4, fontSize: 11.5, color: T.muted }}>
                  Enviando en segundo plano: {vivo.hechos + vivo.fallidos} de {vivo.total}
                </span>
              </>
            ) : (
              <>
                <BarraDeEnvio hechos={e.total - e.pendientes - e.fallidos - e.omitidos} fallidos={e.fallidos} total={e.total - e.omitidos} color={accent} />
                <span style={{ display: "block", marginTop: 4, fontSize: 11.5, color: T.muted }}>
                  {e.total - e.pendientes - e.omitidos} de {e.total - e.omitidos} procesados · faltan {e.pendientes}
                </span>
              </>
            )}
          </span>
        )}
      </button>

      {abierto && (
        <div style={{ padding: "0 16px 14px", borderTop: `1px solid ${T.border}` }}>
          {e.cuerpo && (
            <>
              <p style={titulito}>Lo que se mandó</p>
              <p
                style={{
                  margin: "0 0 12px",
                  padding: "10px 12px",
                  fontSize: 12.5,
                  lineHeight: 1.55,
                  whiteSpace: "pre-wrap",
                  background: T.paper,
                  borderRadius: 8,
                  color: T.ink,
                }}
              >
                {/* Con un nombre de ejemplo: la plantilla cruda con «{{1}}» a
                    la vista no se parece a lo que recibió nadie. */}
                {/* Sólo los valores del cuerpo: `e.valores` es la lista plana
                    con el encabezado y los botones adentro. */}
                {conValores(
                  e.cuerpo,
                  repartirValores(
                    e.pide,
                    e.valores.map((v) => (v.de === "nombre" ? "María" : v.texto)),
                  ).cuerpo,
                )}
              </p>
              {e.valores.some((v) => v.de === "nombre") && (
                <p style={{ margin: "-8px 0 12px", fontSize: 11, color: T.faint }}>
                  «María» es un ejemplo: a cada quien le llegó con su propio nombre.
                </p>
              )}
              {e.valores.length > 0 && (
                <p style={{ margin: "-8px 0 12px", fontSize: 11, color: T.faint }}>
                  Datos: {e.valores.map(comoSeLlama).join(" · ")}
                </p>
              )}
            </>
          )}

          <p style={titulito}>Cómo le fue</p>
          <Barra envio={e} accent={accent} />

          {enCurso && (
            <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
              {/*
                «Seguir» primero y con el color de la marca: es lo que casi
                siempre se quiere. Una campaña detenida a la mitad lo está
                porque se cortó algo, no porque alguien haya decidido pararla; y
                de las dos, la que no se puede deshacer es frenar.
              */}
              <button
                type="button"
                data-seguir-envio={e.id}
                onClick={() => void seguir()}
                disabled={siguiendo != null || mandandoAca || cancelando}
                style={{
                  height: 30,
                  padding: "0 12px",
                  fontSize: 12.5,
                  fontWeight: 600,
                  borderRadius: 6,
                  border: `1px solid ${accent}`,
                  background: siguiendo != null || mandandoAca ? T.surface : accent,
                  color: siguiendo != null || mandandoAca ? T.muted : "#fff",
                  cursor: siguiendo != null || mandandoAca ? "wait" : "pointer",
                }}
              >
                {mandandoAca
                  ? "Enviando en segundo plano…"
                  : siguiendo != null
                    ? `Mandando… ${siguiendo.hechos} de ${e.pendientes}`
                    : `Seguir mandando: faltan ${e.pendientes}`}
              </button>

              <button
                type="button"
                onClick={() => {
                  setCancelando(true);
                  void cancelarEnvio(e.id).then(() => {
                    setCancelando(false);
                    onRefrescar();
                  });
                }}
                disabled={cancelando || siguiendo != null}
                style={{
                  height: 30,
                  padding: "0 12px",
                  fontSize: 12.5,
                  borderRadius: 6,
                  border: `1px solid ${T.border}`,
                  background: T.surface,
                  color: "#9E2F29",
                  cursor: cancelando ? "wait" : "pointer",
                }}
              >
                {cancelando ? "Frenando…" : "Frenar"}
              </button>
            </div>
          )}

          {resultado && (
            <p
              data-aviso-envio
              style={{ margin: "10px 0 0", fontSize: 12.5, lineHeight: 1.55, color: T.muted }}
            >
              {resultado}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Cómo le fue al envío, en porcentajes.
 *
 * ============================================================================
 * POR QUÉ EL PORCENTAJE Y NO SÓLO EL NÚMERO
 * ============================================================================
 *
 * Porque «210 leídos» no dice si el envío fue bueno. Sobre 300 es muy bueno;
 * sobre 2.000, malo. La escuela pidió verlo «de una manera más gráfica y
 * visual, para entender si fue efectivo el envío», y eso es exactamente lo que
 * falta cuando hay cuatro números sueltos: el término de comparación.
 *
 * ============================================================================
 * TODO SE MIDE SOBRE LOS QUE RECIBIERON, NO SOBRE EL TOTAL
 * ============================================================================
 *
 * Es la decisión que hace que estos números signifiquen algo. Si de 300 se
 * entregaron 100 y lo leyeron 80, la tasa de lectura es 80% —de los que lo
 * recibieron, casi todos lo abrieron— y no 27%. Medir sobre el total mezcla dos
 * cosas distintas: cuántos teléfonos servían, que es un problema de la base, y
 * cuánto interesó el mensaje, que es lo que se quiere saber acá.
 *
 * La entrega sí se mide sobre el total, porque eso es justamente lo que mide:
 * cuántos de los que se intentó llegaron.
 */
function Barra({ envio: e, accent }: { envio: Envio; accent: string }) {
  /*
   * La base de cada porcentaje.
   *
   * `entregados` cuando lo hay. Cuando no llegó ninguno —lo que le pasó a la
   * escuela— dividir por cero daría NaN en pantalla, así que esas filas se
   * muestran en cero: es la verdad, no hubo a quién leerle nada.
   */
  const recibieron = Math.max(e.entregados, 0);
  const pct = (n: number, sobre: number) =>
    sobre > 0 ? Math.round((n / sobre) * 100) : 0;

  const filas: {
    que: string;
    n: number;
    porcentaje: number;
    sobre: string;
    color: string;
  }[] = [
    {
      que: "Llegaron al teléfono",
      n: e.entregados,
      porcentaje: pct(e.entregados, e.total),
      sobre: "de los que se mandaron",
      color: "#B8C4DC",
    },
    {
      que: "Lo abrieron",
      n: e.leidos,
      porcentaje: pct(e.leidos, recibieron),
      sobre: "de los que lo recibieron",
      color: "#8FA3C8",
    },
    {
      que: "Contestaron",
      n: e.respondieron,
      porcentaje: pct(e.respondieron, recibieron),
      sobre: "de los que lo recibieron",
      color: accent,
    },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
      {filas.map((f) => (
        <div key={f.que} style={{ display: "flex", alignItems: "center", gap: 9 }}>
          <span style={{ width: 132, fontSize: 12, color: T.muted, flexShrink: 0 }}>
            {f.que}
          </span>
          <span
            style={{
              flex: 1,
              height: 18,
              borderRadius: 4,
              background: T.paper,
              overflow: "hidden",
              minWidth: 60,
            }}
          >
            <span
              style={{
                display: "block",
                width: `${f.porcentaje}%`,
                height: "100%",
                background: f.color,
                transition: "width .3s",
              }}
            />
          </span>
          {/*
            El porcentaje grande y el número al lado, chico.

            Quien mira quiere saber si funcionó, y eso lo dice el porcentaje.
            El número absoluto hace falta igual —para saber a cuánta gente hay
            que darle seguimiento— pero es el segundo dato, no el primero.
          */}
          <span
            className="mono"
            style={{ width: 46, fontSize: 13, fontWeight: 600, textAlign: "right", color: T.ink }}
          >
            {f.porcentaje}%
          </span>
          <span
            className="mono"
            style={{ width: 54, fontSize: 11.5, textAlign: "right", color: T.faint }}
            title={`${f.n} ${f.sobre}`}
          >
            {f.n}
          </span>
        </div>
      ))}

      {/*
        Lo que dijo Meta, con sus palabras.

        Acá decía «el número no tiene WhatsApp o Meta los rechazó», que era una
        suposición escrita a mano: mandaba a revisar los teléfonos aunque el
        problema fuera la forma de pago de la cuenta o una plantilla pausada.
        El motivo real ya venía guardado; ahora se muestra.
      */}
      {e.motivos.length > 0 && (
        <div
          style={{
            marginTop: 8,
            padding: "10px 12px",
            borderRadius: 8,
            background: "#FBF0EE",
            border: "1px solid #EBD5D1",
          }}
        >
          <p style={{ margin: "0 0 6px", fontSize: 11.5, fontWeight: 600, color: "#9E2F29" }}>
            {e.fallidos === 1 ? "1 no llegó" : `${e.fallidos} no llegaron`} — esto contestó Meta
          </p>
          {e.motivos.map((m) => (
            <p
              key={m.motivo}
              style={{
                margin: "0 0 4px",
                fontSize: 12,
                lineHeight: 1.5,
                color: "#7A2B26",
                display: "flex",
                gap: 8,
              }}
            >
              <span className="mono" style={{ flexShrink: 0, fontWeight: 600 }}>
                {m.cuantos}×
              </span>
              <span>{m.motivo}</span>
            </p>
          ))}
          {/*
            Si TODOS fallaron por lo mismo, no son los teléfonos.

            Es la lectura que el CRM puede hacer y quien mira no tiene por qué
            saber hacer: un motivo único repetido en todos es siempre algo de la
            cuenta o de la plantilla, y no hay nada que revisar en la base.
          */}
          {e.motivos.length === 1 && e.fallidos === e.total && e.total > 1 && (
            <p
              style={{
                margin: "8px 0 0",
                fontSize: 11.5,
                lineHeight: 1.5,
                color: "#7A2B26",
                fontWeight: 600,
              }}
            >
              Fallaron todos por lo mismo, así que no son los números: es algo de la cuenta
              o de la plantilla. Arreglá eso y volvé a mandar.
            </p>
          )}
        </div>
      )}

      {e.omitidos > 0 && (
        <p style={{ margin: "6px 0 0", fontSize: 11.5, color: T.muted, lineHeight: 1.5 }}>
          {e.omitidos} quedaron sin salir porque se frenó el envío.
        </p>
      )}

      {/*
        Con quiénes hubo conversación.

        «Contestaron 34» es un número; los nombres son la lista de a quién
        llamar mañana, que es para lo que se hizo la campaña.
      */}
      {e.contestaron.length > 0 && (
        <div data-contestaron style={{ marginTop: 10 }}>
          <p style={{ margin: "0 0 5px", fontSize: 11, color: T.faint, textTransform: "uppercase", letterSpacing: ".05em" }}>
            Contestaron
          </p>
          <p style={{ margin: 0, display: "flex", gap: 6, flexWrap: "wrap" }}>
            {e.contestaron.map((c) => (
              <span
                key={c.telefono}
                className="pill"
                style={{
                  fontSize: 11.5,
                  padding: "3px 9px",
                  borderRadius: 999,
                  background: "#E8F0EA",
                  color: "#2F6B4F",
                }}
              >
                {c.nombre ?? `+${c.telefono}`}
              </span>
            ))}
          </p>
        </div>
      )}
    </div>
  );
}

const Dato = ({
  n,
  que,
  fuerte,
  malo,
  accent,
}: {
  n: number;
  que: string;
  fuerte?: boolean;
  malo?: boolean;
  accent?: string;
}) => (
  <span style={{ color: malo ? "#9E2F29" : fuerte ? accent : T.muted }}>
    <strong className="mono" style={{ fontWeight: fuerte ? 700 : 600 }}>{n}</strong> {que}
  </span>
);

const COMO_SE_DICE: Record<string, string> = {
  borrador: "sin mandar",
  enviando: "mandando",
  terminado: "terminado",
  cancelado: "frenado",
};

const cuando = (iso: string) =>
  enSalvador(new Date(iso), { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

const pastilla = (estado: string, accent: string): CSSProperties => ({
  fontSize: 10.5,
  fontWeight: 700,
  padding: "1px 8px",
  borderRadius: 20,
  background:
    estado === "enviando" ? accent : estado === "cancelado" ? "#F7EBE9" : T.paper,
  color: estado === "enviando" ? "#fff" : estado === "cancelado" ? "#8C3B2F" : T.muted,
});

const titulito: CSSProperties = {
  margin: "12px 0 6px",
  fontSize: 10,
  fontWeight: 700,
  letterSpacing: 0.4,
  textTransform: "uppercase",
  color: T.faint,
};

const aviso: CSSProperties = {
  margin: 0,
  padding: "16px 18px",
  fontSize: 13,
  lineHeight: 1.6,
  borderRadius: 9,
  background: "#F6EEDC",
  color: "#7A5A12",
};
