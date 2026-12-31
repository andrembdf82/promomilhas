# Bot WhatsApp no Google Cloud e backend na Oracle

VM do bot: Ubuntu 26.04 x86_64, usuário `andremarquesdf`, IP `136.72.12.220`.
Backend: `ubuntu@144.22.131.138`, serviço `airlert-backend`.

O bot escuta somente em `127.0.0.1:3001`. Na Oracle, o serviço
`airlert-whatsapp-tunnel` abre a mesma porta local e a encaminha por SSH para o
Google Cloud. Não é necessário liberar a porta 3001 no firewall público.
Se o IP externo mudar, atualize o destino no serviço do túnel e valide a chave
do host. Para estabilidade, reserve o endereço externo no Google Cloud.

## Instalação do bot

Cadastre a chave pública de administração em **Editar VM → Chaves SSH**.
Chaves adicionadas apenas em `~/.ssh/authorized_keys` podem ser sobrescritas pelo
agente do Google. O usuário precisa de sudo para instalar os componentes.

Copie os arquivos ativos de `backend`, incluindo `package-lock.json`,
`grupos-monitorados.txt`, `self-chat.js`, `media-download.js`, `chat-summary.js`,
`offer-sender.js`, `navigation-retry.js`, `browser-lifecycle.js` e `deploy`.
Não copie sessões, credenciais ou `node_modules` do computador.

Na VM, dentro de `~/whatsapp-bot`:

```bash
bash deploy/oracle/setup-swap.sh
bash deploy/google-cloud/install-system.sh
npm ci --omit=dev
sudo install -d -m 755 /etc/airlert
# Em instalação nova; preserve o arquivo existente durante atualizações.
sudo install -m 600 deploy/oracle/whatsapp.env.example /etc/airlert/whatsapp.env
sudo install -m 644 deploy/google-cloud/whatsapp-bot.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now whatsapp-bot
sudo journalctl -u whatsapp-bot -n 60 -f -o cat
```

A swap tem 2 GiB e é persistida no `/etc/fstab`. O instalador não substitui swap
existente. Node 22 é instalado a partir do binário oficial com checksum validado.
O Puppeteer baixa seu navegador durante `npm ci`, sob o mesmo usuário do serviço.

Na VM de 1 GiB, o Chromium pode saturar o disco com paginação. Se não houver
outro gerenciador de zram, habilite a swap comprimida de 768 MiB, com prioridade
maior que a swap em disco existente:

```bash
sudo install -m 644 deploy/google-cloud/airlert-zram.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now airlert-zram
swapon --show
zramctl
```

O navegador utiliza `/dev/shm` da VM; não redirecione a memória compartilhada
para `/tmp` com `--disable-dev-shm-usage`. O filtro de grupos consulta somente
o nome já presente no cache, sem atualizar participantes ou buscar a última
mensagem através de `getChat()`. Isso evita bloquear a captura de promoções
em consultas desnecessárias do modelo completo da conversa.

No WhatsApp, abra **Aparelhos conectados → Conectar aparelho** e escaneie o QR mais
recente dos logs. Aguarde `WhatsApp conectado e pronto para uso!`. Preserve
`~/whatsapp-bot/sessions` nas atualizações. Não rode dois bots com a mesma pasta.

## Túnel da Oracle

Gere a chave dedicada **na Oracle**, sem copiar sua chave privada para outras
máquinas. O serviço espera `/home/ubuntu/.ssh/airlert-whatsapp-google`.
Salve a chave pública do host Google previamente verificada em
`/home/ubuntu/.ssh/airlert-whatsapp-google-known-hosts`.

No Google, crie o usuário de sistema `airlert-tunnel`, sem acesso a shell, e
instale `60-airlert-tunnel.conf` em `/etc/ssh/sshd_config.d/`.
Grave a chave pública da Oracle em `/etc/airlert/tunnel_authorized_keys`, com
proprietário root e modo 644. Use o prefixo de restrições:

