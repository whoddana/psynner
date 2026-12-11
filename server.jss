const express = require('express');
const path = require('path');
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

app.use(express.static(path.join(__dirname, 'public')));

// Erros (JSON inválido, corpo grande demais etc.) sempre em JSON
app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ erro: status === 413 ? 'dados grandes demais' : 'requisição inválida' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => console.log('psynner no ar na porta ' + PORT));
