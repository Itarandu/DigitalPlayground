// Verifica uma publicação (GitHub Pages, jsDelivr, etc.) de ponta a ponta:
// assinatura do catálogo, tamanho/hash de cada jogo e hash do runtime P2P.
//
// Uso:
//   node tools/verificar-publicado.mjs https://SEU-USUARIO.github.io/SEU-REPO/
//   node tools/verificar-publicado.mjs http://127.0.0.1:8080/
//
// Sai com código 0 se tudo conferir.

import { createHash, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

const ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const MAX_CATALOGO = 512 * 1024;
const MAX_JOGO = 2 * 1024 * 1024;
const MAX_RUNTIME = 512 * 1024;

const alvo = process.argv[2];
if (!alvo) {
  console.error('Uso: node tools/verificar-publicado.mjs https://usuario.github.io/repo/');
  process.exit(2);
}

const base = new URL(alvo.endsWith('/') ? alvo : alvo + '/');
if (base.protocol !== 'https:' && base.hostname !== 'localhost' && base.hostname !== '127.0.0.1') {
  console.error('Use HTTPS (ou localhost) para testar a publicação.');
  process.exit(2);
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function baixar(caminho, maxBytes) {
  const url = new URL(caminho, base).href;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const resp = await fetch(url, {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: ctrl.signal
    });
    if (!resp.ok) throw new Error('HTTP ' + resp.status + ' em ' + url);
    const bytes = Buffer.from(await resp.arrayBuffer());
    if (bytes.length > maxBytes) throw new Error('arquivo grande demais: ' + url);
    return bytes;
  } finally {
    clearTimeout(timer);
  }
}

function falhar(mensagem) {
  console.error('FALHOU: ' + mensagem);
  process.exit(1);
}

const jwk = JSON.parse(readFileSync(resolve(root, 'chave-publica.jwk.json'), 'utf8'));
const chave = await webcrypto.subtle.importKey(
  'jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']
);

console.log('Verificando ' + base.href);

const catalogoBytes = await baixar('catalogo.json', MAX_CATALOGO);
const sig = JSON.parse((await baixar('catalogo.sig', 8192)).toString('utf8'));
if (!sig || sig.alg !== 'ES256' || typeof sig.sig !== 'string') falhar('formato de catalogo.sig inesperado.');
const assinatura = Buffer.from(sig.sig, 'base64');
if (assinatura.length !== 64) falhar('tamanho de assinatura inesperado.');
const ok = await webcrypto.subtle.verify(
  { name: 'ECDSA', hash: 'SHA-256' }, chave, assinatura, catalogoBytes
);
if (!ok) falhar('a assinatura do catálogo não confere.');
console.log('OK   assinatura do catálogo');

let catalogo;
try {
  catalogo = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(catalogoBytes));
} catch (e) {
  falhar('catálogo não é JSON UTF-8 válido.');
}
if (!catalogo || catalogo.schema !== 1 || !Number.isInteger(catalogo.catalogVersion) || !Array.isArray(catalogo.games)) {
  falhar('esquema do catálogo inválido.');
}
console.log('OK   catálogo v' + catalogo.catalogVersion + ' com ' + catalogo.games.length + ' jogo(s)');

const launcher = (await baixar('index.html', 2 * 1024 * 1024)).toString('utf8');
for (const campo of ['x', 'y']) {
  if (!launcher.includes('"' + campo + '":"' + jwk[campo] + '"')) {
    falhar('index.html publicado não contém a chave pública esperada (' + campo + ').');
  }
}
console.log('OK   chave pública embutida no index.html');

const ids = new Set();
let temP2P = false;
for (const g of catalogo.games) {
  if (!g || !ID_RE.test(String(g.id || ''))) falhar('id inválido no catálogo: ' + JSON.stringify(g && g.id));
  if (ids.has(g.id)) falhar('jogo repetido: ' + g.id);
  ids.add(g.id);
  if (!Number.isInteger(g.bytes) || g.bytes < 1 || g.bytes > MAX_JOGO) falhar('tamanho inválido: ' + g.id);
  if (typeof g.sha256 !== 'string' || !SHA_RE.test(g.sha256)) falhar('hash inválido: ' + g.id);
  if (Array.isArray(g.capabilities) && g.capabilities.includes('p2p')) temP2P = true;

  const bytes = await baixar('jogos/' + g.id + '.html', MAX_JOGO);
  if (bytes.length !== g.bytes) falhar('tamanho diferente do catálogo: ' + g.id);
  if (sha256(bytes) !== g.sha256) falhar('hash diferente do catálogo: ' + g.id);
  console.log('OK   jogo ' + g.id.padEnd(24) + bytes.length + ' bytes');
}

if (temP2P) {
  const runtime = await baixar('p2p/runtime.js', MAX_RUNTIME);
  const hashRuntime = sha256(runtime);
  if (!launcher.includes("P2P_RUNTIME_SHA256 = '" + hashRuntime + "'")) {
    falhar('o hash do runtime P2P publicado não confere com o index.html.');
  }
  console.log('OK   runtime P2P ' + hashRuntime);
}

console.log('');
console.log('PUBLICAÇÃO VERIFICADA COM SUCESSO');
