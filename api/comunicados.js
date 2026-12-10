// Comunicados por e-mail aos prestadores (prazo da nota fiscal).
// Roda de hora em hora pela agenda do Supabase (supabase/agendamento_comunicados.sql) e só envia
// a partir da hora configurada na tela. Também atende os botões da tela
// Lembretes > Comunicados aos prestadores. Envia pelo Microsoft 365 (Microsoft Graph, permissão Mail.Send).
// Fora da produção, nenhum e-mail vai para prestadores: tudo é desviado para quem clicou.
import { createClient } from '@supabase/supabase-js';
import { rotinaNotificacoes, testeNotificacoes } from '../lib/notificacoes.js';

const admin = () => createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const PRODUCAO = process.env.VERCEL_ENV === 'production';
const hojeBR = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

export const PADRAO = {
  ativo: false,
  hora: '08:00',
  remetente: 'financeiro@novaitx.com.br',
  nFim: 3,
  diasAviso: 3,
  ultimoAviso: true,
  resumo: true,
  resumoPara: 'financeiro@novaitx.com.br',
  excluidos: [],
  aviso: {
    assunto: 'Nota fiscal de {mes}: envie até {prazo}',
    corpo: 'Olá, {nome}!\n\nLembramos que a nota fiscal referente aos serviços de {mes} deve ser emitida e enviada até {prazo} ({dia_semana}).\n\n{valor_linha}\n\nEm caso de dúvida, é só responder este e-mail.\n\nObrigado,\nNova ITX'
  },
  ultimo: {
    assunto: 'Hoje é o prazo: nota fiscal de {mes}',
    corpo: 'Olá, {nome}!\n\nHoje, {prazo}, é o último dia para o envio da nota fiscal referente aos serviços de {mes}, e ainda não registramos o recebimento da sua.\n\n{valor_linha}\n\nSe você já enviou, por favor desconsidere esta mensagem.\n\nObrigado,\nNova ITX'
  }
};

/* ---------- datas e feriados (mesma regra da tela) ---------- */
const iso = d => d.toISOString().slice(0, 10);
const dia = (y, m, d) => new Date(Date.UTC(y, m, d, 12));
const somar = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
function pascoa(y) { const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), mes = Math.floor((h + l - 7 * m + 114) / 31), di = ((h + l - 7 * m + 114) % 31) + 1; return dia(y, mes - 1, di); }
const FIXOS = [['01-01', 'Confraternização Universal'], ['04-21', 'Tiradentes'], ['05-01', 'Dia do Trabalho'], ['09-07', 'Independência do Brasil'], ['10-12', 'Nossa Senhora Aparecida'], ['11-02', 'Finados'], ['11-15', 'Proclamação da República'], ['11-20', 'Dia Nacional de Zumbi e da Consciência Negra'], ['12-25', 'Natal']];
function feriados(y, cfg) {
  const p = iso(pascoa(y)); const c = Object.assign({ marcados: {}, extras: [] }, cfg || {});
  const L = FIXOS.filter(([md]) => !(md === '11-20' && y < 2024)).map(([md, n]) => ({ data: y + '-' + md, nome: n, fac: false }));
  L.push({ data: somar(p, -2), nome: 'Sexta-feira Santa', fac: false }, { data: somar(p, -48), nome: 'Carnaval (segunda-feira)', fac: true }, { data: somar(p, -47), nome: 'Carnaval (terça-feira)', fac: true }, { data: somar(p, -46), nome: 'Quarta-feira de Cinzas (até 14h)', fac: true }, { data: somar(p, 60), nome: 'Corpus Christi', fac: true });
  for (const x of c.extras || []) { const dt = x.anual ? y + '-' + String(x.data).slice(5, 10) : x.data; if (String(dt).slice(0, 4) === String(y)) L.push({ data: dt, nome: x.nome, fac: false }); }
  return new Set(L.filter(f => { const m = c.marcados[f.data + '|' + f.nome]; return m != null ? !!m : !f.fac; }).map(f => f.data));
}
function calendario(ferCfg) {
  const memo = {};
  const ehUtil = s => { const d = new Date(s + 'T12:00:00Z'); const w = d.getUTCDay(); if (w === 0 || w === 6) return false; const y = +s.slice(0, 4); memo[y] = memo[y] || feriados(y, ferCfg); return !memo[y].has(s); };
  const doFim = (y, m, n) => { let c = 0; for (let d = new Date(Date.UTC(y, m + 1, 0, 12)).getUTCDate(); d >= 1; d--) { const s = iso(dia(y, m, d)); if (ehUtil(s) && ++c === n) return s; } return null; };
  const voltarUteis = (s, n) => { let x = s, c = 0; while (c < n) { x = somar(x, -1); if (ehUtil(x)) c++; } return x; };
  const proxUtil = s => { let x = somar(s, 1); while (!ehUtil(x)) x = somar(x, 1); return x; };
  return { ehUtil, doFim, voltarUteis, proxUtil };
}
export function datasDoMes(k, cfg, ferCfg) {
  const cal = calendario(ferCfg); const y = +k.slice(0, 4), m = +k.slice(5, 7) - 1;
  const exc = (cfg.excecoes || {})[k];
  const prazo = /^\d{4}-\d{2}-\d{2}$/.test(exc || '') ? exc : cal.doFim(y, m, +cfg.nFim || 3);
  const aviso = +cfg.diasAviso > 0 ? cal.voltarUteis(prazo, +cfg.diasAviso) : null;
  return { prazo, aviso, ultimo: cfg.ultimoAviso ? prazo : null, resumo: cfg.resumo ? cal.proxUtil(prazo) : null };
}

