import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Megaphone, RefreshCw, Wallet } from 'lucide-react';
import { convertirImagenAnuncio } from './advertising';

type BeneficioCampana = 'free_service' | 'fixed_discount' | 'percentage_discount' | 'banner';
type AudienciaCampana = 'all' | 'customers' | 'businesses';
type ServicioCampana = 'all' | 'envios' | 'viajes';

interface CampanaAdmin {
  id: number;
  titulo: string;
  descripcion: string;
  beneficio: BeneficioCampana;
  audiencia: AudienciaCampana;
  servicio: ServicioCampana;
  descuento: number;
  descuentoMaximo: number;
  usosPorCuenta: number;
  presupuestoTotal: number;
  presupuestoDisponible: number;
  soloCuentasNuevas: boolean;
  requiereSanDiego: boolean;
  activa: boolean;
  imagenUrl: string | null;
  destinoUrl: string;
}

interface CampaignAdminPanelProps {
  apiBaseUrl: string;
  darkMode: boolean;
  authenticatedRequest: (url: string, options?: RequestInit) => Promise<Response>;
  onUpdated: () => void;
}

const campaignBody = (
  titulo: string,
  descripcion: string,
  beneficio: BeneficioCampana,
  audiencia: AudienciaCampana,
  servicio: ServicioCampana,
  descuento: number,
  descuentoMaximo: number,
  usosPorCuenta: number,
  presupuestoTotal: number,
  soloCuentasNuevas: boolean,
  requiereSanDiego: boolean,
  destinoUrl: string,
  imagen?: string
) => ({
  titulo, descripcion, beneficio, audiencia, servicio, descuento, descuentoMaximo,
  usosPorCuenta, presupuestoTotal, soloCuentasNuevas, requiereSanDiego, destinoUrl,
  ...(imagen ? { imagen } : {})
});

