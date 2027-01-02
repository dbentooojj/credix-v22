# Credix - Sistema de Controle de Emprestimos

Aplicacao full-stack com autenticacao, PostgreSQL e deploy via Docker para VPS Ubuntu.

## Stack
- Frontend (base nova): Next.js (App Router) + TypeScript + Tailwind (`frontend/`)
- Backend (base atual): Node.js + Express + TypeScript (`backend/`) + Prisma
- Frontend legado em producao: EJS reaproveitando os HTMLs originais, servidos pelo backend
- Banco: PostgreSQL
- Migrations: Prisma
- Auth: e-mail e senha com bcrypt ou chave de acesso (WebAuthn), com a mesma sessão em cookie httpOnly
- Validacao: Zod

## Funcionalidades MVP
- Login de admin
- Cadastro de clientes
- Cadastro e controle de emprestimos
- Controle de parcelas e registro de pagamentos
- Dashboard e relatorios com totais principais
- Envio de notificacoes WhatsApp via Cloud API (Meta)
- Resumo diario por e-mail com parcelas que vencem no dia seguinte
- Backup semanal por e-mail com PDF resumido + CSV de emprestimos, parcelas e contas

## Estrutura principal
- `backend/src/server.ts`: inicializacao do backend Express
- `backend/src/routes/*.ts`: paginas, auth, tabelas e pagamentos
- `backend/src/services/table-sync.service.ts`: adaptacao de dados entre frontend e banco
- `backend/src/views/*.ejs`: telas atuais reaproveitadas do prototipo
- `backend/prisma/schema.prisma`: modelos e indices
- `backend/prisma/migrations/*`: migrations
- `backend/prisma/seed.ts`: cria admin
- `frontend/app/*`: base do novo frontend Next.js (rota inicial em `/app`)
- `docker-compose.yml`: ambiente Docker local (backend + frontend + postgres)
- `docker-compose.production.yml`: infraestrutura de produção com Caddy, backend, frontend e PostgreSQL interno
- `ops/Caddyfile`: proxy reverso HTTPS de produção

## Modelos do banco
- `User` (admin)
- `Client`
- `Loan`
- `Installment` (suporte ao layout atual)
- `Payment`

Com integridade referencial por FK e cascatas.

## Desenvolvimento local com Docker Desktop

Com o Docker Desktop iniciado e usando containers Linux, execute na raiz do repositorio:

```powershell
Copy-Item .env.local.example .env.local
docker compose --env-file .env.local -f docker-compose.local.yml up -d --build
```

Copie o ambiente somente na primeira execucao. Acesse `http://localhost:3000/login`
com `admin@credix.local` e a senha local `CredixLocal!2026` (ou os valores de
`ADMIN_EMAIL` e `ADMIN_PASSWORD` em `.env.local`). O administrador e criado somente
quando o banco esta vazio. A primeira inicializacao instala dependencias, gera o
Prisma Client e aplica migrations automaticamente.

O projeto aparece como `credix-local` no Docker Desktop, com banco e volumes
proprios. As portas ficam acessiveis apenas neste computador. Frontend e backend
executam em desenvolvimento e acompanham edicoes no codigo. Depois de alterar
dependencias ou migrations, recrie os containers para repetir a preparacao:

```powershell
docker compose --env-file .env.local -f docker-compose.local.yml up -d --build --force-recreate
```

```powershell
# Acompanhar a inicializacao e os logs
docker compose --env-file .env.local -f docker-compose.local.yml logs -f setup backend frontend
# Rodar os testes existentes do backend
docker compose --env-file .env.local -f docker-compose.local.yml exec backend npm test --workspace backend
# Parar o ambiente preservando os dados
docker compose --env-file .env.local -f docker-compose.local.yml down
```

## Base local para validacao

Com o ambiente Docker local iniciado, execute:

```powershell
docker compose --env-file .env.local -f docker-compose.local.yml exec -T backend npm run db:seed:validation --workspace backend
```

A base adiciona 48 clientes ficticios identificados por `[Teste]` ao administrador
local, preservando os registros existentes e a senha de acesso. A execucao inteira
usa uma transacao; repetir o comando preserva a base ja criada sem duplicar dados.
O script aceita apenas bancos locais `credix_local`, `credix_test` ou
`credix_validation` e recusa `NODE_ENV=production`.

Cenarios disponiveis:

- Clientes ativos e inativos, sem contratos, com campos opcionais vazios e com
  varios contratos; um cliente possui 25 contratos para validar paginacao.
- Emprestimos quitados no prazo, quitados apos atrasos e antecipadamente; contratos
  em dia, pendentes de liberacao e com ultima parcela em aberto.
- Vencimentos hoje, amanha, em 7 e 30 dias; atrasos de 1, 7, 15, 30, 60 e mais de
  90 dias; inadimplencia sem nenhum pagamento.
