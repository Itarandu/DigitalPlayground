// Testes de ponta a ponta do launcher/PWA.
//
// Uso:
//   node tests/executar.mjs
//   node tests/executar.mjs --rapido     (pula o teste P2P com a nuvem)
//   node tests/executar.mjs --webkit     (motor Safari/WebKit)
//   node tests/executar.mjs --firefox
//
// Requer o navegador correspondente do Playwright. Para o Chromium, por padrão
// usa o caminho já instalado nesta máquina; sobrescreva com as variáveis:
//   PLAYWRIGHT_MODULE    caminho do pacote playwright
//   CHROME_PATH          executável do Chromium
//   PLAYWRIGHT_BROWSERS_PATH  pasta onde os navegadores do Playwright estão
//
// O WebKit do Playwright não inclui WebRTC; nesse motor o teste de sala P2P
// real é pulado (o Safari de verdade suporta data channels).

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { iniciarServidor } from './servidor.mjs';

const R = createRequire(import.meta.url);

const CANDIDATOS_PLAYWRIGHT = [
  process.env.PLAYWRIGHT_MODULE,
  'playwright'
].filter(Boolean);

let playwright = null;
for (const alvo of CANDIDATOS_PLAYWRIGHT) {
  try {
    playwright = R(alvo);
    break;
  } catch (e) { /* tenta o próximo */ }
}
if (!playwright) {
  console.error('Playwright não encontrado. Instale com "npm i -D playwright" ou defina PLAYWRIGHT_MODULE.');
  process.exit(2);
}

const motor = process.argv.includes('--webkit') ? 'webkit'
  : process.argv.includes('--firefox') ? 'firefox'
  : 'chromium';

let executavel = null;
if (motor === 'chromium') {
  executavel = process.env.CHROME_PATH || null;
  if (!executavel) {
    try {
      const sugerido = playwright.chromium.executablePath();
      if (sugerido && existsSync(sugerido)) executavel = sugerido;
    } catch (e) { /* sem caminho automático */ }
  }
  if (!executavel) {
    console.error('Chromium do Playwright não encontrado. Defina CHROME_PATH ou rode o instalador do Playwright.');
    process.exit(2);
  }
  if (!existsSync(executavel)) {
    console.error('Chromium não encontrado em ' + executavel + '. Defina CHROME_PATH.');
    process.exit(2);
  }
}

if (motor !== 'chromium' && !process.env.PLAYWRIGHT_BROWSERS_PATH) {
  console.warn('Aviso: PLAYWRIGHT_BROWSERS_PATH não definido; o Playwright procurará o navegador na pasta padrão.');
}

const rapido = process.argv.includes('--rapido');

const servidor = await iniciarServidor();
const base = servidor.url;
const config = servidor.config;

const opcoesNavegador = { headless: true };
if (motor === 'chromium') opcoesNavegador.args = ['--disable-dev-shm-usage'];
if (executavel) opcoesNavegador.executablePath = executavel;

let browser;
try {
  browser = await playwright[motor].launch(opcoesNavegador);
} catch (e) {
  console.error('Não foi possível abrir o ' + motor + ': ' + e.message.split('\n')[0]);
  console.error('Instale com: npx playwright install ' + motor);
  process.exit(2);
}

// Alguns motores (WebKit do Playwright) não trazem WebRTC nem WebAudio.
// Detecta no próprio servidor de teste, que é uma origem segura.
let temWebRTC = false;
let temWebAudio = false;
{
  const ctxSonda = await browser.newContext();
  const sonda = await ctxSonda.newPage();
  try {
    await sonda.goto(base, { waitUntil: 'domcontentloaded' });
    temWebRTC = await sonda.evaluate(() => typeof RTCPeerConnection === 'function');
    temWebAudio = await sonda.evaluate(() => typeof (window.AudioContext || window.webkitAudioContext) === 'function');
  } catch (e) { /* considera sem suporte */ }
  await ctxSonda.close();
}
console.log('Motor: ' + motor +
  (temWebRTC ? '' : ' (sem WebRTC)') +
  (temWebAudio ? '' : ' (sem WebAudio)'));

