// Servidor estático de testes com "modo sintético" e adulteração controlada.
//
// - modo real: serve o catálogo assinado de verdade (catalogo.json/catalogo.sig).
// - modo sintético: gera um par de chaves efêmero, assina um catálogo com os
//   jogos de tests/fixtures e troca a chave pública embutida no index.html
//   servido. Isso permite testar P2P e bloqueios de rede sem tocar no catálogo
//   de produção nem na chave privada real.
//
// Controle: GET /__controle devolve a configuração; POST /__controle altera.
// Campos: modo ("real" | "sintetico"), tamperCatalogo, tamperJogo, tamperRuntime.

import { createHash, webcrypto } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const fixtures = resolve(here, 'fixtures');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.sig': 'application/json; charset=utf-8'
};

const GAMES = [
  { id: 'p2p-teste', title: 'P2P Teste', description: 'Jogo de teste P2P.', emoji: '🌐', capabilities: ['p2p'], players: { min: 2, max: 8 } },
  { id: 'rede-teste', title: 'Rede Teste', description: 'Jogo de teste de rede.', emoji: '🔌', capabilities: [] },
  { id: 'fuga-teste', title: 'Fuga Teste', description: 'Jogo de teste de isolamento.', emoji: '🔒', capabilities: [] }
];

const config = {
  modo: 'real',
  tamperCatalogo: false,
  tamperJogo: false,
  tamperRuntime: false
};

const par = await webcrypto.subtle.generateKey(
  { name: 'ECDSA', namedCurve: 'P-256' },
  true,
  ['sign', 'verify']
);
const jwk = await webcrypto.subtle.exportKey('jwk', par.publicKey);

async function lerFixture(id) {
  return await readFile(resolve(fixtures, id + '.html'));
}

const sinteticos = new Map();
for (const g of GAMES) {
  const bytes = await lerFixture(g.id);
  sinteticos.set(g.id, {
    ...g,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex')
  });
}

function catalogoSintetico() {
  return {
    schema: 1,
    catalogVersion: 900,
    generatedAt: '2026-01-01T00:00:00.000Z',
    games: GAMES.map((g) => {
      const s = sinteticos.get(g.id);
      const item = {
        id: g.id,
        title: g.title,
        description: g.description,
        emoji: g.emoji,
        version: '1.0.0',
        bytes: s.bytes,
        sha256: s.sha256,
        capabilities: g.capabilities
      };
      if (g.players) item.players = g.players;
      return item;
    })
  };
}

const sinteticoBytes = Buffer.from(JSON.stringify(catalogoSintetico(), null, 2) + '\n', 'utf8');
const sinteticoSigBytes = new Uint8Array(
  await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, par.privateKey, sinteticoBytes)
);
const sinteticoSig = Buffer.from(JSON.stringify({
  alg: 'ES256',
  sig: Buffer.from(sinteticoSigBytes).toString('base64')
}, null, 2) + '\n', 'utf8');

const indexReal = await readFile(resolve(root, 'index.html'), 'utf8');

function indexSintetico() {
  const a = indexReal.indexOf('/* PUBLIC_KEY_START */');
  const b = indexReal.indexOf('/* PUBLIC_KEY_END */');
  if (a < 0 || b < 0) throw new Error('marcadores de chave pública não encontrados em index.html');
  return indexReal.slice(0, a) +
    '/* PUBLIC_KEY_START */\n    const PUBLIC_KEY_JWK = ' + JSON.stringify(jwk) + ';\n    ' +
    indexReal.slice(b);
}

function injetar(bytes) {
  return Buffer.concat([Buffer.from(' ', 'utf8'), bytes]);
}

function responder(res, status, tipo, bytes) {
  res.writeHead(status, {
    'Content-Type': tipo,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(bytes);
}

function lerCorpo(req) {
  return new Promise((resolveBody) => {
    const partes = [];
    req.on('data', (p) => partes.push(p));
    req.on('end', () => resolveBody(Buffer.concat(partes).toString('utf8')));
  });
}

function caminhoSeguro(rel) {
  const p = resolve(root, '.' + rel);
  if (p !== root && !p.startsWith(root + sep)) return null;
  return p;
}

const servidor = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1/');
    const rota = decodeURIComponent(url.pathname);

    if (rota === '/__controle') {
      if (req.method === 'POST') {
        const corpo = await lerCorpo(req);
        const novo = JSON.parse(corpo || '{}');
        if (novo.modo !== undefined) config.modo = novo.modo === 'sintetico' ? 'sintetico' : 'real';
        for (const chave of ['tamperCatalogo', 'tamperJogo', 'tamperRuntime']) {
          if (novo[chave] !== undefined) config[chave] = !!novo[chave];
        }
      }
      return responder(res, 200, MIME['.json'], Buffer.from(JSON.stringify(config)));
    }

    if (rota === '/' || rota === '/index.html') {
      const html = config.modo === 'sintetico' ? indexSintetico() : indexReal;
      return responder(res, 200, MIME['.html'], Buffer.from(html, 'utf8'));
    }

    if (rota === '/catalogo.json') {
      if (config.modo === 'sintetico') {
        return responder(res, 200, MIME['.json'], sinteticoBytes);
      }
      let bytes = await readFile(resolve(root, 'catalogo.json'));
      if (config.tamperCatalogo) bytes = injetar(bytes);
      return responder(res, 200, MIME['.json'], bytes);
    }

    if (rota === '/catalogo.sig') {
      if (config.modo === 'sintetico') {
        return responder(res, 200, MIME['.sig'], sinteticoSig);
      }
      return responder(res, 200, MIME['.sig'], await readFile(resolve(root, 'catalogo.sig')));
    }

    if (rota === '/p2p/runtime.js') {
      let bytes = await readFile(resolve(root, 'p2p', 'runtime.js'));
      if (config.tamperRuntime) bytes = injetar(bytes);
      return responder(res, 200, MIME['.js'], bytes);
    }

    const jogo = /^\/jogos\/([a-z0-9-]+)\.html$/.exec(rota);
    if (jogo) {
      const id = jogo[1];
      if (config.modo === 'sintetico' && sinteticos.has(id)) {
        return responder(res, 200, MIME['.html'], await readFile(resolve(fixtures, id + '.html')));
      }
      const arquivo = caminhoSeguro(rota);
      if (!arquivo || !existsSync(arquivo)) return responder(res, 404, MIME['.txt'], Buffer.from('não encontrado'));
      let bytes = await readFile(arquivo);
      if (config.tamperJogo && id === 'memoria') bytes = injetar(bytes);
      return responder(res, 200, MIME['.html'], bytes);
    }

    const arquivo = caminhoSeguro(rota);
    if (!arquivo || !existsSync(arquivo)) {
      return responder(res, 404, MIME['.txt'], Buffer.from('não encontrado'));
    }
    const bytes = await readFile(arquivo);
    return responder(res, 200, MIME[extname(arquivo).toLowerCase()] || 'application/octet-stream', bytes);
  } catch (e) {
    console.error(e);
    return responder(res, 500, MIME['.txt'], Buffer.from('erro interno: ' + e.message));
  }
});

export async function iniciarServidor() {
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  const { port } = servidor.address();
  return {
    url: 'http://127.0.0.1:' + port + '/',
    config,
    fechar: () => new Promise((ok) => servidor.close(ok))
  };
}