- Parcelas unicas, contratos sem juros, juros simples e compostos, ajustes de
  centavos, alta concentracao de capital e historico de 12 meses.
- Pagamentos por PIX, dinheiro, transferencia e cartao, com recebimentos e
  desembolsos correspondentes no caixa; aportes e receitas/despesas concluidas,
  pendentes e agendadas.
- Simulacoes em todos os estados, incluindo uma aceita vinculada ao contrato.

As datas usam o dia da execucao em `America/Sao_Paulo`. Para uma base nova com data
fixa, acrescente `-e SEED_DATE=2026-11-07` antes de `backend` no comando Docker.
Para escolher outro usuario existente, use `-e SEED_USER_EMAIL=email-do-usuario`.
Uma nova execucao nao recalcula datas nem desfaz edicoes feitas na base existente.
Pagamentos parciais nao sao gerados pela base de validacao, embora a API aceite
varios recebimentos ate completar o valor integral da parcela.

Validacao das regras de geracao:

```powershell
docker compose --env-file .env.local -f docker-compose.local.yml exec -T backend npm run test:validation-data --workspace backend
```

## Rodando localmente (sem Docker)

1. Copie o arquivo de ambiente:
```bash
cp .env.example .env
```
2. Ajuste `DATABASE_URL` para seu PostgreSQL local.
3. Instale dependencias do backend:
```bash
cd backend
npm install
```
4. Gere cliente Prisma e aplique migrations:
```bash
npm run prisma:generate
npm run prisma:migrate:deploy
```
5. Crie usuario admin:
```bash
npm run db:seed
```
6. Suba a aplicacao:
```bash
npm run dev
```

Acesse: `http://localhost:4000/login`

Opcional (frontend Next base em paralelo):
```bash
cd ../frontend
npm install
npm run dev
```
Acesse: `http://localhost:3000/app` (ou configure outra porta local).

## Configurar WhatsApp Cloud API
Defina no `.env`:

```bash
WHATSAPP_GRAPH_BASE_URL=https://graph.facebook.com
WHATSAPP_API_VERSION=v22.0
WHATSAPP_PHONE_NUMBER_ID=<seu_phone_number_id>
WHATSAPP_ACCESS_TOKEN=<seu_access_token>
PIX_KEY=<sua_chave_pix>
PAYMENT_LINK=<link_pagamento_opcional>
```

Sem esses campos, o envio server-side de notificacoes retorna erro de configuracao.
`PIX_KEY` e `PAYMENT_LINK` sao usados na mensagem padrao de cobranca do dashboard.

## Configurar notificacoes por e-mail
Defina no `.env`:

```bash
SMTP_HOST=smtp.seu-provedor.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=<usuario_smtp>
SMTP_PASS=<senha_smtp>
SMTP_FROM="Credix <no-reply@seudominio.com>"

EMAIL_NOTIFY_ENABLED=true
EMAIL_NOTIFY_TO=seu-email@dominio.com,financeiro@dominio.com
EMAIL_NOTIFY_TZ=America/Sao_Paulo
EMAIL_NOTIFY_TIME=08:00
EMAIL_NOTIFY_DAYS_AHEAD=0
EMAIL_NOTIFY_RUN_ON_START=false

EMAIL_WEEKLY_BACKUP_ENABLED=true
EMAIL_WEEKLY_BACKUP_TO=
EMAIL_WEEKLY_BACKUP_TZ=America/Sao_Paulo
EMAIL_WEEKLY_BACKUP_TIME=00:00
EMAIL_WEEKLY_BACKUP_RUN_ON_START=false
```

Com isso, o app envia:
- 1 e-mail por dia no horario configurado com as parcelas nao pagas que vencem no proprio dia. Se `EMAIL_NOTIFY_TO` estiver vazio, cada proprietario recebe apenas o seu relatorio.
- 1 e-mail semanal no domingo, no horario configurado, com PDF resumido e CSVs de backup.

Se `EMAIL_WEEKLY_BACKUP_TO` estiver vazio, o backup semanal vai para o e-mail do proprio usuario dono dos dados.

Para testar manualmente o relatorio do usuario autenticado sem esperar o horario:

```bash
curl -X POST http://localhost:4000/api/notifications/email/due-today \
  -H "Content-Type: application/json" \
  -b "credix_token=<SEU_COOKIE_DE_LOGIN>"
```

Para testar uma data especifica:

```bash
curl -X POST http://localhost:4000/api/notifications/email/due-today \
  -H "Content-Type: application/json" \
  -H "Cookie: credix_token=<SEU_COOKIE_DE_LOGIN>" \
  -d '{"targetDate":"2026-02-15"}'
```

Para testar manualmente o backup semanal (gera e envia PDF + CSVs anexados):

