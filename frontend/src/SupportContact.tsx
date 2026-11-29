import { useState, type FormEvent } from 'react';
import { Headset, LoaderCircle, Send, X } from 'lucide-react';

interface SupportContactProps {
  darkMode: boolean;
  apiUrl: string;
  nombreInicial: string;
  correoInicial: string;
}

export function SupportContact({
  darkMode,
  apiUrl,
  nombreInicial,
  correoInicial
}: SupportContactProps) {
  const [abierto, setAbierto] = useState(false);
  const [nombre, setNombre] = useState('');
  const [email, setEmail] = useState('');
  const [mensaje, setMensaje] = useState('');
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [enviado, setEnviado] = useState(false);

  const abrirFormulario = () => {
    setNombre(nombreInicial);
    setEmail(correoInicial);
    setMensaje('');
    setError('');
    setEnviado(false);
    setAbierto(true);
  };

  const enviarMensaje = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setEnviando(true);

    try {
      if (!apiUrl) throw new Error('El servicio de atención no está disponible.');
      const response = await fetch(`${apiUrl}/api/soporte`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nombre, email, mensaje })
      });
      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        const errorApi = payload && typeof payload === 'object'
          && 'error' in payload && typeof payload.error === 'string'
          ? payload.error
          : `No se pudo enviar el mensaje (HTTP ${response.status}).`;
        throw new Error(errorApi);
      }
      setEnviado(true);
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : 'No se pudo enviar el mensaje.');
    } finally {
      setEnviando(false);
    }
  };

  const panel = darkMode
    ? 'border-slate-700 bg-slate-900 text-slate-100'
    : 'border-orange-100 bg-white text-slate-800';
  const campo = `mt-1 w-full rounded-xl border px-3 py-2.5 text-sm outline-none focus:border-orange-400 ${
    darkMode ? 'border-slate-700 bg-slate-950 text-white' : 'border-slate-200 bg-white'
  }`;

  return (
    <>
      <button
        type="button"
        onClick={abrirFormulario}
        aria-label="Contactar atención al cliente"
        className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-orange-200 bg-orange-50 px-4 py-3 text-sm font-bold text-[#FF5722] transition hover:bg-orange-100 dark:border-orange-900 dark:bg-orange-950/30 dark:text-orange-300 dark:hover:bg-orange-950/60 sm:w-auto"
      >
        <Headset size={17} />
        <span>Contactar atención al cliente</span>
      </button>

      {abierto && (
        <div
          className="fixed inset-0 z-[160] flex items-end justify-center bg-slate-950/55 p-3 pt-10 sm:items-center"
          onMouseDown={event => {
            if (event.target === event.currentTarget && !enviando) setAbierto(false);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="support-title"
            className={`max-h-full w-full max-w-lg overflow-y-auto rounded-3xl border p-5 shadow-2xl sm:p-6 ${panel}`}
          >
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <h2 id="support-title" className="text-xl font-black">Atención al cliente</h2>
                <p className={`mt-1 text-sm ${darkMode ? 'text-slate-300' : 'text-slate-500'}`}>
                  Envíanos tu consulta y te ayudaremos.
                </p>
              </div>
              <button
                type="button"
                aria-label="Cerrar formulario de atención"
                disabled={enviando}
                onClick={() => setAbierto(false)}
                className={`rounded-full p-2 ${darkMode ? 'hover:bg-slate-800' : 'hover:bg-orange-50'}`}
              >
                <X size={20} />
              </button>
            </div>

            {enviado ? (
              <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm">
                <p className="font-bold text-emerald-600 dark:text-emerald-300">Mensaje enviado</p>
                <p className="mt-1">Gracias por contactarnos. Atención al cliente recibió tu mensaje.</p>
                <button
                  type="button"
                  onClick={() => setAbierto(false)}
                  className="mt-4 rounded-xl bg-[#FF5722] px-4 py-2 font-bold text-white"
                >
                  Cerrar
                </button>
              </div>
            ) : (
              <form onSubmit={enviarMensaje} className="space-y-3">
                <label className="block text-sm font-semibold">
                  Nombre <span className="font-normal opacity-60">(opcional)</span>
                  <input
                    value={nombre}
                    onChange={event => setNombre(event.target.value)}
                    maxLength={100}
                    autoComplete="name"
                    className={campo}
                  />
                </label>
                <label className="block text-sm font-semibold">
                  Correo para responderte <span className="font-normal opacity-60">(opcional)</span>
                  <input
                    type="email"
                    value={email}
                    onChange={event => setEmail(event.target.value)}
                    maxLength={254}
                    autoComplete="email"
                    className={campo}
                  />
                </label>
                <label className="block text-sm font-semibold">
                  Mensaje
                  <textarea
                    required
                    minLength={10}
                    maxLength={2000}
                    rows={5}
                    value={mensaje}
                    onChange={event => setMensaje(event.target.value)}
                    placeholder="Cuéntanos en qué podemos ayudarte..."
                    className={campo}
                  />
                  <span className="mt-1 block text-right text-xs font-normal opacity-60">
                    {mensaje.length}/2000
                  </span>
                </label>
                {error && <p role="alert" className="text-sm font-semibold text-red-500">{error}</p>}
                <button
                  type="submit"
                  disabled={enviando}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#FF5722] px-4 py-3 font-bold text-white disabled:opacity-60"
                >
                  {enviando
                    ? <><LoaderCircle size={18} className="animate-spin" /> Enviando...</>
                    : <><Send size={17} /> Enviar a atención al cliente</>}
                </button>
              </form>
            )}
          </section>
        </div>
      )}
    </>
  );
}
