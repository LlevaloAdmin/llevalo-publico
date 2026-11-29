import { useEffect, useState } from 'react';
import { Building2, MapPin, Navigation, Save } from 'lucide-react';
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
  const [avisoUbicacion, setAvisoUbicacion] = useState('');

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
    setAvisoUbicacion('');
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
    setAvisoUbicacion('');
    setSugerencias([]);
    try {
      const place = sugerencia.prediction.toPlace();
      await place.fetchFields({ fields: ['displayName', 'formattedAddress', 'location'] });
      if (!place.location) throw new Error('No se pudo determinar el punto exacto del establecimiento.');
      if (!nombreEmpresa.trim() && place.displayName) setNombreEmpresa(place.displayName);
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

  const usarUbicacionActual = async () => {
    setError('');
    setMensaje('');
    setAvisoUbicacion('');
    setSugerencias([]);
    if (!navigator.geolocation) {
      setError('Este dispositivo o navegador no permite acceder a la ubicación.');
      return;
    }

    setBuscando(true);
    try {
      const location = await new Promise<{ lat: number; lng: number }>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(
          position => resolve({ lat: position.coords.latitude, lng: position.coords.longitude }),
          locationError => reject(new Error(
            locationError.code === locationError.PERMISSION_DENIED
              ? 'Permite el acceso a la ubicación en los permisos de la app o del navegador.'
              : locationError.code === locationError.POSITION_UNAVAILABLE
                ? 'No se pudo obtener tu ubicación. Activa el GPS o los servicios de ubicación.'
                : 'La solicitud de ubicación tardó demasiado. Comprueba el GPS e inténtalo de nuevo.'
          )),
          { enableHighAccuracy: true, maximumAge: 10_000, timeout: 15_000 }
        );
      });
      setLat(location.lat);
      setLon(location.lng);
      try {
        const { geocoding } = await loadGoogleMaps();
        const response = await new geocoding.Geocoder().geocode({
          location,
          language: 'es',
          region: 'VE'
        });
        const address = response.results.find(result =>
          result.formatted_address?.trim() && !result.types.includes('plus_code')
        )?.formatted_address?.trim();
        if (!address) throw new Error('Google Maps no encontró una dirección para tu ubicación.');
        setDireccion(address);
      } catch (geocodingError) {
        console.error('No se pudo convertir la ubicación GPS en una dirección:', geocodingError);
        setDireccion(`Ubicación GPS: ${location.lat.toFixed(6)}, ${location.lng.toFixed(6)}`);
        setAvisoUbicacion('No se encontró la dirección. Escribe una o selecciona una sugerencia de Google Maps.');
      }
    } catch (requestError) {
      console.error('No se pudo completar la ubicación actual de la empresa:', requestError);
      setError(requestError instanceof Error
        ? requestError.message
        : mensajeErrorGoogleMaps(requestError, 'Geocoding'));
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

  const inputStyle = `w-full rounded-xl border px-3 py-2.5 text-sm ${darkMode ? 'border-slate-700 bg-slate-950 text-white' : 'border-slate-200 bg-white text-slate-900'}`;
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
          <input required maxLength={100} value={nombreEmpresa} onChange={event => setNombreEmpresa(event.target.value)} className={`mt-1 ${inputStyle}`} />
        </label>
        <label className="block text-xs font-bold">
          Dirección exacta
          <div className="relative mt-1">
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2">
              <input required maxLength={300} value={direccion} onChange={event => void buscarDirecciones(event.target.value)} placeholder="Busca y selecciona el local en Google Maps" className={`${inputStyle} min-w-0`} />
              <button
                type="button"
                onClick={() => void usarUbicacionActual()}
                disabled={buscando || guardando}
                aria-label="Usar mi ubicación actual"
                title="Usar mi ubicación actual"
                className={`inline-flex h-full min-h-11 w-11 items-center justify-center rounded-xl border text-[#FF5722] disabled:opacity-50 ${darkMode ? 'border-slate-700 bg-slate-900 hover:bg-slate-800' : 'border-orange-200 bg-orange-50 hover:bg-orange-100'}`}
              >
                <Navigation size={17} className={buscando ? 'animate-pulse' : ''} />
              </button>
            </div>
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
          <span className="mt-1 block text-[10px] font-normal text-slate-500">
            Escribe el nombre del negocio o una dirección y selecciona una sugerencia para fijar su ubicación exacta.
          </span>
          {buscando && <span className="mt-1 block text-[10px] text-slate-500">Buscando ubicación…</span>}
          {avisoUbicacion && <span role="status" className="mt-1 block text-[10px] font-normal text-amber-600 dark:text-amber-400">{avisoUbicacion}</span>}
        </label>
        <label className="block text-xs font-bold">
          Indicaciones para el repartidor
          <textarea maxLength={300} rows={2} value={indicaciones} onChange={event => setIndicaciones(event.target.value)} className={`mt-1 ${inputStyle}`} />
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
