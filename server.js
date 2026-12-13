const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

const { SUPABASE_URL, SUPABASE_SERVICE_KEY, CHAVE_ACESSO } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
  console.error('Faltam as variáveis de ambiente SUPABASE_URL e SUPABASE_SERVICE_KEY.');
  process.exit(1);
}

// A chave secreta fica só aqui no servidor. O navegador nunca fala direto com o Supabase.
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '25mb' }));

// Se CHAVE_ACESSO estiver definida, só quem tem a chave lê ou grava os dados.
function acesso(req, res, next) {
  if (CHAVE_ACESSO && req.get('x-chave') !== CHAVE_ACESSO) {
    return res.status(401).json({ erro: 'acesso negado' });
  }
  next();
}

app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// Lê todos os dados (um único documento JSON + número da versão)
app.get('/api/db', acesso, async (req, res) => {
  const { data, error } = await supabase
    .from('agenda')
    .select('dados, versao')
    .eq('id', 1)
    .maybeSingle();
  if (error) {
    console.error('Erro ao ler:', error.message);
    return res.status(500).json({ erro: 'falha ao ler' });
  }
  res.json(data || { dados: {}, versao: 0 });
});

// Grava todos os dados. Só grava se a versão enviada for a versão atual do banco;
// assim um aparelho desatualizado não apaga, sem aviso, o que outro aparelho salvou.
app.put('/api/db', acesso, async (req, res) => {
  const { dados, versao } = req.body || {};
  if (!dados || typeof dados !== 'object' || Array.isArray(dados) || !Number.isInteger(versao) || versao < 0) {
    return res.status(400).json({ erro: 'dados inválidos' });
  }

  const up = await supabase
    .from('agenda')
    .update({ dados, versao: versao + 1, atualizado_em: new Date().toISOString() })
    .eq('id', 1)
    .eq('versao', versao)
    .select('versao');
  if (up.error) {
    console.error('Erro ao gravar:', up.error.message);
    return res.status(500).json({ erro: 'falha ao gravar' });
  }
  if (up.data && up.data.length) return res.json({ versao: up.data[0].versao });

  // Nenhuma linha atualizada: ou a versão mudou (conflito) ou a linha ainda não existe.
  const atual = await supabase.from('agenda').select('dados, versao').eq('id', 1).maybeSingle();
  if (atual.error) {
    console.error('Erro ao ler:', atual.error.message);
    return res.status(500).json({ erro: 'falha ao gravar' });
  }
  if (atual.data) return res.status(409).json(atual.data);

  const ins = await supabase.from('agenda').insert({ id: 1, dados, versao: 1 }).select('versao');
  if (ins.error) {
    console.error('Erro ao criar:', ins.error.message);
    return res.status(500).json({ erro: 'falha ao gravar' });
  }
  res.json({ versao: ins.data[0].versao });
});

// Endereço simples para testar se está tudo no ar (também serve para um "ping" que evita o sono do Render)
app.get('/health', async (req, res) => {
  const { error } = await supabase.from('agenda').select('id').eq('id', 1).maybeSingle();
  res.status(error ? 500 : 200).json({ ok: !error });
});

// ---- Anamnese: um arquivo (PDF ou Word) por paciente, guardado no Storage do Supabase ----
// O bucket é privado e criado sozinho na primeira vez. O navegador nunca fala direto com o Supabase.
const BUCKET = 'anamneses';
let bucketPronto = false;
async function garantirBucket() {
  if (bucketPronto) return;
  const { error } = await supabase.storage.createBucket(BUCKET, { public: false });
  if (error && !/already exists|duplicate/i.test(error.message || '')) throw error;
  bucketPronto = true;
}
// o nome do arquivo no Storage é um código gerado a partir do paciente (sem acentos nem símbolos)
const caminho = (id) => crypto.createHash('sha256').update(String(id)).digest('hex');
const idValido = (id) => typeof id === 'string' && id.length > 0 && id.length <= 200;
// só aceita PDF, DOC e DOCX de verdade (confere o começo do arquivo, não só o nome)
function tipoArquivo(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 8) return null;
  if (buf.subarray(0, 4).toString('latin1') === '%PDF') return 'pdf';
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return 'docx';
  if (buf.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) return 'doc';
  return null;
}
const corpoArquivo = express.raw({ type: () => true, limit: '15mb' });

