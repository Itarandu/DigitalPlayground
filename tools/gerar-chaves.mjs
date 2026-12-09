// Gera o par de chaves ECDSA P-256 usado para assinar o catálogo.
// A chave privada NÃO deve entrar no repositório. Por padrão ela é gravada
// fora da pasta do catálogo, em ..\segredos\chave-privada.pem.
//
// Uso:
//   node tools/gerar-chaves.mjs
//   node tools/gerar-chaves.mjs --force
//   node tools/gerar-chaves.mjs --out C:\caminho\seguro\chave-privada.pem

import { webcrypto } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const force = process.argv.includes('--force');
const out = resolve(arg('out', resolve(root, '..', 'segredos', 'chave-privada.pem')));
const pubPath = resolve(root, 'chave-publica.jwk.json');

if (existsSync(out) && !force) {
  console.error('Já existe uma chave em: ' + out);
  console.error('Use --force somente se quiser substituir (isso exige atualizar o launcher).');
  process.exit(1);
}

const pair = await webcrypto.subtle.generateKey(
  { name: 'ECDSA', namedCurve: 'P-256' },
  true,
  ['sign', 'verify']
);

const pkcs8 = new Uint8Array(await webcrypto.subtle.exportKey('pkcs8', pair.privateKey));
const jwk = await webcrypto.subtle.exportKey('jwk', pair.publicKey);

// Só os campos necessários; nada de d (privado) no arquivo público.
const pub = { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };

const b64 = Buffer.from(pkcs8).toString('base64').match(/.{1,64}/g).join('\n');
const pem = '-----BEGIN PRIVATE KEY-----\n' + b64 + '\n-----END PRIVATE KEY-----\n';

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, pem, { encoding: 'utf8', mode: 0o600 });
writeFileSync(pubPath, JSON.stringify(pub, null, 2) + '\n', 'utf8');

console.log('Chave privada (guarde offline, NUNCA envie ao GitHub):');
console.log('  ' + out);
console.log('Chave pública (pode ser publicada):');
console.log('  ' + pubPath);
console.log('');
console.log(JSON.stringify(pub, null, 2));
