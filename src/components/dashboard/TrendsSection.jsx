import { useEffect, useId, useState } from 'react';
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import { supabase } from '../../lib/supabase.js';
import { fmtF } from '../../lib/utils.js';
import { guardedFetch } from '../../lib/offlineCache.js';
import { buildMonthsForChart } from './DashboardUI.jsx';
import { lireTout } from '../../lib/fetchAll.js';

// Montant court pour l'axe : 19 000 → « 19 K », 37 900 → « 37,9 K », 1 250 000 → « 1,3 M ». Le zéro n'est pas écrit (la ligne de base suffit).
const COURT = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
export function montantCourt(n) {
  const v = Number(n) || 0;
  if (v === 0) return '';
  if (Math.abs(v) >= 1e6) return `${COURT.format(v / 1e6)} M`;
  if (Math.abs(v) >= 1e3) return `${COURT.format(v / 1e3)} K`;
  return COURT.format(v);
}

// Mois pas encore commencés : la courbe s'arrête au mois en cours (sinon elle tomberait à 0, ce qui fait croire à une chute).
// Les clés de mois sont au format « AAAA-MM », donc la comparaison de texte suit l'ordre des dates.
export function moisFutur(cle, maintenant = new Date()) {
  const enCours = `${maintenant.getFullYear()}-${String(maintenant.getMonth() + 1).padStart(2, '0')}`;
  return cle > enCours;
}

// Seuls le premier et le dernier mois sont écrits sous l'axe, calés sur les bords (le détail est dans l'infobulle).
function TickBord({ x, y, payload, index, visibleTicksCount }) {
  const ancre = index === 0 ? 'start' : index === visibleTicksCount - 1 ? 'end' : 'middle';
  return <text x={x} y={y + 14} textAnchor={ancre} fontSize={11} fill="var(--muted)">{payload.value}</text>;
}

