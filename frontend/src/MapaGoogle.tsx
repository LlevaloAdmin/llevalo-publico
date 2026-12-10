import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, CornerUpLeft, CornerUpRight, Navigation, RotateCcw } from 'lucide-react';
import { loadGoogleMaps, mensajeErrorGoogleMaps, type GoogleMapsLibraries } from './googleMaps';

interface Coordenadas {
  lat: number;
  lng: number;
}

interface IndicacionNavegacion {
  instrucciones: string;
  maniobra: string;
  distanciaMetros: number;
  indicePaso: number;
  esDestino?: boolean;
}

interface MapaGoogleProps {
  coordsOrigen?: Coordenadas | null;
  coordsDestino?: Coordenadas | null;
  coordsUsuario?: Coordenadas | null;
  modoSeleccion?: 'origen' | 'destino' | null;
  onMapClick?: (lat: number, lng: number) => void;
  onRutaCalculada?: (distanciaKm: number, tiempoMin: number) => void;
  onErrorRuta?: (mensaje: string) => void;
  mini?: boolean;
  interactivo?: boolean;
  mostrarRuta?: boolean;
  mostrarPines?: boolean;
  navegacionActiva?: boolean;
  seguirUsuario?: boolean;
  darkMode?: boolean;
  recentrarUsuario?: number;
}

const distanciaEntre = (a: Coordenadas, b: Coordenadas): number => {
  const radioTierra = 6_371_000;
  const lat1 = a.lat * Math.PI / 180;
  const lat2 = b.lat * Math.PI / 180;
  const deltaLat = (b.lat - a.lat) * Math.PI / 180;
  const deltaLng = (b.lng - a.lng) * Math.PI / 180;
  const formula = Math.sin(deltaLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
  return radioTierra * 2 * Math.atan2(Math.sqrt(formula), Math.sqrt(1 - formula));
};

const buscarIndicacionNavegacion = (
  pasos: google.maps.routes.RouteLegStep[],
  ubicacion: Coordenadas,
  indiceActual: number
): IndicacionNavegacion | null => {
  let pasoMasCercano = -1;
  let segmentoMasCercano = -1;
  let proyeccionMasCercana: Coordenadas | null = null;
  let distanciaMasCercana = Number.POSITIVE_INFINITY;
  const metrosPorLatitud = 111_320;
  const metrosPorLongitud = metrosPorLatitud * Math.cos(ubicacion.lat * Math.PI / 180);

  for (let indicePaso = Math.max(0, indiceActual); indicePaso < pasos.length; indicePaso += 1) {
    const puntos = pasos[indicePaso].path;
    if (puntos.length === 0) continue;
    for (let indicePunto = 0; indicePunto < Math.max(1, puntos.length - 1); indicePunto += 1) {
      const inicio = puntos[indicePunto];
      const fin = puntos[Math.min(indicePunto + 1, puntos.length - 1)];
      const ax = (inicio.lng - ubicacion.lng) * metrosPorLongitud;
      const ay = (inicio.lat - ubicacion.lat) * metrosPorLatitud;
      const bx = (fin.lng - ubicacion.lng) * metrosPorLongitud;
      const by = (fin.lat - ubicacion.lat) * metrosPorLatitud;
      const segmentoX = bx - ax;
      const segmentoY = by - ay;
      const longitudAlCuadrado = segmentoX * segmentoX + segmentoY * segmentoY;
      const fraccion = longitudAlCuadrado === 0
        ? 0
        : Math.max(0, Math.min(1, -(ax * segmentoX + ay * segmentoY) / longitudAlCuadrado));
      const proyeccion = {
        lat: inicio.lat + (fin.lat - inicio.lat) * fraccion,
        lng: inicio.lng + (fin.lng - inicio.lng) * fraccion
      };
      const distancia = Math.hypot(ax + fraccion * segmentoX, ay + fraccion * segmentoY);
      if (distancia < distanciaMasCercana) {
        distanciaMasCercana = distancia;
        pasoMasCercano = indicePaso;
        segmentoMasCercano = indicePunto;
        proyeccionMasCercana = proyeccion;
      }
    }
  }

  if (pasoMasCercano < 0 || segmentoMasCercano < 0 || !proyeccionMasCercana) return null;
  const paso = pasos[pasoMasCercano];
  const puntos = paso.path;
  let distanciaRestante = puntos.length === 1
    ? distanciaMasCercana
    : distanciaMasCercana + distanciaEntre(proyeccionMasCercana, {
      lat: puntos[segmentoMasCercano + 1].lat,
      lng: puntos[segmentoMasCercano + 1].lng
    });
  for (let indicePunto = segmentoMasCercano + 2; indicePunto < puntos.length; indicePunto += 1) {
    const anterior = puntos[indicePunto - 1];
    const actual = puntos[indicePunto];
    distanciaRestante += distanciaEntre(
      { lat: anterior.lat, lng: anterior.lng },
      { lat: actual.lat, lng: actual.lng }
    );
  }

  const instrucciones = (paso.instructions || 'Sigue la ruta')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    instrucciones,
    maniobra: paso.maneuver || 'STRAIGHT',
    distanciaMetros: distanciaRestante,
    indicePaso: pasoMasCercano
  };
};

