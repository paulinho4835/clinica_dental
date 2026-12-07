# Convención de migraciones de Dentia

- Nombra las migraciones con secuencia numérica de cuatro dígitos y un nombre descriptivo. La secuencia fuente llegó a `0133`; la siguiente migración nueva debe ser `0134_descripcion.sql`. No uses marcas de tiempo como nombre final del archivo.
- Crea primero el archivo con `supabase migration new <descripcion>` y luego renombra su archivo generado a la siguiente secuencia numérica libre.
- Al aplicar migraciones con Supabase MCP, deja que Supabase registre su propio identificador de aplicación; conserva la secuencia numérica en el archivo fuente del repositorio.
