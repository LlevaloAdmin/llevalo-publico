import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ImagePlus, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  convertirImagenAnuncio,
  proporcionAnuncio,
  type AjusteAnuncio,
  type AnuncioPublicitario,
  type FormatoAnuncio
} from './advertising';

interface AdminAdvertisingPanelProps {
  apiBaseUrl: string;
  darkMode: boolean;
  authenticatedRequest: (url: string, options?: RequestInit) => Promise<Response>;
  onUpdated: () => void;
}

const mensajeError = async (response: Response): Promise<string> => {
  try {
    const data: { error?: unknown } = await response.json();
    return typeof data.error === 'string' ? data.error : 'No se pudo completar la operación.';
  } catch {
    return 'No se pudo completar la operación.';
  }
};

export function AdminAdvertisingPanel({
  apiBaseUrl,
  darkMode,
  authenticatedRequest,
  onUpdated
}: AdminAdvertisingPanelProps) {
  const endpoint = `${apiBaseUrl}/api/anuncios`;
  const [anuncios, setAnuncios] = useState<AnuncioPublicitario[]>([]);
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const [mensaje, setMensaje] = useState('');
  const [editandoId, setEditandoId] = useState<number | null>(null);
  const [titulo, setTitulo] = useState('');
  const [destinoUrl, setDestinoUrl] = useState('');
  const [orden, setOrden] = useState('0');
  const [activo, setActivo] = useState(true);
  const [formato, setFormato] = useState<FormatoAnuncio>('banner');
  const [ajuste, setAjuste] = useState<AjusteAnuncio>('cover');
  const [imagen, setImagen] = useState<File | null>(null);
  const [imagenPreview, setImagenPreview] = useState('');
  const inputImagenRef = useRef<HTMLInputElement>(null);
  const previewObjectUrlRef = useRef<string | null>(null);

  const cargarAnuncios = useCallback(async () => {
    setCargando(true);
    setError('');
    try {
      const response = await authenticatedRequest(`${endpoint}/admin/list`);
      if (!response.ok) throw new Error(await mensajeError(response));
      const data: { anuncios?: unknown } = await response.json();
      if (!Array.isArray(data.anuncios)) throw new Error('La respuesta de anuncios no es válida.');
      setAnuncios(data.anuncios as AnuncioPublicitario[]);
    } catch (loadError) {
      console.error('No se pudieron cargar los anuncios del panel:', loadError);
      setError(loadError instanceof Error ? loadError.message : 'No se pudieron cargar los anuncios.');
    } finally {
      setCargando(false);
    }
  }, [authenticatedRequest, endpoint]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    void cargarAnuncios();
  }, [cargarAnuncios]);

  useEffect(() => () => {
    if (previewObjectUrlRef.current) URL.revokeObjectURL(previewObjectUrlRef.current);
  }, []);

  const limpiarFormulario = () => {
    if (previewObjectUrlRef.current) URL.revokeObjectURL(previewObjectUrlRef.current);
    previewObjectUrlRef.current = null;
    setEditandoId(null);
    setTitulo('');
    setDestinoUrl('');
    setOrden('0');
    setActivo(true);
    setFormato('banner');
    setAjuste('cover');
    setImagen(null);
    setImagenPreview('');
    if (inputImagenRef.current) inputImagenRef.current.value = '';
  };

  const editarAnuncio = (anuncio: AnuncioPublicitario) => {
    if (previewObjectUrlRef.current) URL.revokeObjectURL(previewObjectUrlRef.current);
    previewObjectUrlRef.current = null;
    setEditandoId(anuncio.id);
    setTitulo(anuncio.titulo);
    setDestinoUrl(anuncio.destinoUrl);
    setOrden(String(anuncio.orden));
    setActivo(anuncio.activo);
    setFormato(anuncio.formato || 'banner');
    setAjuste(anuncio.ajuste || 'cover');
    setImagen(null);
    setImagenPreview(`${apiBaseUrl}${anuncio.imagenUrl}`);
    setMensaje('');
    setError('');
  };

  const guardarAnuncio = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setGuardando(true);
    setError('');
    setMensaje('');
    try {
      if (!editandoId && !imagen) throw new Error('Selecciona una imagen para el banner.');
      const imagenData = imagen ? await convertirImagenAnuncio(imagen) : undefined;
      const payload = {
        titulo: titulo.trim(),
        destinoUrl: destinoUrl.trim(),
        orden: Number(orden),
        activo,
        formato,
        ajuste,
        ...(imagenData ? { imagen: imagenData } : {})
      };
      const response = await authenticatedRequest(
        editandoId ? `${endpoint}/admin/${editandoId}` : `${endpoint}/admin`,
        {
          method: editandoId ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }
      );
      if (!response.ok) throw new Error(await mensajeError(response));
      setMensaje(editandoId ? 'Anuncio actualizado.' : 'Anuncio creado.');
      limpiarFormulario();
      await cargarAnuncios();
      onUpdated();
    } catch (saveError) {
      console.error('No se pudo guardar el anuncio:', saveError);
      setError(saveError instanceof Error ? saveError.message : 'No se pudo guardar el anuncio.');
    } finally {
      setGuardando(false);
    }
  };

  const eliminarAnuncio = async (anuncio: AnuncioPublicitario) => {
    if (!window.confirm(`¿Eliminar el anuncio de ${anuncio.titulo}?`)) return;
    setError('');
    setMensaje('');
    try {
      const response = await authenticatedRequest(`${endpoint}/admin/${anuncio.id}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(await mensajeError(response));
      if (editandoId === anuncio.id) limpiarFormulario();
      setMensaje('Anuncio eliminado.');
      await cargarAnuncios();
      onUpdated();
    } catch (deleteError) {
      console.error('No se pudo eliminar el anuncio:', deleteError);
      setError(deleteError instanceof Error ? deleteError.message : 'No se pudo eliminar el anuncio.');
    }
  };

  const fondo = darkMode ? 'border-slate-800 bg-slate-950 text-slate-100' : 'border-orange-100 bg-white text-slate-800';
  const campo = `w-full rounded-xl border px-3 py-2.5 text-xs ${darkMode ? 'border-slate-700 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-900'}`;

  return (
    <section className={`space-y-4 rounded-2xl border p-4 ${fondo}`} aria-labelledby="admin-advertising-title">
      <div>
        <p className="text-[10px] font-black uppercase tracking-[0.16em] text-[#FF5722]">Promociones de aliados</p>
        <h2 id="admin-advertising-title" className="mt-1 text-base font-black">Banners de publicidad</h2>
        <p className="mt-1 text-xs text-slate-500">Los anuncios activos aparecen en Inicio público, cliente y repartidor. La imagen se optimiza y guarda en la base de datos.</p>
      </div>

      {error && <p role="alert" className="rounded-xl border border-red-300 bg-red-50 p-3 text-xs font-semibold text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">{error}</p>}
      {mensaje && <p role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs font-semibold text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300">{mensaje}</p>}

      <form onSubmit={event => void guardarAnuncio(event)} className={`grid gap-3 rounded-2xl border p-4 md:grid-cols-2 ${darkMode ? 'border-slate-800 bg-slate-900/60' : 'border-slate-100 bg-orange-50/40'}`}>
        <label className="space-y-1 text-[11px] font-bold">
          Nombre del aliado
          <input required maxLength={100} value={titulo} onChange={event => setTitulo(event.target.value)} placeholder="High Store" className={campo} />
        </label>
        <label className="space-y-1 text-[11px] font-bold">
          Enlace al abrir el banner
          <input required type="url" pattern="https://.*" value={destinoUrl} onChange={event => setDestinoUrl(event.target.value)} placeholder="https://instagram.com/..." className={campo} />
        </label>
        <label className="space-y-1 text-[11px] font-bold">
          Orden de aparición
          <input type="number" min="0" max="10000" value={orden} onChange={event => setOrden(event.target.value)} className={campo} />
        </label>
        <label className="space-y-1 text-[11px] font-bold">
          Formato
          <select value={formato} onChange={event => setFormato(event.target.value as FormatoAnuncio)} className={campo}>
            <option value="square">Cuadrado (1:1, logo)</option>
            <option value="card">Rectangular (4:3)</option>
            <option value="banner">Banner (16:5)</option>
          </select>
        </label>
        <label className="space-y-1 text-[11px] font-bold">
          Ajuste de imagen
          <select value={ajuste} onChange={event => setAjuste(event.target.value as AjusteAnuncio)} className={campo}>
            <option value="cover">Escalar y recortar para llenar</option>
            <option value="fill">Estirar para llenar</option>
            <option value="contain">Mostrar la imagen completa</option>
          </select>
        </label>
        <label className="flex items-center gap-2 self-end rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-semibold dark:border-slate-700">
          <input type="checkbox" checked={activo} onChange={event => setActivo(event.target.checked)} />
          Mostrar este anuncio
        </label>
        <div className="space-y-2 md:col-span-2">
          <label className="block text-[11px] font-bold" htmlFor="admin-advertising-image">Imagen del banner</label>
          <input
            ref={inputImagenRef}
            id="admin-advertising-image"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={event => {
              const file = event.target.files?.[0] ?? null;
              setImagen(file);
              if (previewObjectUrlRef.current) URL.revokeObjectURL(previewObjectUrlRef.current);
              previewObjectUrlRef.current = file ? URL.createObjectURL(file) : null;
              setImagenPreview(previewObjectUrlRef.current || (editandoId
                ? `${apiBaseUrl}${anuncios.find(anuncio => anuncio.id === editandoId)?.imagenUrl || ''}`
                : ''));
              setError('');
            }}
            className="block w-full text-xs file:mr-3 file:rounded-lg file:border-0 file:bg-orange-100 file:px-3 file:py-2 file:text-xs file:font-bold file:text-[#FF5722]"
          />
          <p className="text-[10px] text-slate-500">Formatos JPG, PNG o WebP. Se ajusta automáticamente a un máximo de 1400 × 700 px.</p>
          {imagenPreview && (
            <div
              className={`overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-700 ${formato === 'square' ? 'max-w-xs' : ''}`}
              style={{ aspectRatio: proporcionAnuncio[formato] }}
            >
              <img src={imagenPreview} alt="Vista previa del banner" className="h-full w-full" style={{ objectFit: ajuste }} />
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2 md:col-span-2">
          <button type="submit" disabled={guardando} className="inline-flex items-center gap-2 rounded-xl bg-[#FF5722] px-4 py-2.5 text-xs font-black text-white disabled:opacity-50">
            {editandoId ? <Pencil size={14} /> : <Plus size={14} />}
            {guardando ? 'Guardando…' : editandoId ? 'Guardar cambios' : 'Agregar banner'}
          </button>
          {editandoId && <button type="button" onClick={limpiarFormulario} className="rounded-xl border border-slate-300 px-4 py-2.5 text-xs font-bold dark:border-slate-700">Cancelar edición</button>}
        </div>
      </form>

      <div className="space-y-3">
        <h3 className="text-xs font-black">Anuncios configurados</h3>
        {cargando ? (
          <p className="py-4 text-center text-xs text-slate-500">Cargando anuncios…</p>
        ) : anuncios.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center dark:border-slate-700">
            <ImagePlus className="mx-auto text-slate-400" size={24} />
            <p className="mt-2 text-xs text-slate-500">Todavía no hay banners. Agrega el de High Store para empezar.</p>
          </div>
        ) : (
          anuncios.map(anuncio => (
            <article key={anuncio.id} className={`flex flex-col gap-3 rounded-xl border p-3 sm:flex-row sm:items-center ${darkMode ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'}`}>
              <div
                className={`shrink-0 overflow-hidden rounded-lg bg-white ${anuncio.formato === 'square' ? 'h-20 w-20' : anuncio.formato === 'card' ? 'h-20 w-28' : 'h-20 w-40'}`}
              >
                <img src={`${apiBaseUrl}${anuncio.imagenUrl}`} alt="" className="h-full w-full" style={{ objectFit: anuncio.ajuste || 'cover' }} loading="lazy" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-black">{anuncio.titulo} {!anuncio.activo && <span className="ml-1 text-amber-600">· Pausado</span>}</p>
                <a href={anuncio.destinoUrl} target="_blank" rel="noopener noreferrer" className="mt-1 block truncate text-[10px] text-[#FF5722]">{anuncio.destinoUrl}</a>
                <p className="mt-1 text-[10px] text-slate-500">Orden {anuncio.orden}</p>
              </div>
              <div className="flex shrink-0 gap-2">
                <button type="button" onClick={() => editarAnuncio(anuncio)} aria-label={`Editar ${anuncio.titulo}`} className="rounded-lg border border-slate-200 p-2 text-slate-600 dark:border-slate-700 dark:text-slate-300"><Pencil size={15} /></button>
                <button type="button" onClick={() => void eliminarAnuncio(anuncio)} aria-label={`Eliminar ${anuncio.titulo}`} className="rounded-lg border border-red-200 p-2 text-red-600 dark:border-red-900 dark:text-red-400"><Trash2 size={15} /></button>
              </div>
            </article>
          ))
        )}
      </div>
    </section>
  );
}
