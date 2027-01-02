# Google Agenda pessoal no Credix

O backend sincroniza os vencimentos de **um único titular** com a agenda principal da conta Google escolhida. A integração vem desligada. Não exige alteração no banco ou na interface.

## Autorizar no computador

1. Crie o [projeto Credix](https://console.cloud.google.com/projectcreate) e selecione esse projeto ao [ativar a Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com).
2. No [Google Auth Platform](https://console.cloud.google.com/auth/overview), configure o nome Credix, o e-mail de suporte e o público externo para uma conta pessoal. Durante o teste, adicione sua conta Google aos usuários de teste. Em acesso a dados, use o escopo `https://www.googleapis.com/auth/calendar.events.owned`.
3. Crie um [cliente OAuth para computador](https://console.cloud.google.com/auth/clients) e baixe o JSON fora do repositório. O [escopo do Google](https://developers.google.com/workspace/calendar/api/auth) permite ler e alterar eventos das agendas de sua propriedade. O código usa apenas a agenda principal e seleciona eventos pelo identificador e pela marca privada do Credix.
4. Na raiz do repositório, substitua o caminho do arquivo e o e-mail pelo **login do titular no Credix**. Confira a conta antes de continuar.

```powershell
npm.cmd run calendar:authorize --workspace backend -- "C:\caminho\client_secret.json" "login@exemplo.com"
```

5. Antes de autorizar, confirme o modo no [Público-alvo](https://console.cloud.google.com/auth/audience). Para um app externo, selecione **Publicar app** e confirme **Em produção**. Se autorizado durante o teste, repita a autorização em produção. O [modo Pessoal](https://support.google.com/cloud/answer/15549945) também dispensa a expiração de teste, mas só pode ser escolhido na criação de uma nova aplicação.
6. Abra o endereço exibido no terminal no mesmo computador em até 15 minutos. Escolha a conta Google cuja agenda deve receber os dados. O retorno usa uma porta temporária em `127.0.0.1`. O comando testa a renovação e a leitura da agenda sem gravar eventos e informa o caminho do arquivo privado em `~/.credix/calendar-*.env`. Guarde-o em um diretório acessível apenas pelo seu usuário. Não envie o JSON, o link de autorização ou o arquivo de variáveis por chat e não os adicione ao Git.

**Validade** — No modo externo de teste, o [Google expira o token de renovação após sete dias](https://developers.google.com/identity/protocols/oauth2#expiration). O script rejeita acesso temporário declarado pelo Google. O JSON e a ausência de um prazo na resposta não comprovam o modo do projeto. Em produção, cumpra as exigências indicadas pelo Google. O backend renova o acesso automaticamente. Revogação, expiração ou mudanças de política podem exigir novo consentimento.

## Ativar e conferir

1. Na VPS, crie `/etc/credix-calendar` como root com modo 700. Transfira o arquivo gerado por SSH para um arquivo temporário nesse diretório com modo 600 e renomeie-o para `calendar.env`. O Compose de produção monta o diretório somente para leitura no backend. A cada ciclo o backend relê o arquivo. Sem ele a integração fica inativa. O deploy não altera o diretório. Não copie essas credenciais para `PROD_ENV_FILE`, para o build ou para o frontend. Confira `APP_BASE_URL=https://www.credix.app.br`. Não use a mesma autorização em dois ambientes.
2. Mantenha o envio de e-mails atual durante o teste. Após publicar o backend com a configuração, confira os logs de `[google-agenda]`. O processo executa na inicialização e aguarda um minuto entre ciclos. Uma falha aumenta gradualmente o intervalo até 15 minutos. Erros de OAuth exigem conferir as credenciais e a validade da autorização.
3. No Android, confira a sincronização da conta e as [notificações do Google Agenda](https://support.google.com/calendar/answer/37242?co=GENIE.Platform%3DAndroid&hl=pt-BR). Verifique um vencimento futuro. O alerta está marcado para **08h de São Paulo**, com um evento privado por data e horário livre. O título inclui quantidade e total, que podem aparecer na tela bloqueada. A descrição inclui nomes, saldos agrupados por cliente e o link para Parcelas. Listas muito longas são abreviadas. O alerta de um horário que já passou pode não ser entregue.
4. Confira se a próxima sincronização mantém um único evento, se o pagamento parcial reduz o saldo e se a quitação da última parcela remove o evento. Datas anteriores ao dia atual ficam intactas. Não adicione convidados ou recorrência a esses eventos. Por segurança o sincronizador ignora eventos modificados dessa forma.
5. Somente após confirmar o alerta no aparelho, ajuste `EMAIL_NOTIFY_EXCLUDE` para o endereço que recebe o relatório diário e reaplique a configuração. Deixe em branco para reativar. O filtro não altera os demais destinatários, testes manuais forçados ou backups. Mantenha `EMAIL_NOTIFY_ENABLED` como está, pois essa chave vale para todos.

O identificador do evento depende da origem da aplicação, do titular e da data. Uma nova tentativa reutiliza o mesmo ID, inclusive após reinício. O sistema só avança para um novo ID após confirmação de exclusão pelo Google. Mudanças no domínio ou no titular precisam de revisão dos eventos existentes.

Para pausar, defina `GOOGLE_CALENDAR_ENABLED=false` no arquivo privado. Isso mantém os eventos já sincronizados e seus lembretes na agenda. Para encerrar também o acesso, revogue a autorização na sua conta Google.