```bash
curl -X POST http://localhost:4000/api/notifications/email/weekly-backup \
  -H "Content-Type: application/json" \
  -H "Cookie: credix_token=<SEU_COOKIE_DE_LOGIN>"
```

Opcional via script local do backend:

```bash
cd backend
npm run notify:due-today:once -- 2026-08-07 destinatario-de-teste@exemplo.com
# Preview seguro em desenvolvimento: usa dados ficticios e nao consulta nem altera o banco.
npm run notify:due-today:preview -- destinatario-de-teste@exemplo.com
npm run notify:weekly-backup:once
```

## Deploy no VPS Ubuntu (Serverspace)

### Esteira de produção pelo GitHub Actions

Referencia preservada antes da entrega de clientes de 07/11/2026:
[versao de producao e procedimento de retorno](docs/rollback-2026-11-07.md).

O repositório possui duas esteiras:

- `Validar aplicação`: executa testes e builds em todo pull request e push na `main`.
- `Publicar em produção` é chamado automaticamente depois que os testes e builds de um push na `main` passam. O fluxo confere se o commit continua na ponta da `main` antes de criar as imagens. Pull requests só executam a validação. Um novo push pode cancelar uma validação anterior, mas as publicações em produção ocorrem uma por vez.

Crie o environment `production` no GitHub e cadastre estes secrets:

- `DOCKERHUB_USERNAME`: usuário do Docker Hub.
- `DOCKERHUB_TOKEN`: token de acesso do Docker Hub.
- `PROD_HOST`: IP ou domínio da VPS.
- `PROD_USER`: usuário SSH com `sudo` sem senha.
- `PROD_PORT`: porta SSH, normalmente `22`.
- `PROD_SSH_KEY`: chave SSH privada exclusiva para o deploy.
- `PROD_KNOWN_HOSTS`: resultado de `ssh-keyscan -H SEU_HOST`.
- `PROD_ENV_FILE`: conteúdo completo do ambiente de produção; use [ops/production.env.example](ops/production.env.example) como modelo.

Opcionalmente, crie a variável `PRODUCTION_URL` no environment para exibir o link da aplicação no resumo do deploy.

### Gerar o PROD_ENV_FILE com segurança

Não crie segredos manualmente. Gere um arquivo seguro localmente:

```bash
bash ops/generate-production-env.sh production.env
```

O script cria `production.env` com permissão `600` e gera automaticamente `POSTGRES_PASSWORD`, `JWT_SECRET` e `ADMIN_PASSWORD`. Antes de copiar seu conteúdo para o secret `PROD_ENV_FILE` do environment `production`, revise somente estas linhas:

- `APP_BASE_URL`: deve ser exatamente `https://www.credix.app.br`.
- `CADDY_EMAIL`: obrigatório; e-mail válido que recebe avisos dos certificados HTTPS.
- `ADMIN_EMAIL`: e-mail usado para entrar no sistema.

Requisitos mínimos validados pelo preflight:

- `ADMIN_PASSWORD`: pelo menos 12 caracteres.
- `JWT_SECRET`: pelo menos 32 caracteres aleatórios.
- `POSTGRES_PASSWORD`: senha forte com pelo menos 16 caracteres.
- `APP_BASE_URL`: `https://www.credix.app.br`.
- `CADDY_EMAIL`: obrigatório e com formato de e-mail válido.

Não é necessário criar arquivos ou clonar o repositório na VPS. A esteira instala o Docker Engine e o plugin `docker compose` quando necessário, cria `/opt/credix`, `backups` e `releases`, grava `/opt/credix/.env` de forma atômica a partir de `PROD_ENV_FILE` e envia o Compose e o Caddyfile candidatos.

O primeiro administrador é criado automaticamente apenas se o banco não possuir nenhum dado da aplicação. Caso o seed precise ser executado manualmente, use:

```bash
cd /opt/credix
docker compose --env-file .env --env-file .deploy.env exec -T backend npm run db:seed:production
```

Acompanhe a publicação automática em **Actions → Validar aplicação → Publicar em produção**. Para republicar manualmente a versão atual, abra **Actions → Publicar em produção → Run workflow**, selecione `main` e digite `PRODUCAO`. O deploy cria um backup do banco existente, atualiza os containers e verifica a saúde dos serviços. Em caso de falha na atualização, tenta retornar à versão anterior da aplicação. Os backups e arquivos de rollback são preservados por 30 dias.

### 2) DNS e HTTPS
No provedor DNS, crie:
- `A` para `credix.app.br` apontando para o IP público da VPS
- `A` para `www.credix.app.br` apontando para o mesmo IP

Libere as portas TCP `80` e `443` no firewall/provedor da VPS. O Caddy usa esses domínios para emitir e renovar os certificados HTTPS automaticamente. O valor de `CADDY_EMAIL` em `PROD_ENV_FILE` recebe avisos relacionados aos certificados.

