// Gera catalogo.json, assina com ECDSA P-256 e atualiza a chave pública
// e o hash do runtime P2P embutidos no launcher.
//
// Uso:
//   node tools/publicar.mjs
//   node tools/publicar.mjs --dry-run
//   node tools/publicar.mjs --key C:\caminho\chave-privada.pem
//   node tools/publicar.mjs --force
//   node tools/publicar.mjs --no-strict
//
// O arquivo jogos.json é a fonte dos metadados. Os arquivos dos jogos ficam
// em jogos/<id>.html e não são modificados por esta ferramenta.

import { createHash, webcrypto } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

const catalogPath = resolve(root, 'catalogo.json');
const sigPath = resolve(root, 'catalogo.sig');
const pubPath = resolve(root, 'chave-publica.jwk.json');
const indexPath = resolve(root, 'index.html');
const gamesPath = resolve(root, 'jogos');
const metaPath = resolve(root, 'jogos.json');
const runtimePath = resolve(root, 'p2p', 'runtime.js');

const MAX_GAME_BYTES = 25 * 1024 * 1024;
const MAX_RUNTIME_BYTES = 512 * 1024;
const MAX_GAMES = 200;
const CAPACIDADES = new Set(['p2p']);
const FAIXAS_ETARIAS = new Set(['3-4', '5-6', '7-8', '9-12']);

const ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const VERSION_RE = /^\d+\.\d+\.\d+$/;
const HEX_RE = /^[0-9a-f]{64}$/;

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const dryRun = process.argv.includes('--dry-run');
const force = process.argv.includes('--force');
const strict = !process.argv.includes('--no-strict');
const keyPath = resolve(arg('key', resolve(root, '..', 'segredos', 'chave-privada.pem')));

function fail(message) {
  console.error('ERRO: ' + message);
  process.exit(1);
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    fail('não consegui ler ' + path + ': ' + e.message);
  }
}

function pemToDer(pem) {
  const b64 = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  return Buffer.from(b64, 'base64');
}

async function importPrivateKey(path) {
  if (!existsSync(path)) {
    fail('chave privada não encontrada em ' + path + '. Rode tools/gerar-chaves.mjs primeiro.');
  }
  const pem = readFileSync(path, 'utf8');
  return webcrypto.subtle.importKey(
    'pkcs8',
    pemToDer(pem),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
}

async function importPublicKey(jwk) {
  return webcrypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify']
  );
}

async function verifySignature(jwk, sigBytes, dataBytes) {
  const key = await importPublicKey(jwk);
  return webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sigBytes, dataBytes);
}

function base64ToBytes(b64) {
  return Buffer.from(String(b64), 'base64');
}