/* ---------- dados ---------- */
async function getDoc(sb, col, id) { const { data } = await sb.from('docs').select('data').eq('collection', col).eq('id', id).maybeSingle(); return data ? data.data : null; }
async function getColl(sb, col) { const { data, error } = await sb.from('docs').select('id,data').eq('collection', col); if (error) throw error; return (data || []).map(r => ({ _id: r.id, ...r.data })); }
const brl = v => 'R$ ' + (+v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dtBR = s => s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : '';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const emailOk = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || '').trim());

async function contexto(sb, k) {
  const cfg = Object.assign({}, PADRAO, (await getDoc(sb, 'config', 'comunicados')) || {});
  cfg.aviso = Object.assign({}, PADRAO.aviso, cfg.aviso || {}); cfg.ultimo = Object.assign({}, PADRAO.ultimo, cfg.ultimo || {});
  const ferCfg = await getDoc(sb, 'config', 'feriados');
  const prestadores = (await getColl(sb, 'prestadores')).filter(p => p.ativo !== false && p.contrato !== 'Estágio' && p.contrato !== 'CLT');
  const { data: ms } = await sb.from('docs').select('id,data').eq('collection', 'meses').like('id', '%__' + k);
  const aloc = (ms || []).flatMap(r => (r.data && r.data.alocacoes) || []);
  const envios = (await sb.from('docs').select('id,data').eq('collection', 'comunicados').like('id', k + '__%')).data || [];
  const enviado = new Set(envios.filter(r => r.data && r.data.status === 'enviado').map(r => r.id));
  const pessoas = prestadores.map(p => {
    const al = aloc.filter(a => a.prestador === p._id);
    return { id: p._id, nome: p.nome || '', razao: p.razao || '', email: String(p.email || '').trim(), valor: al.reduce((s, a) => s + (+a.custo || 0), 0), recebida: al.length > 0 && al.every(a => a.nfStatus === 'recebida'), excluido: (cfg.excluidos || []).includes(p._id) };
  });
  return { cfg, ferCfg, pessoas, enviado, datas: datasDoMes(k, cfg, ferCfg) };
}
function montar(tpl, p, k, datas) {
  const y = +k.slice(0, 4), m = +k.slice(5, 7) - 1;
  const v = { nome: (p.nome || '').split(' ')[0], nome_completo: p.nome || '', razao: p.razao || p.nome || '', mes: `${MESES[m].charAt(0).toUpperCase() + MESES[m].slice(1)} de ${y}`, prazo: dtBR(datas.prazo), dia_semana: DIAS[new Date(datas.prazo + 'T12:00:00Z').getUTCDay()], valor: p.valor ? brl(p.valor) : '', valor_linha: p.valor ? `Valor da nota: ${brl(p.valor)}.` : '' };
  const sub = t => String(t || '').replace(/\{(\w+)\}/g, (x, c) => v[c] != null ? v[c] : x);
  const corpo = sub(tpl.corpo).replace(/\n{3,}/g, '\n\n').trim();
  return { assunto: sub(tpl.assunto), html: `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.5;color:#1a1a1a">${esc(corpo).replace(/\n/g, '<br>')}</div>`, texto: corpo };
}