let falhas = 0;
let total = 0;

async function teste(nome, fn) {
  total += 1;
  const inicio = Date.now();
  try {
    await fn();
    console.log('OK   ' + nome + '  (' + ((Date.now() - inicio) / 1000).toFixed(1) + 's)');
  } catch (e) {
    falhas += 1;
    console.error('FALHOU  ' + nome);
    console.error(String(e && e.stack ? e.stack : e).split('\n').slice(0, 12).join('\n'));
  }
}

function definirModo(novo) {
  Object.assign(config, {
    modo: 'real',
    tamperCatalogo: false,
    tamperJogo: false,
    tamperRuntime: false
  }, novo);
}

async function novoContexto(opcoes) {
  return await browser.newContext(Object.assign({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true
  }, opcoes || {}));
}

function observarErros(page) {
  const erros = [];
  page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') erros.push('console: ' + msg.text());
  });
  return erros;
}

async function abrirApp(page) {
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.cartao', { timeout: 25000 });
}

async function frameDoJogo(page) {
  const handle = await page.waitForSelector('iframe.jogo-frame', { timeout: 25000 });
  let frame = null;
  for (let i = 0; i < 200 && !frame; i++) {
    frame = await handle.contentFrame();
    if (!frame) await page.waitForTimeout(50);
  }
  if (!frame) throw new Error('iframe do jogo não criou um frame acessível.');
  await frame.waitForSelector('body', { timeout: 15000 });
  return frame;
}

async function abrirJogoNormal(page, id) {
  await page.click('.cartao[data-id="' + id + '"] .botao-jogar');
  await page.waitForSelector('#overlay:not([hidden])', { timeout: 15000 });
  return await frameDoJogo(page);
}

async function abrirJogoP2P(page, id) {
  await page.click('.cartao[data-id="' + id + '"] .botao-jogar');
  await page.waitForSelector('#modalP2P:not([hidden])', { timeout: 10000 });
  await page.click('#p2pPermitir');
  await page.waitForSelector('#modalP2P', { state: 'hidden', timeout: 10000 });
  await page.waitForSelector('#overlay:not([hidden])', { timeout: 15000 });
  return await frameDoJogo(page);
}

// Clique dentro do iframe do jogo. Em emulação mobile com deviceScaleFactor>1
// o Playwright erra a conversão de coordenadas de cliques em iframes srcdoc;
// dispatchEvent exercita o mesmo caminho de eventos sem depender de geometria.
async function clicarFrame(frame, seletor) {
  const alvo = frame.locator(seletor);
  await alvo.waitFor({ state: 'visible', timeout: 15000 });
  await alvo.dispatchEvent('click');
}

async function fecharJogo(page) {
  if (await page.isVisible('#voltar')) {
    await page.click('#voltar');
    await page.waitForSelector('#overlay', { state: 'hidden', timeout: 10000 });
  }
}

/* ------------------------------------------------------------------ */

await teste('catálogo real verificado e dois jogos renderizados', async () => {
  definirModo({ modo: 'real' });
  const ctx = await novoContexto();
  const page = await ctx.newPage();
  const erros = observarErros(page);
  await abrirApp(page);
  const status = await page.textContent('#estadoTexto');
  assert.match(status, /verificado/i);
  const ids = await page.$$eval('.cartao', (cards) => cards.map((c) => c.dataset.id));
  assert.deepEqual(ids, ['jogo-da-silaba', 'memoria']);
  const titulos = await page.$$eval('.cartao-titulo', (els) => els.map((e) => e.textContent));
  assert.deepEqual(titulos, ['Jogo da Sílaba', 'Memória Fofinha']);
  assert.equal(erros.length, 0, 'erros de console: ' + erros.join(' | '));
  await ctx.close();
});