```text
restrict,port-forwarding,permitopen="127.0.0.1:3001",permitopen="127.0.0.1:3002" ssh-ed25519 CHAVE_PUBLICA comentario
```

Valide com `sudo sshd -t` antes de `sudo systemctl reload ssh`. A configuração
permite apenas encaminhamento local para a porta do bot, sem terminal, shell,
agente ou X11. O arquivo de chaves dedicado não depende dos metadados do Google.

Na Oracle:

```bash
sudo install -m 644 airlert-whatsapp-tunnel.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now airlert-whatsapp-tunnel
```

Faça backup do JAR e de `/etc/airlert/backend.env` antes de alterar o backend.
Nesse arquivo, configure `WHATSAPP_ENABLED=true` e
`WHATSAPP_WEBSOCKET_URL=ws://127.0.0.1:3001`, depois reinicie `airlert-backend`.
Interpretar imagens exige também `OPENAI_API_KEY` no ambiente do Java; ela não
pertence ao bot e não deve entrar no repositório.

## Verificação

Google:

```bash
sudo systemctl status whatsapp-bot --no-pager
sudo journalctl -u whatsapp-bot -n 60 -o cat
sudo systemctl show whatsapp-bot -p MemoryCurrent -p NRestarts
free -h
```

Oracle:

```bash
sudo systemctl status airlert-whatsapp-tunnel --no-pager
sudo journalctl -u airlert-backend -n 60 -o cat
ss -ltn '( sport = :3001 )'
```

Em produção só passam mensagens recebidas dos grupos do arquivo
`grupos-monitorados.txt`. Mensagens próprias ficam desativadas por padrão.
Não há fila persistente no bot: mensagens durante desconexões não são reenviadas.
Enquanto o bot está ativo, o processamento é sequencial por conversa: o texto
aguarda o download das imagens anteriores, preservando a ordem esperada pelo
Java (imagem de ida, imagem de volta, texto com o programa de milhas).

## Teste temporário no grupo “Para mim” em produção

Para liberar somente mensagens próprias de um grupo específico, mantenha
`NODE_ENV=production` e configure em `/etc/airlert/whatsapp.env`:

```ini
WHATSAPP_ALLOW_TEST_GROUP_IN_PRODUCTION=1
WHATSAPP_TEST_GROUP_ID=IDENTIFICADOR_DO_GRUPO@g.us
WHATSAPP_SELF_CHAT_NAME=Mundo Plus #773
```

Reinicie `whatsapp-bot`. A exceção aceita textos e imagens apenas do ID exato
informado e não libera conversas privadas, mensagens próprias em outros grupos
ou textos recebidos de grupos não monitorados. O nome enviado ao Java permite
usar o fluxo real de promoções e pode gerar registros e alertas reais.
Para encerrar os testes, altere `WHATSAPP_ALLOW_TEST_GROUP_IN_PRODUCTION=0` e
reinicie o serviço. A opção `WHATSAPP_SELF_CHAT_TEST` continua bloqueada em produção.