/* ---------- Microsoft Graph ---------- */
let tokenCache = null;
async function token() {
  if (tokenCache && tokenCache.ate > Date.now() + 60e3) return tokenCache.v;
  const { MS_TENANT_ID: t, MS_CLIENT_ID: id, MS_CLIENT_SECRET: sec } = process.env;
  if (!t || !id || !sec) throw new Error('Envio de e-mail não configurado na Vercel (MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET).');
  const r = await fetch(`https://login.microsoftonline.com/${t}/oauth2/v2.0/token`, { method: 'POST', body: new URLSearchParams({ client_id: id, client_secret: sec, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }) });
  const j = await r.json(); if (!r.ok) throw new Error('Microsoft: ' + (j.error_description || j.error || r.status).toString().slice(0, 200));
  tokenCache = { v: j.access_token, ate: Date.now() + j.expires_in * 1000 }; return j.access_token;
}
async function enviarEmail(remetente, para, assunto, html) {
  if (!/@novaitx\.com\.br$/i.test(remetente)) throw new Error('O remetente precisa ser um endereço @novaitx.com.br.');
  const r = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(remetente)}/sendMail`, {
    method: 'POST', headers: { Authorization: 'Bearer ' + await token(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { subject: assunto, body: { contentType: 'HTML', content: html }, toRecipients: para.map(a => ({ emailAddress: { address: a } })) }, saveToSentItems: true })
  });
  if (!r.ok) { let m = r.status + ''; try { const j = await r.json(); m = (j.error && j.error.message) || m; } catch (e) { } throw new Error('Microsoft: ' + m.slice(0, 200)); }
}

/* ---------- etapas ---------- */
async function rodarEtapa(sb, k, etapa, ctx, opts) {
  const { cfg, pessoas, enviado, datas } = ctx; const desvio = opts.desvio; const out = { enviados: 0, erros: 0, pulados: 0 };
  const alvo = pessoas.filter(p => !p.excluido && emailOk(p.email) && !p.recebida);
  // em teste, só os 3 primeiros, para não lotar a sua caixa
  for (const p of (desvio ? alvo.slice(0, 3) : alvo)) {
    const id = `${k}__${etapa}__${p.id}`;
    if (enviado.has(id) && !desvio) { out.pulados++; continue; }
    const msg = montar(cfg[etapa], p, k, datas);
    const para = desvio ? [desvio] : [p.email];
    const assunto = desvio ? `[TESTE, seria para ${p.email}] ${msg.assunto}` : msg.assunto;
    const reg = { mes: k, etapa, prestador: p.id, nome: p.nome, email: p.email, assunto: msg.assunto, em: new Date().toISOString(), por: opts.por || 'rotina', teste: !!desvio };
    try { await enviarEmail(cfg.remetente, para, assunto, msg.html); reg.status = 'enviado'; out.enviados++; }
    catch (e) { reg.status = 'erro'; reg.erro = String(e.message || e).slice(0, 300); out.erros++; if (/não configurado|remetente precisa/.test(reg.erro)) { await registrar(sb, desvio ? id + '__teste' : id, reg); throw e; } }
    if (!desvio) await registrar(sb, id, reg);
  }
  return out;
}
async function registrar(sb, id, data) { await sb.from('docs').upsert({ collection: 'comunicados', id, data }); }
async function rodarResumo(sb, k, ctx, opts) {
  const { cfg, pessoas, datas } = ctx; const id = `${k}__resumo`;
  if (ctx.enviado.has(id) && !opts.desvio) return { enviados: 0, pulados: 1 };
  const pend = pessoas.filter(p => !p.excluido && !p.recebida); const sem = pessoas.filter(p => !p.excluido && !emailOk(p.email));
  const y = +k.slice(0, 4), m = +k.slice(5, 7) - 1;
  const linhas = pend.map(p => `<li>${esc(p.nome)}${p.valor ? ' (' + brl(p.valor) + ')' : ''}${emailOk(p.email) ? '' : ' <i>sem e-mail no cadastro</i>'}</li>`).join('');
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.5">Notas fiscais de ${MESES[m]} de ${y}, prazo ${dtBR(datas.prazo)}.<br><br>${pend.length ? `<b>${pend.length} ${pend.length === 1 ? 'prestador ainda pendente' : 'prestadores ainda pendentes'}:</b><ul>${linhas}</ul>` : '<b>Todas as notas foram registradas como recebidas.</b>'}${sem.length ? `<br>${sem.length} ${sem.length === 1 ? 'prestador ativo está' : 'prestadores ativos estão'} sem e-mail no cadastro e não ${sem.length === 1 ? 'recebeu' : 'receberam'} os comunicados.` : ''}<br><br>A marcação de recebimento fica no menu Controle NF Recebidas.</div>`;
  const para = opts.desvio ? [opts.desvio] : String(cfg.resumoPara || '').split(/[;,\s]+/).filter(emailOk);
  if (!para.length) return { enviados: 0 };
  await enviarEmail(cfg.remetente, para, `${opts.desvio ? '[TESTE] ' : ''}Notas fiscais de ${MESES[m]}: ${pend.length} ${pend.length === 1 ? 'pendente' : 'pendentes'}`, html);
  if (!opts.desvio) await registrar(sb, id, { mes: k, etapa: 'resumo', status: 'enviado', em: new Date().toISOString(), por: opts.por || 'rotina', pendentes: pend.length, email: para.join(', ') });
  return { enviados: 1 };
}

