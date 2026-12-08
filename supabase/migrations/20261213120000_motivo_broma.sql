-- Motivo de pérdida «Broma» (pedido el 08/12/2026): para los leads que
-- escribieron en broma y no eran un interesado real. Idempotente.
insert into public.motivos_perdida (nombre, orden, activo)
select 'Broma', coalesce((select max(orden) from public.motivos_perdida), 0) + 1, true
where not exists (select 1 from public.motivos_perdida where nombre = 'Broma');
