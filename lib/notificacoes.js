// E-mails de lembretes e pendências para a equipe.
// A tela monta a fila em docs notif/fila (o que enviar e quando); esta rotina roda de hora em hora
// junto com os comunicados e envia o que venceu, uma única vez (registro em docs comunicados, id notif__...).

const hojeBR = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const horaBR = () => { const d = new Date(Date.now() - 3 * 3600e3); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); };
const dtBR = s => s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : '';
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const emailOk = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || '').trim());
const diasEntre = (a, b) => Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 864e5);
const estilo = 'font-family:Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.5;color:#1a1a1a';

async function getDoc(sb, col, id) { const { data } = await sb.from('docs').select('data').eq('collection', col).eq('id', id).maybeSingle(); return data ? data.data : null; }

/* pessoas com acesso: id, perfil e e-mail */
async function equipe(sb) {
  const { data: ac } = await sb.from('docs').select('id,data').eq('collection', 'acessos');
  const { data: us } = await sb.from('usuarios').select('id,email,nome');
  const em = new Map((us || []).map(u => [String(u.id), u]));
  return (ac || []).filter(a => a.data && a.data.perfil).map(a => { const u = em.get(a.id) || {}; return { id: a.id, perfil: a.data.perfil, email: String(u.email || '').trim(), nome: u.nome || '' }; }).filter(p => emailOk(p.email));
}
/* mesma regra da tela: sem ninguém marcado, vale para todos */
function destinatarios(para, eq) {
  const ps = (para && para.perfis) || [], us = (para && para.pessoas) || [];
  if (!ps.length && !us.length) return eq;
  return eq.filter(p => ps.includes(p.perfil) || us.includes(p.id));
}
const enviado = async (sb, id) => { const d = await getDoc(sb, 'comunicados', id); return !!(d && d.status === 'enviado'); };
const registrar = (sb, id, data) => sb.from('docs').upsert({ collection: 'comunicados', id, data });

function htmlLembrete(l) {
  return `<div style="${estilo}"><b>${esc(l.titulo)}</b><br>${esc(l.tipo)} · ${dtBR(l.d)}${l.hora ? ' às ' + esc(l.hora) : ''}${l.desc ? '<br><br>' + esc(l.desc).replace(/\n/g, '<br>') : ''}<br><br><span style="color:#666">Lembrete do sistema Controle Operacional Nova ITX.</span></div>`;
}
function htmlPendencias(blocos, hoje) {
  const tot = blocos.reduce((s, b) => s + b.itens.length, 0);
  const sec = blocos.map(b => `<p style="margin:16px 0 6px"><b>${esc(b.nome)}</b> (${b.itens.length})</p><ul style="margin:0;padding-left:18px">${b.itens.map(x => { const at = x.desde ? diasEntre(x.desde, hoje) : 0; return `<li>${esc(x.tit)}${x.sub ? ` <span style="color:#666">· ${esc(x.sub)}</span>` : ''}${at > 0 ? ` <span style="color:#b42318">· ${at} ${at === 1 ? 'dia' : 'dias'} em atraso</span>` : ''}</li>`; }).join('')}</ul>`).join('');
  return { assunto: `Pendências de hoje: ${tot} ${tot === 1 ? 'item' : 'itens'}`, html: `<div style="${estilo}">Você tem ${tot} ${tot === 1 ? 'pendência' : 'pendências'} no sistema.${sec}<br><span style="color:#666">As pendências saem sozinhas quando o trabalho é registrado no sistema (Lembretes → Pendências).</span></div>` };
}
/* itens que já devem ser cobrados hoje */
const vencidos = (fila, hoje) => (fila.pendencias || []).map(b => ({ ...b, itens: (b.itens || []).filter(x => !x.desde || x.desde <= hoje) })).filter(b => b.itens.length);

export async function rotinaNotificacoes(sb, enviarEmail, remetente) {
  const fila = await getDoc(sb, 'notif', 'fila'); if (!fila) return { aviso: 'Sem fila de notificações.' };
  const hoje = hojeBR(), agora = horaBR(); const eq = await equipe(sb); const out = { lembretes: 0, pendencias: 0, erros: 0 };
  for (const l of fila.lembretes || []) {
    if (l.envio !== hoje || agora < (l.hora || '08:00')) continue;
    const id = `notif__lem__${String(l.id).replace(/[^A-Za-z0-9_-]/g, '_')}__${l.d}`; if (await enviado(sb, id)) continue;
    const para = destinatarios(l.para, eq).map(p => p.email); if (!para.length) continue;
    const reg = { etapa: 'lembrete', titulo: l.titulo, data: l.d, email: para.join(', '), em: new Date().toISOString(), por: 'rotina' };
    try { await enviarEmail(remetente, para, `Lembrete: ${l.titulo}`, htmlLembrete(l)); reg.status = 'enviado'; out.lembretes++; } catch (e) { reg.status = 'erro'; reg.erro = String(e.message || e).slice(0, 300); out.erros++; }
    await registrar(sb, id, reg);
  }
  const dow = new Date(hoje + 'T12:00:00Z').getUTCDay();
  if (dow !== 0 && dow !== 6 && agora >= (fila.hora || '08:00')) {
    const blocos = vencidos(fila, hoje);
    for (const p of eq) {
      const meus = blocos.filter(b => destinatarios(b.para, eq).some(x => x.id === p.id)); if (!meus.length) continue;
      const id = `notif__pend__${hoje}__${p.id}`; if (await enviado(sb, id)) continue;
      const m = htmlPendencias(meus, hoje); const reg = { etapa: 'pendencias', email: p.email, itens: meus.reduce((s, b) => s + b.itens.length, 0), em: new Date().toISOString(), por: 'rotina' };
      try { await enviarEmail(remetente, [p.email], m.assunto, m.html); reg.status = 'enviado'; out.pendencias++; } catch (e) { reg.status = 'erro'; reg.erro = String(e.message || e).slice(0, 300); out.erros++; }
      await registrar(sb, id, reg);
    }
  }
  return out;
}

/* teste: manda para quem clicou todas as pendências das regras com e-mail e os lembretes por e-mail dos próximos dias */
export async function testeNotificacoes(sb, enviarEmail, remetente, email) {
  const fila = await getDoc(sb, 'notif', 'fila'); const hoje = hojeBR();
  const blocos = fila ? vencidos(fila, hoje) : [];
  const lem = ((fila && fila.lembretes) || []).filter(l => l.envio >= hoje).slice(0, 10);
  const m = blocos.length ? htmlPendencias(blocos, hoje) : { assunto: 'Pendências de hoje: nenhuma', html: `<div style="${estilo}">Nenhuma pendência nas regras marcadas para e-mail.</div>` };
  const extra = lem.length ? `<div style="${estilo}"><p style="margin:16px 0 6px"><b>Lembretes por e-mail programados</b></p><ul style="margin:0;padding-left:18px">${lem.map(l => `<li>${dtBR(l.envio)} às ${esc(l.hora)}: ${esc(l.titulo)}</li>`).join('')}</ul></div>` : '';
  await enviarEmail(remetente, [email], '[TESTE] ' + m.assunto, m.html + extra);
  return { para: email, atualizado: fila && fila.atualizado };
}
