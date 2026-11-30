-- ============================================================================
-- La ficha del link de registro, con la estructura que pidió la escuela
-- ============================================================================
--
-- Pedido el 30/11/2026: el detalle que abre académica con el «Link de
-- registro» tiene que traer, en este orden:
--
--   Alumno · Contacto · DUI · Correo · Dirección · Horario · Método de pago ·
--   Monto de pago · Promoción · Fecha de pago · Solicita · Medio de inscripción
--
-- Cinco de esos datos no existían en el CRM:
--
--   clientes.dui            el documento de la persona. Es de ella, no de una
--   clientes.direccion      inscripción, así que va con el teléfono y el correo.
--
--   oportunidades.metodo_pago   cómo paga ESTA inscripción (link de pago,
--   oportunidades.monto_pago    transferencia…), cuánto y cuándo. Por lead: la
--   oportunidades.fecha_pago    misma persona paga distinto cada programa.
--   oportunidades.solicita      qué comprobante pide (factura consumidor final,
--                               crédito fiscal…).
--
-- Los demás ya estaban: nombre, teléfono y correo (cliente), horario,
-- descuento/promoción y canal (lead).
--
-- Se suman a `vw_pipeline`, que es de donde leen la ficha, el embudo y el
-- recibo. Con `create or replace` y las columnas nuevas AL FINAL: así no hay
-- que tirar la vista, y quedan su `security_invoker` y sus permisos.
--
-- Se puede correr dos veces sin romper nada.

alter table public.clientes
  add column if not exists dui text,
  add column if not exists direccion text;

alter table public.oportunidades
  add column if not exists metodo_pago text,
  add column if not exists monto_pago numeric(12, 2),
  add column if not exists fecha_pago date,
  add column if not exists solicita text;

comment on column public.clientes.dui is
  'DUI de la persona. Compartido entre todos sus leads. Sale en el link de registro.';
comment on column public.clientes.direccion is
  'Dirección de la persona. Compartida entre todos sus leads. Sale en el link de registro.';
comment on column public.oportunidades.metodo_pago is
  'Cómo paga esta inscripción (link de pago, transferencia…). Sale en el link de registro.';
comment on column public.oportunidades.monto_pago is
  'Cuánto paga en este pago. Sale en el link de registro; si está vacío, el link muestra la venta cerrada.';
comment on column public.oportunidades.fecha_pago is
  'Cuándo paga (o pagó). Sale en el link de registro.';
comment on column public.oportunidades.solicita is
  'Qué comprobante pide (factura consumidor final, crédito fiscal…). Sale en el link de registro.';

create or replace view public.vw_pipeline
with (security_invoker = true) as
select o.id,
       o.codigo,
       o.fecha_registro,
       o.fecha_cierre,
       date_trunc('month'::text, o.fecha_registro::timestamp with time zone)::date as mes,
       o.cliente_id,
       c.nombre as cliente,
       c.telefono,
       c.correo,
       o.vendedor_id,
       v.nombre as vendedor,
       o.producto_id,
       p.nombre as producto,
       p.categoria,
       o.territorio_id,
       t.nombre as territorio,
       o.canal_id,
       ca.nombre as canal,
       o.etapa_id,
       e.nombre as etapa,
       e.orden as etapa_orden,
       o.estado_id,
       s.nombre as estado,
       s.es_final,
       mp.nombre as motivo_perdida,
       o.valor_oportunidad,
       o.venta_cerrada,
       o.descuento_promocion,
       o.created_at,
       o.motivo_perdida_id,
       o.reserva,
       o.reserva_en,
       o.importacion_id,
       o.horario,
       p.horario as horario_programa,
       c.edad,
       c.responsable_nombre,
       c.responsable_telefono,
       c.responsable_correo,
       c.pais,
       c.fecha_nacimiento,
       o.correlativo,
       c.empresa,
       c.cargo,
       -- Nuevas (30/11/2026): la ficha del link de registro.
       c.dui,
       c.direccion,
       o.metodo_pago,
       o.monto_pago,
       o.fecha_pago,
       o.solicita
  from public.oportunidades o
  join public.clientes c on c.id = o.cliente_id
  left join public.vendedores v on v.id = o.vendedor_id
  left join public.productos p on p.id = o.producto_id
  left join public.territorios t on t.id = o.territorio_id
  left join public.canales ca on ca.id = o.canal_id
  left join public.etapas e on e.id = o.etapa_id
  left join public.estados s on s.id = o.estado_id
  left join public.motivos_perdida mp on mp.id = o.motivo_perdida_id;