await teste('jogo da sílaba abre em sandbox e funciona', async () => {
  definirModo({ modo: 'real' });
  const ctx = await novoContexto();
  const page = await ctx.newPage();
  const erros = observarErros(page);
  await abrirApp(page);
  const frame = await abrirJogoNormal(page, 'jogo-da-silaba');
  const dados = await frame.evaluate(() => ({
    h1: document.querySelector('h1') && document.querySelector('h1').textContent,
    temTabuleiro: !!document.getElementById('wordDisplay'),
    origem: location.origin,
    podeAcessarPai: (() => { try { return !!parent.document; } catch (e) { return false; } })()
  }));
  assert.match(dados.h1 || '', /Sílaba/);
  assert.equal(dados.temTabuleiro, true);
  assert.equal(dados.origem, 'null');
  assert.equal(dados.podeAcessarPai, false);

  const atributos = await page.$eval('iframe.jogo-frame', (f) => ({
    sandbox: f.getAttribute('sandbox'),
    srcdoc: !!f.getAttribute('srcdoc'),
    src: f.getAttribute('src')
  }));
  assert.equal(atributos.sandbox, 'allow-scripts');
  assert.equal(atributos.srcdoc, true);
  assert.equal(atributos.src, null);
  assert.equal(erros.length, 0, 'erros: ' + erros.join(' | '));
  await ctx.close();
});

await teste('jogo da memória abre e mantém áudio/scripts inline', async () => {
  definirModo({ modo: 'real' });
  const ctx = await novoContexto();
  const page = await ctx.newPage();
  const erros = observarErros(page);
  await abrirApp(page);
  const frame = await abrirJogoNormal(page, 'memoria');
  const dados = await frame.evaluate(() => ({
    h1: document.querySelector('h1') && document.querySelector('h1').textContent,
    temTabuleiro: !!document.getElementById('board'),
    temAudio: typeof (window.AudioContext || window.webkitAudioContext)
  }));
  assert.match(dados.h1 || '', /ria Fofinha/);
  assert.equal(dados.temTabuleiro, true);
  if (temWebAudio) assert.notEqual(dados.temAudio, 'undefined');
  assert.equal(erros.length, 0, 'erros: ' + erros.join(' | '));
  await ctx.close();
});

await teste('catálogo adulterado é recusado (assinatura)', async () => {
  definirModo({ modo: 'real', tamperCatalogo: true });
  const ctx = await novoContexto();
  const page = await ctx.newPage();
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.querySelector('#estadoTexto').textContent.includes('indisponível'),
    null,
    { timeout: 20000 }
  );
  assert.equal(await page.$$eval('.cartao', (c) => c.length), 0);
  assert.equal(await page.isVisible('#vazio'), true);
  await ctx.close();
});

await teste('jogo adulterado é recusado (hash) e não é exibido', async () => {
  definirModo({ modo: 'real', tamperJogo: true });
  const ctx = await novoContexto();
  const page = await ctx.newPage();
  await abrirApp(page);
  await page.click('.cartao[data-id="memoria"] .botao-jogar');
  await page.waitForSelector('.aviso.visivel', { timeout: 20000 });
  const aviso = await page.textContent('#aviso');
  assert.match(aviso, /não passou na verificação/i);
  assert.equal(await page.isVisible('#overlay'), false);
  assert.equal(await page.$$eval('iframe.jogo-frame', (f) => f.length), 0);
  await ctx.close();
});

await teste('runtime P2P adulterado é recusado (hash)', async () => {
  definirModo({ modo: 'sintetico', tamperRuntime: true });
  const ctx = await novoContexto();
  const page = await ctx.newPage();
  await abrirApp(page);
  await page.click('.cartao[data-id="p2p-teste"] .botao-jogar');
  await page.waitForSelector('#modalP2P:not([hidden])', { timeout: 10000 });
  await page.click('#p2pPermitir');
  await page.waitForSelector('.aviso.visivel', { timeout: 20000 });
  const aviso = await page.textContent('#aviso');
  assert.match(aviso, /módulo P2P não passou na verificação/i);
  assert.equal(await page.isVisible('#overlay'), false);
  await ctx.close();
});

