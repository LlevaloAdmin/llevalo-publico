import { useCallback, useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { proporcionAnuncio, type AnuncioPublicitario } from './advertising';

interface AdvertisingCarouselProps {
  anuncios: AnuncioPublicitario[];
  imageBaseUrl: string;
  darkMode: boolean;
}

export function AdvertisingCarousel({ anuncios, imageBaseUrl, darkMode }: AdvertisingCarouselProps) {
  const carouselRef = useRef<HTMLDivElement>(null);
  const indiceActualRef = useRef(0);
  const temporizadorScrollRef = useRef<number | null>(null);

  const irAAnuncio = useCallback((indice: number, behavior: ScrollBehavior = 'smooth') => {
    const carousel = carouselRef.current;
    if (!carousel) return;
    const anunciosVisibles = carousel.querySelectorAll<HTMLElement>('.ad-banner-slide');
    const cantidad = anunciosVisibles.length;
    if (cantidad < 2) return;

    const indiceNormalizado = (indice + cantidad) % cantidad;
    const anuncio = anunciosVisibles[indiceNormalizado];
    if (!anuncio) return;
    indiceActualRef.current = indiceNormalizado;
    carousel.scrollTo({
      left: anuncio.offsetLeft - carousel.clientLeft,
      behavior
    });
  }, []);

  useEffect(() => {
    if (anuncios.length < 2) return;
    const intervalId = window.setInterval(() => {
      irAAnuncio(indiceActualRef.current + 1);
    }, 5000);
    return () => window.clearInterval(intervalId);
  }, [anuncios.length, irAAnuncio]);

  useEffect(() => () => {
    if (temporizadorScrollRef.current !== null) {
      window.clearTimeout(temporizadorScrollRef.current);
    }
  }, []);

  if (anuncios.length === 0) return null;

  const actualizarIndiceAlTerminarScroll = () => {
    if (temporizadorScrollRef.current !== null) {
      window.clearTimeout(temporizadorScrollRef.current);
    }
    temporizadorScrollRef.current = window.setTimeout(() => {
      const carousel = carouselRef.current;
      if (!carousel) return;
      const anunciosVisibles = Array.from(carousel.querySelectorAll<HTMLElement>('.ad-banner-slide'));
      const centro = carousel.scrollLeft + carousel.clientLeft;
      const indiceMasCercano = anunciosVisibles.reduce((mejorIndice, anuncio, indice) => (
        Math.abs(anuncio.offsetLeft - centro) < Math.abs(anunciosVisibles[mejorIndice].offsetLeft - centro)
          ? indice
          : mejorIndice
      ), 0);
      indiceActualRef.current = indiceMasCercano;
    }, 120);
  };

  return (
    <section className="space-y-2" aria-label="Publicidad de aliados">
      <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-500">Aliados de Llévalo</p>
      <div className="relative">
        <div ref={carouselRef} onScroll={actualizarIndiceAlTerminarScroll} className={`horizontal-story-carousel ad-banner-carousel rounded-2xl ${darkMode ? 'bg-slate-950' : 'bg-[#FDFBF7]'}`} role="region" aria-label="Anuncios de aliados" aria-roledescription="carrusel" tabIndex={0}>
          {anuncios.map(anuncio => {
            const imageUrl = `${imageBaseUrl}${anuncio.imagenUrl}`;
            const contenido = (
              <>
                <img
                  src={imageUrl}
                  alt={anuncio.titulo}
                  loading="lazy"
                  style={{ objectFit: anuncio.ajuste || 'cover' }}
                />
              </>
            );
            const clases = 'ad-banner-slide';
            const estilo = { aspectRatio: proporcionAnuncio[anuncio.formato || 'banner'] };
            if (!anuncio.destinoUrl) {
              return (
                <div
                  key={anuncio.id}
                  role="img"
                  aria-label={anuncio.titulo}
                  className={clases}
                  data-formato={anuncio.formato || 'banner'}
                  style={estilo}
                >
                  {contenido}
                </div>
              );
            }
            return (
              <a
                key={anuncio.id}
                href={anuncio.destinoUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={event => {
                  if (Capacitor.isNativePlatform()) {
                    event.preventDefault();
                    window.location.href = anuncio.destinoUrl;
                  }
                }}
                aria-label={`Visitar ${anuncio.titulo}; se abre en una pestaña nueva`}
                className={clases}
                data-formato={anuncio.formato || 'banner'}
                style={estilo}
              >
                {contenido}
              </a>
            );
          })}
        </div>
        {anuncios.length > 1 && (
          <>
            <button type="button" aria-label="Anuncio anterior" onClick={() => irAAnuncio(indiceActualRef.current - 1)} className={`absolute left-2 top-1/2 z-10 -translate-y-1/2 rounded-full p-2 shadow ${darkMode ? 'bg-slate-950/85 text-white' : 'bg-white/90 text-slate-800'}`}>
              <ChevronLeft size={20} />
            </button>
            <button type="button" aria-label="Siguiente anuncio" onClick={() => irAAnuncio(indiceActualRef.current + 1)} className={`absolute right-2 top-1/2 z-10 -translate-y-1/2 rounded-full p-2 shadow ${darkMode ? 'bg-slate-950/85 text-white' : 'bg-white/90 text-slate-800'}`}>
              <ChevronRight size={20} />
            </button>
          </>
        )}
      </div>
    </section>
  );
}