Referências: [Puppeteer](https://pptr.dev/troubleshooting),
[chaves SSH no Google Cloud](https://docs.cloud.google.com/compute/docs/connect/add-ssh-keys).

## Envio de ofertas para os usuários

O endpoint de saída usa `127.0.0.1:3002`, protegido por segredo compartilhado.
O serviço de túnel deste diretório encaminha também a porta 3002. Em instalações
existentes, atualize o unit do túnel, `60-airlert-tunnel.conf` **e** os `permitopen`
da chave autorizada para incluir as duas portas; valide com `sshd -t`, recarregue
SSH e reinicie o túnel. As portas 3001 e 3002 continuam fechadas ao público.

Configure `WHATSAPP_SEND_SECRET` no ambiente do bot e o mesmo valor em
`AIRLERT_WHATSAPP_SECRET` no backend Oracle. No backend, use
`AIRLERT_WHATSAPP_URL=http://127.0.0.1:3002/ofertas`.
Veja o [contrato e fluxo de entrega](../../../../service-airlert/README.md#envio-de-ofertas-pelo-whatsapp).

## Reinício diário de manutenção

O timer reinicia o serviço às **04:00 no fuso America/Sao_Paulo**, mesmo se a VM
usar UTC. O serviço principal usa `KillMode=mixed`: o SIGTERM chega primeiro
somente ao Node, que chama `client.destroy()` para fechar o Chromium e permitir
que ele grave o perfil. `TimeoutStopSec=45` limita a espera; processos restantes
são encerrados à força pelo systemd. Isso evita enviar SIGTERM simultaneamente
para o Node e todos os processos do navegador. Os arquivos de sessão não são
apagados pelo procedimento, mas a restauração também depende de a sessão
continuar válida no WhatsApp.

Instalar ou atualizar:

```bash
sudo install -m 644 deploy/google-cloud/whatsapp-bot-restart.service /etc/systemd/system/
sudo install -m 644 deploy/google-cloud/whatsapp-bot-restart.timer /etc/systemd/system/
sudo systemd-analyze verify /etc/systemd/system/whatsapp-bot-restart.service /etc/systemd/system/whatsapp-bot-restart.timer
sudo systemctl daemon-reload
sudo systemctl enable --now whatsapp-bot-restart.timer
systemctl list-timers whatsapp-bot-restart.timer --no-pager
```

Ativar o timer não reinicia imediatamente o bot. `try-restart` preserva uma
parada manual; `Persistent=false` evita executar um reinício atrasado fora
do horário após a VM voltar a ligar. Para desativar:
`sudo systemctl disable --now whatsapp-bot-restart.timer`.

Esse reinício pode aliviar acúmulo de memória, mas não substitui capacidade
adequada da VM nem monitora se o WhatsApp está capturando mensagens.
Há uma interrupção durante a reconexão; o fluxo atual não tem fila persistente
ou recuperação garantida das mensagens desse intervalo.

O cliente repete a injeção até quatro vezes quando o WhatsApp Web navega e
destrói o contexto da página durante a inicialização. Outros erros continuam
sendo propagados. O serviço aguarda 90 segundos entre reinícios, evitando
esgotar o limite de cinco inicializações em 300 segundos e ficar parado após
uma falha transitória. O timer com `try-restart` não recupera um serviço que já
está no estado `failed`; nesse caso, investigue os logs e use
`sudo systemctl reset-failed whatsapp-bot` e `sudo systemctl start whatsapp-bot`.

### Diagnóstico de sessão em 22/11/2026

O diretório `sessions/session` existia, com proprietário correto e IndexedDB
persistido. Após o reinício das 04:00, a aplicação permaneceu solicitando QR.
Foi aplicado um drop-in `50-graceful-shutdown.conf` com `KillMode=mixed`, via
`daemon-reload`, sem reiniciar o processo durante a vinculação pelo usuário.
Backup da configuração: `~/whatsapp-bot/backups/20261122-184003-graceful-shutdown`.
A validação `systemd-analyze verify` passou, o PID permaneceu 140714 e
`systemctl show` confirmou `KillMode=mixed`. Em 21/11, o reinício após fechamento
via `client.destroy()` às 19:00 restaurou a autenticação às 19:02 sem QR; já o
reinício via systemd às 04:00 de 22/11 voltou a pedir vinculação. Isso reforça a
hipótese sobre a ordem de encerramento, mas não comprova uma causa única.
Essa mudança corrige a ordem de encerramento; a causa definitiva da invalidação
e a restauração após novo reinício ainda precisam de validação. O valor
`profile.exit_type=Crashed` lido enquanto Chrome está aberto não comprova, por
si só, falha no encerramento anterior. O timer diário foi desativado temporariamente após o teste de restauração voltar
a solicitar QR; `Restart=always` do serviço principal permanece ativo.

A mudança isolada para `KillMode=mixed` não resolveu: no teste controlado, o
perfil ainda ficou `Crashed` após o processo parar e a inicialização pediu QR.
O código instalado de `@puppeteer/browsers` revelou outro consumidor de SIGTERM:
seu handler chama `close()` e pode executar SIGKILL enquanto `client.destroy()`
ainda aguarda o fechamento via protocolo. Foram desativados `handleSIGINT`,
`handleSIGTERM` e `handleSIGHUP` em `browser-lifecycle.js`; os sinais passam a ser
tratados pelo `exitHandler` do bot (incluindo SIGHUP). Manter `KillMode=mixed`
para que o systemd não sinalize o Chromium diretamente.

Reprodução isolada, sem conta WhatsApp: a configuração antiga encerrou sem
gravar `Default/Preferences`; a corrigida gravou `profile.exit_type=Normal`.
Regressão com navegador temporário: `RUN_BROWSER_TESTS=1 node --test
browser-lifecycle.test.js`; os testes normais deixam esse teste opcional.
O teste não lê nem altera `sessions`. O conjunto com page-bindings e
navigation-retry passou (8 testes). Isso valida a gravação do perfil; a
restauração da autenticação WhatsApp após nova vinculação ainda precisa ser
confirmada, antes de reativar o timer diário.

Backup da sessão antes do teste: `~/whatsapp-bot/backups/20261122-184309-session-restore-test/sessions.tar`
(permissão 600, diretório 700). Não copie nem publique esse arquivo: contém a
sessão. Nenhuma mensagem de teste foi enviada.

Correção de sinais publicada em 22/11/2026 às 15:50 de Brasília, com backup
`~/whatsapp-bot/backups/20261122-185017-puppeteer-signals/index.js`.
Arquivos publicados: `index.js` e `browser-lifecycle.js`; sessão existente
preservada. O código anterior está no backup; reverter exige também considerar
o drop-in `KillMode=mixed`. Após a atualização, é necessária nova vinculação
porque a tentativa de restauração anterior havia retornado à tela de QR.

Após a nova leitura do QR, em 22/11, o navegador chegou a apresentar
`AuthStore.AppState.state=CONNECTED`, mas `window.Store` e `window.WWebJS` ainda
não estavam disponíveis e não houve evento ready. O celular exibia
“sincronizando”. Às 15:56:55 de Brasília ocorreu `disconnected: LOGOUT`; em seguida,
um `TargetCloseError` encerrou o processo. Não foram encontrados eventos de OOM
no kernel nesse intervalo. `Restart=always` recuperou o serviço às 15:58:32,
com novo QR às 15:59. Portanto, a correção de encerramento está aplicada e
validada para gravação do perfil, mas **não resolveu a falha adicional durante a
vinculação/sincronização**. Não afirmar que a persistência da conta está validada.
O comportamento tem relato semelhante em
https://github.com/wwebjs/whatsapp-web.js/issues/201894, sem comprovação de mesma
causa. Não foram atualizadas dependências nem alterado o modo do navegador
nesta tentativa.

### Teste de navegador com tela virtual — 22/11/2026

A tentativa seguinte também terminou em LOGOUT durante a sincronização,
antes de `ready`. Como experimento reversível, foi preparado Chrome em modo
normal (`WHATSAPP_HEADLESS=false`) com Xvfb local. Não foram alteradas as
versões de Node, Puppeteer ou whatsapp-web.js. Motivação: relatos de falha de
sincronização similares em https://github.com/wwebjs/whatsapp-web.js/issues/201894
e https://github.com/wwebjs/whatsapp-web.js/issues/201849; não constituem prova
de mesma causa nem garantia de resolução.

Instalação:

```bash
sudo apt-get install --no-install-recommends xvfb xauth
sudo install -m 644 deploy/google-cloud/airlert-whatsapp-display.service /etc/systemd/system/
sudo install -d -m 755 /etc/systemd/system/whatsapp-bot.service.d
sudo install -m 644 deploy/google-cloud/60-virtual-display.conf /etc/systemd/system/whatsapp-bot.service.d/
sudo systemctl daemon-reload
sudo systemctl enable --now airlert-whatsapp-display
sudo systemctl restart whatsapp-bot
```

O display `:99` usa socket local e `-nolisten tcp`; não abre acesso gráfico
pela rede. O drop-in configura `DISPLAY=:99` e `WHATSAPP_HEADLESS=false` e
vincula a dependência do bot ao display. O padrão do código continua headless
quando essa variável não está definida. Não reiniciar durante uma tentativa
de vinculação do usuário.

Reversão do experimento (fora de uma vinculação ativa): parar o bot, remover
somente `/etc/systemd/system/whatsapp-bot.service.d/60-virtual-display.conf`,
executar `daemon-reload`, iniciar o bot e desativar o display com
`systemctl disable --now airlert-whatsapp-display`. Preservar o drop-in
`50-graceful-shutdown.conf`, o código de encerramento e o diretório `sessions`.
O timer de reinício diário permanece desativado até validar a autenticação.

Implantação experimental confirmada às 16:13 de Brasília: Xvfb ativo, socket
`/tmp/.X11-unix/X99` presente, processo Chrome sem argumento `--headless` e
novo QR gerado às 16:13:34. Backup:
`~/whatsapp-bot/backups/20261122-191303-virtual-display`.
A geração do QR valida a inicialização do navegador; ainda não valida a
conclusão da vinculação, a recepção de mensagens ou a restauração após reinício.

### Correção de inicialização — whatsapp-web.js 1.34.8

A tentativa com Xvfb também terminou em LOGOUT às 16:18:56 de 22/11/2026,
antes de ready. A versão 1.34.7 apresentava eventos authenticated/ready
repetidos nos logs anteriores. Atualização fixada em 1.34.8, publicada pelo
projeto em 12/11, que adapta a autenticação e corrige reinjeção simultânea,
listeners duplicados e perda de transição hasSynced:
https://github.com/wwebjs/whatsapp-web.js/releases/tag/v1.34.8
https://github.com/wwebjs/whatsapp-web.js/pull/201653

O adaptador whatsapp-client.js protege o callback de navegação durante destroy:
ignora subframes/páginas antigas, não reinjeta quando já disponível e contém
rejeições assíncronas. No caminho LOGOUT com reinício do serviço, não disputa
remoção/recriação do perfil com o fechamento do Chrome. A sessão existente é
preservada; isso não recupera credenciais revogadas pelo WhatsApp.
O timeout inicial foi elevado a 120 s para a VM pequena. O progresso da
sincronização é registrado sem depender de DEBUG_WHATSAPP e sem conteúdo de
conversas. Não foram alterados filtros de grupos nem envio de mensagens.

Validação local: `RUN_BROWSER_TESTS=1 node --test *.test.js`, 55 testes passando,
incluindo Chromium temporário e regressões de navegação/encerramento.
Backup remoto privado: `~/whatsapp-bot/backups/20261122-auth-1348`, contendo
código anterior, manifests, pacote 1.34.7 e sessão. Para rollback, parar o
serviço, restaurar código/manifests desse backup e executar `npm install
--ignore-scripts --no-audit --no-fund` antes de iniciar. Não restaurar a sessão
automaticamente: pode conter credenciais já revogadas. Manter backup protegido.

A validação automatizada não confirma a vinculação da conta. Exigir evento
ready após escaneamento e verificar recepção passiva; persistência após
reinício ainda precisa de validação. Timer diário permanece desativado.

Na primeira inicialização com 1.34.8, houve LOGOUT às 16:24:29 antes de novo
escaneamento. O serviço foi parado e somente `sessions/session` foi movido
para `backups/20261122-auth-1348/session-rejected`. Reiniciado com perfil novo;
`offer-deliveries.json` e demais dados de envio não foram movidos/apagados.
Isso evita reutilizar a sessão rejeitada, sem alegar que corrupção foi comprovada.

### Conflito entre abas — 22/11/2026

Às 16:34 de Brasília, a inspeção do navegador identificou duas abas em
`web.whatsapp.com`: a controlada pelo bot (com `onQRChangedEvent` e os cinco
listeners da biblioteca) exibia “O WhatsApp está aberto em outra janela”; a
outra, sem esses listeners, mostrava o QR. Portanto, o QR visível na segunda
aba não correspondia à página controlada pelo bot. Isso comprova um conflito
entre abas, mas não explica isoladamente todos os LOGOUT anteriores.

O adaptador `LocalAuth` em `whatsapp-client.js` agora fecha outras abas de
`https://web.whatsapp.com` no hook `afterBrowserInitialized`, preservando
`client.pupPage` antes da navegação inicial. Não apaga sessões nem fecha páginas
de outros sites. Em diagnósticos, conectar ao navegador existente e inspecionar
a página que possui os bindings; não abrir outra aba do WhatsApp no mesmo perfil.

Publicado às 16:35, com backup privado de código, configuração e sessão em
`~/whatsapp-bot/backups/20261122-duplicate-tabs`. O log confirmou o fechamento
da aba duplicada durante a inicialização. Validação local:
`RUN_BROWSER_TESTS=1 node --test *.test.js`, 57 testes passando. A conclusão da
sincronização depende de nova leitura do QR e do evento `ready`; não confundir
conexão WebSocket ou QR gerado com conta conectada. Timer diário continua desativado.

O primeiro reinício ainda terminou em timeout de autenticação. Com o bot parado,
`sessions/session/Default/Sessions` (histórico de abas do Chrome, não o diretório
de autenticação) foi movido para `backups/20261122-duplicate-tabs/browser-tabs`.
No reinício seguinte, a inspeção confirmou exatamente uma página, estado
`UNPAIRED`, QR visível, binding `onQRChangedEvent` presente e ausência do aviso
de conflito. O diretório de autenticação e IndexedDB foram preservados.

O tratamento de erro de inicialização em `index.js` também passou a chamar
`exitHandler` e fechar o navegador antes de sair com código 1, em vez de
interromper o processo deixando abas marcadas como falha. Esse arquivo foi
publicado sem outro reinício durante a espera pela leitura do QR; a alteração
de encerramento foi carregada no reinício controlado das 16:45. O código
anterior está no mesmo backup.

Após a leitura do QR às 16:41, o progresso chegou a 99% e permaneceu parado,
com `Socket.state=CONNECTED`, sem `hasSynced` nem `WWebJS`, uma única aba e sem
aviso de conflito. Um reinício controlado às 16:45 não recuperou a vinculação:
o navegador voltou a `UNPAIRED` e QR. O snapshot feito com o serviço parado em
`sessions-after-scan.tar` ainda registrou `profile.exit_type=Crashed`, apesar
de `client.destroy()` concluir. Portanto, não afirmar que encerramento ou
persistência da conta em produção estão resolvidos pelos testes locais.

Às 16:48, foram publicados ajustes adicionais em `index.js`: `userAgent:false`
usa a identidade do Chrome instalado em vez do Chrome 101/Mac padrão da
biblioteca; `ignoreDefaultArgs:['--disable-dev-shm-usage']` torna efetivo o uso
de `/dev/shm` descrito acima (Puppeteer adicionava esse argumento implicitamente).
Os listeners de erro da página agora são instalados no evento QR, antes da
sincronização, além do evento authenticated. Esses ajustes precisam ser
validados com nova vinculação; não foram comprovados como causa dos LOGOUT.
Backup imediatamente anterior: `index-before-native-browser.js` no mesmo
diretório privado. Ainda é necessário confirmar `ready` após vinculação.

Nova tentativa acompanhada sem reinício: 100% às 16:49:40, seguido de LOGOUT
às 16:53:12, sem authenticated/ready nem lista de conversas. Os ajustes de
identificação e memória compartilhada **não resolveram** a sincronização.

Identificado também um ciclo de recuperação: o handler de encerramento
preservava as credenciais revogadas e o próximo processo voltava a LOGOUT.
Após `client.destroy()`, o bot agora arquiva o perfil apenas quando o último
estado é `Desconectado: LOGOUT`. O destino é `sessions/rejected/session-*/profile`,
em diretórios privados; `offer-deliveries.json` permanece no lugar. Não copie
esses arquivos para Git nem restaure automaticamente credenciais rejeitadas.
Outros encerramentos preservam o perfil ativo. Testes: 58 passando, incluindo
arquivamento sem perda do ledger, proteção do diretório e nova pasta de perfil.
Backup anterior: `index-before-rejected-recovery.js` e
`whatsapp-client-before-rejected-recovery.js` no diretório privado acima.
Essa correção permite gerar novo QR após LOGOUT; não comprova a solução da
falha original de sincronização. A vinculação da conta continua pendente.

Comparação do QR: o DOM nativo envolve a referência em um link
`https://wa.me/settings/linked_devices`; removido esse prefixo, a referência e
os quatro campos restantes coincidem com o payload da biblioteca. Não foi
encontrada divergência nas chaves do QR.

Teste de isolamento preparado na unidade transitória
`whatsapp-native-diagnostic`: Chrome/Puppeteer sem importar whatsapp-web.js,
perfil separado `sessions/native-diagnostic`, QR lido diretamente do DOM e
prontidão verificada pela lista de conversas, sem ler nem enviar mensagens.
Script privado: `backups/20261122-duplicate-tabs/native-link-diagnostic.mjs`.
O bot normal fica parado durante esse teste para limitar consumo da VM.
`RuntimeMaxSec=900` limita sua duração; `ExecStopPost` reativa `whatsapp-bot`
quando o diagnóstico para. Logs: `sudo journalctl -u whatsapp-native-diagnostic
-n 45 -f -o cat`. Para encerrar manualmente:
`sudo systemctl stop whatsapp-native-diagnostic`.

A leitura do QR nativo pelo usuário concluiu a vinculação: inspeção confirmou
`Socket.state=CONNECTED`, `hasSynced=true`, lista de conversas visível e nenhum
QR/LOGOUT. O navegador nativo encerrou com `profile.exit_type=Normal`.
Com ambos os serviços parados, foi criado o backup privado
`backups/20261122-duplicate-tabs/native-authenticated.tar`; o perfil anterior
foi arquivado e `sessions/native-diagnostic` foi movido para `sessions/session`,
preservando o ledger de envios. O bot foi iniciado às 17:08:11 de Brasília.
Esse teste comprova que a conta vinculou no mesmo servidor sem whatsapp-web.js;
a restauração do bot foi confirmada: authenticated às **17:10:41** e
**“WhatsApp conectado e pronto para uso!” às 17:11:32**. Às 17:12:52, o serviço
continuava ativo, com o mesmo PID e `NRestarts=0`, sem novo LOGOUT/erro após a
transferência. Backend e túnel Oracle ativos, WebSocket reconectado às 17:08:14.
O diagnóstico nativo foi encerrado; o timer diário continua desativado.

A recuperação foi obtida vinculando pelo navegador nativo e transferindo o
perfil autenticado com o navegador parado. Isso não isola, por si só, qual
diferença do fluxo inicial causou as rejeições anteriores. As correções de
abas duplicadas, encerramento e arquivamento de credenciais rejeitadas estão
publicadas; 58 testes locais passaram. Não houve envio sintético de mensagens;
na checagem final ainda não havia mensagem recebida de grupo monitorado para
validar o processamento ponta a ponta. Não reiniciar apenas para repetir a
verificação enquanto a conta recém-vinculada está estável.
