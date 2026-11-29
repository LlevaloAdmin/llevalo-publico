export interface AnuncioPublicitario {
  id: number;
  titulo: string;
  destinoUrl: string;
  activo: boolean;
  orden: number;
  formato: FormatoAnuncio;
  ajuste: AjusteAnuncio;
  actualizadoEn: string;
  imagenUrl: string | null;
  empresaUsuarioId?: number | null;
  empresaNombre?: string | null;
  estado?: 'en_revision' | 'aprobado' | 'rechazado';
  notaRevision?: string | null;
}

export type FormatoAnuncio = 'square' | 'card' | 'banner';
export type AjusteAnuncio = 'cover' | 'fill' | 'contain';

export const proporcionAnuncio: Record<FormatoAnuncio, string> = {
  square: '1 / 1',
  card: '4 / 3',
  banner: '16 / 5'
};

export const convertirImagenAnuncio = async (file: File): Promise<string> => {
  if (!file.type.startsWith('image/') || file.size > 15 * 1024 * 1024) {
    throw new Error('Selecciona una imagen válida de menos de 15 MB.');
  }

  const imageUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = imageUrl;
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'));
    });

    const scale = Math.min(1, 1400 / image.naturalWidth, 700 / image.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No se pudo preparar la imagen para cargarla.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    let quality = 0.84;
    let blob: Blob | null = null;
    while (quality >= 0.52) {
      blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
      if (blob && blob.size <= 600 * 1024) break;
      quality -= 0.1;
    }
    if (!blob || blob.size > 600 * 1024) {
      throw new Error('La imagen sigue pesando demasiado al optimizarla. Elige otra imagen más ligera.');
    }

    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('No se pudo preparar la imagen.'));
      reader.onerror = () => reject(new Error('No se pudo leer la imagen optimizada.'));
      reader.readAsDataURL(blob);
    });
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
};