const distanciaRestanteEnRuta = (ruta: Coordenadas[], ubicacion: Coordenadas): number => {
  if (ruta.length < 2) return ruta[0] ? distanciaEntre(ubicacion, ruta[0]) : 0;
  const metrosPorLatitud = 111_320;
  const metrosPorLongitud = metrosPorLatitud * Math.cos(ubicacion.lat * Math.PI / 180);
  let segmentoCercano = 0;
  let proyeccionCercana = 0;
  let distanciaMasCercana = Number.POSITIVE_INFINITY;
  for (let indice = 0; indice < ruta.length - 1; indice += 1) {
    const inicio = ruta[indice];
    const fin = ruta[indice + 1];
    const ax = (inicio.lng - ubicacion.lng) * metrosPorLongitud;
    const ay = (inicio.lat - ubicacion.lat) * metrosPorLatitud;
    const bx = (fin.lng - ubicacion.lng) * metrosPorLongitud;
    const by = (fin.lat - ubicacion.lat) * metrosPorLatitud;
    const segmentoX = bx - ax;
    const segmentoY = by - ay;
    const longitudCuadrada = segmentoX * segmentoX + segmentoY * segmentoY;
    const fraccion = longitudCuadrada === 0
      ? 0
      : Math.max(0, Math.min(1, -(ax * segmentoX + ay * segmentoY) / longitudCuadrada));
    const distancia = Math.hypot(ax + fraccion * segmentoX, ay + fraccion * segmentoY);
    if (distancia < distanciaMasCercana) {
      distanciaMasCercana = distancia;
      segmentoCercano = indice;
      proyeccionCercana = fraccion;
    }
  }
  const inicio = ruta[segmentoCercano];
  const fin = ruta[segmentoCercano + 1];
  const proyeccion = {
    lat: inicio.lat + (fin.lat - inicio.lat) * proyeccionCercana,
    lng: inicio.lng + (fin.lng - inicio.lng) * proyeccionCercana
  };
  let distancia = distanciaMasCercana + distanciaEntre(proyeccion, fin);
  for (let indice = segmentoCercano + 2; indice < ruta.length; indice += 1) {
    distancia += distanciaEntre(ruta[indice - 1], ruta[indice]);
  }
  return distancia;
};

const crearIcono = (color: string, radio: number): google.maps.Symbol => ({
  path: google.maps.SymbolPath.CIRCLE,
  scale: radio,
  fillColor: color,
  fillOpacity: 1,
  strokeColor: '#ffffff',
  strokeWeight: 2
});

