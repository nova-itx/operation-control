// Entrega ao navegador o endereço do Supabase e a chave pública (anon). Nenhum segredo sai daqui.
export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    url: process.env.SUPABASE_URL,
    anonKey: process.env.SUPABASE_ANON_KEY,
    // production = sistema oficial; preview/development = versão de teste (cabeçalho vermelho)
    ambiente: process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production' ? 'teste' : 'producao'
  });
}
