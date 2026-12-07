# Módulo Cumpleaños — Plan de implementación

> La skill Superpowers solicitada no está instalada en este entorno. Este plan
> sigue la estructura de especificación y tareas que ya utiliza el repositorio.

**Meta:** agregar un módulo de Cumpleaños activable desde Superadmin, con
segmentación mensual eficiente, mensaje reutilizable por clínica y registro
manual de envíos y canjes.

**Arquitectura:** Next.js App Router con Server Actions y Supabase bajo RLS.
Una columna generada e indexada filtra pacientes por mes; las tablas de mensaje
quedan limitadas por clínica. El envío permanece manual vía `wa.me`.

## Tareas

- [x] Agregar la feature opt-in `cumpleanos`, visible como **Cumpleaños** en
  Superadmin y en el menú; conservar `campanas` sin cambios.
- [x] Agregar el esquema de listas, canjes y plantilla global, con grants
  explícitos, RLS e índice mensual de pacientes.
- [x] Separar autorización de Server Actions por tipo de lista y filtrar
  pacientes de cumpleaños en Postgres.
- [x] Implementar editor persistente del mensaje global y copia inmutable por
  periodo.
- [x] Implementar lista de destinatarios, apertura manual de WhatsApp,
  registro de envío y canje.
- [x] Ejecutar `npm run typecheck`, `npm run check:rls` y revisar el diff.
- [x] Confirmar que Next compila las páginas del módulo; la recopilación global
  de datos de build se detiene por falta de `SUPABASE_SERVICE_ROLE_KEY`.
- [ ] Abrir un preview autenticado cuando estén configuradas las variables de
  Supabase y aplicada la migración en el entorno local.

## Restricciones

- No enviar mensajes automáticamente ni conectar Baileys.
- No activar el flag para ninguna clínica desde el código; Superadmin lo decide.
- No exponer ni utilizar tokens del usuario.
- No publicar, desplegar ni hacer push.

## Ajuste de experiencia solicitado

- Permitir seleccionar todos los contactos pendientes o elegirlos uno por uno,
  sin registrar permisos individuales en Cumpleaños.
- Conservar los registros previos de permisos como historial, pero retirarlos de
  la Data API y del filtro de contactos.
- Añadir al mensaje de WhatsApp la identificación de Dentia y una forma de
  rechazar futuras promociones.
