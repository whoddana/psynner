# psynner. — agenda e prontuários na nuvem (Supabase + Render)

Estrutura:

```
psynner/
├─ server.js        servidor (Express) que lê/grava no Supabase
├─ package.json
├─ supabase.sql     cria a tabela (rodar uma vez no Supabase)
├─ .env.example     variáveis de ambiente (modelo)
└─ public/
   └─ index.html    o seu app (mesmo visual), agora salvando na nuvem
```

## 1. Supabase (banco)
1. Crie um projeto em supabase.com.
2. Abra **SQL Editor → New query**, cole o conteúdo de `supabase.sql` e clique em **Run**.
3. Em **Project Settings → API** (ou *API Keys*), copie:
   - **Project URL** (`https://xxxx.supabase.co`)
   - a **chave secreta** (`service_role` / *secret key*). Nunca coloque essa chave no front nem no GitHub.

## 2. GitHub
Suba esta pasta para um repositório (o `.gitignore` já impede subir `node_modules` e `.env`).

## 3. Render
1. **New → Web Service** → escolha o repositório.
2. Runtime **Node** · Build Command: `npm install` · Start Command: `npm start`
3. Em **Environment**, crie:
   - `SUPABASE_URL` = Project URL
   - `SUPABASE_SERVICE_KEY` = chave secreta
   - `CHAVE_ACESSO` = uma chave sua, longa, só letras e números (ex.: `k8Jd72LpQ9xT4vNb`)
4. Faça o deploy. Teste `https://SEU-APP.onrender.com/health` → deve mostrar `{"ok":true}`.

## 4. Primeiro acesso (sem login)
Em **cada aparelho** (PC, celular), abra uma vez:

`https://SEU-APP.onrender.com/?k=SUA_CHAVE`

A chave fica guardada no aparelho; depois é só abrir o endereço normal (ou adicionar à tela inicial do celular).
Todos os aparelhos e abas passam a ver os mesmos dados.

## 5. Levar os dados que você já tinha
No lugar onde o psynner antigo está, clique em **Baixar cópia de segurança** (rodapé do Início).
No app novo, clique em **Restaurar cópia** e escolha o arquivo. Pronto: vai para o Supabase.
(Se você substituir o app no mesmo endereço e no mesmo navegador de antes, ele oferece enviar os dados antigos sozinho na primeira abertura.)

## Como funciona
- Cada alteração é enviada ao servidor ~0,6 s depois (aparece "Salvando… / Salvo ✓" no canto).
- Se a internet cair, ele tenta de novo sozinho; se você fechar a página com algo pendente, o navegador avisa.
- Se dois aparelhos editarem ao mesmo tempo, o app avisa e você escolhe qual versão manter.
- Ao voltar para a aba/app, ele busca o que foi salvo em outro aparelho.

## Avisos importantes
- Render grátis "dorme" após 15 min sem uso; o primeiro acesso depois disso leva cerca de 1 minuto.
- Supabase grátis pausa o projeto após ~7 dias com pouca atividade (dá para retomar no painel). Para evitar, use o app ao menos uma vez por semana.
- São dados de pacientes: quem tiver o endereço **e** a chave acessa tudo. Não compartilhe a chave, e continue fazendo cópias de segurança de vez em quando.

## Rodar no seu computador (opcional)
`npm install` e depois, com Node 20.6+: copie `.env.example` para `.env`, preencha e rode `node --env-file=.env server.js` → http://localhost:3000/?k=SUA_CHAVE
