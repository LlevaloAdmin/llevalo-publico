import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Check, ChevronDown, ImagePlus, Pencil, Plus, Trash2, X } from 'lucide-react';
import { createPortal } from 'react-dom';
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

interface OpcionSelectorAnuncio<T extends string> {
  value: T;
  label: string;
  description: string;
  formatoPreview: FormatoAnuncio;
  ajustePreview?: AjusteAnuncio;
}

interface SelectorAnuncioProps<T extends string> {
  titulo: string;
  descripcionDialogo: string;
  value: T;
  options: OpcionSelectorAnuncio<T>[];
  onChange: (value: T) => void;
  darkMode: boolean;
  imagePreview: string;
  ajustePreview: AjusteAnuncio;
}

function SelectorAnuncio<T extends string>({
  titulo,
  descripcionDialogo,
  value,
  options,
  onChange,
  darkMode,
  imagePreview,
  ajustePreview
}: SelectorAnuncioProps<T>) {
  const [abierto, setAbierto] = useState(false);
  const selectorId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cerrarRef = useRef<HTMLButtonElement>(null);
  const opcionSeleccionada = options.find(option => option.value === value) ?? options[0];
  const opcionesAncho: Record<FormatoAnuncio, string> = {
    square: '2.25rem',
    card: '3rem',
    banner: '4.5rem'
  };

  const cerrar = () => {
    setAbierto(false);
    triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!abierto) return;
    cerrarRef.current?.focus();

    const bodyOverflow = document.body.style.overflow;
    const documentOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = bodyOverflow;
      document.documentElement.style.overflow = documentOverflow;
    };
  }, [abierto]);

  const renderPreview = (option: OpcionSelectorAnuncio<T>) => {
    const estilo = {
      width: opcionesAncho[option.formatoPreview],
      height: '2.25rem',
      aspectRatio: proporcionAnuncio[option.formatoPreview],
      objectFit: option.ajustePreview || ajustePreview
    } as const;
    const clase = 'flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-orange-200 bg-orange-50 text-[#FF5722] dark:border-slate-600 dark:bg-slate-950 dark:text-orange-300';

    return (
      <div className="flex h-12 w-20 shrink-0 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-950/70">
        {imagePreview
          ? <img src={imagePreview} alt="" className="block" style={estilo} />
          : <div className={clase} style={estilo}><ImagePlus size={17} /></div>}
      </div>
    );
  };

  return (
    <div className="min-w-0 space-y-1">
      <span id={`${selectorId}-label`} className="block text-[11px] font-bold">{titulo}</span>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={abierto}
        aria-labelledby={`${selectorId}-label ${selectorId}-value`}
        onClick={() => setAbierto(true)}
        className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5722] ${darkMode ? 'border-slate-700 bg-slate-900 hover:border-orange-700' : 'border-slate-200 bg-white hover:border-orange-300'}`}
      >
        {renderPreview(opcionSeleccionada)}
        <span id={`${selectorId}-value`} className="min-w-0 flex-1">
          <span className="block truncate text-xs font-bold">{opcionSeleccionada.label}</span>
          <span className="mt-0.5 block truncate text-[10px] font-normal text-slate-500">{opcionSeleccionada.description}</span>
        </span>
        <ChevronDown size={17} className={`shrink-0 text-slate-500 transition-transform ${abierto ? 'rotate-180' : ''}`} />
      </button>

      {abierto && createPortal(
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center overflow-y-auto bg-slate-950/55 p-4 backdrop-blur-md"
          onMouseDown={event => {
            if (event.target === event.currentTarget) cerrar();
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${selectorId}-dialog-title`}
            onKeyDown={event => {
              if (event.key === 'Escape') cerrar();
            }}
            className={`ad-choice-dialog my-auto max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-3xl border shadow-2xl ${darkMode ? 'border-slate-700 bg-slate-900 text-slate-100' : 'border-orange-100 bg-white text-slate-900'}`}
          >
            <header className={`flex items-start justify-between gap-4 border-b p-5 ${darkMode ? 'border-slate-700' : 'border-slate-100'}`}>
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.16em] text-[#FF5722]">Personaliza tu anuncio</p>
                <h3 id={`${selectorId}-dialog-title`} className="mt-1 text-lg font-black">{titulo}</h3>
                <p className="mt-1 text-xs text-slate-500">{descripcionDialogo}</p>
              </div>
              <button ref={cerrarRef} type="button" aria-label="Cerrar opciones" onClick={cerrar} className={`rounded-full p-2 ${darkMode ? 'hover:bg-slate-800' : 'hover:bg-orange-50'}`}>
                <X size={19} />
              </button>
            </header>
            <div role="listbox" aria-label={titulo} className="mx-auto max-w-sm space-y-2 p-3">
              {options.map(option => {
                const seleccionada = option.value === value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={seleccionada}
                    onClick={() => {
                      onChange(option.value);
                      cerrar();
                    }}
                    className={`flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition ${seleccionada
                      ? darkMode ? 'border-orange-500/60 bg-orange-500/10 ring-1 ring-orange-500/30' : 'border-orange-300 bg-orange-50 ring-1 ring-orange-200'
                      : darkMode ? 'border-slate-700 bg-slate-950/40 hover:border-slate-600 hover:bg-slate-800' : 'border-slate-100 bg-slate-50 hover:border-orange-200 hover:bg-orange-50/60'}`}
                  >
                    {renderPreview(option)}
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-bold">{option.label}</span>
                      <span className="mt-0.5 block text-[11px] leading-relaxed text-slate-500">{option.description}</span>
                    </span>
                    <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${seleccionada ? 'bg-[#FF5722] text-white' : darkMode ? 'border border-slate-600 text-transparent' : 'border border-slate-300 text-transparent'}`}>
                      {seleccionada && <Check size={14} />}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className={`px-5 pb-4 text-[10px] text-slate-500 ${darkMode ? 'border-slate-700' : 'border-slate-100'}`}>
              Toca una opción para aplicarla a la vista previa.
            </div>
          </section>
        </div>,
        document.body
      )}
    </div>
  );
}

const opcionesFormato: OpcionSelectorAnuncio<FormatoAnuncio>[] = [
  { value: 'square', label: 'Cuadrado (1:1)', description: 'Ideal para logos y fotos cuadradas.', formatoPreview: 'square' },
  { value: 'card', label: 'Rectangular (4:3)', description: 'Formato intermedio, conserva su proporción.', formatoPreview: 'card' },
  { value: 'banner', label: 'Banner (16:5)', description: 'Imagen panorámica a todo el ancho.', formatoPreview: 'banner' }
];

const opcionesAjuste: OpcionSelectorAnuncio<AjusteAnuncio>[] = [
  { value: 'cover', label: 'Escalar y recortar', description: 'Llena el espacio; puede recortar los bordes.', formatoPreview: 'banner', ajustePreview: 'cover' },
  { value: 'fill', label: 'Estirar para llenar', description: 'Ocupa todo el espacio, pero puede deformar.', formatoPreview: 'banner', ajustePreview: 'fill' },
  { value: 'contain', label: 'Mostrar completa', description: 'Evita recortes; puede dejar espacio libre.', formatoPreview: 'banner', ajustePreview: 'contain' }
];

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
  const [adminImageUrls, setAdminImageUrls] = useState<Record<number, string>>({});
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

  useEffect(() => {
    let descartado = false;
    const urls: string[] = [];
    const pendingImages = anuncios.filter(anuncio => anuncio.empresaUsuarioId && !anuncio.imagenUrl);
    void Promise.all(pendingImages.map(async anuncio => {
      const response = await authenticatedRequest(`${endpoint}/admin/${anuncio.id}/imagen`);
      if (!response.ok) throw new Error(await mensajeError(response));
      const url = URL.createObjectURL(await response.blob());
      urls.push(url);
      return [anuncio.id, url] as const;
    })).then(entries => {
      if (!descartado) setAdminImageUrls(Object.fromEntries(entries));
      else urls.forEach(url => URL.revokeObjectURL(url));
    }).catch(error => {
      if (!descartado) console.error('No se pudieron cargar las imágenes pendientes de revisión:', error);
      urls.forEach(url => URL.revokeObjectURL(url));
    });
    return () => {
      descartado = true;
      urls.forEach(url => URL.revokeObjectURL(url));
    };
  }, [anuncios, authenticatedRequest, endpoint]);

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
    setImagenPreview(anuncio.imagenUrl ? `${apiBaseUrl}${anuncio.imagenUrl}` : adminImageUrls[anuncio.id] || '');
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

  const moderarAnuncio = async (anuncio: AnuncioPublicitario, estado: 'aprobado' | 'rechazado') => {
    setError('');
    setMensaje('');
    try {
      const response = await authenticatedRequest(`${endpoint}/admin/${anuncio.id}/moderacion`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          estado,
          nota: estado === 'rechazado' ? 'El anuncio no cumple los requisitos de publicación.' : ''
        })
      });
      if (!response.ok) throw new Error(await mensajeError(response));
      setMensaje(estado === 'aprobado' ? 'Anuncio aprobado y publicado.' : 'Anuncio rechazado.');
      await cargarAnuncios();
      onUpdated();
    } catch (moderationError) {
      console.error('No se pudo moderar el anuncio:', moderationError);
      setError(moderationError instanceof Error ? moderationError.message : 'No se pudo actualizar la revisión.');
    }
  };

  const fondo = darkMode ? 'border-slate-800 bg-slate-950 text-slate-100' : 'border-orange-100 bg-white text-slate-800';
  const campo = `w-full rounded-xl border px-3 py-2.5 text-xs ${darkMode ? 'border-slate-700 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-900'}`;

  return (
    <section className={`mx-auto min-w-0 w-full max-w-4xl space-y-4 rounded-2xl border p-4 ${fondo}`} aria-labelledby="admin-advertising-title">
      <div>
        <p className="text-[10px] font-black uppercase tracking-[0.16em] text-[#FF5722]">Promociones de aliados</p>
        <h2 id="admin-advertising-title" className="mt-1 text-base font-black">Banners de publicidad</h2>
      </div>

      {error && <p role="alert" className="rounded-xl border border-red-300 bg-red-50 p-3 text-xs font-semibold text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">{error}</p>}
      {mensaje && <p role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs font-semibold text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300">{mensaje}</p>}

      <form onSubmit={event => void guardarAnuncio(event)} className={`grid min-w-0 gap-3 rounded-2xl border p-4 md:grid-cols-2 ${darkMode ? 'border-slate-800 bg-slate-900/60' : 'border-slate-100 bg-orange-50/40'}`}>
        <label className="min-w-0 space-y-1 text-[11px] font-bold">
          Nombre del aliado
          <input required maxLength={100} value={titulo} onChange={event => setTitulo(event.target.value)} placeholder="High Store" className={campo} />
        </label>
        <label className="min-w-0 space-y-1 text-[11px] font-bold">
          Enlace al abrir el banner (opcional)
          <input type="url" pattern="https://.*" value={destinoUrl} onChange={event => setDestinoUrl(event.target.value)} placeholder="Déjalo vacío para que no tenga enlace" className={campo} />
        </label>
        <label className="min-w-0 space-y-1 text-[11px] font-bold">
          Orden de aparición
          <input type="number" min="0" max="10000" value={orden} onChange={event => setOrden(event.target.value)} className={campo} />
        </label>
        <SelectorAnuncio
          titulo="Formato"
          descripcionDialogo="Elige la forma de la tarjeta dentro del carrusel."
          value={formato}
          options={opcionesFormato}
          onChange={setFormato}
          darkMode={darkMode}
          imagePreview={imagenPreview}
          ajustePreview={ajuste}
        />
        <SelectorAnuncio
          titulo="Ajuste de imagen"
          descripcionDialogo="Decide cómo se adapta la imagen al espacio disponible."
          value={ajuste}
          options={opcionesAjuste.map(option => ({ ...option, formatoPreview: formato }))}
          onChange={setAjuste}
          darkMode={darkMode}
          imagePreview={imagenPreview}
          ajustePreview={ajuste}
        />
        <label className="flex min-w-0 items-center gap-2 self-end rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-semibold dark:border-slate-700">
          <input type="checkbox" checked={activo} onChange={event => setActivo(event.target.checked)} />
          Mostrar este anuncio
        </label>
        <div className="min-w-0 space-y-2 md:col-span-2">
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
            className="block w-full min-w-0 max-w-full text-xs file:mr-3 file:rounded-lg file:border-0 file:bg-orange-100 file:px-3 file:py-2 file:text-xs file:font-bold file:text-[#FF5722]"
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
        <div className="flex min-w-0 flex-wrap gap-2 md:col-span-2">
          <button type="submit" disabled={guardando} className="inline-flex items-center gap-2 rounded-xl bg-[#FF5722] px-4 py-2.5 text-xs font-black text-white disabled:opacity-50">
            {editandoId ? <Pencil size={14} /> : <Plus size={14} />}
            {guardando ? 'Guardando…' : editandoId ? 'Guardar cambios' : 'Agregar banner'}
          </button>
          {editandoId && <button type="button" onClick={limpiarFormulario} className="rounded-xl border border-slate-300 px-4 py-2.5 text-xs font-bold dark:border-slate-700">Cancelar edición</button>}
        </div>
      </form>

      <details className={`group overflow-hidden rounded-2xl border ${darkMode ? 'border-slate-800 bg-slate-900/40' : 'border-orange-100 bg-orange-50/30'}`}>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4">
          <span className="text-xs font-black">Anuncios configurados</span>
          <span className="flex items-center gap-2">
            <span className={`rounded-full px-2.5 py-1 text-[10px] font-black ${darkMode ? 'bg-slate-800 text-slate-300' : 'bg-white text-slate-600'}`}>
              {cargando ? '…' : anuncios.length}
            </span>
            <ChevronDown size={16} className="transition-transform group-open:rotate-180" />
          </span>
        </summary>
        <div className={`space-y-3 border-t p-3 ${darkMode ? 'border-slate-800' : 'border-orange-100'}`}>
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
                  {anuncio.imagenUrl
                        || adminImageUrls[anuncio.id]
                        ? <img src={anuncio.imagenUrl ? `${apiBaseUrl}${anuncio.imagenUrl}` : adminImageUrls[anuncio.id]} alt="" className="h-full w-full" style={{ objectFit: anuncio.ajuste || 'cover' }} loading="lazy" />
                        : <div className="flex h-full items-center justify-center text-slate-400"><ImagePlus size={20} /></div>}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-black">{anuncio.titulo} {!anuncio.activo && <span className="ml-1 text-amber-600">· Pausado</span>}</p>
                  {anuncio.empresaUsuarioId && <p className="mt-1 text-[10px] font-semibold text-slate-500">Empresa: {anuncio.empresaNombre || `cuenta #${anuncio.empresaUsuarioId}`}</p>}
                  {anuncio.estado && <p className={`mt-1 text-[10px] font-bold ${anuncio.estado === 'aprobado' ? 'text-emerald-600' : anuncio.estado === 'rechazado' ? 'text-red-500' : 'text-amber-600'}`}>{anuncio.estado === 'en_revision' ? 'En revisión' : anuncio.estado === 'aprobado' ? 'Aprobado' : 'Rechazado'}</p>}
                  {anuncio.notaRevision && <p className="mt-1 text-[10px] text-slate-500">{anuncio.notaRevision}</p>}
                  {anuncio.destinoUrl
                    ? <a href={anuncio.destinoUrl} target="_blank" rel="noopener noreferrer" className="mt-1 block truncate text-[10px] text-[#FF5722]">{anuncio.destinoUrl}</a>
                    : <p className="mt-1 text-[10px] text-slate-500">Sin enlace</p>}
                  <p className="mt-1 text-[10px] text-slate-500">Orden {anuncio.orden}</p>
                </div>
                <div className="flex shrink-0 gap-2">
                  {anuncio.empresaUsuarioId && anuncio.estado !== 'aprobado' && (
                    <button type="button" onClick={() => void moderarAnuncio(anuncio, 'aprobado')} aria-label={`Aprobar ${anuncio.titulo}`} className="rounded-lg border border-emerald-200 p-2 text-emerald-600 dark:border-emerald-900 dark:text-emerald-400"><Check size={15} /></button>
                  )}
                  {anuncio.empresaUsuarioId && anuncio.estado !== 'rechazado' && (
                    <button type="button" onClick={() => void moderarAnuncio(anuncio, 'rechazado')} aria-label={`Rechazar ${anuncio.titulo}`} className="rounded-lg border border-amber-200 p-2 text-amber-700 dark:border-amber-900 dark:text-amber-400"><X size={15} /></button>
                  )}
                  <button type="button" onClick={() => editarAnuncio(anuncio)} aria-label={`Editar ${anuncio.titulo}`} className="rounded-lg border border-slate-200 p-2 text-slate-600 dark:border-slate-700 dark:text-slate-300"><Pencil size={15} /></button>
                  <button type="button" onClick={() => void eliminarAnuncio(anuncio)} aria-label={`Eliminar ${anuncio.titulo}`} className="rounded-lg border border-red-200 p-2 text-red-600 dark:border-red-900 dark:text-red-400"><Trash2 size={15} /></button>
                </div>
              </article>
            ))
          )}
        </div>
      </details>
    </section>
  );
}