export function CampaignAdminPanel({ apiBaseUrl, darkMode, authenticatedRequest, onUpdated }: CampaignAdminPanelProps) {
  const [campaigns, setCampaigns] = useState<CampanaAdmin[]>([]);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [benefit, setBenefit] = useState<BeneficioCampana>('free_service');
  const [audience, setAudience] = useState<AudienciaCampana>('customers');
  const [service, setService] = useState<ServicioCampana>('all');
  const [discount, setDiscount] = useState('0');
  const [maxDiscount, setMaxDiscount] = useState('10');
  const [uses, setUses] = useState('2');
  const [budget, setBudget] = useState('');
  const [newAccountsOnly, setNewAccountsOnly] = useState(true);
  const [sanDiegoOnly, setSanDiegoOnly] = useState(true);
  const [destination, setDestination] = useState('https://llevalo.vercel.app/');
  const [image, setImage] = useState('');
  const imageInputRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const loadCampaigns = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await authenticatedRequest(`${apiBaseUrl}/api/campanas/admin`);
      const data: { campanas?: CampanaAdmin[]; error?: string } = await response.json();
      if (!response.ok) throw new Error(data.error || 'No se pudieron cargar las campañas.');
      setCampaigns(Array.isArray(data.campanas) ? data.campanas : []);
    } catch (requestError) {
      console.error('No se pudieron cargar las campañas:', requestError);
      setError(requestError instanceof Error ? requestError.message : 'No se pudieron cargar las campañas.');
    } finally {
      setLoading(false);
    }
  }, [apiBaseUrl, authenticatedRequest]);

  useEffect(() => {
    void loadCampaigns();
  }, [loadCampaigns]);

  const loadForEditing = (campaign: CampanaAdmin) => {
    setEditingId(campaign.id);
    setTitle(campaign.titulo);
    setDescription(campaign.descripcion);
    setBenefit(campaign.beneficio);
    setAudience(campaign.audiencia);
    setService(campaign.servicio);
    setDiscount(String(campaign.descuento));
    setMaxDiscount(String(campaign.descuentoMaximo));
    setUses(String(campaign.usosPorCuenta));
    setBudget('');
    setNewAccountsOnly(campaign.soloCuentasNuevas);
    setSanDiegoOnly(campaign.requiereSanDiego);
    setDestination(campaign.destinoUrl);
    setImage('');
    if (imageInputRef.current) imageInputRef.current.value = '';
    setMessage('');
  };

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setDescription('');
    setBenefit('free_service');
    setAudience('customers');
    setService('all');
    setDiscount('0');
    setMaxDiscount('10');
    setUses('2');
    setBudget('');
    setNewAccountsOnly(true);
    setSanDiegoOnly(true);
    setDestination('https://llevalo.vercel.app/');
    setImage('');
    setError('');
    setMessage('');
    if (imageInputRef.current) imageInputRef.current.value = '';
  };

  const saveCampaign = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const payload = campaignBody(
        title.trim(), description.trim(), benefit, audience, service,
        Number(discount), Number(maxDiscount), Number(uses), Number(budget || 0),
        newAccountsOnly, sanDiegoOnly, destination, image || undefined
      );
      if (editingId === null) {
        const response = await authenticatedRequest(`${apiBaseUrl}/api/campanas/admin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data: { error?: string } = await response.json();
        if (!response.ok) throw new Error(data.error || 'No se pudo crear la campaña.');
        setMessage('Campaña creada en pausa. Revísala antes de activarla.');
      } else {
        const response = await authenticatedRequest(`${apiBaseUrl}/api/campanas/admin/${editingId}/reglas`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            titulo: payload.titulo,
            descripcion: payload.descripcion,
            destinoUrl: payload.destinoUrl,
            beneficio: payload.beneficio,
            audiencia: payload.audiencia,
            servicio: payload.servicio,
            descuento: payload.descuento,
            descuentoMaximo: payload.descuentoMaximo,
            usosPorCuenta: payload.usosPorCuenta,
            soloCuentasNuevas: payload.soloCuentasNuevas,
            requiereSanDiego: payload.requiereSanDiego
          })
        });
        const data: { error?: string } = await response.json();
        if (!response.ok) throw new Error(data.error || 'No se pudieron guardar las reglas.');
        if (Number(budget) > 0) {
          const budgetResponse = await authenticatedRequest(`${apiBaseUrl}/api/campanas/admin/${editingId}/presupuesto`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ monto: Number(budget) })
          });
          const budgetData: { error?: string } = await budgetResponse.json();
          if (!budgetResponse.ok) throw new Error(budgetData.error || 'Se guardaron las reglas, pero no se pudo aumentar el presupuesto.');
        }
        setMessage('Reglas y presupuesto actualizados.');
      }
      resetForm();
      await loadCampaigns();
      onUpdated();
    } catch (requestError) {
      console.error('No se pudo guardar la campaña:', requestError);
      setError(requestError instanceof Error ? requestError.message : 'No se pudo guardar la campaña.');
    } finally {
      setSaving(false);
    }
  };

  const toggleCampaign = async (campaign: CampanaAdmin) => {
    setError('');
    setMessage('');
    try {
      const response = await authenticatedRequest(`${apiBaseUrl}/api/campanas/admin/${campaign.id}/estado`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activa: !campaign.activa })
      });
      const data: { error?: string } = await response.json();
      if (!response.ok) throw new Error(data.error || 'No se pudo cambiar el estado.');
      setMessage(`Campaña ${campaign.activa ? 'pausada' : 'activada'}.`);
      await loadCampaigns();
      onUpdated();
    } catch (requestError) {
      console.error('No se pudo cambiar el estado de campaña:', requestError);
      setError(requestError instanceof Error ? requestError.message : 'No se pudo cambiar el estado de campaña.');
    }
  };

  const selectImage = async (file?: File) => {
    if (!file) return;
    try {
      setImage(await convertirImagenAnuncio(file));
      setError('');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'No se pudo optimizar la imagen.');
    }
  };

  const field = `mt-1 w-full rounded-xl border px-3 py-2.5 text-sm ${darkMode ? 'border-slate-700 bg-slate-950 text-white' : 'border-slate-200 bg-slate-50 text-slate-900'}`;
  const card = darkMode ? 'border-slate-800 bg-slate-950/60' : 'border-slate-200 bg-white';
  return (
    <div className="space-y-4">
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">{error}</p>}
      {message && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300">{message}</p>}

      <form onSubmit={saveCampaign} className={`space-y-3 rounded-2xl border p-4 ${card}`}>
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-black">{editingId ? 'Editar reglas de campaña' : 'Crear campaña'}</h3>
          {editingId && <button type="button" onClick={resetForm} className="text-xs font-bold text-slate-500">Cancelar</button>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-bold">Nombre<input required maxLength={100} value={title} onChange={event => setTitle(event.target.value)} className={field} /></label>
          <label className="text-xs font-bold">Tipo de beneficio
            <select value={benefit} onChange={event => setBenefit(event.target.value as BeneficioCampana)} className={field}>
              <option value="free_service">Servicio gratis</option>
              <option value="fixed_discount">Descuento fijo</option>
              <option value="percentage_discount">Descuento porcentual</option>
              {!editingId && <option value="banner">Solo banner</option>}
            </select>
          </label>
          <label className="text-xs font-bold">Audiencia
            <select value={audience} onChange={event => setAudience(event.target.value as AudienciaCampana)} className={field}>
              <option value="customers">Clientes</option><option value="businesses">Empresas</option><option value="all">Todos</option>
            </select>
          </label>
          <label className="text-xs font-bold">Servicio
            <select value={service} onChange={event => setService(event.target.value as ServicioCampana)} className={field}>
              <option value="all">Envíos y viajes</option><option value="envios">Envíos</option><option value="viajes">Viajes</option>
            </select>
          </label>
          {benefit === 'fixed_discount' && <label className="text-xs font-bold">Descuento fijo USD<input required type="number" min="0.01" step="0.01" value={discount} onChange={event => setDiscount(event.target.value)} className={field} /></label>}
          {benefit === 'percentage_discount' && <label className="text-xs font-bold">Descuento %<input required type="number" min="0.01" max="100" step="0.01" value={discount} onChange={event => setDiscount(event.target.value)} className={field} /></label>}
          {benefit === 'free_service' && <label className="text-xs font-bold">Máximo subsidiado por servicio USD<input required type="number" min="0.01" step="0.01" value={maxDiscount} onChange={event => setMaxDiscount(event.target.value)} className={field} /></label>}
          {benefit !== 'banner' && <label className="text-xs font-bold">Usos por cuenta<input required type="number" min="1" max="100" value={uses} onChange={event => setUses(event.target.value)} className={field} /></label>}
          {!editingId && benefit !== 'banner' && <label className="text-xs font-bold">Presupuesto inicial USD<input required type="number" min="0.01" step="0.01" value={budget} onChange={event => setBudget(event.target.value)} className={field} /></label>}
          {editingId && benefit !== 'banner' && <label className="text-xs font-bold">Añadir presupuesto USD<input type="number" min="0" step="0.01" value={budget} onChange={event => setBudget(event.target.value)} className={field} /></label>}
          {(benefit === 'banner' || editingId !== null) && <label className="text-xs font-bold sm:col-span-2">Destino al abrir la promoción (HTTPS)<input type="url" required value={destination} onChange={event => setDestination(event.target.value)} className={field} /></label>}
        </div>
        <label className="block text-xs font-bold">Descripción<textarea maxLength={500} rows={2} value={description} onChange={event => setDescription(event.target.value)} className={field} /></label>
        <div className="flex flex-wrap gap-4 text-xs">
          <label className="inline-flex items-center gap-2"><input type="checkbox" checked={newAccountsOnly} onChange={event => setNewAccountsOnly(event.target.checked)} className="accent-[#FF5722]" />Solo cuentas nuevas</label>
          <label className="inline-flex items-center gap-2"><input type="checkbox" checked={sanDiegoOnly} onChange={event => setSanDiegoOnly(event.target.checked)} className="accent-[#FF5722]" />Ambos puntos dentro de San Diego</label>
        </div>
        {benefit === 'banner' && !editingId && <label className="block text-xs font-bold">Imagen del banner<input ref={imageInputRef} required type="file" accept="image/jpeg,image/png,image/webp" onChange={event => void selectImage(event.target.files?.[0])} className="mt-2 block w-full text-xs" /></label>}
        {image && <p className="text-[10px] font-semibold text-emerald-600">Imagen optimizada y lista.</p>}
        {image && benefit === 'banner' && <img src={image} alt="Vista previa del banner de campaña" className="aspect-[16/5] w-full rounded-xl object-cover" />}
        <button type="submit" disabled={saving} className="w-full rounded-xl bg-[#FF5722] px-4 py-3 text-xs font-black text-white disabled:opacity-50">
          {saving ? 'Guardando…' : editingId ? 'Guardar reglas' : 'Crear en pausa'}
        </button>
      </form>

      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-bold text-slate-500">{campaigns.length} campañas</p>
        <button type="button" onClick={() => void loadCampaigns()} disabled={loading} className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold ${darkMode ? 'border-slate-700 text-slate-300' : 'border-slate-200 text-slate-600'}`}>
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Actualizar
        </button>
      </div>
      {loading ? <p className="py-6 text-center text-xs text-slate-500">Cargando campañas…</p> : (
        <div className="space-y-3">
          {campaigns.map(campaign => (
            <article key={campaign.id} className={`rounded-2xl border p-4 ${card}`}>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <h4 className="flex items-center gap-2 text-sm font-black"><Megaphone size={16} className="text-[#FF5722]" />{campaign.titulo}</h4>
                  <p className="mt-1 text-[11px] text-slate-500">{campaign.descripcion}</p>
                  <p className="mt-2 flex items-center gap-1 text-[11px] font-semibold"><Wallet size={13} />Presupuesto disponible: ${campaign.presupuestoDisponible.toFixed(2)} / ${campaign.presupuestoTotal.toFixed(2)}</p>
                  <p className="mt-1 text-[10px] text-slate-500">{campaign.beneficio.replaceAll('_', ' ')} · {campaign.usosPorCuenta} usos por cuenta{campaign.requiereSanDiego ? ' · San Diego' : ''}</p>
                </div>
                <div className="flex shrink-0 gap-2">
                  {campaign.beneficio !== 'banner' && <button type="button" onClick={() => loadForEditing(campaign)} className={`rounded-xl border px-3 py-2 text-[11px] font-bold ${darkMode ? 'border-slate-700' : 'border-slate-200'}`}>Editar reglas</button>}
                  <button type="button" onClick={() => void toggleCampaign(campaign)} className={`rounded-xl px-3 py-2 text-[11px] font-black text-white ${campaign.activa ? 'bg-slate-600' : 'bg-emerald-600'}`}>{campaign.activa ? 'Pausar' : 'Activar'}</button>
                </div>
              </div>
            </article>
          ))}
          {campaigns.length === 0 && <p className={`rounded-2xl border p-6 text-center text-xs text-slate-500 ${card}`}>No hay campañas configuradas.</p>}
        </div>
      )}
    </div>
  );
}
