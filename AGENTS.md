# Convención de migraciones de Dentia

- Nombra las migraciones con secuencia numérica de cuatro dígitos y un nombre descriptivo: `0132_descripcion.sql`, luego `0133_descripcion.sql`, y así sucesivamente. No uses marcas de tiempo como nombre final del archivo.
- Crea primero el archivo con `supabase migration new <descripcion>` y luego renombra su archivo generado a la siguiente secuencia numérica libre.
- Al aplicar migraciones con Supabase MCP, deja que Supabase registre su propio identificador de aplicación; conserva la secuencia numérica en el archivo fuente del repositorio.
