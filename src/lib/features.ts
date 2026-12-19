// Funciones "extra" en pausa para el lanzamiento. El código sigue ahí;
// para reactivar una sección basta con ponerla a true aquí y volver a
// añadirla al menú en src/lib/demo-role.ts.
export const FEATURES = {
  calendario: false,
  votaciones: false,
  fichaje: false,
  documentos: false,
  auditoria: false,
} as const;

// Rutas de las secciones en pausa: el proxy redirige al Panel si alguien
// entra por URL directa.
export const PAUSED_PATHS: string[] = Object.entries(FEATURES)
  .filter(([, enabled]) => !enabled)
  .map(([key]) => `/${key}`);
