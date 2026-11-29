import { useEffect, useState } from 'react';
import { Building2, MapPin, Save } from 'lucide-react';
import { loadGoogleMaps, mensajeErrorGoogleMaps } from './googleMaps';

interface PerfilEmpresa {
  usuario_id: number;
  nombre_empresa: string;
  direccion: string;
  lat: number | null;
  lon: number | null;
  indicaciones: string;
  activo: boolean;
}

interface SugerenciaEmpresa {
  etiqueta: string;
  prediction: google.maps.places.PlacePrediction;
}

interface CompanyAccountPanelProps {
  apiBaseUrl: string;
  darkMode: boolean;
  perfil: PerfilEmpresa | null;
  authenticatedRequest: (url: string, options?: RequestInit) => Promise<Response>;
  onProfileChanged: (profile: PerfilEmpresa | null) => void;
}

export function CompanyAccountPanel({
  apiBaseUrl,
  darkMode,
  perfil,
  authenticatedRequest,
  onProfileChanged
}: CompanyAccountPanelProps) {
  const [nombreEmpresa, setNombreEmpresa] = useState(perfil?.nombre_empresa ?? '');
  const [direccion, setDireccion] = useState(perfil?.direccion ?? '');
  const [indicaciones, setIndicaciones] = useState(perfil?.indicaciones ?? '');
  const [lat, setLat] = useState<number | null>(perfil?.lat ?? null);
  const [lon, setLon] = useState<number | null>(perfil?.lon ?? null);
  const [sugerencias, setSugerencias] = useState<SugerenciaEmpresa[]>([]);
  const [guardando, setGuardando] = useState(false);
  const [buscando, setBuscando] = useState(false);
  const [error, setError] = useState('');
  const [mensaje, setMensaje] = useState('');

  useEffect(() => {
    setNombreEmpresa(perfil?.nombre_empresa ?? '');
    setDireccion(perfil?.direccion ?? '');
    setIndicaciones(perfil?.indicaciones ?? '');
    setLat(perfil?.lat ?? null);
    setLon(perfil?.lon ?? null);
  }, [perfil]);

  const buscarDirecciones = async (value: string) => {
    setDireccion(value);
    setLat(null);
    setLon(null);
    setError('');
    setMensaje('');
    if (value.trim().length < 3) {
      setSugerencias([]);
      return;
    }

    setBuscando(true);
    try {
      const { places } = await loadGoogleMaps();
      const response = await places.AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input: value,
        includedRegionCodes: ['ve'],
        language: 'es',
        region: 'VE',
        locationBias: { center: { lat: 10.25, lng: -67.96 }, radius: 25_000 }
      });
      setSugerencias(response.suggestions.flatMap(suggestion => {
        const prediction = suggestion.placePrediction;
        if (!prediction) return [];
        return [{ etiqueta: prediction.text.toString(), prediction }];
      }).slice(0, 5));
    } catch (requestError) {
      console.error('No se pudo buscar la dirección empresarial:', requestError);
      setError(mensajeErrorGoogleMaps(requestError, 'Places API (New)'));
      setSugerencias([]);
    } finally {
      setBuscando(false);
    }
  };

  const seleccionarDireccion = async (sugerencia: SugerenciaEmpresa) => {
    setBuscando(true);
    setError('');
    setSugerencias([]);
    try {
      const place = sugerencia.prediction.toPlace();
      await place.fetchFields({ fields: ['formattedAddress', 'location'] });
      if (!place.location) throw new Error('No se pudo determinar el punto exacto del establecimiento.');
      setDireccion(place.formattedAddress || sugerencia.etiqueta);
      setLat(place.location.lat());
      setLon(place.location.lng());
    } catch (requestError) {
      console.error('No se pudo seleccionar la dirección empresarial:', requestError);
      setError(requestError instanceof Error ? requestError.message : 'No se pudo seleccionar la dirección.');
    } finally {
      setBuscando(false);
    }
  };

  const guardarPerfil = async (event: React.FormEvent) => {
    event.preventDefault();
    setGuardando(true);
    setError('');
    setMensaje('');
    try {
      if (lat === null || lon === null) {
        throw new Error('Selecciona una dirección de las sugerencias para guardar su ubicación exacta.');
      }
      const response = await authenticatedRequest(`${apiBaseUrl}/api/empresa/me`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre_empresa: nombreEmpresa,
          direccion,
          indicaciones,
          lat,
          lon
        })
      });
      const data: { perfil?: PerfilEmpresa; error?: string } = await response.json();
      if (!response.ok || !data.perfil) throw new Error(data.error || 'No se pudo guardar el perfil empresarial.');
      onProfileChanged(data.perfil);
      setMensaje('Perfil empresarial guardado.');
    } catch (requestError) {
      console.error('No se pudo guardar el perfil empresarial:', requestError);
      setError(requestError instanceof Error ? requestError.message : 'No se pudo guardar el perfil empresarial.');
    } finally {
      setGuardando(false);
    }
  };

  if (!perfil) return null;

  const inputStyle = `mt-1 w-full rounded-xl border px-3 py-2.5 text-sm ${darkMode ? 'border-slate-700 bg-slate-950 text-white' : 'border-slate-200 bg-white text-slate-900'}`;
  return (
    <section className={`rounded-2xl border p-4 ${darkMode ? 'border-slate-800 bg-slate-950/60' : 'border-orange-100 bg-slate-50'}`}>
      <div className="mb-4 flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FF5722]/10 text-[#FF5722]">
          <Building2 size={19} />
        </span>
        <div>
          <h3 className="text-sm font-black">Perfil de empresa</h3>
          <p className="text-[11px] text-slate-500">Una cuenta y ubicación por local.</p>
        </div>
      </div>
      <form onSubmit={guardarPerfil} className="space-y-3">
        <label className="block text-xs font-bold">
          Nombre del local
          <input required maxLength={100} value={nombreEmpresa} onChange={event => setNombreEmpresa(event.target.value)} className={inputStyle} />
        </label>
        <label className="block text-xs font-bold">
          Dirección exacta
          <div className="relative">
            <input required maxLength={300} value={direccion} onChange={event => void buscarDirecciones(event.target.value)} placeholder="Busca y selecciona el local en Google Maps" className={inputStyle} />
            {sugerencias.length > 0 && (
              <div className={`absolute left-0 right-0 top-full z-30 mt-1 overflow-hidden rounded-xl border shadow-xl ${darkMode ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}>
                {sugerencias.map((sugerencia, index) => (
                  <button key={`${sugerencia.etiqueta}-${index}`} type="button" onClick={() => void seleccionarDireccion(sugerencia)} className={`flex w-full items-start gap-2 border-b p-3 text-left text-xs last:border-0 ${darkMode ? 'border-slate-800 hover:bg-slate-800' : 'border-slate-100 hover:bg-orange-50'}`}>
                    <MapPin size={14} className="mt-0.5 shrink-0 text-[#FF5722]" />
                    <span>{sugerencia.etiqueta}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          {buscando && <span className="mt-1 block text-[10px] text-slate-500">Buscando ubicación…</span>}
          {lat !== null && lon !== null && <span className="mt-1 block text-[10px] font-semibold text-emerald-600">Ubicación exacta seleccionada</span>}
        </label>
        <label className="block text-xs font-bold">
          Indicaciones para el repartidor
          <textarea maxLength={300} rows={2} value={indicaciones} onChange={event => setIndicaciones(event.target.value)} className={inputStyle} />
        </label>
        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-xs text-red-700 dark:bg-red-950/30 dark:text-red-300">{error}</p>}
        {mensaje && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-xs text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300">{mensaje}</p>}
        <button type="submit" disabled={guardando || buscando} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#FF5722] px-4 py-3 text-xs font-black text-white disabled:cursor-not-allowed disabled:opacity-50">
          <Save size={15} /> {guardando ? 'Guardando…' : 'Guardar perfil'}
        </button>
      </form>
    </section>
  );
}