app.put('/api/anamnese', acesso, corpoArquivo, async (req, res) => {
  const id = req.query.id;
  if (!idValido(id)) return res.status(400).json({ erro: 'paciente inválido' });
  if (!tipoArquivo(req.body)) return res.status(400).json({ erro: 'arquivo inválido' });
  try {
    await garantirBucket();
    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(caminho(id), req.body, { contentType: 'application/octet-stream', upsert: true });
    if (error) throw error;
    res.json({ ok: true, tam: req.body.length });
  } catch (e) {
    console.error('Erro ao guardar anamnese:', e.message);
    res.status(500).json({ erro: 'falha ao guardar o arquivo' });
  }
});

app.get('/api/anamnese', acesso, async (req, res) => {
  const id = req.query.id;
  if (!idValido(id)) return res.status(400).json({ erro: 'paciente inválido' });
  try {
    await garantirBucket();
    const { data, error } = await supabase.storage.from(BUCKET).download(caminho(id));
    if (error || !data) return res.status(404).json({ erro: 'arquivo não encontrado' });
    res.set('Content-Type', 'application/octet-stream');
    res.send(Buffer.from(await data.arrayBuffer()));
  } catch (e) {
    console.error('Erro ao ler anamnese:', e.message);
    res.status(500).json({ erro: 'falha ao ler o arquivo' });
  }
});

app.delete('/api/anamnese', acesso, async (req, res) => {
  const id = req.query.id;
  if (!idValido(id)) return res.status(400).json({ erro: 'paciente inválido' });
  try {
    await garantirBucket();
    const { error } = await supabase.storage.from(BUCKET).remove([caminho(id)]);
    if (error) throw error;
    res.json({ ok: true });
  } catch (e) {
    console.error('Erro ao apagar anamnese:', e.message);
    res.status(500).json({ erro: 'falha ao apagar o arquivo' });
  }
});

