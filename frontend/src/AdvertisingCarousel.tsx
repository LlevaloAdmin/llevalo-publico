import { useRef } from 'react';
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
  if (anuncios.length === 0) return null;

  return (
    <section className="space-y-2" aria-label="Publicidad de aliados">
      <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-500">Aliados de Llévalo</p>
      <div className="relative">
        <div ref={carouselRef} className={`horizontal-story-carousel ad-banner-carousel rounded-2xl ${darkMode ? 'bg-slate-900' : 'bg-white'}`} role="region" aria-label="Anuncios de aliados" aria-roledescription="carrusel" tabIndex={0}>
          {anuncios.map(anuncio => {
            const imageUrl = `${imageBaseUrl}${anuncio.imagenUrl}`;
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
                className="ad-banner-slide"
                style={{
                  aspectRatio: proporcionAnuncio[anuncio.formato || 'banner'],
                  flexBasis: anuncio.formato === 'square'
                    ? 'min(82vw, 320px)'
                    : anuncio.formato === 'card'
                      ? 'min(88vw, 420px)'
                      : '100%'
                }}
              >
                <img
                  src={imageUrl}
                  alt={anuncio.titulo}
                  loading="lazy"
                  style={{ objectFit: anuncio.ajuste || 'cover' }}
                />
              </a>
            );
          })}
        </div>
        {anuncios.length > 1 && (
          <>
            <button type="button" aria-label="Anuncio anterior" onClick={() => carouselRef.current?.scrollBy({ left: -carouselRef.current.clientWidth, behavior: 'smooth' })} className={`absolute left-2 top-1/2 z-10 -translate-y-1/2 rounded-full p-2 shadow ${darkMode ? 'bg-slate-950/85 text-white' : 'bg-white/90 text-slate-800'}`}>
              <ChevronLeft size={20} />
            </button>
            <button type="button" aria-label="Siguiente anuncio" onClick={() => carouselRef.current?.scrollBy({ left: carouselRef.current.clientWidth, behavior: 'smooth' })} className={`absolute right-2 top-1/2 z-10 -translate-y-1/2 rounded-full p-2 shadow ${darkMode ? 'bg-slate-950/85 text-white' : 'bg-white/90 text-slate-800'}`}>
              <ChevronRight size={20} />
            </button>
          </>
        )}
      </div>
    </section>
  );
}
