# Meus Jogos

Launcher de jogos em forma de PWA (aplicativo web instalável). Você instala
**uma vez** no celular; a partir daí o app baixa o catálogo e os jogos de um
repositório público, guarda tudo no aparelho e funciona offline depois da
primeira visita. Não é preciso baixar cada jogo por WhatsApp.

- Funciona no **iPhone (Safari)** e no **Android (Chrome)**.
- Catálogo e jogos são **verificados por assinatura digital e SHA-256** antes
  de abrir.
- Os jogos rodam isolados em um `iframe` com sandbox e CSP restritiva.
- Hospedagem gratuita no **GitHub Pages**, com fallback por **jsDelivr** e
  **raw.githubusercontent.com**.
- Jogos P2P opcionais usam **WebRTC** com sala por código curto, sem voz,
  câmera ou vídeo.

**Endereço publicado:** <https://roddamasceno.github.io/DigitalPlayground/>

Os metadados do catálogo não incluem dados pessoais e os títulos exibidos são
neutros. Os arquivos dos jogos foram preservados, com exceção da remoção de
nomes pessoais para a publicação. Se você editar um jogo, rode
`node tools/publicar.mjs` para atualizar o hash e reassinar o catálogo.

---

## Como usar no celular

### iPhone

1. Abra o endereço do app no **Safari**.
2. Toque em **Compartilhar**.
3. Escolha **Adicionar à Tela de Início**.
4. Abra pelo ícone instalado.

### Android

1. Abra o endereço do app no **Chrome**.
2. Toque no menu **⋮**.
3. Escolha **Instalar app** ou **Adicionar à tela inicial**.
4. Abra pelo ícone instalado.

Depois da primeira visita, os jogos ficam no aparelho. Se a internet cair, o
launcher usa a última versão verificada do catálogo e os jogos já baixados.

---

## Publicar no GitHub Pages

Este projeto já está publicado em
<https://roddamasceno.github.io/DigitalPlayground/>. As instruções abaixo
servem para republicar em outro repositório ou recriar a configuração.