// Courbe en aire : trait fin, petits points, et un léger dégradé de la couleur du trait vers la transparence.
// Les couleurs viennent des variables du thème, donc elles suivent le mode clair ou sombre (et la couleur choisie par l'utilisateur).
function CourbeAire({ data, couleur, hauteur, formatAxe, domaine, ticksY, tooltip }) {
  const id = `degrade-${useId().replace(/:/g, '')}`;
  const bords = data.length ? [data[0].name, data[data.length - 1].name] : [];
  return (
    <div style={{ width: '100%', height: hauteur }}>
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 8, right: 0, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" style={{ stopColor: couleur, stopOpacity: 0.26 }} />
              <stop offset="100%" style={{ stopColor: couleur, stopOpacity: 0 }} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="4 4" vertical={false} stroke="var(--line-strong)" />
          <XAxis dataKey="name" ticks={bords} interval={0} tick={<TickBord />} tickLine={false} axisLine={{ stroke: 'var(--line-strong)' }} height={26} padding={{ left: 6, right: 6 }} />
          <YAxis orientation="right" axisLine={false} tickLine={false} width={48} tick={{ fontSize: 11, fill: 'var(--muted)' }}
            tickFormatter={formatAxe} domain={domaine} ticks={ticksY} tickCount={4} />
          <Tooltip content={tooltip} cursor={{ stroke: 'var(--line-strong)', strokeWidth: 1, strokeDasharray: '3 3' }} />
          <Area type="linear" dataKey="value" stroke={couleur} strokeWidth={2} fill={`url(#${id})`} isAnimationActive={false}
            dot={{ r: 3.5, fill: '#FFFFFF', stroke: couleur, strokeWidth: 1.5 }}
            activeDot={{ r: 5, fill: '#FFFFFF', stroke: couleur, strokeWidth: 2 }} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export default function TrendsSection({ schoolYear, attendance, finance = true }) {
  const [payments, setPayments] = useState(null);
  const [loadError, setLoadError] = useState(null);

  useEffect(() => {
    if (!schoolYear || !finance) return undefined; // sans accès aux finances, on ne lit pas les paiements
    let cancelled = false;

    guardedFetch({
      cacheKey: `dashboard_monthly_payments_${schoolYear.id}_v5`, 
      hasData: false,
      load: async () => {
        // Tous les paiements de l'année, page par page (l'API plafonne chaque réponse à 1 000 lignes).
        const { data, error: e } = await lireTout(supabase, 'payments', 'date, montant', (q) => q.eq('school_year_id', schoolYear.id), { keyOf: null });
        
        if (e) return { error: e };
        return { data: data || [] };
      },
      setData: setPayments,
      onError: (err) => setLoadError(err),
      isCancelled: () => cancelled,
    });
    
    return () => { cancelled = true; };
  }, [schoolYear?.id, finance]);

  if (!schoolYear) return null;

  const months = buildMonthsForChart(schoolYear);
  const dataToUse = payments || [];

  const paymentsData = months.map((m) => ({
    name: m.label,
    value: moisFutur(m.key) ? null : dataToUse
      .filter((p) => p.date && p.date.startsWith(m.key))
      .reduce((a, p) => a + Number(p.montant), 0),
  }));

  const totalPayments = paymentsData.reduce((a, d) => a + (d.value || 0), 0);

  const presenceData = months.map((m) => {
    if (moisFutur(m.key)) return { name: m.label, value: null, hasData: false };
    const records = (attendance || []).filter((r) => r.date && r.date.startsWith(m.key));
    if (records.length === 0) return { name: m.label, value: 0, hasData: false };
    const presents = records.filter((r) => r.statut === 'present' || r.statut === 'retard').length;
    return { name: m.label, value: Math.round((presents / records.length) * 100), hasData: true };
  });
  const monthsWithData = presenceData.filter((d) => d.hasData);

  const CustomTooltip = ({ active, payload, label, isCurrency }) => {
    if (active && payload && payload.length && payload[0].value != null) {
      return (
        <div style={{ background: 'var(--ink)', padding: '8px 12px', borderRadius: 8, color: 'var(--on-ink)', boxShadow: '0 4px 12px rgba(0,0,0,0.2)' }}>
          <p style={{ margin: '0 0 4px', fontSize: 12, fontWeight: 600, color: 'var(--on-ink)', opacity: 0.7 }}>{label}</p>
          <p style={{ margin: 0, fontSize: 14, fontWeight: 700 }}>
            {isCurrency ? fmtF(payload[0].value) : `${payload[0].value}%`}
          </p>
        </div>
      );
    }
    return null;
  };

  return (
    <div className="card-bold" style={{ padding: '20px 24px', height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
        <div>
          <p style={{ margin: 0, fontSize: 15, fontWeight: 700, color: 'var(--ink)' }}>Tendances mensuelles</p>
          <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--muted)' }}>
            {finance ? 'Revenus et présences' : 'Présences'} · {months.length} mois affichés
          </p>
        </div>
      </div>

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
        
        {finance && (
        <div style={{ marginBottom: 24 }}>
          <p style={{ margin: '0 0 10px', fontSize: 13, fontWeight: 600, color: 'var(--forest-text)' }}>
            Revenus totaux {totalPayments > 0 ? `· total ${fmtF(totalPayments)}` : ''}
          </p>
          
          {loadError ? (
             <div style={{ height: 180, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--danger-light)', borderRadius: 8 }}>
               <p style={{ margin: 0, fontSize: 12.5, color: 'var(--danger)', fontWeight: 600 }}>Erreur de chargement : {loadError.message}</p>
             </div>
          ) : payments === null ? (
             <div style={{ height: 180, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
               <p style={{ margin: 0, fontSize: 12.5, color: 'var(--muted)' }}>Chargement des données…</p>
             </div>
          ) : totalPayments === 0 ? (
            <div style={{ height: 180, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--line)', borderRadius: 8 }}>
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--muted)', fontStyle: 'italic' }}>Aucun paiement enregistré sur cette période.</p>
            </div>
          ) : (
            <CourbeAire data={paymentsData} couleur="var(--forest-text)" hauteur={180} formatAxe={montantCourt} domaine={[0, 'auto']}
              tooltip={<CustomTooltip isCurrency={true} />} />
          )}
          <p style={{ margin: '8px 0 0', fontSize: 11.5, color: 'var(--muted)' }}>Inclut tous les paiements enregistrés : écolage, frais connexes, inscriptions et autres.</p>
        </div>
        )}

        <div>
          <p style={{ margin: '0 0 10px', fontSize: 13, fontWeight: 600, color: 'var(--gold)' }}>
            Taux de présence (%)
          </p>
          {attendance === null ? (
             <div style={{ height: 150, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
               <p style={{ margin: 0, fontSize: 12.5, color: 'var(--muted)' }}>Chargement…</p>
             </div>
          ) : monthsWithData.length === 0 ? (
            <div style={{ height: 150, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--line)', borderRadius: 8 }}>
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--muted)', fontStyle: 'italic' }}>Aucun appel enregistré sur cette période.</p>
            </div>
          ) : (
            <CourbeAire data={presenceData} couleur="var(--gold)" hauteur={150} formatAxe={(v) => (v ? `${v} %` : '')} domaine={[0, 100]} ticksY={[0, 50, 100]}
              tooltip={<CustomTooltip isCurrency={false} />} />
          )}
        </div>
      </div>
    </div>
  );
}
