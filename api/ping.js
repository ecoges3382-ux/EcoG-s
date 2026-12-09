// api/ping.js
// Garde le projet Supabase éveillé (le plan gratuit se met en pause après environ une semaine sans activité).
// Appelée une fois par jour par la tâche planifiée de vercel.json. Une seule requête, sans rien écrire.
// Clé publique (anon) seulement, lue dans les variables d'environnement du projet : aucun secret ici.
export default async function handler(req, res) {
  const url = process.env.VITE_SUPABASE_URL, cle = process.env.VITE_SUPABASE_ANON_KEY;
  res.setHeader('Cache-Control', 'no-store');
  if (!url || !cle) return res.status(500).json({ ok: false, raison: 'configuration_absente' });
  try {
    // Sans compte, la base peut répondre 401 ou 403, ou une liste vide (tout est protégé) : c'est normal,
    // la requête a bien atteint PostgreSQL. Seul un code 5xx (ou pas de réponse) signale un vrai problème.
    const r = await fetch(`${url.replace(/\/$/, '')}/rest/v1/schools?select=id&limit=1`, {
      headers: { apikey: cle },
      signal: AbortSignal.timeout(8000),
    });
    return res.status(200).json({ ok: r.status < 500, base: r.status });
  } catch {
    return res.status(502).json({ ok: false, raison: 'base_injoignable' });
  }
}
