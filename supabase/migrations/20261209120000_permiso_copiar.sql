-- ============================================================================
-- «Puede copiar texto del CRM», por rol
-- ============================================================================
--
-- Pedido el 28/11/2026: el CRM no deja seleccionar ni copiar su contenido
-- (globals.css y `SinCopiar`), para que nadie se lleve la lista de clientes de
-- un Ctrl+C. Algunas áreas lo necesitan, así que pasa a ser una casilla de
-- Usuarios y Roles.
--
-- Estricta, como el sitio de Dirección: sin fila guardada NO se puede copiar
-- (la regla general del CRM —sin fila, «ver» sí— le abriría la copia a
-- cualquier rol nuevo sin que nadie lo decida). Los administradores pueden
-- siempre. Para empezar se marca sólo el rol de Sussy (Académica).
--
-- Sólo cambia lo que se muestra en el navegador: la casilla decide si se
-- quita el bloqueo de copiar. Qué datos ve cada quien lo sigue decidiendo la
-- base, como siempre.

insert into public.modulos (clave, nombre, padre, orden) values
  ('copiar', 'Copiar texto del CRM (mensajes, fichas, tablas)', null, 990)
on conflict (clave) do update
  set nombre = excluded.nombre,
      padre  = excluded.padre,
      orden  = excluded.orden;

-- Cerrada para todos los roles que no son de dirección, a la vista en la
-- pantalla de roles. Sólo donde no hay nada guardado.
insert into public.rol_permisos (rol_id, modulo, ver, crear, editar, eliminar)
select r.id, 'copiar', false, false, false, false
  from public.roles r
 where not r.es_admin
on conflict (rol_id, modulo) do nothing;

-- Abierta para el rol de Sussy. Si en esta base no está, no pasa nada.
update public.rol_permisos rp
   set ver = true
  from public.usuarios u
 where lower(u.correo) = 'susana@lesarts.com'
   and rp.rol_id = u.rol_id
   and rp.modulo = 'copiar';
