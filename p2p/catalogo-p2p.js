/*
  CatalogoP2P — camada de sala para os jogos do catálogo.
  É injetada pelo launcher somente em jogos com a capacidade "p2p",
  depois do PeerJS e antes do código do jogo.

  Modelo: anfitrião no centro (estrela). O anfitrião cria uma sala com
  código curto, aprova quem entra e é a autoridade da partida. Os dados
  dos clientes vão para o anfitrião; o anfitrião decide o que transmitir.

  API (window.CatalogoP2P):
    hospedar({ nome, maxJogadores, aoPronto, aoPedido, aoEntrar,
               aoJogadorSaiu, aoDados, aoIniciar, aoErro, aoStatus })
    entrar({ codigo, nome, aoPronto, aoIniciar, aoDados,
             aoSair, aoErro, aoStatus })
    aprovar(id, true|false)
    recusar(id, motivo)
    iniciar(estadoInicial)
    enviar(dados, paraId?)     // anfitrião: transmite ou envia a um cliente
                               // cliente: envia para o anfitrião
    sair()
    info()

  Eventos:
    aoPedido({ id, nome })              // anfitrião: mostre aceitar/recusar
    aoEntrar({ id, nome })              // anfitrião: jogador aprovado entrou
    aoJogadorSaiu({ id, nome })         // anfitrião
    aoPronto({ codigo, jogadores, maxJogadores })
    aoIniciar({ jogadores, estado })
    aoDados({ de, dados })              // de = "anfitriao" no cliente
    aoSair({ motivo })                  // cliente: anfitrião saiu/encerrou
    aoErro({ codigo, mensagem })
    aoStatus('abrindo-sala' | 'sala-aberta' | 'conectando' | ... )
*/
(function () {
  'use strict';

  var PeerCtor = (typeof window !== 'undefined') ? window.Peer : null;
  try { delete window.Peer; } catch (e) { /* ok */ }
  try { delete window.peerjs; } catch (e) { /* ok */ }

  var ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var PREFIXO = 'cg7-';
  var MAX_JOGADORES = 8;
  var MIN_JOGADORES = 2;
  var MAX_MENSAGEM = 64 * 1024;
  var TEMPO_SALA = 20000;
  var TEMPO_APROVACAO = 60000;

  var timers = new Set();

  var S = {
    papel: null,
    opcoes: null,
    peer: null,
    codigo: null,
    nome: null,
    max: MAX_JOGADORES,
    iniciado: false,
    encerrado: true,
    jogadores: [],
    conexoes: new Map(),
    pendentes: new Map(),
    conexao: null,
    aprovado: false,
    timerAprovacao: null,
    tentativa: 0
  };

  function agendar(fn, ms) {
    var id = setTimeout(function () {
      timers.delete(id);
      try { fn(); } catch (e) { console.error('[CatalogoP2P]', e); }
    }, ms);
    timers.add(id);
    return id;
  }

  function limparTimers() {
    timers.forEach(function (id) { clearTimeout(id); });
    timers.clear();
  }

  function emitir(evento, dados) {
    var cb = S.opcoes && S.opcoes[evento];
    if (typeof cb !== 'function') return;
    try { cb(dados); } catch (e) { console.error('[CatalogoP2P]', e); }
  }

  function falhar(codigo, mensagem) {
    if (S.encerrado) return;
    emitir('aoErro', { codigo: codigo, mensagem: mensagem });
  }

  function mensagemErro(err) {
    var tipo = err && err.type;
    var mapa = {
      'browser-incompatible': 'Este navegador não suporta a conexão P2P.',
      'invalid-id': 'O código da sala é inválido.',
      'unavailable-id': 'Não foi possível criar a sala. Tente de novo.',
      'peer-unavailable': 'Sala não encontrada. Confira o código.',
      'network': 'Falha de rede. Confira a internet.',
      'server-error': 'O servidor de conexão está indisponível. Tente mais tarde.',
      'socket-error': 'A conexão com o servidor falhou.',
      'socket-closed': 'A conexão com o servidor foi fechada.',
      'webrtc': 'Não foi possível conectar os jogadores.',
      'negotiation-failed': 'Não foi possível negociar a conexão.',
      'connection-closed': 'A conexão foi encerrada.'
    };
    return mapa[tipo] || (err && err.message ? err.message : 'Erro de conexão.');
  }

  function limparNome(valor) {
    var s = String(valor == null ? '' : valor)
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .trim()
      .slice(0, 24);
    return s;
  }

  function normalizarCodigo(valor) {
    var s = String(valor == null ? '' : valor).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (s.length !== 6 || /[IO01]/.test(s)) {
      throw new Error('Código inválido. Use as 6 letras ou números do convite.');
    }
    return s;
  }

  function aleatorio(n) {
    var bytes = new Uint8Array(n);
    crypto.getRandomValues(bytes);
    var alfabeto = 'abcdefghijklmnopqrstuvwxyz0123456789';
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += alfabeto.charAt(bytes[i] % alfabeto.length);
    return s;
  }

  function gerarCodigo() {
    var bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += ALFABETO.charAt(bytes[i] % ALFABETO.length);
    return s;
  }

  function idAnfitriao(codigo) {
    return PREFIXO + codigo.toLowerCase();
  }

  function idCliente(codigo) {
    return PREFIXO + 'j-' + codigo.toLowerCase() + '-' + aleatorio(10);
  }

  function tamanhoOk(dados) {
    try {
      var s = JSON.stringify(dados);
      return s === undefined || s.length <= MAX_MENSAGEM;
    } catch (e) {
      return false;
    }
  }

  function listarConexoes() {
    var out = [];
    S.conexoes.forEach(function (item) { out.push(item.conn); });
    S.pendentes.forEach(function (item) { out.push(item.conn); });
    if (S.conexao) out.push(S.conexao);
    return out;
  }

  function resetEstado() {
    S.papel = null;
    S.opcoes = null;
    S.peer = null;
    S.codigo = null;
    S.nome = null;
    S.max = MAX_JOGADORES;
    S.iniciado = false;
    S.encerrado = true;
    S.jogadores = [];
    S.conexoes = new Map();
    S.pendentes = new Map();
    S.conexao = null;
    S.aprovado = false;
    S.timerAprovacao = null;
    S.tentativa = 0;
    limparTimers();
  }

  function encerrarImediato() {
    var peer = S.peer;
    var conns = listarConexoes();
    resetEstado();
    for (var i = 0; i < conns.length; i++) {
      try { conns[i].close(); } catch (e) { /* ok */ }
    }
    if (peer) {
      try { peer.destroy(); } catch (e) { /* ok */ }
    }
  }

  function sair() {
    if (!S.papel) return;
    var opcoes = S.opcoes;
    var peer = S.peer;
    var eraAnfitriao = S.papel === 'anfitriao';
    var conns = listarConexoes();

    if (eraAnfitriao) {
      S.conexoes.forEach(function (item) {
        if (item.conn.open) {
          try { item.conn.send({ t: 'encerrar' }); } catch (e) { /* ok */ }
        }
      });
    } else if (S.conexao && S.conexao.open) {
      try { S.conexao.send({ t: 'sair' }); } catch (e) { /* ok */ }
    }

    if (opcoes && typeof opcoes.aoStatus === 'function') {
      try { opcoes.aoStatus('encerrado'); } catch (e) { /* ok */ }
    }

    resetEstado();

    // Dá um instante para a mensagem de encerramento sair antes de fechar.
    setTimeout(function () {
      for (var i = 0; i < conns.length; i++) {
        try { conns[i].close(); } catch (e) { /* ok */ }
      }
      if (peer) {
        try { peer.destroy(); } catch (e) { /* ok */ }
      }
    }, eraAnfitriao ? 300 : 100);
  }

  function info() {
    return {
      papel: S.papel,
      codigo: S.codigo,
      iniciado: S.iniciado,
      maxJogadores: S.max,
      jogadores: S.jogadores.map(function (j) {
        return { id: j.id, nome: j.nome, anfitriao: !!j.anfitriao };
      })
    };
  }

  /* ------------------------------- anfitrião ------------------------------ */

  function hospedar(opcoes) {
    if (S.papel) throw new Error('Já existe uma sala ou conexão ativa.');
    opcoes = opcoes || {};
    resetEstado();

    S.papel = 'anfitriao';
    S.opcoes = opcoes;
    S.nome = limparNome(opcoes.nome) || 'Anfitrião';
    var max = parseInt(opcoes.maxJogadores, 10);
    if (!isFinite(max)) max = MAX_JOGADORES;
    S.max = Math.max(MIN_JOGADORES, Math.min(MAX_JOGADORES, max));
    S.encerrado = false;
    S.jogadores = [{ id: 'anfitriao', nome: S.nome, anfitriao: true }];

    tentarHospedar();
  }

  function tentarHospedar() {
    if (S.encerrado || S.papel !== 'anfitriao') return;
    emitir('aoStatus', 'abrindo-sala');

    var codigo = gerarCodigo();
    var peer;
    try {
      peer = new PeerCtor(idAnfitriao(codigo), { debug: 0 });
    } catch (e) {
      falhar('p2p', 'Não foi possível iniciar a conexão.');
      encerrarImediato();
      return;
    }

    S.peer = peer;
    var aberto = false;

    agendar(function () {
      if (aberto || S.peer !== peer || S.encerrado) return;
      falhar('tempo', 'O servidor de conexão demorou demais.');
      encerrarImediato();
    }, TEMPO_SALA);

    peer.on('open', function () {
      if (S.peer !== peer || S.encerrado) return;
      aberto = true;
      S.codigo = codigo;
      emitir('aoPronto', { codigo: codigo, jogadores: S.jogadores, maxJogadores: S.max });
      emitir('aoStatus', 'sala-aberta');
    });

    peer.on('connection', function (conn) {
      if (S.peer !== peer || S.encerrado) return;
      receberConexao(conn);
    });

    peer.on('error', function (err) {
      if (S.peer !== peer || S.encerrado) return;
      var tipo = err && err.type;

      if (!aberto && tipo === 'unavailable-id' && S.tentativa < 4) {
        S.tentativa += 1;
        S.peer = null;
        try { peer.destroy(); } catch (e) { /* ok */ }
        agendar(tentarHospedar, 250);
        return;
      }

      if (!aberto && S.tentativa < 2 && (tipo === 'network' || tipo === 'server-error' || tipo === 'socket-error')) {
        S.tentativa += 1;
        S.peer = null;
        try { peer.destroy(); } catch (e) { /* ok */ }
        agendar(tentarHospedar, 1200);
        return;
      }

      falhar(tipo || 'p2p', mensagemErro(err));
      encerrarImediato();
    });

    peer.on('disconnected', function () {
      if (S.peer !== peer || S.encerrado) return;
      emitir('aoStatus', 'reconectando');
      agendar(function () {
        if (S.peer === peer && !S.encerrado) {
          try { peer.reconnect(); } catch (e) { /* ok */ }
        }
      }, 1200);
    });

    peer.on('close', function () {
      if (S.peer !== peer || S.encerrado) return;
      falhar('conexao', 'A sala foi encerrada.');
      encerrarImediato();
    });
  }

  function receberConexao(conn) {
    if (S.iniciado) {
      recusarConexao(conn, 'A partida já começou.');
      return;
    }
    if (S.jogadores.length + S.pendentes.size >= S.max) {
      recusarConexao(conn, 'A sala está cheia.');
      return;
    }
    if (typeof S.opcoes.aoPedido !== 'function') {
      recusarConexao(conn, 'A sala não está aceitando jogadores.');
      return;
    }

    var nome = limparNome(conn.metadata && conn.metadata.nome) || 'Jogador';
    var item = { conn: conn, nome: nome, timer: null, entrou: false };
    S.pendentes.set(conn.peer, item);

    item.timer = agendar(function () {
      if (S.pendentes.get(conn.peer) === item) {
        recusar(conn.peer, 'O anfitrião não respondeu.');
      }
    }, TEMPO_APROVACAO);

    conn.on('open', function () {
      if (S.pendentes.get(conn.peer) === item) emitir('aoStatus', 'pedido-pendente');
    });
    conn.on('close', function () { aoFechar(conn.peer); });
    conn.on('error', function () { aoFechar(conn.peer); });

    emitir('aoPedido', { id: conn.peer, nome: nome });
  }

  function aprovar(id, aceitar) {
    if (S.papel !== 'anfitriao' || S.encerrado) return false;
    var item = S.pendentes.get(id);
    if (!item) return false;
    S.pendentes.delete(id);
    if (item.timer) { clearTimeout(item.timer); item.timer = null; }

    if (!aceitar) {
      recusarConexao(item.conn, 'Entrada recusada pelo anfitrião.');
      return true;
    }
    if (S.iniciado) {
      recusarConexao(item.conn, 'A partida já começou.');
      return true;
    }
    if (S.jogadores.length >= S.max) {
      recusarConexao(item.conn, 'A sala está cheia.');
      return true;
    }

    S.conexoes.set(id, item);

    var entrar = function () {
      if (S.encerrado || S.iniciado || item.entrou) return;
      if (!S.conexoes.has(id)) return;
      item.entrou = true;
      var jogador = { id: id, nome: item.nome, anfitriao: false };
      S.jogadores.push(jogador);

      item.conn.on('data', function (msg) { dadosDoCliente(id, msg); });
      try {
        item.conn.send({ t: 'bemvindo', jogadores: S.jogadores, maxJogadores: S.max });
      } catch (e) { /* a conexão fecha sozinha */ }

      emitir('aoEntrar', { id: id, nome: item.nome });
      emitir('aoStatus', 'jogador-entrou');
    };

    if (item.conn.open) entrar();
    else item.conn.on('open', entrar);
    return true;
  }

  function recusar(id, motivo) {
    if (S.papel !== 'anfitriao' || S.encerrado) return false;
    var item = S.pendentes.get(id);
    if (!item) return false;
    S.pendentes.delete(id);
    if (item.timer) { clearTimeout(item.timer); item.timer = null; }
    recusarConexao(item.conn, motivo || 'Entrada recusada.');
    return true;
  }

  function recusarConexao(conn, motivo) {
    var msg = { t: 'recusado', motivo: String(motivo || 'Entrada recusada.') };
    try {
      if (conn.open) conn.send(msg);
      else conn.on('open', function () { try { conn.send(msg); } catch (e) { /* ok */ } });
    } catch (e) { /* ok */ }
    agendar(function () { try { conn.close(); } catch (e) { /* ok */ } }, 900);
  }

  function dadosDoCliente(id, msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'dados') {
      if (!tamanhoOk(msg.dados)) {
        falhar('mensagem-grande', 'Um jogador enviou uma mensagem grande demais.');
        return;
      }
      emitir('aoDados', { de: id, dados: msg.dados });
    } else if (msg.t === 'sair') {
      var item = S.conexoes.get(id);
      if (item) { try { item.conn.close(); } catch (e) { /* ok */ } }
    }
  }

  function iniciar(estadoInicial) {
    if (S.papel !== 'anfitriao' || S.encerrado) return false;
    if (S.iniciado) return false;
    if (S.jogadores.length < MIN_JOGADORES) {
      falhar('poucos-jogadores', 'É preciso pelo menos 2 jogadores para começar.');
      return false;
    }
    if (!tamanhoOk(estadoInicial)) {
      falhar('mensagem-grande', 'O estado inicial da partida é grande demais.');
      return false;
    }

    var aguardando = false;
    S.conexoes.forEach(function (item) { if (!item.conn.open) aguardando = true; });
    if (aguardando) {
      falhar('aguarde', 'Aguarde os jogadores terminarem de entrar.');
      return false;
    }

    S.iniciado = true;
    var msg = {
      t: 'iniciar',
      jogadores: S.jogadores,
      estado: estadoInicial === undefined ? null : estadoInicial
    };
    S.conexoes.forEach(function (item) {
      if (item.conn.open) {
        try { item.conn.send(msg); } catch (e) { /* ok */ }
      }
    });
    emitir('aoIniciar', { jogadores: S.jogadores, estado: msg.estado });
    emitir('aoStatus', 'partida-iniciada');
    return true;
  }

  function enviar(dados, paraId) {
    if (!S.papel || S.encerrado) return false;
    if (!tamanhoOk(dados)) {
      falhar('mensagem-grande', 'A mensagem é grande demais.');
      return false;
    }

    if (S.papel === 'anfitriao') {
      if (paraId) {
        var item = S.conexoes.get(paraId);
        if (item && item.conn.open) {
          try { item.conn.send({ t: 'dados', dados: dados }); return true; } catch (e) { return false; }
        }
        return false;
      }
      var enviados = 0;
      S.conexoes.forEach(function (c) {
        if (c.conn.open) {
          try { c.conn.send({ t: 'dados', dados: dados }); enviados += 1; } catch (e) { /* ok */ }
        }
      });
      return enviados > 0;
    }

    if (S.conexao && S.conexao.open && S.aprovado) {
      try { S.conexao.send({ t: 'dados', dados: dados }); return true; } catch (e) { return false; }
    }
    return false;
  }

  function aoFechar(id) {
    var pendente = S.pendentes.get(id);
    if (pendente) {
      S.pendentes.delete(id);
      if (pendente.timer) { clearTimeout(pendente.timer); pendente.timer = null; }
    }
    var item = S.conexoes.get(id);
    if (item) {
      S.conexoes.delete(id);
      var idx = -1;
      for (var i = 0; i < S.jogadores.length; i++) {
        if (S.jogadores[i].id === id) { idx = i; break; }
      }
      if (idx >= 0) S.jogadores.splice(idx, 1);
      if (!S.encerrado) emitir('aoJogadorSaiu', { id: id, nome: item.nome });
    }
  }

  /* -------------------------------- jogador ------------------------------- */

  function entrar(opcoes) {
    if (S.papel) throw new Error('Já existe uma sala ou conexão ativa.');
    opcoes = opcoes || {};
    resetEstado();

    var codigo;
    try {
      codigo = normalizarCodigo(opcoes.codigo);
    } catch (e) {
      S.opcoes = opcoes;
      S.encerrado = false;
      falhar('codigo', e.message);
      encerrarImediato();
      return;
    }

    S.papel = 'jogador';
    S.opcoes = opcoes;
    S.codigo = codigo;
    S.nome = limparNome(opcoes.nome) || 'Jogador';
    S.encerrado = false;
    emitir('aoStatus', 'conectando');

    var peer;
    try {
      peer = new PeerCtor(idCliente(codigo), { debug: 0 });
    } catch (e) {
      falhar('p2p', 'Não foi possível iniciar a conexão.');
      encerrarImediato();
      return;
    }

    S.peer = peer;
    var aberto = false;

    agendar(function () {
      if (aberto || S.peer !== peer || S.encerrado) return;
      falhar('tempo', 'O servidor de conexão demorou demais.');
      encerrarImediato();
    }, TEMPO_SALA);

    peer.on('open', function () {
      if (S.peer !== peer || S.encerrado) return;
      aberto = true;
      emitir('aoStatus', 'conectando-sala');

      var conn;
      try {
        conn = peer.connect(idAnfitriao(codigo), {
          reliable: true,
          serialization: 'json',
          metadata: { nome: S.nome }
        });
      } catch (e) {
        falhar('conexao', 'Não foi possível conectar à sala.');
        encerrarImediato();
        return;
      }

      S.conexao = conn;
      S.timerAprovacao = agendar(function () {
        if (!S.aprovado && !S.encerrado) {
          falhar('aprovacao', 'O anfitrião não respondeu. Tente de novo.');
          encerrarImediato();
        }
      }, TEMPO_APROVACAO);

      conn.on('open', function () {
        if (S.peer === peer && !S.encerrado) emitir('aoStatus', 'aguardando-aprovacao');
      });

      conn.on('data', function (msg) {
        if (S.peer === peer && !S.encerrado) receberDadosCliente(msg);
      });

      conn.on('close', function () {
        if (S.peer !== peer || S.encerrado) return;
        if (S.aprovado) emitir('aoSair', { motivo: 'A conexão com o anfitrião foi encerrada.' });
        else falhar('sala', 'Não foi possível entrar na sala.');
        encerrarImediato();
      });

      conn.on('error', function (err) {
        if (S.peer !== peer || S.encerrado) return;
        falhar('conexao', mensagemErro(err));
        encerrarImediato();
      });
    });

    peer.on('error', function (err) {
      if (S.peer !== peer || S.encerrado) return;
      var tipo = err && err.type;
      if (tipo === 'peer-unavailable') {
        falhar('sala-nao-encontrada', 'Sala não encontrada. Confira o código.');
      } else {
        falhar(tipo || 'p2p', mensagemErro(err));
      }
      encerrarImediato();
    });

    peer.on('disconnected', function () {
      if (S.peer !== peer || S.encerrado) return;
      emitir('aoStatus', 'reconectando');
      agendar(function () {
        if (S.peer === peer && !S.encerrado) {
          try { peer.reconnect(); } catch (e) { /* ok */ }
        }
      }, 1200);
    });

    peer.on('close', function () {
      if (S.peer !== peer || S.encerrado) return;
      falhar('conexao', 'A conexão foi encerrada.');
      encerrarImediato();
    });
  }

  function receberDadosCliente(msg) {
    if (!msg || typeof msg !== 'object') return;

    if (msg.t === 'bemvindo') {
      if (S.aprovado) return;
      S.aprovado = true;
      if (S.timerAprovacao) { clearTimeout(S.timerAprovacao); S.timerAprovacao = null; }
      if (Array.isArray(msg.jogadores)) S.jogadores = msg.jogadores;
      if (Number.isInteger(msg.maxJogadores) && msg.maxJogadores >= MIN_JOGADORES && msg.maxJogadores <= MAX_JOGADORES) {
        S.max = msg.maxJogadores;
      }
      emitir('aoPronto', {
        codigo: S.codigo,
        jogadores: S.jogadores,
        maxJogadores: S.max
      });
      emitir('aoStatus', 'conectado');
      return;
    }

    if (msg.t === 'recusado') {
      falhar('recusado', msg.motivo || 'Entrada recusada pelo anfitrião.');
      encerrarImediato();
      return;
    }

    if (msg.t === 'iniciar') {
      S.iniciado = true;
      if (Array.isArray(msg.jogadores)) S.jogadores = msg.jogadores;
      emitir('aoIniciar', {
        jogadores: S.jogadores,
        estado: msg.estado === undefined ? null : msg.estado
      });
      emitir('aoStatus', 'partida-iniciada');
      return;
    }

    if (msg.t === 'dados') {
      if (!tamanhoOk(msg.dados)) {
        falhar('mensagem-grande', 'O anfitrião enviou uma mensagem grande demais.');
        return;
      }
      emitir('aoDados', { de: 'anfitriao', dados: msg.dados });
      return;
    }

    if (msg.t === 'encerrar') {
      emitir('aoSair', { motivo: 'O anfitrião encerrou a sala.' });
      encerrarImediato();
    }
  }

  var API = {
    versao: 1,
    disponivel: true,
    hospedar: hospedar,
    entrar: entrar,
    aprovar: aprovar,
    recusar: recusar,
    iniciar: iniciar,
    enviar: enviar,
    sair: sair,
    info: info
  };

  Object.freeze(API);
  window.CatalogoP2P = API;
})();
