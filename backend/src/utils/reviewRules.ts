export const normalizarComentarioResena = (value: unknown): string | null => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') return null;

  const comentario = value.trim();
  return Array.from(comentario).length <= 500 ? comentario : null;
};