/* rotina diária: confere o mês atual e o anterior (o resumo pode cair no mês seguinte) */
async function rotina(sb, opts) {
  const hoje = hojeBR(); const res = [];
  const horaBR = new Date(Date.now() - 3 * 3600e3).getUTCHours();
  const ant = somar(hoje.slice(0, 7) + '-01', -1).slice(0, 7);
  for (const k of [ant, hoje.slice(0, 7)]) {
    const ctx = await contexto(sb, k);
    if (!ctx.cfg.ativo) return [{ aviso: 'Comunicados desligados.' }];
    if (horaBR < (+String(ctx.cfg.hora || '08').slice(0, 2) || 0)) return [{ aviso: 'Ainda não é a hora configurada.' }];
    const d = ctx.datas;
    if (d.aviso === hoje) res.push({ k, etapa: 'aviso', ...(await rodarEtapa(sb, k, 'aviso', ctx, opts)) });
    if (d.ultimo === hoje) res.push({ k, etapa: 'ultimo', ...(await rodarEtapa(sb, k, 'ultimo', ctx, opts)) });
    if (d.resumo === hoje) res.push({ k, etapa: 'resumo', ...(await rodarResumo(sb, k, ctx, opts)) });
  }
  return res;
}

async function quem(req, sb) {
  const h = req.headers.authorization || '';
  if (process.env.CRON_SECRET && h === `Bearer ${process.env.CRON_SECRET}`) return { rotina: true };
  if (h.startsWith('Bearer tick:')) { const { data } = await sb.rpc('comunicados_token'); return data && h === 'Bearer tick:' + data ? { rotina: true } : null; }
  const tk = h.replace(/^Bearer\s+/i, ''); if (!tk) return null;
  const { data: { user } } = await sb.auth.getUser(tk); if (!user) return null;
  const a = await getDoc(sb, 'acessos', user.id);
  if (!(a && (a.dono || a.perfil === 'admin'))) return null;
  return { id: user.id, email: user.email };
}

export default async function handler(req, res) {
  const sb = admin();
  const q = await quem(req, sb);
  if (!q) return res.status(401).send('Não autorizado.');
  try {
    if (q.rotina) {
      if (!PRODUCAO) return res.status(200).json({ ok: true, aviso: 'Rotina só envia em produção.' });
      let resultado, notificacoes;
      try { resultado = await rotina(sb, { por: 'rotina' }); } catch (e) { resultado = { erro: String(e.message || e).slice(0, 300) }; }
      try { const cfg = Object.assign({}, PADRAO, (await getDoc(sb, 'config', 'comunicados')) || {}); notificacoes = await rotinaNotificacoes(sb, enviarEmail, cfg.remetente); } catch (e) { notificacoes = { erro: String(e.message || e).slice(0, 300) }; }
      return res.status(200).json({ ok: true, resultado, notificacoes });
    }
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const k = /^\d{4}-\d{2}$/.test(body.mes || '') ? body.mes : hojeBR().slice(0, 7);
    if (body.acao === 'notifTeste') {
      const cfg = Object.assign({}, PADRAO, (await getDoc(sb, 'config', 'comunicados')) || {});
      return res.status(200).json({ ok: true, ...(await testeNotificacoes(sb, enviarEmail, cfg.remetente, q.email)) });
    }
    if (body.acao === 'status') {
      return res.status(200).json({ configurado: !!(process.env.MS_TENANT_ID && process.env.MS_CLIENT_ID && process.env.MS_CLIENT_SECRET && process.env.SUPABASE_SERVICE_ROLE_KEY), producao: PRODUCAO, seuEmail: q.email });
    }
    const desvio = PRODUCAO && body.acao !== 'teste' ? null : q.email;
    const ctx = await contexto(sb, k);
    if (body.acao === 'teste') {
      const etapa = body.etapa === 'ultimo' ? 'ultimo' : 'aviso';
      const p = ctx.pessoas.find(x => x.valor > 0) || ctx.pessoas[0] || { nome: 'Prestador Exemplo', valor: 0 };
      const msg = montar(ctx.cfg[etapa], p, k, ctx.datas);
      await enviarEmail(ctx.cfg.remetente, [q.email], '[TESTE] ' + msg.assunto, msg.html);
      return res.status(200).json({ ok: true, para: q.email });
    }
    if (body.acao === 'enviar') {
      const opts = { por: q.id, desvio };
      const r = body.etapa === 'resumo' ? await rodarResumo(sb, k, ctx, opts) : await rodarEtapa(sb, k, body.etapa === 'ultimo' ? 'ultimo' : 'aviso', ctx, opts);
      return res.status(200).json({ ok: true, desviadoPara: desvio, ...r });
    }
    return res.status(400).send('Ação desconhecida.');
  } catch (e) {
    console.error(e);
    return res.status(500).send(String(e.message || e).slice(0, 300));
  }
}
