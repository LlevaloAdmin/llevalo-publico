import { useCallback, useEffect, useState } from 'react';
import { Building2, RefreshCw, ShieldCheck, ShieldOff } from 'lucide-react';

interface BusinessActivity {
  evento: string;
  detalle: string;
  creado_en: string;
}

interface BusinessAccount {
  usuario_id: number;
  nombre_empresa: string;
  direccion: string;
  indicaciones: string;
  activo: boolean;
  cliente_nombre: string;
  cliente_email: string;
  cliente_telefono: string | null;
  actividad_total: number;
  actividad: BusinessActivity[];
}

interface BusinessClient {
  id: number;
  nombre: string;
  email: string;
}

interface BusinessAdminPanelProps {
  apiBaseUrl: string;
  darkMode: boolean;
  authenticatedRequest: (url: string, options?: RequestInit) => Promise<Response>;
}

export function BusinessAdminPanel({ apiBaseUrl, darkMode, authenticatedRequest }: BusinessAdminPanelProps) {
  const [accounts, setAccounts] = useState<BusinessAccount[]>([]);
  const [clients, setClients] = useState<BusinessClient[]>([]);
  const [clientId, setClientId] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [accountsResponse, clientsResponse] = await Promise.all([
        authenticatedRequest(`${apiBaseUrl}/api/empresa/admin/cuentas`),
        authenticatedRequest(`${apiBaseUrl}/api/empresa/admin/clientes`)
      ]);
      const accountsData: { cuentas?: BusinessAccount[]; error?: string } = await accountsResponse.json();
      const clientsData: { clientes?: BusinessClient[]; error?: string } = await clientsResponse.json();
      if (!accountsResponse.ok) throw new Error(accountsData.error || 'No se pudieron cargar las cuentas empresariales.');
      if (!clientsResponse.ok) throw new Error(clientsData.error || 'No se pudieron cargar los clientes habilitables.');
      setAccounts(Array.isArray(accountsData.cuentas) ? accountsData.cuentas : []);
      setClients(Array.isArray(clientsData.clientes) ? clientsData.clientes : []);
    } catch (requestError) {
      console.error('No se pudo cargar la administración empresarial:', requestError);
      setError(requestError instanceof Error ? requestError.message : 'No se pudo cargar la sección empresarial.');
    } finally {
      setLoading(false);
    }
  }, [apiBaseUrl, authenticatedRequest]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const enableAccount = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!clientId) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const response = await authenticatedRequest(`${apiBaseUrl}/api/empresa/admin/cuentas`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usuario_id: Number(clientId) })
      });
      const data: { error?: string } = await response.json();
      if (!response.ok) throw new Error(data.error || 'No se pudo habilitar la cuenta.');
      setClientId('');
      setMessage('Cuenta empresarial habilitada.');
      await loadData();
    } catch (requestError) {
      console.error('No se pudo habilitar una cuenta empresarial:', requestError);
      setError(requestError instanceof Error ? requestError.message : 'No se pudo habilitar la cuenta.');
    } finally {
      setSaving(false);
    }
  };

  const setAccountActive = async (account: BusinessAccount) => {
    setError('');
    setMessage('');
    try {
      const response = await authenticatedRequest(`${apiBaseUrl}/api/empresa/admin/cuentas/${account.usuario_id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activo: !account.activo })
      });
      const data: { error?: string } = await response.json();
      if (!response.ok) throw new Error(data.error || 'No se pudo cambiar el estado de la cuenta.');
      setMessage(`Cuenta ${account.activo ? 'pausada' : 'habilitada'}.`);
      await loadData();
    } catch (requestError) {
      console.error('No se pudo cambiar el estado de una cuenta empresarial:', requestError);
      setError(requestError instanceof Error ? requestError.message : 'No se pudo actualizar la cuenta.');
    }
  };

  const card = darkMode ? 'border-slate-800 bg-slate-950/60' : 'border-slate-200 bg-white';
  return (
    <div className="space-y-4">
      <form onSubmit={enableAccount} className={`flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-end ${card}`}>
        <label className="min-w-0 flex-1 text-xs font-bold">
          Habilitar cuenta de cliente
          <select required value={clientId} onChange={event => setClientId(event.target.value)} className={`mt-1 w-full rounded-xl border px-3 py-2.5 text-sm ${darkMode ? 'border-slate-700 bg-slate-900 text-white' : 'border-slate-200 bg-slate-50'}`}>
            <option value="">Selecciona un cliente</option>
            {clients.map(client => <option key={client.id} value={client.id}>{client.nombre} · {client.email}</option>)}
          </select>
        </label>
        <button type="submit" disabled={!clientId || saving} className="rounded-xl bg-[#FF5722] px-4 py-3 text-xs font-black text-white disabled:opacity-50">
          {saving ? 'Habilitando…' : 'Habilitar empresa'}
        </button>
      </form>

      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">{error}</p>}
      {message && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300">{message}</p>}

      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-bold text-slate-500">{accounts.length} cuentas habilitadas</p>
        <button type="button" onClick={() => void loadData()} disabled={loading} className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold ${darkMode ? 'border-slate-700 text-slate-300' : 'border-slate-200 text-slate-600'}`}>
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Actualizar
        </button>
      </div>
      {loading ? <p className="py-8 text-center text-xs text-slate-500">Cargando cuentas…</p> : accounts.length === 0 ? (
        <p className={`rounded-2xl border p-6 text-center text-xs text-slate-500 ${card}`}>Todavía no hay cuentas empresariales.</p>
      ) : (
        <div className="space-y-3">
          {accounts.map(account => (
            <article key={account.usuario_id} className={`rounded-2xl border p-4 ${card}`}>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <h3 className="flex items-center gap-2 text-sm font-black">
                    <Building2 size={16} className="shrink-0 text-[#FF5722]" />
                    {account.nombre_empresa || 'Perfil sin completar'}
                    <span className={`rounded-full px-2 py-1 text-[9px] ${account.activo ? 'bg-emerald-500/10 text-emerald-600' : 'bg-slate-500/10 text-slate-500'}`}>
                      {account.activo ? 'Activa' : 'Pausada'}
                    </span>
                  </h3>
                  <p className="break-all text-xs text-slate-500">{account.cliente_nombre} · {account.cliente_email}</p>
                  <p className="text-xs text-slate-500">{account.cliente_telefono || 'Sin teléfono'}</p>
                  <p className="text-xs">{account.direccion || 'Dirección pendiente'}</p>
                  {account.indicaciones && <p className="text-[11px] text-slate-500">Indicaciones: {account.indicaciones}</p>}
                </div>
                <button type="button" onClick={() => void setAccountActive(account)} className={`inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold ${account.activo ? 'border-amber-200 text-amber-700 dark:border-amber-900 dark:text-amber-300' : 'border-emerald-200 text-emerald-700 dark:border-emerald-900 dark:text-emerald-300'}`}>
                  {account.activo ? <ShieldOff size={15} /> : <ShieldCheck size={15} />}
                  {account.activo ? 'Pausar' : 'Habilitar'}
                </button>
              </div>
              <details className="mt-3 border-t border-slate-200 pt-3 dark:border-slate-800">
                <summary className="cursor-pointer text-xs font-bold">Actividad ({account.actividad_total})</summary>
                <div className="mt-3 space-y-2">
                  {account.actividad.length === 0 ? <p className="text-[11px] text-slate-500">Sin actividad registrada.</p> : account.actividad.map((item, index) => (
                    <div key={`${item.evento}-${index}`} className="rounded-xl bg-slate-500/5 p-3">
                      <p className="text-[11px] font-bold">{item.evento.replaceAll('_', ' ')}</p>
                      <p className="mt-0.5 text-[11px] text-slate-500">{item.detalle}</p>
                      <time className="mt-1 block text-[10px] text-slate-400">{new Date(item.creado_en).toLocaleString('es-VE')}</time>
                    </div>
                  ))}
                </div>
              </details>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