Pré-requisitos: uma conta no GitHub e o [Node.js](https://nodejs.org/) 20 ou
mais recente.

1. Crie um repositório **público** (por exemplo `meus-jogos`).
2. Envie o conteúdo desta pasta para a branch `main`.
3. No GitHub, abra **Settings → Pages**.
4. Em **Build and deployment**, escolha **Deploy from a branch**.
5. Selecione a branch `main` e a pasta `/ (root)`.
6. Salve. O endereço será parecido com:
   `https://SEU-USUARIO.github.io/meus-jogos/`

O arquivo `.nojekyll` já está incluído para o GitHub Pages servir os arquivos
sem processamento do Jekyll.

O launcher descobre sozinho os endereços de fallback (jsDelivr e raw GitHub) a
partir do endereço `*.github.io/<repositorio>/`. Não é preciso configurar nada.

Depois de publicar (e depois de cada atualização), confira a publicação:

```powershell
node tools/verificar-publicado.mjs https://roddamasceno.github.io/DigitalPlayground/
```

O comando baixa o catálogo, valida a assinatura, confere o tamanho e o SHA-256
de cada jogo e o hash do runtime P2P. Se o GitHub Pages ainda estiver
publicando, espere um minuto e rode de novo.

### Limites do GitHub Pages

O plano gratuito tem limites generosos para este projeto (site de 1 GB,
aproximadamente 100 GB/mês de banda e 10 builds por hora). Os jogos atuais
somam menos de 100 KB.

---

## Estrutura

```
index.html                  launcher/PWA (catálogo + execução segura)
manifest.webmanifest        manifesto de instalação
sw.js                       service worker da "casca" do app
icones/                     ícones PNG
jogos/                      arquivos HTML dos jogos (não alterados pelas tools)
jogos.json                  metadados de origem dos jogos
catalogo.json               catálogo gerado e assinado (gerado)
catalogo.sig                assinatura ECDSA do catálogo (gerado)
chave-publica.jwk.json      chave pública usada pelo launcher
p2p/catalogo-p2p.js         camada de sala injetada nos jogos P2P
p2p/runtime.js              PeerJS + camada de sala (gerado)
tools/publicar.mjs          valida, assina e gera o catálogo
tools/verificar-publicado.mjs  confere uma publicação (assinatura, hashes)
tools/montar-runtime.mjs    monta p2p/runtime.js e confere o hash do PeerJS
tools/gerar-chaves.mjs      gera o par de chaves ECDSA
tools/gerar-icones.ps1      gera os ícones (Windows)
tools/fornecedores/         PeerJS vendorizado + licença
tests/                      servidor de testes, fixtures e testes Playwright
```

A **chave privada fica fora do repositório**, por exemplo em
`..\segredos\chave-privada.pem`. Nunca faça commit dela.

---

## Adicionar ou atualizar um jogo

1. Coloque o arquivo em `jogos/<id>.html`.
   - O `<id>` deve usar apenas `a-z`, `0-9` e hífen, começando com letra ou
     número (ex.: `jogo-da-silaba`).
2. Adicione ou edite a entrada correspondente em `jogos.json`.
3. Rode:

```powershell
node tools/publicar.mjs --dry-run
node tools/publicar.mjs
```

O `--dry-run` valida o contrato dos jogos e mostra os hashes sem gravar nada.
A publicação normal:

- calcula o SHA-256 de cada jogo;
- valida o contrato de segurança dos jogos;
- incrementa `catalogVersion`;
- assina o `catalogo.json` com ECDSA P-256 + SHA-256;
- atualiza a chave pública e o hash do runtime P2P embutidos no launcher.

4. Faça commit de `jogos/`, `jogos.json`, `catalogo.json`, `catalogo.sig` e
   `index.html`, e envie para o GitHub.

O launcher recusa catálogos com versão menor que a já salva (proteção contra
rollback) e só abre um jogo cujo SHA-256 bata com o catálogo assinado.

### Contrato dos jogos

O `publicar.mjs` recusa jogos que usem, entre outras coisas:

- `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `WebTransport`;
- `RTCPeerConnection` e APIs de mídia (exceto jogos P2P que usam a API
  `CatalogoP2P`, sem falar com WebRTC diretamente);
- `localStorage`, `sessionStorage`, `indexedDB`, cookies;
- `eval`, `new Function`, scripts externos, `iframe`, `object`, `embed`;
- `alert`, `confirm`, `prompt`, `window.open`;
- navegação (`location.href =`, `location.assign`, `location.replace`).

Os jogos devem ter um `<head>` antes de qualquer `<script>`. O CSS e o
JavaScript precisam ser inline.

---

## Segurança

### O que o launcher faz

1. Baixa `catalogo.json` e `catalogo.sig`.
2. Verifica a assinatura **ECDSA P-256/SHA-256** sobre os bytes exatos do
   catálogo usando a chave pública embutida no launcher.
3. Valida o esquema do catálogo, os campos, os tipos, os limites e os ids.
4. Monta a URL do jogo apenas como `<base>/jogos/<id>.html`, com `id`
   validado; o catálogo **nunca** fornece uma URL arbitrária.
5. Baixa o jogo, confere tamanho e **SHA-256** contra o catálogo assinado e
   guarda os bytes verificados no IndexedDB.
6. Injeta o jogo em um `iframe` com `sandbox="allow-scripts"` e `srcdoc`.
   O sandbox **não** inclui `allow-same-origin`, então o jogo não acessa o DOM,
   o armazenamento nem os cookies do launcher.
7. Injeta uma CSP estrita no documento do jogo e um *shim* que remove APIs de
   rede, armazenamento e dispositivos no modo normal.
8. Um vigia fecha o jogo se ele tentar navegar para fora do documento seguro.

A CSP do launcher permite scripts e estilos inline porque o `srcdoc` herda a
CSP do pai. Por isso o launcher **nunca** usa `innerHTML`, `eval` ou similar
para renderizar dados do catálogo: todos os campos são inseridos com
`textContent`.

### Limitações honestas

Nenhum sistema é perfeito. Os riscos residuais incluem:

- comprometimento do próprio launcher ou da cadeia de publicação;
- um jogo **assinado** malicioso tentando abusar de recursos permitidos;
- falhas de dia zero no navegador;
- dependência de terceiros no modo P2P (PeerJS Cloud e servidores TURN);
- exposição do endereço IP aos outros jogadores da sala P2P;
- políticas de armazenamento do iOS/Safari, que podem apagar os dados locais
  depois de longos períodos sem uso do app (abra de novo com internet para
  baixar o catálogo e os jogos).

O modo normal não tem acesso a rede, WebRTC, armazenamento ou APIs de
dispositivo. O modo P2P abre uma exceção controlada, descrita abaixo.

---

## Jogos P2P (opcional)

### Para quem joga

1. O anfitrião abre o jogo e escolhe criar a sala.
2. O app mostra um **código de 6 caracteres** (sem `I`, `O`, `0` ou `1`).
3. O anfitrião compartilha o código.
4. Cada amigo abre o jogo, digita o código e pede para entrar.
5. O anfitrião **aprova** cada jogador.
6. O anfitrião inicia a partida. São de 2 a 8 jogadores.

Na primeira vez por sessão, o launcher mostra um aviso explicando que o jogo
vai usar a internet, que o IP pode aparecer para os outros jogadores e que só
se deve entrar em salas de pessoas conhecidas. O aviso é lembrado até o app
ser fechado.

O modo P2P transmite **somente dados**. Não usa voz, câmera nem vídeo.

### Para quem desenvolve jogos

Declare a capacidade no `jogos.json`:

```json
{
  "id": "meu-jogo",
  "title": "Meu Jogo",
  "description": "Jogo para várias pessoas.",
  "emoji": "🎲",
  "version": "1.0.0",
  "capabilities": ["p2p"],
  "players": { "min": 2, "max": 8 }
}
```

No jogo, use apenas `window.CatalogoP2P`. Não referencie `RTCPeerConnection`,
`WebSocket` ou `fetch` diretamente; o validador de publicação rejeita.

API principal:

```js
CatalogoP2P.hospedar({
  nome: 'Anfitrião',
  maxJogadores: 8,
  aoPronto({ codigo, jogadores, maxJogadores }) {},
  aoPedido({ id, nome }) {},          // mostre aceitar/recusar
  aoEntrar({ id, nome }) {},
  aoJogadorSaiu({ id, nome }) {},
  aoDados({ de, dados }) {},
  aoIniciar({ jogadores, estado }) {},
  aoErro({ codigo, mensagem }) {},
  aoStatus(status) {}
});

CatalogoP2P.entrar({
  codigo: 'ABC234',
  nome: 'Jogador',
  aoPronto({ codigo, jogadores, maxJogadores }) {},
  aoIniciar({ jogadores, estado }) {},
  aoDados({ de, dados }) {},
  aoSair({ motivo }) {},
  aoErro({ codigo, mensagem }) {},
  aoStatus(status) {}
});

CatalogoP2P.aprovar(id, true);       // anfitrião
CatalogoP2P.recusar(id, 'motivo');   // anfitrião
CatalogoP2P.iniciar(estadoInicial);  // anfitrião
CatalogoP2P.enviar(dados, paraId);   // cliente: para o anfitrião
CatalogoP2P.sair();
CatalogoP2P.info();
```

Modelo recomendado: **anfitrião autoritativo**. Os clientes enviam ações ao
anfitrião; o anfitrião valida, atualiza o estado e transmite o estado (ou os
eventos) para todos. A topologia é em estrela, adequada a jogos por turnos.
Mensagens são limitadas a 64 KB.

### Privacidade e dependências do P2P

- A sinalização usa o serviço público **PeerJS Cloud** (`wss://0.peerjs.com`).
- A conexão pode usar STUN/TURN públicos do PeerJS, que veem metadados de
  conexão e podem retransmitir dados.
- Os jogadores veem o endereço IP uns dos outros, como em qualquer WebRTC.
- Não há SLA para o serviço público. Se ele mudar ou sair do ar, será preciso
  trocar o servidor de sinalização ou auto-hospedar um PeerServer.
- O PeerJS está vendorizado em `tools/fornecedores/peerjs-1.5.5.min.js`
  (licença MIT) e o hash do `p2p/runtime.js` é verificado pelo launcher antes
  da injeção.

---

## Desenvolvimento e testes

```powershell
# Confere se o runtime P2P montado está atualizado
node tools/montar-runtime.mjs --check

# Valida contrato e hashes sem publicar
node tools/publicar.mjs --dry-run

# Testes completos (inclui P2P real pela nuvem PeerJS)
node tests/executar.mjs

# Testes sem o teste P2P que depende da nuvem
node tests/executar.mjs --rapido

# Mesmos testes no motor do Safari (WebKit) e no Firefox
node tests/executar.mjs --webkit
node tests/executar.mjs --firefox
```

Os testes usam Playwright. Se o pacote ou o Chromium não estiverem no padrão,
defina:

```powershell
$env:PLAYWRIGHT_MODULE = "C:\caminho\para\node_modules\playwright"
$env:CHROME_PATH = "C:\caminho\para\chrome.exe"
# pasta onde o Playwright instalou os navegadores (WebKit, Firefox, Chromium)
$env:PLAYWRIGHT_BROWSERS_PATH = "C:\caminho\para\pw-browsers"
```

O WebKit do Playwright não inclui WebRTC; nesse motor o teste de sala P2P real
é pulado automaticamente. O Safari de verdade suporta data channels, então a
validação final de P2P deve ser feita em aparelhos reais.

O servidor de teste (`tests/servidor.mjs`) faz:

- servir o catálogo real ou um catálogo **sintético** assinado com uma chave
  efêmera (sem usar a chave privada real);
- trocar a chave pública embutida no `index.html` apenas no modo sintético;
- simular catálogo adulterado, jogo adulterado e runtime P2P adulterado;
- servir jogos de teste que tentam usar rede, storage e escapar do sandbox.

### Checklist em aparelho real

- [ ] Instalar no iPhone pelo Safari e no Android pelo Chrome.
- [ ] Abrir os dois jogos existentes e jogar uma rodada.
- [ ] Ativar o modo avião, fechar e reabrir o app: catálogo e jogos salvos
      devem abrir.
- [ ] Atualizar o catálogo com internet e confirmar que a versão muda.
- [ ] Em um jogo P2P: criar sala, entrar com outro aparelho, aprovar,
      iniciar e trocar dados.
- [ ] Confirmar que o aviso de consentimento P2P aparece uma vez por sessão.
- [ ] Testar em tela pequena (320 px) e em tablet.
- [ ] Conferir que o app instalado abre em tela cheia e sem barra de
      endereço.

---

## Chaves

Gerar um novo par (faz a chave privada fora do repositório):

```powershell
node tools/gerar-chaves.mjs
```

O script grava a chave privada em `..\segredos\chave-privada.pem` e a chave
pública em `chave-publica.jwk.json`. Depois de trocar a chave, rode
`node tools/publicar.mjs --force` para atualizar o catálogo e o launcher.

Guarde a chave privada offline. Quem tiver essa chave pode assinar catálogos
que o launcher aceitará como legítimos.

---

## Créditos

- PeerJS 1.5.5 — MIT — Copyright (c) 2015 Michelle Bu and Eric Zhang.
- Jogos existentes: arquivos originais preservados em `jogos/`.