export default function MapaGoogle({
  coordsOrigen,
  coordsDestino,
  coordsUsuario,
  modoSeleccion,
  onMapClick,
  onRutaCalculada,
  onErrorRuta,
  mini = false,
  interactivo = true,
  mostrarRuta = false,
  mostrarPines = false,
  navegacionActiva = false,
  seguirUsuario = false,
  darkMode = false,
  recentrarUsuario = 0
}: MapaGoogleProps) {
  const mapContainer = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<google.maps.Map | null>(null);
  const librariesRef = useRef<GoogleMapsLibraries | null>(null);
  const markerOrigenRef = useRef<google.maps.Marker | null>(null);
  const markerDestinoRef = useRef<google.maps.Marker | null>(null);
  const markerUsuarioRef = useRef<google.maps.Marker | null>(null);
  const routePolylineRef = useRef<google.maps.Polyline | null>(null);
  const onMapClickRef = useRef(onMapClick);
  const onRutaCalculadaRef = useRef(onRutaCalculada);
  const onErrorRutaRef = useRef(onErrorRuta);
  const routeRequestKeyRef = useRef<string | null>(null);
  const routeCoordinatesRef = useRef<Coordenadas[]>([]);
  const routeStepsRef = useRef<google.maps.routes.RouteLegStep[]>([]);
  const navigationStepIndexRef = useRef(0);
  const ultimaVozRef = useRef('');
  const routeRequestRef = useRef<((
    routeKey: string,
    origen: Coordenadas,
    destino: Coordenadas
  ) => Promise<void> | void) | null>(null);
  const lastDirectionsAtRef = useRef(0);
  const seguimientoActivoRef = useRef(seguirUsuario);
  const seguirUsuarioRef = useRef(seguirUsuario);
  const coordsUsuarioRef = useRef(coordsUsuario);
  const ubicacionBaseSeguimientoRef = useRef<Coordenadas | null>(coordsUsuario ?? null);
  const opcionesInicialesRef = useRef({ mini, interactivo });
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState('');
  const [errorNavegacion, setErrorNavegacion] = useState('');
  const [indicacionNavegacion, setIndicacionNavegacion] = useState<IndicacionNavegacion | null>(null);

  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);

  useEffect(() => {
    onRutaCalculadaRef.current = onRutaCalculada;
  }, [onRutaCalculada]);

  useEffect(() => {
    onErrorRutaRef.current = onErrorRuta;
  }, [onErrorRuta]);

  useEffect(() => {
    coordsUsuarioRef.current = coordsUsuario;
  }, [coordsUsuario]);

  useEffect(() => {
    seguirUsuarioRef.current = seguirUsuario;
    seguimientoActivoRef.current = seguirUsuario;
    if (seguirUsuario) ubicacionBaseSeguimientoRef.current = coordsUsuarioRef.current ?? null;
  }, [seguirUsuario]);

  useEffect(() => {
    let descartado = false;
    void loadGoogleMaps().then(libraries => {
      if (descartado || !mapContainer.current) return;
      librariesRef.current = libraries;
      const centroInicial = coordsUsuarioRef.current ?? { lat: 10.2291, lng: -68.0055 };
      const { mini: esMini, interactivo: esInteractivo } = opcionesInicialesRef.current;
      const map = new libraries.maps.Map(mapContainer.current, {
        center: centroInicial,
        zoom: esMini ? 12 : 14,
        mapTypeId: libraries.maps.MapTypeId.ROADMAP,
        disableDefaultUI: true,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
        rotateControl: false,
        clickableIcons: false,
        gestureHandling: esMini || !esInteractivo ? 'none' : 'greedy',
        zoomControl: false
      });
      mapInstance.current = map;
      routePolylineRef.current = new google.maps.Polyline({
        map,
        path: [],
        strokeColor: '#FF5722',
        strokeOpacity: 0.88,
        strokeWeight: esMini ? 4 : 6,
        zIndex: 2
      });
      setMapError('');
      setMapReady(true);
    }).catch(error => {
      if (descartado) return;
      console.error('No se pudo cargar Google Maps:', error);
      setMapError(error instanceof Error ? error.message : 'No se pudo cargar Google Maps.');
    });

    return () => {
      descartado = true;
      markerOrigenRef.current = null;
      markerDestinoRef.current = null;
      markerUsuarioRef.current = null;
      routePolylineRef.current = null;
      mapInstance.current = null;
      librariesRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapInstance.current;
    if (!mapReady || !map) return;
    map.setOptions({
      disableDefaultUI: true,
      gestureHandling: mini || !interactivo ? 'none' : 'greedy',
      zoomControl: false
    });
    const clickListener = map.addListener('click', (event: google.maps.MapMouseEvent) => {
      const location = event.latLng;
      if (location) onMapClickRef.current?.(location.lat(), location.lng());
    });
    const dragListener = map.addListener('dragstart', () => {
      if (!seguirUsuarioRef.current) return;
      seguimientoActivoRef.current = false;
      ubicacionBaseSeguimientoRef.current = coordsUsuarioRef.current ?? null;
    });
    return () => {
      clickListener.remove();
      dragListener.remove();
    };
  }, [interactivo, mapReady, mini]);

  useEffect(() => {
    const map = mapInstance.current;
    if (!mapReady || !map) return;

    const actualizarMarcador = (
      markerRef: React.MutableRefObject<google.maps.Marker | null>,
      position: Coordenadas | null | undefined,
      color: string,
      radius: number,
      visible: boolean
    ) => {
      if (!position || !visible) {
        markerRef.current?.setMap(null);
        return;
      }
      if (!markerRef.current) {
        markerRef.current = new google.maps.Marker({
          map,
          position,
          icon: crearIcono(color, radius),
          clickable: false,
          zIndex: color === '#2563EB' ? 3 : 2
        });
      } else {
        markerRef.current.setMap(map);
        markerRef.current.setPosition(position);
      }
    };

    actualizarMarcador(markerUsuarioRef, coordsUsuario, '#2563EB', 8, true);
    actualizarMarcador(markerOrigenRef, coordsOrigen, '#10B981', mini ? 7 : 10, mostrarPines);
    actualizarMarcador(markerDestinoRef, coordsDestino, '#EF4444', mini ? 7 : 10, mostrarPines);
  }, [coordsDestino, coordsOrigen, coordsUsuario, mapReady, mini, mostrarPines]);

  useEffect(() => {
    const map = mapInstance.current;
    if (!mapReady || !map) return;
    const rutaActual = routePolylineRef.current;
    if (!mostrarRuta || !coordsOrigen || !coordsDestino) {
      routeRequestKeyRef.current = null;
      routeCoordinatesRef.current = [];
      routeStepsRef.current = [];
      navigationStepIndexRef.current = 0;
      // The route overlay must clear when its external route inputs disappear.
      // oxlint-disable-next-line react/set-state-in-effect
      setIndicacionNavegacion(null);
      setErrorNavegacion('');
      rutaActual?.setPath([]);
      return;
    }

    const libraries = librariesRef.current;
    if (!libraries) return;
    const routeKey = `${navegacionActiva ? 'navigation:' : ''}${coordsOrigen.lat},${coordsOrigen.lng};${coordsDestino.lat},${coordsDestino.lng}`;

    const calculateRoute = async (
      key: string,
      origen: Coordenadas,
      destino: Coordenadas
    ): Promise<void> => {
      lastDirectionsAtRef.current = Date.now();
      setErrorNavegacion('');
      try {
        const response = await libraries.routes.Route.computeRoutes({
          origin: origen,
          destination: destino,
          travelMode: 'DRIVING',
          region: 'VE',
          language: 'es',
          routingPreference: 'TRAFFIC_UNAWARE',
          polylineQuality: navegacionActiva ? 'HIGH_QUALITY' : 'OVERVIEW',
          fields: navegacionActiva
            ? [
              'path',
              'distanceMeters',
              'durationMillis',
              'viewport',
              'legs.steps.path',
              'legs.steps.instructions',
              'legs.steps.maneuver'
            ]
            : ['path', 'distanceMeters', 'durationMillis', 'viewport']
        });
        if (routeRequestKeyRef.current !== key) return;
        const route = response.routes?.[0];
        if (!route?.path?.length || !route.distanceMeters || !route.durationMillis) {
          routeCoordinatesRef.current = [];
          routeStepsRef.current = [];
          navigationStepIndexRef.current = 0;
          setIndicacionNavegacion(null);
          setErrorNavegacion('Google no encontró una ruta transitable entre esos puntos. Ajusta las ubicaciones.');
          rutaActual?.setPath([]);
          onErrorRutaRef.current?.('Google no encontró una ruta transitable entre esos puntos. Ajusta las ubicaciones.');
          return;
        }

        const path = route.path.map(point => ({ lat: point.lat, lng: point.lng }));
        routeCoordinatesRef.current = path;
        routeStepsRef.current = route.legs?.flatMap(leg => leg.steps) ?? [];
        navigationStepIndexRef.current = 0;
        const ubicacionActual = coordsUsuarioRef.current ?? origen;
        const indicacion = navegacionActiva
          ? buscarIndicacionNavegacion(routeStepsRef.current, ubicacionActual, 0)
          : null;
        setIndicacionNavegacion(indicacion ?? (navegacionActiva ? {
          instrucciones: 'Continúa por la ruta hacia tu destino',
          maniobra: 'STRAIGHT',
          distanciaMetros: route.distanceMeters,
          indicePaso: 0,
          esDestino: true
        } : null));
        if (navegacionActiva && routeStepsRef.current.length === 0) {
          setErrorNavegacion('Google no devolvió giros detallados; se muestra la distancia al destino.');
        }
        rutaActual?.setPath(path);
        if (onRutaCalculadaRef.current && !mini) {
          onRutaCalculadaRef.current(
            Math.max(0.5, Number((route.distanceMeters / 1000).toFixed(1))),
            Math.max(2, Math.round(route.durationMillis / 60_000))
          );
        }
        if (!mini && !navegacionActiva && route.viewport) {
          map.fitBounds(route.viewport, 90);
        }
      } catch (error) {
        if (routeRequestKeyRef.current !== key) return;
        console.error('Error calculando la ruta con Google Routes:', error);
        const mensaje = mensajeErrorGoogleMaps(error, 'Routes API');
        setIndicacionNavegacion(null);
        setErrorNavegacion(mensaje);
        onErrorRutaRef.current?.(mensaje);
      }
    };

    routeRequestRef.current = calculateRoute;
    if (routeRequestKeyRef.current !== routeKey) {
      routeRequestKeyRef.current = routeKey;
      routeCoordinatesRef.current = [];
      routeStepsRef.current = [];
      navigationStepIndexRef.current = 0;
      setIndicacionNavegacion(null);
      setErrorNavegacion('');
      ultimaVozRef.current = '';
      rutaActual?.setPath([]);
      const routeStart = navegacionActiva && coordsUsuario ? coordsUsuario : coordsOrigen;
      void calculateRoute(routeKey, routeStart, coordsDestino);
    }
  }, [coordsDestino, coordsOrigen, coordsUsuario, mapReady, mini, mostrarRuta, navegacionActiva]);

  useEffect(() => {
    const map = mapInstance.current;
    if (!mapReady || !map || !seguirUsuario || !coordsUsuario) return;
    const ubicacionBase = ubicacionBaseSeguimientoRef.current;
    if (!seguimientoActivoRef.current && ubicacionBase) {
      if (distanciaEntre(ubicacionBase, coordsUsuario) < 30) return;
      seguimientoActivoRef.current = true;
    }
    const centro = map.getCenter();
    if (centro && distanciaEntre(
      { lat: centro.lat(), lng: centro.lng() },
      coordsUsuario
    ) < 4) return;
    ubicacionBaseSeguimientoRef.current = coordsUsuario;
    map.panTo(coordsUsuario);
  }, [coordsUsuario, mapReady, seguirUsuario]);

  useEffect(() => {
    if (!navegacionActiva || !coordsUsuario) {
      setIndicacionNavegacion(null);
      return;
    }
    const indicacion = buscarIndicacionNavegacion(
      routeStepsRef.current,
      coordsUsuario,
      navigationStepIndexRef.current
    );
    if (indicacion) {
      navigationStepIndexRef.current = indicacion.indicePaso;
      setIndicacionNavegacion(indicacion);
    } else if (routeCoordinatesRef.current.length > 1) {
      setIndicacionNavegacion({
        instrucciones: 'Continúa por la ruta hacia tu destino',
        maniobra: 'STRAIGHT',
        distanciaMetros: distanciaRestanteEnRuta(routeCoordinatesRef.current, coordsUsuario),
        indicePaso: navigationStepIndexRef.current,
        esDestino: true
      });
    } else {
      setIndicacionNavegacion(null);
    }
  }, [coordsUsuario, navegacionActiva]);

  useEffect(() => {
    if (!navegacionActiva || !indicacionNavegacion) {
      ultimaVozRef.current = '';
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      return;
    }
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    const distancia = indicacionNavegacion.distanciaMetros;
    const umbral = distancia <= 30 ? 'ahora' : distancia <= 180 ? 'cerca' : distancia <= 600 ? 'aviso' : '';
    if (!umbral) return;
    const clave = `${indicacionNavegacion.indicePaso}:${umbral}:${indicacionNavegacion.esDestino ? 'destino' : 'giro'}`;
    if (ultimaVozRef.current === clave) return;
    ultimaVozRef.current = clave;
    const texto = indicacionNavegacion.esDestino
      ? `Continúa hacia el destino. Te faltan ${Math.max(0, Math.round(distancia))} metros.`
      : umbral === 'ahora'
        ? `Ahora, ${indicacionNavegacion.instrucciones}.`
        : `${umbral === 'cerca' ? 'En menos de 200 metros' : 'En aproximadamente 500 metros'}, ${indicacionNavegacion.instrucciones}.`;
    const voz = new SpeechSynthesisUtterance(texto);
    voz.lang = 'es-VE';
    voz.rate = 1;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(voz);
  }, [indicacionNavegacion, navegacionActiva]);

  useEffect(() => {
    const ubicacion = coordsUsuarioRef.current;
    if (!recentrarUsuario || !mapReady || !ubicacion) return;
    seguimientoActivoRef.current = true;
    ubicacionBaseSeguimientoRef.current = ubicacion;
    mapInstance.current?.panTo(ubicacion);
    mapInstance.current?.setZoom(15);
  }, [mapReady, recentrarUsuario]);

  useEffect(() => {
    const coordinates = routeCoordinatesRef.current;
    const routeKey = routeRequestKeyRef.current;
    if (!navegacionActiva || !coordsUsuario || !coordsDestino || coordinates.length < 2 || !routeKey) return;
    if (Date.now() - lastDirectionsAtRef.current < 30_000) return;

    const metersPerLatitude = 111_320;
    const metersPerLongitude = metersPerLatitude * Math.cos(coordsUsuario.lat * Math.PI / 180);
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (let index = 1; index < coordinates.length; index += 1) {
      const previous = coordinates[index - 1];
      const current = coordinates[index];
      const ax = (previous.lng - coordsUsuario.lng) * metersPerLongitude;
      const ay = (previous.lat - coordsUsuario.lat) * metersPerLatitude;
      const bx = (current.lng - coordsUsuario.lng) * metersPerLongitude;
      const by = (current.lat - coordsUsuario.lat) * metersPerLatitude;
      const segmentX = bx - ax;
      const segmentY = by - ay;
      const segmentLengthSquared = segmentX * segmentX + segmentY * segmentY;
      const projection = segmentLengthSquared === 0
        ? 0
        : Math.max(0, Math.min(1, -(ax * segmentX + ay * segmentY) / segmentLengthSquared));
      const distance = Math.hypot(ax + projection * segmentX, ay + projection * segmentY);
      nearestDistance = Math.min(nearestDistance, distance);
    }

    if (nearestDistance > 50) {
      void routeRequestRef.current?.(routeKey, coordsUsuario, coordsDestino);
    }
  }, [coordsDestino, coordsUsuario, navegacionActiva]);

  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;
    map.setOptions({ draggableCursor: modoSeleccion ? 'crosshair' : null });
  }, [mapReady, modoSeleccion]);

  const maniobra = indicacionNavegacion?.maniobra.toUpperCase() ?? '';
  const IconoManiobra = maniobra.includes('UTURN')
    ? RotateCcw
    : maniobra.includes('LEFT')
      ? CornerUpLeft
      : maniobra.includes('RIGHT')
        ? CornerUpRight
        : maniobra.includes('STRAIGHT')
          ? ArrowUp
          : Navigation;
  const distanciaHastaGiro = indicacionNavegacion
    ? indicacionNavegacion.distanciaMetros >= 1000
      ? `${(indicacionNavegacion.distanciaMetros / 1000).toFixed(1)} km`
      : `${Math.max(0, Math.round(indicacionNavegacion.distanciaMetros))} m`
    : null;

  return (
    <div className={`google-map relative h-full w-full overflow-hidden rounded-3xl ${mini ? 'shadow-inner' : `shadow-md border ${darkMode ? 'border-slate-700' : 'border-orange-100'}`}`}>
      <div ref={mapContainer} className="h-full w-full" />
      {navegacionActiva && (
        <div role="status" className={`absolute inset-x-3 bottom-3 z-10 rounded-2xl border p-3 shadow-lg backdrop-blur-md ${darkMode ? 'border-slate-700 bg-slate-900/95 text-white' : 'border-white/80 bg-white/95 text-slate-900'}`}>
          {indicacionNavegacion && distanciaHastaGiro ? (
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#FF5722] text-white">
                <IconoManiobra size={22} />
              </span>
              <div className="min-w-0">
                <p className="text-[10px] font-black uppercase tracking-wide text-[#FF5722]">{indicacionNavegacion.esDestino ? 'Distancia al destino' : 'Próxima indicación'} · {distanciaHastaGiro}</p>
                <p className="mt-0.5 text-sm font-bold leading-snug">{indicacionNavegacion.instrucciones}</p>
              </div>
            </div>
          ) : (
            <p className="text-xs font-semibold text-slate-500 dark:text-slate-300">
              {errorNavegacion || (coordsUsuario ? 'Cargando indicaciones giro a giro…' : 'Activa la ubicación para recibir indicaciones giro a giro.')}
            </p>
          )}
          {errorNavegacion && indicacionNavegacion && <p className="mt-2 text-[10px] font-medium text-amber-600 dark:text-amber-300">{errorNavegacion}</p>}
        </div>
      )}
      {mapError && (
        <div role="alert" className="absolute inset-x-3 top-3 z-10 rounded-xl border border-amber-300 bg-amber-50/95 p-3 text-xs font-medium text-amber-900 shadow">
          No se pudo cargar Google Maps: {mapError}
        </div>
      )}
    </div>
  );
}