Confirme propagacao:
```bash
dig +short credix.app.br
dig +short www.credix.app.br
```

### Topologia final na VPS

Na VPS, somente o Caddy publica as portas `80` e `443` (incluindo `443/udp` para HTTP/3). PostgreSQL, backend e frontend não têm portas expostas publicamente.

- `credix.app.br` redireciona permanentemente para `https://www.credix.app.br`.
- `www.credix.app.br` atende o frontend.
- `/api/*` e `/auth/*` são encaminhadas ao backend Express.
- O Caddy mantém certificados e configuração nos volumes Docker `credix_caddy_data` e `credix_caddy_config`.

## Backup e restore PostgreSQL

### Backup
```bash
docker compose exec -T db pg_dump -U $POSTGRES_USER $POSTGRES_DB > backup.sql
```

### Restore
```bash
cat backup.sql | docker compose exec -T db psql -U $POSTGRES_USER -d $POSTGRES_DB
```

## Chaves de acesso

Entre com a senha, abra **Menu → Segurança → Cadastrar chave de acesso** e
confirme sua senha atual. O dispositivo solicita a verificação por rosto,
digital ou bloqueio de tela. Na próxima entrada, escolha **Entrar com chave
de acesso**. A senha continua disponível e o limite de inatividade é o mesmo.

Para revogar o acesso, abra **Segurança**, toque na lixeira da chave e confirme
a senha. A remoção vale para todas as cópias sincronizadas dessa chave. O
gerenciador do aparelho ainda pode mostrar uma cópia que já perdeu o acesso.

O backend valida a origem exata `https://www.credix.app.br` em produção e
`http://localhost:3000` em desenvolvimento. As chaves de um ambiente não
funcionam no outro. Ao mudar o domínio, revise `passkeys.routes.ts` e o Caddy
e planeje o recadastro das chaves. O cadastro precisa de um dispositivo
compatível com bloqueio de tela ativo.

## Rotas principais
- Login: `/login`
- Area protegida: `/admin/*`
- Dashboard consolidado: `/api/dashboard?period=6m&metric=recebido`
- Tabelas frontend: `/api/tables/:tableName`
- Pagamentos: `/api/payments`
- Notificacoes WhatsApp: `/api/notifications/whatsapp/batch`
- Notificacao e-mail (teste manual): `/api/notifications/email/due-today`
- Backup semanal e-mail (teste manual): `/api/notifications/email/weekly-backup`
- Healthcheck: `/health`

## API Dashboard
Endpoint unico para renderizacao da dashboard:

`GET /api/dashboard?period=3m|6m|12m&metric=recebido|emprestado|lucro&tz=America/Sao_Paulo`

Exemplo de resposta:

```json
{
  "meta": {
    "generatedAt": "2026-02-13T03:15:14.912Z",
    "timezone": "America/Sao_Paulo",
    "period": "6m",
    "metric": "recebido"
  },
  "kpis": {
    "totalLoaned": 25000,
    "totalToReceive": 9850,
    "totalReceived": 19580,
    "receivedThisMonth": 3260,
    "totalOverdue": 2140,
    "profitTotal": 4580,
    "roiRate": 18.32,
    "delinquencyRate": 21.72
  },
  "dailySummary": {
    "dueToday": {
      "count": 2,
      "totalValue": 780,
      "href": "/admin/installments.html?status=pending&due=today"
    },
    "overdue": {
      "count": 4,
      "totalValue": 2140,
      "href": "/admin/installments.html?status=overdue"
    },
    "next7Days": {
      "count": 5,
      "totalValue": 1960,
      "href": "/admin/installments.html?status=pending&due=next7"
    }
  },
  "chart": {
    "metric": "recebido",
    "period": "6m",
    "points": [
      { "month": "2025-09", "label": "set. de 2025", "value": 2500 },
      { "month": "2025-10", "label": "out. de 2025", "value": 3150 }
    ],
    "hasData": true,
    "emptyMessage": "Sem dados no periodo."
  },
  "upcomingDue": [
    {
      "installmentId": 17,
      "loanId": 4,
      "debtorId": 2,
      "debtorName": "Maria Souza",
      "phone": "47999990000",
      "amount": 390,
      "dueDate": "2026-02-13",
      "dueRelative": "hoje",
      "status": "VENCE_HOJE",
      "statusLabel": "Vence hoje",
      "statusColor": "yellow",
      "pixKey": null,
      "paymentLink": null
    }
  ],
  "ranking": [
    {
      "debtorId": 2,
      "debtorName": "Maria Souza",
      "totalOverdue": 1140,
      "installmentsCount": 2,
      "href": "/admin/debtors.html?debtorId=2"
    }
  ]
}
```

## Observacoes
- `.env` real nao deve ser commitado.
- Os HTMLs originais foram reaproveitados em `EJS` mantendo o visual base.
