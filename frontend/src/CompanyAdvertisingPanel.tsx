import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ImagePlus, RefreshCw, Trash2 } from 'lucide-react';
import { convertirImagenAnuncio } from './advertising';

type AdvertisementFormat = 'square' | 'card' | 'banner';
type AdvertisementFit = 'cover' | 'fill' | 'contain';
type AdvertisementStatus = 'en_revision' | 'aprobado' | 'rechazado';

interface CompanyAdvertisement {
  id: number;
  titulo: string;
  destinoUrl: string;
  formato: AdvertisementFormat;
  ajuste: AdvertisementFit;
  activo: boolean;
  estado: AdvertisementStatus;
  notaRevision: string | null;
}

interface CompanyAdvertisingPanelProps {
  apiBaseUrl: string;
  darkMode: boolean;
  authenticatedRequest: (url: string, options?: RequestInit) => Promise<Response>;
  onUpdated: () => void;
}

const statusLabel: Record<AdvertisementStatus, string> = {
  en_revision: 'En revisión',
  aprobado: 'Aprobado',
  rechazado: 'Rechazado'
};

export function CompanyAdvertisingPanel({ apiBaseUrl, darkMode, authenticatedRequest, onUpdated }: CompanyAdvertisingPanelProps) {
  const [advertisements, setAdvertisements] = useState<CompanyAdvertisement[]>([]);
  const [title, setTitle] = useState('');
  const [destination, setDestination] = useState('');
  const [format, setFormat] = useState<AdvertisementFormat>('banner');
  const [fit, setFit] = useState<AdvertisementFit>('cover');
  const [image, setImage] = useState<File | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const loadAdvertisements = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await authenticatedRequest(`${apiBaseUrl}/api/anuncios/empresa/mis-anuncios`);
      const data: { anuncios?: CompanyAdvertisement[]; error?: string } = await response.json();
      if (!response.ok) throw new Error(data.error || 'No se pudieron cargar tus anuncios.');
      setAdvertisements(Array.isArray(data.anuncios) ? data.anuncios : []);
    } catch (requestError) {
      console.error('No se pudieron cargar los anuncios empresariales:', requestError);
      setError(requestError instanceof Error ? requestError.message : 'No se pudieron cargar tus anuncios.');
    } finally {
      setLoading(false);
    }
  }, [apiBaseUrl, authenticatedRequest]);

  useEffect(() => {
    void loadAdvertisements();
  }, [loadAdvertisements]);

  const submitAdvertisement = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      if (!image) throw new Error('Selecciona una imagen para tu anuncio.');
      const optimizedImage = await convertirImagenAnuncio(image);
      const response = await authenticatedRequest(`${apiBaseUrl}/api/anuncios/empresa`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          titulo: title.trim(),
          destinoUrl: destination.trim(),
          formato: format,
          ajuste: fit,
          imagen: optimizedImage
        })
      });
      const data: { error?: string } = await response.json();
      if (!response.ok) throw new Error(data.error || 'No se pudo enviar el anuncio.');
      setTitle('');
      setDestination('');
      setImage(null);
      if (imageInputRef.current) imageInputRef.current.value = '';
      setMessage('Anuncio enviado. Se publicará cuando un administrador lo apruebe.');
      await loadAdvertisements();
      onUpdated();
    } catch (requestError) {
      console.error('No se pudo enviar el anuncio empresarial:', requestError);
      setError(requestError instanceof Error ? requestError.message : 'No se pudo enviar el anuncio.');
    } finally {
      setSaving(false);
    }
  };

  const deleteAdvertisement = async (advertisement: CompanyAdvertisement) => {
    if (!window.confirm(`¿Quitar el anuncio ${advertisement.titulo}?`)) return;
    setError('');
    setMessage('');
    try {
      const response = await authenticatedRequest(`${apiBaseUrl}/api/anuncios/empresa/${advertisement.id}`, { method: 'DELETE' });
      const data: { error?: string } = await response.json();
      if (!response.ok) throw new Error(data.error || 'No se pudo quitar el anuncio.');
      setMessage('Anuncio quitado.');
      await loadAdvertisements();
      onUpdated();
    } catch (requestError) {
      console.error('No se pudo quitar el anuncio empresarial:', requestError);
      setError(requestError instanceof Error ? requestError.message : 'No se pudo quitar el anuncio.');
    }
  };

  const inputStyle = `mt-1 w-full rounded-xl border px-3 py-2.5 text-xs ${darkMode ? 'border-slate-700 bg-slate-950 text-white' : 'border-slate-200 bg-white text-slate-900'}`;
  const surface = darkMode ? 'border-slate-800 bg-slate-950/60' : 'border-slate-200 bg-white';
  return (
    <section className={`space-y-3 rounded-2xl border p-4 ${surface}`}>
      <div>
        <h3 className="text-sm font-black">Publicidad de tu empresa</h3>
        <p className="mt-1 text-[11px] text-slate-500">Los anuncios aparecen después de ser aprobados.</p>
      </div>
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">{error}</p>}
      {message && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300">{message}</p>}
      <form onSubmit={event => void submitAdvertisement(event)} className={`grid gap-3 rounded-2xl border p-3 sm:grid-cols-2 ${darkMode ? 'border-slate-800 bg-slate-900/50' : 'border-slate-100 bg-slate-50'}`}>
        <label className="text-[11px] font-bold">Nombre del anuncio<input required maxLength={100} value={title} onChange={event => setTitle(event.target.value)} className={inputStyle} /></label>
        <label className="text-[11px] font-bold">Enlace al abrir (opcional)<input type="url" pattern="https://.*" value={destination} onChange={event => setDestination(event.target.value)} placeholder="Déjalo vacío para que no tenga enlace" className={inputStyle} /></label>
        <label className="text-[11px] font-bold">Formato
          <select value={format} onChange={event => setFormat(event.target.value as AdvertisementFormat)} className={inputStyle}>
            <option value="banner">Banner (16:5)</option><option value="card">Rectangular (4:3)</option><option value="square">Cuadrado (1:1)</option>
          </select>
        </label>
        <label className="text-[11px] font-bold">Ajuste de imagen
          <select value={fit} onChange={event => setFit(event.target.value as AdvertisementFit)} className={inputStyle}>
            <option value="cover">Escalar y recortar</option><option value="contain">Mostrar completa</option><option value="fill">Estirar para llenar</option>
          </select>
        </label>
        <label className="text-[11px] font-bold sm:col-span-2">Imagen<input ref={imageInputRef} required type="file" accept="image/jpeg,image/png,image/webp" onChange={event => setImage(event.target.files?.[0] ?? null)} className="mt-2 block w-full text-xs" /></label>
        {image && <p className="flex items-center gap-2 text-[10px] font-semibold text-emerald-600 sm:col-span-2"><ImagePlus size={14} />{image.name}</p>}
        <button type="submit" disabled={saving} className="rounded-xl bg-[#FF5722] px-4 py-3 text-xs font-black text-white disabled:opacity-50 sm:col-span-2">
          {saving ? 'Enviando…' : 'Enviar a revisión'}
        </button>
      </form>

      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-bold text-slate-500">Tus anuncios</p>
        <button type="button" disabled={loading} onClick={() => void loadAdvertisements()} className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[10px] font-bold ${darkMode ? 'border-slate-700' : 'border-slate-200'}`}>
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Actualizar
        </button>
      </div>
      {loading ? <p className="py-4 text-center text-xs text-slate-500">Cargando anuncios…</p> : advertisements.length === 0
        ? <p className={`rounded-xl border border-dashed p-5 text-center text-xs text-slate-500 ${darkMode ? 'border-slate-700' : 'border-slate-200'}`}>Todavía no has enviado anuncios.</p>
        : <div className="space-y-2">
          {advertisements.map(advertisement => (
            <article key={advertisement.id} className={`flex items-center gap-3 rounded-xl border p-3 ${darkMode ? 'border-slate-800 bg-slate-900/40' : 'border-slate-100 bg-slate-50'}`}>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-black">{advertisement.titulo}</p>
                <p className={`mt-1 text-[10px] font-bold ${advertisement.estado === 'aprobado' ? 'text-emerald-600' : advertisement.estado === 'rechazado' ? 'text-red-500' : 'text-amber-600'}`}>{statusLabel[advertisement.estado]}{advertisement.activo ? ' · visible' : ''}</p>
                {advertisement.notaRevision && <p className="mt-1 text-[10px] text-slate-500">{advertisement.notaRevision}</p>}
              </div>
              <button type="button" onClick={() => void deleteAdvertisement(advertisement)} aria-label={`Quitar ${advertisement.titulo}`} className="shrink-0 rounded-lg border border-red-200 p-2 text-red-600 dark:border-red-900 dark:text-red-400">
                <Trash2 size={14} />
              </button>
            </article>
          ))}
        </div>}
    </section>
  );
}
