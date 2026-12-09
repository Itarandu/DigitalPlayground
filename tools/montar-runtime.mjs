// Monta p2p/runtime.js = PeerJS (vendorizado) + CatalogoP2P.
//
// O launcher só conhece p2p/runtime.js e verifica o SHA-256 desse arquivo
// antes de injetá-lo em um jogo P2P. Por isso a montagem precisa ser
// reproduzível e o PeerJS precisa ser exatamente a versão fixada abaixo.
//
// Uso:
//   node tools/montar-runtime.mjs
//   node tools/montar-runtime.mjs --check
//
// --check apenas confere se p2p/runtime.js corresponde à montagem atual.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

const peerjsPath = resolve(here, 'fornecedores', 'peerjs-1.5.5.min.js');
const wrapperPath = resolve(root, 'p2p', 'catalogo-p2p.js');
const outPath = resolve(root, 'p2p', 'runtime.js');

// SHA-256 do peerjs@1.5.5.min.js distribuído pelo npm (peerjs-1.5.5/dist/peerjs.min.js).
const PEERJS_SHA256 = '7604d8c31bec4f134b0d15c2d80b1d095ea18af005354f439f14291fcd7b4168';

const checkOnly = process.argv.includes('--check');

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function fail(msg) {
  console.error('ERRO: ' + msg);
  process.exit(1);
}

if (!existsSync(peerjsPath)) fail('PeerJS vendorizado não encontrado: ' + peerjsPath);
if (!existsSync(wrapperPath)) fail('Camada CatalogoP2P não encontrada: ' + wrapperPath);

const peerjs = readFileSync(peerjsPath);
const wrapper = readFileSync(wrapperPath);

const peerjsHash = sha256(peerjs);
if (peerjsHash !== PEERJS_SHA256) {
  fail(
    'o PeerJS vendorizado não confere.\n' +
    '  esperado: ' + PEERJS_SHA256 + '\n' +
    '  obtido:   ' + peerjsHash
  );
}

const perigoso = ['</script', '<!--', '<script', '-->'];
for (const [arquivo, bytes] of [['peerjs', peerjs], ['catalogo-p2p', wrapper]]) {
  const texto = bytes.toString('utf8');
  for (const trecho of perigoso) {
    if (texto.includes(trecho)) {
      fail('o arquivo ' + arquivo + ' contém "' + trecho + '"; isso quebraria a injeção inline.');
    }
  }
}

const cabecalho = [
  '/* CatalogoP2P + PeerJS 1.5.5 (MIT) - arquivo gerado por tools/montar-runtime.mjs. */',
  '/* Não edite à mão. Fonte: p2p/catalogo-p2p.js e tools/fornecedores/peerjs-1.5.5.min.js. */',
  ''
].join('\n');

// O PeerJS termina com um comentário de sourcemap; uma quebra de linha extra
// garante que o código seguinte não seja engolido por esse comentário.
const montado = Buffer.concat([
  Buffer.from(cabecalho, 'utf8'),
  peerjs,
  Buffer.from('\n;\n', 'utf8'),
  wrapper,
  Buffer.from('\n', 'utf8')
]);

const hash = sha256(montado);

if (checkOnly) {
  if (!existsSync(outPath)) fail('p2p/runtime.js não existe. Rode sem --check.');
  const atual = readFileSync(outPath);
  if (sha256(atual) !== hash) {
    fail('p2p/runtime.js está desatualizado em relação às fontes.');
  }
  console.log('OK: p2p/runtime.js confere (' + hash + ').');
  process.exit(0);
}

writeFileSync(outPath, montado);
console.log('p2p/runtime.js gerado: ' + montado.length + ' bytes');
console.log('sha256: ' + hash);
