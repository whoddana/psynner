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

app.use(express.static(path.join(__dirname, 'public')));

// Erros (JSON inválido, corpo grande demais etc.) sempre em JSON
app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ erro: status === 413 ? 'dados grandes demais' : 'requisição inválida' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => console.log('psynner no ar na porta ' + PORT));