// Tudo que um jogo NÃO pode fazer, mesmo que seja assinado.
// Jogos P2P usam a API CatalogoP2P injetada pelo launcher; eles não falam
// diretamente com WebRTC, WebSocket, fetch, armazenamento ou DOM do launcher.
const forbidden = [
  ['fetch(', /\bfetch\s*\(/],
  ['XMLHttpRequest', /\bXMLHttpRequest\b/],
  ['WebSocket', /\bWebSocket\b/],
  ['EventSource', /\bEventSource\b/],
  ['WebTransport', /\bWebTransport\b/],
  ['RTCPeerConnection', /\bRTCPeerConnection\b/],
  ['webkitRTCPeerConnection', /\bwebkitRTCPeerConnection\b/],
  ['RTCSessionDescription', /\bRTCSessionDescription\b/],
  ['RTCIceCandidate', /\bRTCIceCandidate\b/],
  ['RTCDataChannel', /\bRTCDataChannel\b/],
  ['getUserMedia', /\bgetUserMedia\b/],
  ['mediaDevices', /\bnavigator\.mediaDevices\b/],
  ['RTCPeerConnection via janela', /\bwindow\.RTCPeerConnection\b/],
  ['localStorage', /\blocalStorage\b/],
  ['sessionStorage', /\bsessionStorage\b/],
  ['indexedDB', /\bindexedDB\b/],
  ['caches', /\bcaches\b/],
  ['document.cookie', /\bdocument\.cookie\b/],
  ['Notification', /\bNotification\b/],
  ['PaymentRequest', /\bPaymentRequest\b/],
  ['clipboard', /\bnavigator\.clipboard\b/],
  ['window.open', /\bwindow\.open\s*\(/],
  ['alert', /\balert\s*\(/],
  ['confirm', /\bconfirm\s*\(/],
  ['prompt', /\bprompt\s*\(/],
  ['eval', /\beval\s*\(/],
  ['new Function', /\bnew\s+Function\b/],
  ['script externo', /<script[^>]+\bsrc\s*=/i],
  ['link externo', /<link[^>]+\bhref\s*=\s*["']?https?:/i],
  ['src/href externo', /\b(?:src|href)\s*=\s*["']https?:\/\//i],
  ['url() externa', /url\(\s*["']?https?:\/\//i],
  ['base', /<base\b/i],
  ['iframe', /<iframe\b/i],
  ['object', /<object\b/i],
  ['embed', /<embed\b/i],
  ['meta refresh', /<meta[^>]+http-equiv\s*=\s*["']?refresh/i],
  ['import()', /\bimport\s*\(/],
  ['Worker', /\bnew\s+Worker\b/],
  ['SharedWorker', /\bSharedWorker\b/],
  ['serviceWorker', /\bserviceWorker\b/],
  ['sendBeacon', /\bnavigator\.sendBeacon\b/],
  ['geolocation', /\bnavigator\.geolocation\b/],
  ['credentials', /\bnavigator\.credentials\b/],
  ['bluetooth', /\bnavigator\.bluetooth\b/],
  ['usb', /\bnavigator\.usb\b/],
  ['serial', /\bnavigator\.serial\b/],
  ['hid', /\bnavigator\.hid\b/],
  ['parent.document', /\bparent\.document\b/],
  ['top.location', /\btop\.location\b/],
  ['location.href =', /\blocation\.href\s*=/],
  ['location.assign', /\blocation\.assign\s*\(/],
  ['location.replace', /\blocation\.replace\s*\(/],
  ['window.close', /\bwindow\.close\s*\(/],
  ['window.print', /\bwindow\.print\s*\(/]
];

function checkGame(text, id, capabilities) {
  const problems = [];
  for (const [label, re] of forbidden) {
    if (re.test(text)) problems.push(label);
  }

  const p2p = capabilities.includes('p2p');
  if (!p2p && /\bCatalogoP2P\b/.test(text)) problems.push('usa CatalogoP2P sem a capacidade p2p');
  if (p2p && !/\bCatalogoP2P\b/.test(text)) {
    console.warn('AVISO: o jogo "' + id + '" declara p2p, mas não usa window.CatalogoP2P.');
  }

  const head = text.search(/<head[\s>]/i);
  const script = text.search(/<script[\s>]/i);
  if (head < 0) problems.push('sem <head>');
  if (script >= 0 && (head < 0 || script < head)) problems.push('script antes do <head>');

  if (problems.length) {
    const message = 'jogo "' + id + '" viola o contrato: ' + problems.join(', ');
    if (strict) fail(message);
    console.warn('AVISO: ' + message);
  }
}

const meta = readJson(metaPath);
if (!meta || !Array.isArray(meta.games)) fail('jogos.json precisa ter um array "games".');
if (meta.games.length > MAX_GAMES) fail('muitos jogos (máximo ' + MAX_GAMES + ').');

const ids = new Set();
const games = [];

for (const item of meta.games) {
  if (!item || typeof item !== 'object') fail('entrada inválida em jogos.json.');
  const id = String(item.id || '');
  if (!ID_RE.test(id)) fail('id inválido: ' + JSON.stringify(id) + ' (use a-z, 0-9 e hífen).');
  if (ids.has(id)) fail('id duplicado: ' + id);
  ids.add(id);

  const title = String(item.title || '').trim();
  const description = String(item.description || '').trim();
  const emoji = String(item.emoji || '').trim();
  const version = String(item.version || '').trim();

  if (title.length < 1 || title.length > 80) fail('título inválido para ' + id);
  if (description.length > 200) fail('descrição longa demais para ' + id);
  if (emoji.length > 8) fail('emoji inválido para ' + id);
  if (!VERSION_RE.test(version)) fail('versão inválida para ' + id + ' (use x.y.z).');

  const faixaEtaria = item.faixaEtaria;
  if (!FAIXAS_ETARIAS.has(faixaEtaria)) {
    fail('faixaEtaria inválida para ' + id + ': ' + JSON.stringify(faixaEtaria) +
      ' (obrigatória; use "3-4", "5-6", "7-8" ou "9-12").');
  }

  let capabilities = [];
  if (item.capabilities !== undefined) {
    if (!Array.isArray(item.capabilities)) fail('capabilities inválidas para ' + id + '.');
    for (const c of item.capabilities) {
      if (typeof c !== 'string' || !CAPACIDADES.has(c)) fail('capacidade desconhecida para ' + id + ': ' + JSON.stringify(c));
      if (capabilities.includes(c)) fail('capacidade repetida para ' + id + ': ' + c);
      capabilities.push(c);
    }
  }

  let players = null;
  if (item.players !== undefined) {
    if (!capabilities.includes('p2p')) fail('players só pode ser usado com a capacidade p2p em ' + id + '.');
    const p = item.players;
    if (!p || typeof p !== 'object' || Array.isArray(p)) fail('players inválido para ' + id + '.');
    const min = p.min;
    const max = p.max;
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 2 || max > 8 || min > max) {
      fail('players inválido para ' + id + ' (use 2 a 8 jogadores).');
    }
    players = { min, max };
  }

  if (capabilities.includes('p2p') && !players) players = { min: 2, max: 8 };

  const file = resolve(gamesPath, id + '.html');
  if (!existsSync(file)) fail('arquivo não encontrado: ' + file);

  const bytes = readFileSync(file);
  if (bytes.length < 1) fail('arquivo vazio: ' + file);
  if (bytes.length > MAX_GAME_BYTES) fail('jogo grande demais (máximo 25 MB): ' + file);

  const text = bytes.toString('utf8').replace(/^\uFEFF/, '');
  checkGame(text, id, capabilities);

  const entry = {
    id,
    title,
    description,
    emoji,
    version,
    faixaEtaria,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    capabilities
  };
  if (players) entry.players = players;
  games.push(entry);
}

const publicJwk = readJson(pubPath);
if (!publicJwk || publicJwk.kty !== 'EC' || publicJwk.crv !== 'P-256' || !publicJwk.x || !publicJwk.y) {
  fail('chave pública inválida em ' + pubPath);
}

let runtimeHash = null;
if (existsSync(runtimePath)) {
  const runtimeBytes = readFileSync(runtimePath);
  if (runtimeBytes.length > MAX_RUNTIME_BYTES) fail('p2p/runtime.js grande demais (máximo 512 KB).');
  runtimeHash = createHash('sha256').update(runtimeBytes).digest('hex');
} else {
  console.warn('AVISO: p2p/runtime.js não existe; o modo P2P ficará desativado.');
}

const oldCatalogRaw = existsSync(catalogPath) ? readFileSync(catalogPath) : null;
const oldCatalog = oldCatalogRaw ? JSON.parse(oldCatalogRaw.toString('utf8')) : null;
const oldSig = existsSync(sigPath) ? readJson(sigPath) : null;

let oldVersion = 0;
if (oldCatalog && Number.isInteger(oldCatalog.catalogVersion) && oldCatalog.catalogVersion >= 0) {
  oldVersion = oldCatalog.catalogVersion;
}

const sameGames = !!(oldCatalog && Array.isArray(oldCatalog.games) &&
  JSON.stringify(oldCatalog.games) === JSON.stringify(games));

let oldSignatureOk = false;
if (sameGames && oldCatalogRaw && oldSig && oldSig.alg === 'ES256' && oldSig.sig) {
  try {
    oldSignatureOk = await verifySignature(publicJwk, base64ToBytes(oldSig.sig), oldCatalogRaw);
  } catch (e) {
    oldSignatureOk = false;
  }
}

function blocoEntre(html, inicio, fim) {
  const a = html.indexOf(inicio);
  const b = html.indexOf(fim, a + inicio.length);
  if (a < 0 || b < 0) return '';
  return html.slice(a, b + fim.length);
}

function launcherPrecisaAtualizar() {
  if (!existsSync(indexPath)) return false;
  const html = readFileSync(indexPath, 'utf8');
  const chaveAtual = blocoEntre(html, '/* PUBLIC_KEY_START */', '/* PUBLIC_KEY_END */');
  const runtimeAtual = blocoEntre(html, '/* P2P_HASH_START */', '/* P2P_HASH_END */');
  const chaveOk = chaveAtual.includes('"x":"' + publicJwk.x + '"') && chaveAtual.includes('"y":"' + publicJwk.y + '"');
  const runtimeOk = runtimeHash ? runtimeAtual.includes(runtimeHash) : runtimeAtual.includes("'PREENCHER'");
  return !chaveOk || !runtimeOk;
}

if (!force && sameGames && oldSignatureOk && !launcherPrecisaAtualizar()) {
  console.log('Catálogo já está atualizado (versão ' + oldVersion + ') e a assinatura confere.');
  console.log('Nada a fazer. Use --force para assinar novamente.');
  process.exit(0);
}

const catalogVersion = oldVersion + 1;
const catalog = {
  schema: 1,
  catalogVersion,
  generatedAt: new Date().toISOString(),
  games
};

const json = JSON.stringify(catalog, null, 2) + '\n';
const catalogBytes = Buffer.from(json, 'utf8');

const privateKey = await importPrivateKey(keyPath);
const sigBytes = new Uint8Array(
  await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, catalogBytes)
);

const sig = {
  alg: 'ES256',
  sig: Buffer.from(sigBytes).toString('base64')
};

const ok = await verifySignature(publicJwk, sigBytes, catalogBytes);
if (!ok) fail('a assinatura gerada não confere; nada foi publicado.');

if (dryRun) {
  console.log('DRY-RUN: catálogo v' + catalogVersion + ' válido, assinatura confere.');
  for (const g of games) {
    const extra = g.capabilities.length ? ' [' + g.capabilities.join(',') + ']' : '';
    console.log('  ' + g.id.padEnd(24) + g.bytes + ' bytes  ' + g.sha256 + extra);
  }
  if (runtimeHash) console.log('Runtime P2P: ' + runtimeHash);
  process.exit(0);
}

writeFileSync(catalogPath, catalogBytes);
writeFileSync(sigPath, JSON.stringify(sig, null, 2) + '\n', 'utf8');

// Mantém a chave pública e o hash do runtime P2P do launcher sincronizados.
if (existsSync(indexPath)) {
  let html = readFileSync(indexPath, 'utf8');

  const keyStart = '/* PUBLIC_KEY_START */';
  const keyEnd = '/* PUBLIC_KEY_END */';
  const keyAt = html.indexOf(keyStart);
  const keyEndAt = html.indexOf(keyEnd, keyAt + keyStart.length);
  if (keyAt >= 0 && keyEndAt > keyAt) {
    const block = keyStart + '\n    const PUBLIC_KEY_JWK = ' + JSON.stringify(publicJwk) + ';\n    ' + keyEnd;
    html = html.slice(0, keyAt) + block + html.slice(keyEndAt + keyEnd.length);
  } else {
    console.warn('AVISO: marcadores PUBLIC_KEY_START/END não encontrados em index.html.');
  }

  if (runtimeHash) {
    const hashStart = '/* P2P_HASH_START */';
    const hashEnd = '/* P2P_HASH_END */';
    const hashAt = html.indexOf(hashStart);
    const hashEndAt = html.indexOf(hashEnd, hashAt + hashStart.length);
    if (hashAt >= 0 && hashEndAt > hashAt) {
      const block = hashStart + "\n    const P2P_RUNTIME_SHA256 = '" + runtimeHash + "';\n    " + hashEnd;
      html = html.slice(0, hashAt) + block + html.slice(hashEndAt + hashEnd.length);
    } else {
      console.warn('AVISO: marcadores P2P_HASH_START/END não encontrados em index.html.');
    }
  }

  writeFileSync(indexPath, html, 'utf8');
}

console.log('Catálogo v' + catalogVersion + ' gerado e assinado (ES256).');
for (const g of games) {
  const extra = g.capabilities.length ? ' [' + g.capabilities.join(',') + ']' : '';
  console.log('  ' + g.id.padEnd(24) + String(g.bytes).padStart(7) + ' bytes  ' + g.sha256 + extra);
}
if (runtimeHash) console.log('Runtime P2P: ' + runtimeHash);
console.log('Arquivos: catalogo.json, catalogo.sig, index.html');
console.log('Próximo passo: git add . && git commit -m "catálogo v' + catalogVersion + '" && git push');