// ---- agenda de visita: só horários ocupados/livres, SEM nomes nem dados de pacientes ----
// Ativa se existir a variável CHAVE_VISITA (uma chave diferente da CHAVE_ACESSO).
const { CHAVE_VISITA } = process.env;
const hash = (v) => crypto.createHash('sha256').update(String(v)).digest();
const igualSeguro = (a, b) => crypto.timingSafeEqual(hash(a), hash(b));
const EXPED = { 0: [9, 18.5], 2: [9, 18.5], 4: [13, 18] }; // 0=seg ... 4=sex
const isoU = (d) => d.toISOString().slice(0, 10);
const FERIAS = {};
function feriadosAno(y) {
  if (FERIAS[y]) return FERIAS[y];
  const m = {};
  const add = (d, nome, tipo) => { m[isoU(d)] = { nome, tipo }; };
  const fixo = (mm, dd, nome, tipo = 'feriado') => add(new Date(Date.UTC(y, mm - 1, dd, 12)), nome, tipo);
  fixo(1, 1, 'Confraternização Universal'); fixo(3, 28, 'Aniversário de Campos'); fixo(4, 21, 'Tiradentes'); fixo(4, 23, 'São Jorge');
  fixo(5, 1, 'Dia do Trabalho'); fixo(8, 6, 'São Salvador'); fixo(9, 7, 'Independência'); fixo(10, 12, 'N. Sra. Aparecida');
  fixo(11, 2, 'Finados'); fixo(11, 15, 'Proclamação da República'); fixo(11, 20, 'Consciência Negra'); fixo(12, 25, 'Natal');
  fixo(12, 24, 'Véspera de Natal', 'facultativo'); fixo(12, 31, 'Véspera de Ano-Novo', 'facultativo');
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25),
    g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4,
    l = (32 + 2 * e + 2 * i - h - k) % 7, mm = Math.floor((a + 11 * h + 22 * l) / 451), t = h + l - 7 * mm + 114;
  const pm = Math.floor(t / 31) - 1, pd = (t % 31) + 1;
  const de = (n) => new Date(Date.UTC(y, pm, pd + n, 12));
  add(de(-48), 'Carnaval', 'facultativo'); add(de(-47), 'Carnaval', 'facultativo'); add(de(-46), 'Quarta de Cinzas', 'facultativo');
  add(de(-2), 'Sexta-feira Santa', 'feriado'); add(de(60), 'Corpus Christi', 'facultativo');
  return (FERIAS[y] = m);
}
function montarVisita(db) {
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const base = new Date(hoje + 'T12:00:00Z');
  const idxHoje = (base.getUTCDay() + 6) % 7;
  base.setUTCDate(base.getUTCDate() - idxHoje + (idxHoje > 4 ? 7 : 0)); // segunda desta semana (sábado/domingo já mostram a próxima)
  const dias = [];
  for (let i = 0; i < 12 * 7; i++) {
    const dt = new Date(base); dt.setUTCDate(base.getUTCDate() + i);
    const di = (dt.getUTCDay() + 6) % 7;
    if (di > 4) continue;
    const d = isoU(dt), e = EXPED[di] || null;
    const folga = (db._folgas || []).find((x) => x && x.data === d);
    const inf = folga ? { nome: 'Feriado', tipo: 'feriado' } : feriadosAno(+d.slice(0, 4))[d] || null;
    const feriado = !!inf && inf.tipo === 'feriado' && !(db._atende && db._atende[d]);
    const dia = { data: d, dia: di, faixa: e, feriado: feriado ? inf.nome : null, ocupados: [] };
    if (e && !feriado) {
      for (let h = e[0]; h <= e[1]; h += 0.5) {
        if (h >= 12 && h < 13) continue;
        const k = d + '_' + h;
        let oc = [k, k + '_2'].some((kk) => {
          const x = db[kk];
          return x && typeof x.nome === 'string' && x.nome.trim() && x.sit !== 'desmarcado';
        });
        // horário fixo que o site ainda vai criar para essa data
        if (!oc && !(db[k] && typeof db[k].nome === 'string' && db[k].nome.trim())) {
          oc = (db._fixos || []).some((r) => r && r.dia === di && r.h === h && d >= r.desde && !(r.gerados && r.gerados[d]));
        }
        if (oc) dia.ocupados.push(h);
      }
    }
    dias.push(dia);
  }
  return dias;
}
app.get('/api/visita', async (req, res) => {
  res.set('X-Robots-Tag', 'noindex');
  if (!CHAVE_VISITA) return res.status(404).json({ erro: 'não ativado' });
  const t = req.get('x-visita') || req.query.t || '';
  if (!igualSeguro(t, CHAVE_VISITA)) return res.status(401).json({ erro: 'acesso negado' });
  const { data, error } = await supabase.from('agenda').select('dados, atualizado_em').eq('id', 1).maybeSingle();
  if (error) { console.error('Erro ao ler (visita):', error.message); return res.status(500).json({ erro: 'falha ao ler' }); }
  const db = data && data.dados && typeof data.dados === 'object' ? data.dados : {};
  res.json({ atualizado: (data && data.atualizado_em) || null, dias: montarVisita(db) });
});

app.use(express.static(path.join(__dirname, 'public')));

// Erros (JSON inválido, corpo grande demais etc.) sempre em JSON
app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ erro: status === 413 ? 'dados grandes demais' : 'requisição inválida' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => console.log('psynner no ar na porta ' + PORT));