await teste('jogo estrito não vê rede, WebRTC, storage nem a API P2P', async () => {
  definirModo({ modo: 'sintetico' });
  const ctx = await novoContexto();
  const page = await ctx.newPage();
  await abrirApp(page);
  const frame = await abrirJogoNormal(page, 'rede-teste');
  await frame.waitForFunction(() => !!window.__resultado, null, { timeout: 15000 });
  const r = await frame.evaluate(() => window.__resultado);
  assert.equal(r.fetch, 'undefined');
  assert.equal(r.websocket, 'undefined');
  assert.equal(r.rtc, 'undefined');
  assert.equal(r.p2p, 'undefined');
  assert.equal(r.xmlhttp, 'undefined');
  assert.equal(r.worker, 'undefined');
  assert.equal(r.eventsource, 'undefined');
  assert.equal(r.beacon, 'undefined');
  assert.equal(r.indexeddb, 'undefined');
  assert.equal(r.localstorage, 'bloqueado');
  assert.equal(r.cookie, 'vazio');
  assert.match(r.fetchResultado, /^bloqueado/);
  assert.match(r.wsResultado, /^bloqueado/);
  await ctx.close();
});

await teste('jogo não escapa do sandbox nem do launcher', async () => {
  definirModo({ modo: 'sintetico' });
  const ctx = await novoContexto();
  const page = await ctx.newPage();
  await abrirApp(page);
  const frame = await abrirJogoNormal(page, 'fuga-teste');
  await frame.waitForFunction(() => !!window.__resultado, null, { timeout: 15000 });
  const r = await frame.evaluate(() => window.__resultado);
  assert.match(r.parentDocumento, /^bloqueado/);
  assert.match(r.parentLocalStorage, /^bloqueado/);
  assert.match(r.topNavegacao, /^bloqueado/);
  assert.match(r.popup, /^bloqueado/);
  assert.equal(r.storage.startsWith('bloqueado'), true);
  assert.equal(r.cookie, '');
  assert.equal(r.p2p, 'undefined');
  assert.equal(r.fetch, 'undefined');
  assert.equal(r.rtc, 'undefined');
  assert.equal(r.websocket, 'undefined');
  await ctx.close();
});

await teste('consentimento P2P aparece uma vez por sessão', async () => {
  definirModo({ modo: 'sintetico' });
  const ctx = await novoContexto();
  const page = await ctx.newPage();
  await abrirApp(page);

  await page.click('.cartao[data-id="p2p-teste"] .botao-jogar');
  await page.waitForSelector('#modalP2P:not([hidden])', { timeout: 10000 });
  assert.match(await page.textContent('#modalP2PTexto'), /várias pessoas/);
  await page.click('#p2pCancelar');
  await page.waitForSelector('#modalP2P', { state: 'hidden', timeout: 10000 });
  assert.equal(await page.isVisible('#overlay'), false);

  await page.click('.cartao[data-id="p2p-teste"] .botao-jogar');
  await page.waitForSelector('#modalP2P:not([hidden])', { timeout: 10000 });
  await page.click('#p2pPermitir');
  const frame = await frameDoJogo(page);
  assert.equal(await frame.textContent('#api'), 'object');
  if (temWebRTC) assert.equal(await frame.textContent('#rtc'), 'function');
  assert.equal(await frame.textContent('#fetch'), 'undefined');

  await fecharJogo(page);

  await page.click('.cartao[data-id="p2p-teste"] .botao-jogar');
  await page.waitForSelector('#overlay:not([hidden])', { timeout: 10000 });
  assert.equal(await page.isVisible('#modalP2P'), false, 'não deveria pedir consentimento de novo');
  await ctx.close();
});

if (rapido) {
  // pulado de propósito
} else if (!temWebRTC) {
  console.log('PULADO  P2P: sala por código, aprovação, início e dados (motor sem WebRTC)');
} else {
  await teste('P2P: sala por código, aprovação, início e dados', async () => {
    definirModo({ modo: 'sintetico' });
    const ctxH = await novoContexto();
    const ctxC = await novoContexto();
    const pageH = await ctxH.newPage();
    const pageC = await ctxC.newPage();

    try {
      await abrirApp(pageH);
      await abrirApp(pageC);

      const frameH = await abrirJogoP2P(pageH, 'p2p-teste');
      const frameC = await abrirJogoP2P(pageC, 'p2p-teste');

      assert.equal(await frameH.textContent('#api'), 'object');
      assert.equal(await frameC.textContent('#api'), 'object');

      await clicarFrame(frameH, '#hospedar');
      await frameH.waitForFunction(
        () => document.getElementById('status').textContent === 'pronto' &&
              /^[A-Z2-9]{6}$/.test(document.getElementById('codigo').value),
        null,
        { timeout: 60000 }
      );
      const codigo = await frameH.$eval('#codigo', (el) => el.value);
      assert.match(codigo, /^[A-HJ-NP-Z2-9]{6}$/);

      await frameC.fill('#codigo', codigo);
      await clicarFrame(frameC, '#entrar');

      await frameH.waitForSelector('#pedidos button', { timeout: 60000 });
      const rotulo = await frameH.textContent('#pedidos button');
      assert.match(rotulo, /Aprovar/);
      await clicarFrame(frameH, '#pedidos button');

      await frameC.waitForFunction(
        () => document.getElementById('status').textContent === 'pronto',
        null,
        { timeout: 60000 }
      );

      await clicarFrame(frameH, '#iniciar');
      await frameH.waitForFunction(
        () => document.getElementById('status').textContent === 'iniciado',
        null,
        { timeout: 30000 }
      );
      await frameC.waitForFunction(
        () => document.getElementById('status').textContent === 'iniciado',
        null,
        { timeout: 30000 }
      );

      await clicarFrame(frameC, '#enviar');
      await frameH.waitForFunction(
        () => (document.getElementById('recebido').textContent || '').includes('"oi":1'),
        null,
        { timeout: 30000 }
      );

      await frameH.evaluate(() => window.CatalogoP2P.sair());
      await frameC.waitForFunction(
        () => (document.getElementById('log').textContent || '').includes('sair'),
        null,
        { timeout: 30000 }
      ).catch(() => {});
    } finally {
      await ctxH.close().catch(() => {});
      await ctxC.close().catch(() => {});
    }
  });
}

await teste('offline: casca, catálogo e jogo salvo continuam funcionando', async () => {
  definirModo({ modo: 'real' });
  const ctx = await novoContexto();
  const page = await ctx.newPage();
  await abrirApp(page);

  await page.evaluate(() => navigator.serviceWorker.ready.then((r) => !!r.active));
  const frame = await abrirJogoNormal(page, 'jogo-da-silaba');
  assert.match(await frame.$eval('h1', (h) => h.textContent), /Sílaba/);
  await fecharJogo(page);

  await ctx.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.cartao[data-id="jogo-da-silaba"]', { timeout: 25000 });

  const frame2 = await abrirJogoNormal(page, 'jogo-da-silaba');
  assert.match(await frame2.$eval('h1', (h) => h.textContent), /Sílaba/);
  await ctx.setOffline(false);
  await ctx.close();
});

await teste('layout responsivo sem rolagem horizontal', async () => {
  definirModo({ modo: 'real' });
  const ctx = await novoContexto({ viewport: { width: 320, height: 568 } });
  const page = await ctx.newPage();
  await abrirApp(page);
  for (const tamanho of [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1280, height: 800 }
  ]) {
    await page.setViewportSize(tamanho);
    await page.waitForTimeout(120);
    const medida = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      largura: window.innerWidth,
      app: document.querySelector('.app').getBoundingClientRect().width
    }));
    assert.ok(medida.scroll <= medida.largura + 1, 'rolagem horizontal em ' + tamanho.width + ': ' + JSON.stringify(medida));
    assert.ok(medida.app <= 1080 + 1, 'app largo demais: ' + medida.app);
  }
  assert.equal(await page.isVisible('.cartao .botao-jogar'), true);
  await ctx.close();
});

await browser.close();
await servidor.fechar();

console.log('');
console.log(falhas === 0 ? 'TODOS OS TESTES PASSARAM (' + total + ')' : falhas + ' DE ' + total + ' TESTES FALHARAM');
process.exit(falhas === 0 ? 0 : 1);
