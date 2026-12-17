import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { getDatabase, ref, onValue, set, update, get, push, onDisconnect, runTransaction } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js";

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("../sw.js").then(() => console.log("✅ SW registrado")).catch((e) => console.error(e));
}

const firebaseConfig = { apiKey: "AIzaSyCDipthtyJ0C8u8wdwgYvmxILFAxQga0D8", authDomain: "escopa-de-15.firebaseapp.com", databaseURL: "https://escopa-de-15-default-rtdb.firebaseio.com", projectId: "escopa-de-15", storageBucket: "escopa-de-15.firebasestorage.app", messagingSenderId: "674679305678", appId: "1:674679305678:web:2ac67610e6ebe9a451679f" };
const app = initializeApp(firebaseConfig);
const db = getDatabase(app);

// Cada aba representa uma sessão independente de jogador. Não usar localStorage
// para identidade/ID ativo: abas diferentes no mesmo computador compartilham localStorage.
const conviteNaURL = new URLSearchParams(location.search).get("sala");
const identidadeJogador = (!conviteNaURL && sessionStorage.getItem("escopa_identidade_aba")) || (() => {
  const id = "identidade_" + (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now());
  sessionStorage.setItem("escopa_identidade_aba", id);
  return id;
})();
const idAba = "aba_" + (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2));
let salaAtual = sessionStorage.getItem("escopa_sala") || null;
let jogadorId = sessionStorage.getItem("escopa_jogadorId") || null;
let criadorId = sessionStorage.getItem("escopa_criadorId") || null;
let salaUnsub = null, jogadoresSaindoUnsub = null;
let presencaUnsub = null, presencaChave = null;
const temporizadoresDesconexao = new Map();
let versaoEstado = 0;
let jogadores = [], baralho = [], mesa = [];
let distribuicoes = 0, jogadorAtual = 0, cartaSelecionada = null, cartasMesaSelecionadas = [];
let limitePartida = 20, indiceDistribuidor = 0, proximoDistribuidor = null, ultimoCapturador = null;
let rodadaEncerrada = false, resultadoRodada = [], vencedorPartida = null, numeroJogadoresAnterior = 0;
let modoBotsLocal = false;
let historicoPartidaSalvo = false;
let partidaId = null;
let chatEnvioEmAndamento = false;
let resultadoExibidoParaPartida = null;

const naipes = [{ nome: "Ouros", simbolo: "♦" }, { nome: "Copas", simbolo: "♥" }, { nome: "Espadas", simbolo: "♠" }, { nome: "Paus", simbolo: "♣" }];
const cartas = [{ nome: "Ás", valor: 1 }, { nome: "2", valor: 2 }, { nome: "3", valor: 3 }, { nome: "4", valor: 4 }, { nome: "5", valor: 5 }, { nome: "6", valor: 6 }, { nome: "7", valor: 7 }, { nome: "Dama", valor: 8 }, { nome: "Valete", valor: 9 }, { nome: "Rei", valor: 10 }];

let audioCtx = null;
let somAtivo = sessionStorage.getItem("escopa_som") !== "off";
function getAudioCtx() { if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)(); return audioCtx; }
function tocarNota(frequencia, duracao, tipo = "sine", volume = 0.3, atraso = 0) {
  if (!somAtivo) return;
  try {
    const ctx = getAudioCtx(), osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = tipo; osc.frequency.value = frequencia;
    gain.gain.setValueAtTime(0, ctx.currentTime + atraso);
    gain.gain.linearRampToValueAtTime(volume, ctx.currentTime + atraso + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + atraso + duracao);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(ctx.currentTime + atraso); osc.stop(ctx.currentTime + atraso + duracao);
  } catch (e) { }
}
function somClique() { tocarNota(800, 0.05, "square", 0.1); }
function somCaptura() { tocarNota(523, 0.15, "triangle", 0.25); tocarNota(659, 0.2, "triangle", 0.25, 0.1); }
function somEscopa() { [523, 659, 784, 1047].forEach((n, i) => tocarNota(n, 0.2, "triangle", 0.3, i * 0.12)); setTimeout(() => { tocarNota(1319, 0.4, "sine", 0.2); tocarNota(1568, 0.4, "sine", 0.15); }, 500); }
function somJogada() { tocarNota(400, 0.15, "sawtooth", 0.15); }
function somDistribuicao() { tocarNota(300, 0.2, "sine", 0.1); }
function somVitoria() { [523, 659, 784, 1047, 784, 1047, 1319].forEach((n, i) => tocarNota(n, 0.25, "triangle", 0.3, i * 0.15)); }
function somErro() { tocarNota(200, 0.15, "square", 0.2); tocarNota(150, 0.2, "square", 0.2, 0.15); }
function somNotificacao() { tocarNota(880, 0.1, "sine", 0.2); tocarNota(1100, 0.15, "sine", 0.2, 0.1); }
function somChat() { tocarNota(600, 0.08, "sine", 0.15); }

let ultimaJogadaVista = 0;
function mostrarAnimacaoJogada(jogada) {
  if (!jogada || jogada.timestamp <= ultimaJogadaVista) return;
  ultimaJogadaVista = jogada.timestamp;
  document.getElementById("overlay-jogada")?.remove();
  const overlay = document.createElement("div");
  overlay.id = "overlay-jogada"; overlay.dataset.recebido = Date.now();
  overlay.innerHTML = `<div class="animacao-container"><div class="animacao-jogador">${jogada.nomeJogador}</div><div class="animacao-acao">${jogada.textoAcao}</div><div class="animacao-cartas">${(jogada.cartas || []).map(mostrarCartaAnimacao).join("")}</div></div>`;
  document.body.appendChild(overlay);
  if (jogada.tipo === "captura") somCaptura(); else if (jogada.tipo === "escopa") somEscopa(); else if (jogada.tipo === "descarte") somJogada(); else if (jogada.tipo === "distribuicao") somDistribuicao(); else if (jogada.tipo === "vitoria") somVitoria();
  setTimeout(() => { const el = document.getElementById("overlay-jogada"); if (el) { el.classList.add("sumindo"); setTimeout(() => el.remove(), 500); } }, 2500);
}
function mostrarCartaAnimacao(carta) {
  const cor = ["Copas", "Ouros"].includes(carta.naipe) ? "vermelha" : "preta";
  const letra = { Ás: "A", Dama: "Q", Valete: "J", Rei: "K" }[carta.nome] || carta.nome;
  return `<div class="carta-animada ${cor}"><div class="carta-topo"><span>${letra}</span><span>${carta.simbolo}</span></div><div class="carta-centro">${carta.simbolo}</div><div class="carta-topo inverte"><span>${letra}</span><span>${carta.simbolo}</span></div></div>`;
}
async function registrarJogada(tipo, cartasJogada, nomeJogador, textoAcao) {
  const jogada = { tipo, cartas: cartasJogada || [], nomeJogador, textoAcao, timestamp: Date.now() };
  try { await update(ref(db, "salas/" + salaAtual), { ultimaJogada: jogada }); } catch (e) { }
  mostrarAnimacaoJogada(jogada);
}
function limparOverlayVencido() { const o = document.getElementById("overlay-jogada"); if (o && Date.now() - Number(o.dataset.recebido || 0) > 3500) o.remove(); }

function normalizarJogador(j) {
  if (!j) return null;
  return {
    id: j.id || "",
    nome: j.nome || "Jogador",
    numeroJogador: Number(j.numeroJogador) || 99,
    isBot: !!j.isBot,
    identidadeId: j.identidadeId || null,
    nomeOriginal: j.nomeOriginal || null,
    substituidoPorBot: !!j.substituidoPorBot,
    desconectado: !!j.desconectado,
    online: j.online !== false,
    mao: Array.isArray(j.mao) ? j.mao : [],
    capturadas: Array.isArray(j.capturadas) ? j.capturadas : [],
    escopas: Number(j.escopas) || 0,
    pontosRodada: Number(j.pontosRodada) || 0,
    pontos: Number(j.pontos) || 0,
  };
}

const gerarIdJogador = () => "jogador_" + Math.random().toString(36).slice(2, 11);
const gerarCodigoSala = () => { const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"; return Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join(""); };
function salvarSessao() {
  // Sessão ativa é isolada por aba; isso impede que o convidado sobrescreva
  // o ID do criador quando ambos jogam no mesmo navegador.
  const valores = { escopa_sala: salaAtual, escopa_jogadorId: jogadorId, escopa_criadorId: criadorId };
  Object.entries(valores).forEach(([chave, valor]) => {
    if (valor) sessionStorage.setItem(chave, valor);
    else sessionStorage.removeItem(chave);
  });
  sessionStorage.setItem("escopa_identidade_aba", identidadeJogador);
}
function getMeuJogador() { const i = jogadores.findIndex((j) => j.id === jogadorId); return i === -1 ? null : { jogador: jogadores[i], indice: i }; }
function normalizarListaJogadores(registros) {
  const porVaga = new Map();
  Object.entries(registros || {}).forEach(([chave, bruto]) => {
    if (!bruto) return;
    const j = normalizarJogador({ ...bruto, id: bruto.id || chave });
    const vaga = Number(j.numeroJogador) || 99;
    const anterior = porVaga.get(vaga);
    const peso = (j.identidadeId ? 1000000 : 0) + (j.capturadas.length * 1000) + (j.mao.length * 100) + (j.pontos * 10) + (j.isBot ? 1 : 0);
    const pesoAnterior = anterior ? (anterior.identidadeId ? 1000000 : 0) + (anterior.capturadas.length * 1000) + (anterior.mao.length * 100) + (anterior.pontos * 10) + (anterior.isBot ? 1 : 0) : -1;
    if (!anterior || peso > pesoAnterior) porVaga.set(vaga, j);
  });
  return [...porVaga.values()].sort((a, b) => a.numeroJogador - b.numeroJogador);
}
function chaveEstadoAtual() {
  return `${partidaId || "sem-partida"}:${versaoEstado}:${jogadorAtual}:${baralho.length}:${jogadores.map(j => `${j.id}-${j.mao.length}`).join(",")}`;
}
async function adquirirTravaAutomacao(tipo, chave) {
  if (!salaAtual) return null;
  const travaRef = ref(db, `salas/${salaAtual}/travaAutomacao`);
  const tx = await runTransaction(travaRef, atual => {
    const agora = Date.now();
    if (atual && Number(atual.expiraEm) > agora) return;
    if (atual && atual.ultimaChave === chave) return;
    return { dono: idAba, tipo, chave, expiraEm: agora + 15000, ultimaChave: atual?.ultimaChave || null };
  });
  if (!tx.committed) return null;
  return async (executou = false) => {
    await runTransaction(travaRef, atual => {
      if (!atual || atual.dono !== idAba) return atual;
      return { dono: null, tipo: null, chave: null, expiraEm: 0, ultimaChave: executou ? chave : (atual.ultimaChave || null) };
    });
  };
}
async function atualizarEstadoLocalDaSala(dados) {
  // Migra índices antigos (que podem ter sido deslocados por BOTs duplicados)
  // para as vagas únicas ordenadas pelo número original do jogador.
  const brutosOrdenados = Object.entries(dados.jogadores || {})
    .map(([id, j]) => normalizarJogador({ ...j, id: j?.id || id }))
    .filter(Boolean).sort((a, b) => a.numeroJogador - b.numeroJogador);
  const numeroNaPosicao = indice => brutosOrdenados[indice]?.numeroJogador;
  jogadores = normalizarListaJogadores(dados.jogadores || {});
  const indiceDaVaga = numero => numero == null ? null : jogadores.findIndex(j => j.numeroJogador === numero);
  const vagaVez = indiceDaVaga(numeroNaPosicao(Number(dados.jogadorAtual) || 0));
  const vagaDistribuidor = indiceDaVaga(numeroNaPosicao(Number(dados.indiceDistribuidor) || 0));
  const vagaUltimo = dados.ultimoCapturador == null ? null : indiceDaVaga(numeroNaPosicao(Number(dados.ultimoCapturador)));
  const vagaProximo = dados.proximoDistribuidor == null ? null : indiceDaVaga(numeroNaPosicao(Number(dados.proximoDistribuidor)));
  baralho = Array.isArray(dados.baralho) ? dados.baralho : [];
  mesa = Array.isArray(dados.mesa) ? dados.mesa : [];
  distribuicoes = Number(dados.distribuicoes) || 0;
  jogadorAtual = vagaVez >= 0 ? vagaVez : 0;
  indiceDistribuidor = vagaDistribuidor >= 0 ? vagaDistribuidor : 0;
  limitePartida = Number(dados.limitePartida) || 20;
  proximoDistribuidor = vagaProximo >= 0 ? vagaProximo : null;
  ultimoCapturador = vagaUltimo >= 0 ? vagaUltimo : null;
  rodadaEncerrada = !!dados.rodadaEncerrada;
  vencedorPartida = dados.vencedorPartida ?? null;
  resultadoRodada = Array.isArray(dados.resultadoRodada) ? dados.resultadoRodada : [];
  partidaId = dados.partidaId || partidaId;
  versaoEstado = Number(dados.versaoEstado) || 0;
}
function ehCriador() { return jogadorId === criadorId; }
function podeExecutarAutomacaoBots() {
  return ehCriador() || (modoBotsLocal && !!jogadorId &&
    jogadores.some((j) => j.id === jogadorId && !j.isBot));
}
function criarBaralho() { baralho = []; naipes.forEach((n) => cartas.forEach((c) => baralho.push({ nome: c.nome, valor: c.valor, naipe: n.nome, simbolo: n.simbolo }))); for (let i = baralho.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [baralho[i], baralho[j]] = [baralho[j], baralho[i]]; } }
function mostrarCarta(carta, indice, origem) {
  const cor = ["Copas", "Ouros"].includes(carta.naipe) ? "vermelha" : "preta";
  const sel = (origem === "mao" && cartaSelecionada === indice) || (origem === "mesa" && cartasMesaSelecionadas.includes(indice));
  const letra = { Ás: "A", Dama: "Q", Valete: "J", Rei: "K" }[carta.nome] || carta.nome;
  const fig = ["Dama", "Valete", "Rei"].includes(carta.nome);
  return `<span class="carta ${cor} ${sel ? "selecionada" : ""} ${fig ? "carta-figura" : ""}" data-origem="${origem}" data-indice="${indice}"><span class="carta-topo"><span class="carta-nome">${letra}</span><span class="carta-naipe">${carta.simbolo}</span></span>${fig ? `<span class="medalhao-figura"><span class="letra-figura">${letra}</span><span class="naipe-figura">${carta.simbolo}</span></span>` : `<span class="carta-simbolo">${carta.simbolo}</span>`}<span class="carta-valor">${letra}</span></span>`;
}
function mostrarVersoCarta() { const v = Math.min(6, Math.max(1, Math.ceil(baralho.length / 5))); let h = '<div class="monte-baralho">'; for (let i = 0; i < v; i++) h += `<div class="carta-verso-monte" style="transform:translate(${i * 2}px,${-i * 2}px) rotate(${(i - v / 2) * 3}deg);z-index:${i}"></div>`; return h + "</div>"; }
function mostrarNotificacao(mensagem, tipo = "info") {
  const n = document.createElement("div");
  n.className = `notificacao notificacao-${tipo}`;
  n.innerHTML = `<div class="notificacao-conteudo"><span class="notificacao-icone">${tipo === "sucesso" ? "✅" : tipo === "erro" ? "❌" : "ℹ️"}</span><span class="notificacao-texto">${mensagem}</span></div>`;
  document.body.appendChild(n);
  somNotificacao();
  setTimeout(() => { n.classList.add("sumindo"); setTimeout(() => n.remove(), 500); }, 3000);
}
function copiarFallback(texto) {
  const input = document.createElement("input"); input.value = texto; document.body.appendChild(input); input.select();
  try { document.execCommand("copy"); mostrarNotificacao("Link copiado!", "sucesso"); somClique(); } catch (err) { alert("Copie manualmente: " + texto); }
  document.body.removeChild(input);
}
function escapeHtml(t) { const d = document.createElement("div"); d.textContent = t; return d.innerHTML; }

// ===== CHAT =====
let chatUnsub = null, chatListenersProntos = false;
async function enviarMensagemChat() {
  const chatInput = document.getElementById("chat-input");
  const botao = document.getElementById("btn-enviar-chat");
  if (!chatInput || chatEnvioEmAndamento) return;
  const texto = chatInput.value.trim();
  if (!texto || !salaAtual) return;

  const meu = getMeuJogador();
  const nome = (meu && meu.jogador && meu.jogador.nome) || localStorage.getItem("escopa_nome_jogador") || "Jogador";
  chatEnvioEmAndamento = true;
  if (botao) botao.disabled = true;
  try {
    await push(ref(db, "salas/" + salaAtual + "/chat"), {
      jogadorId, nome, texto, timestamp: Date.now()
    });
    chatInput.value = "";
    somChat();
    chatInput.focus();
  } catch (e) {
    console.error("Erro ao enviar mensagem no chat:", e);
    mostrarNotificacao("Não foi possível enviar a mensagem. Verifique sua conexão.", "erro");
  } finally {
    chatEnvioEmAndamento = false;
    if (botao) botao.disabled = false;
  }
}

function iniciarChat(codigoSala) {
    const chatContainer = document.getElementById("chat-container");

    if (chatContainer) {
        chatContainer.style.display = "flex";
    }

    // Encerra o listener anterior, caso exista.
    if (chatUnsub) {
        chatUnsub();
        chatUnsub = null;
    }

    console.log("[CHAT] Iniciando escuta da sala:", codigoSala);

    // Acompanha as mensagens da sala no Firebase.
    chatUnsub = onValue(
        ref(db, "salas/" + codigoSala + "/chat"),

        (snap) => {
            const msgs = [];

            if (snap.exists()) {
                snap.forEach((item) => {
                    msgs.push({
                        id: item.key,
                        ...item.val()
                    });
                });
            }

            // Organiza as mensagens por horário.
            msgs.sort((a, b) =>
                (Number(a.timestamp) || 0) -
                (Number(b.timestamp) || 0)
            );

            console.log(
                "[CHAT] Snapshot recebido:",
                msgs.length,
                "mensagens"
            );

            // Busca o elemento novamente a cada atualização.
            const chatMessagesAtual =
                document.getElementById("chat-messages");

            if (!chatMessagesAtual) {
                console.warn(
                    "[CHAT] Elemento #chat-messages não encontrado!"
                );
                return;
            }

            // Exibe as últimas 50 mensagens.
            chatMessagesAtual.innerHTML = msgs
                .slice(-50)
                .map((m) => {
                    const minhaMensagem =
                        m.jogadorId === jogadorId
                            ? "minha-mensagem"
                            : "";

                    const hora = new Date(
                        m.timestamp || Date.now()
                    ).toLocaleTimeString("pt-BR", {
                        hour: "2-digit",
                        minute: "2-digit"
                    });

                    return `
                        <div class="chat-message ${minhaMensagem}">
                            <div class="chat-autor">
                                ${escapeHtml(m.nome || "Jogador")}
                            </div>

                            <div class="chat-texto">
                                ${escapeHtml(m.texto || "")}
                            </div>

                            <div class="chat-hora">
                                ${hora}
                            </div>
                        </div>
                    `;
                })
                .join("");

            // Mantém a área de mensagens visível e rola até o final.
            chatMessagesAtual.style.display = "flex";
            chatMessagesAtual.scrollTop =
                chatMessagesAtual.scrollHeight;
        },

        (erro) => {
            console.error(
                "[CHAT] Erro ao acompanhar mensagens:",
                erro
            );

            mostrarNotificacao(
                "A conexão do chat foi interrompida.",
                "erro"
            );
        }
    );

    // Registra os eventos dos botões apenas uma vez.
    if (!chatListenersProntos) {
        const enviar =
            document.getElementById("btn-enviar-chat");

        const campo =
            document.getElementById("chat-input");

        const toggle =
            document.getElementById("btn-toggle-chat");

        const emoji =
            document.getElementById("btn-emoji-chat");

        if (enviar) {
            enviar.addEventListener(
                "click",
                enviarMensagemChat
            );
        }

        if (campo) {
            campo.addEventListener("keydown", (e) => {
                if (e.key === "Enter") {
                    e.preventDefault();
                    enviarMensagemChat();
                }
            });
        }

        if (toggle) {
            toggle.addEventListener("click", () => {
                const msgs =
                    document.getElementById("chat-messages");

                const area =
                    document.getElementById("chat-input-area");

                const seletor =
                    document.getElementById("emoji-selector");

                if (msgs) {
                    msgs.style.display =
                        msgs.style.display === "none"
                            ? "flex"
                            : "none";
                }

                if (area) {
                    area.style.display =
                        area.style.display === "none"
                            ? "flex"
                            : "none";
                }

                if (seletor) {
                    seletor.style.display = "none";
                }

                toggle.textContent =
                    toggle.textContent === "−" ? "+" : "−";
            });
        }

        if (emoji) {
          emoji.addEventListener("click", () => {
            const seletor = document.getElementById("emoji-selector");

            if (seletor) {
              seletor.style.display =
                seletor.style.display === "none" ? "block" : "none";
            }
          });
        }

        document
            .querySelectorAll("#emoji-selector button")
            .forEach((b) => {
                b.addEventListener("click", () => {
                    const campoEmoji =
                        document.getElementById("chat-input");

                    if (campoEmoji) {
                        campoEmoji.value +=
                            b.dataset.emoji || "";

                        campoEmoji.focus();
                    }

                    const seletor =
                        document.getElementById("emoji-selector");

                    if (seletor) {
                        seletor.style.display = "none";
                    }
                });
            });

        chatListenersProntos = true;
    }

    console.log("[CHAT] Listener configurado com sucesso.");
}

function gerarCombinacoes(cartas) {
  const combinacoes = [];
  const total = cartas.length;

  // Gera todos os grupos não vazios de cartas da mesa.
  for (let mascara = 1; mascara < (1 << total); mascara++) {
    const grupo = [];

    for (let i = 0; i < total; i++) {
      if (mascara & (1 << i)) grupo.push(cartas[i]);
    }

    combinacoes.push(grupo);
  }

  return combinacoes;
}

function analisarJogadaBot(jogador, mesaAtual) {
  const mao = jogador.mao || []; const mesa = mesaAtual || [];
  if (mao.length === 0) return null;
  let melhor = null, melhorPts = -1;
  mao.forEach((cm, idxMao) => {
    gerarCombinacoes(mesa).forEach((combo) => {
      const soma = combo.reduce((t, c) => t + c.valor, 0);
      if (cm.valor + soma === 15) {
        let pts = 0; const todas = [...combo, cm];
        if (combo.length === mesa.length) pts += 100;
        todas.forEach((c) => { if (c.naipe === "Ouros") { pts += 10; if (c.nome === "Ás") pts += 15; if (c.valor === 7) pts += 12; if (c.nome === "Rei") pts += 8; } if (c.valor === 7) pts += 5; });
        pts += combo.length * 2;
        if (pts > melhorPts) { melhorPts = pts; melhor = { idxMao, idxMesa: combo.map((c) => mesa.indexOf(c)) }; }
      }
    });
  });
  return melhor;
}

function escolherDescarteBot(jogador) {
  const mao = jogador.mao || []; if (!mao.length) return 0;
  let pior = 0, piorV = 999;
  mao.forEach((c, i) => { let v = c.valor; if (c.naipe === "Ouros") v += 20; if (c.nome === "Ás" && c.naipe === "Ouros") v += 30; if (v < piorV) { piorV = v; pior = i; } });
  return pior;
}

async function executarJogadaBot() {
  // A trava no Firebase impede que duas abas/clientes executem a mesma ação.
  const chave = chaveEstadoAtual();
  const liberar = await adquirirTravaAutomacao("jogada-bot", chave);
  if (!liberar) return false;
  let executou = false;
  try {
    const snap = await get(ref(db, `salas/${salaAtual}`));
    if (!snap.exists()) return;
    await atualizarEstadoLocalDaSala(snap.val());
    await new Promise(r => setTimeout(r, 700 + Math.random() * 700));
    const jVez = jogadores[jogadorAtual];
    if (!jVez || !jVez.isBot || rodadaEncerrada || !jVez.mao.length) return;
    const ator = { jogador: jVez, indice: jogadorAtual };
    const jogada = analisarJogadaBot(jVez, mesa);
    if (jogada) {
      const carta = jVez.mao[jogada.idxMao];
      const cartasMesa = jogada.idxMesa.map(i => mesa[i]).filter(Boolean);
      cartaSelecionada = jogada.idxMao;
      cartasMesaSelecionadas = [...jogada.idxMesa];
      executou = await tentarCaptura(ator, carta ? chaveCarta(carta) : null, cartasMesa.map(chaveCarta));
    } else {
      const indice = escolherDescarteBot(jVez);
      cartaSelecionada = indice;
      cartasMesaSelecionadas = [];
      executou = await descartarCarta(ator, jVez.mao[indice] ? chaveCarta(jVez.mao[indice]) : null);
    }
  } finally {
    await liberar(executou);
  }
  return executou;
}
function chaveCarta(c) { return c ? `${c.naipe}|${c.nome}|${c.valor}` : ""; }
function verificarVezDoBot() {
  if (!podeExecutarAutomacaoBots() || rodadaEncerrada || window.botJogando) return;
  const jVez = jogadores[jogadorAtual];
  if (!jVez || !jVez.isBot || !jVez.mao.length) return;
  window.botJogando = true;
  executarJogadaBot().then(executou => {
    window.botJogando = false;
    // A atualização do Firebase pode chegar enquanto botJogando ainda está
    // ativo. Se o próximo jogador também for BOT, fazemos uma nova verificação
    // depois de liberar a trava local.
    if (executou) setTimeout(verificarVezDoBot, 150);
  }).catch(e => {
    console.error("Erro na jogada do BOT:", e);
    window.botJogando = false;
  });
}
async function verificarFluxoDistribuicao() {
  if (!podeExecutarAutomacaoBots() || rodadaEncerrada || window.botDistribuindo || !jogadores.length) return;
  if (!jogadores.every(j => !j.mao || j.mao.length === 0)) return;

  // Se ainda há cartas suficientes e o distribuidor é humano, não adquirir
  // a trava automática: a distribuição deve ser iniciada pelo botão dele.
  // Isso evita que a automação concorra com o clique manual em outra aba.
  const distribuidorAtual = jogadores[indiceDistribuidor];
  if (baralho.length >= jogadores.length * 3 && distribuidorAtual && !distribuidorAtual.isBot) return;

  const chave = chaveEstadoAtual();
  window.botDistribuindo = true;
  let liberar = null, executou = false;
  try {
    liberar = await adquirirTravaAutomacao("distribuicao", chave);
    if (!liberar) return;
    const snap = await get(ref(db, `salas/${salaAtual}`));
    if (!snap.exists()) return;
    await atualizarEstadoLocalDaSala(snap.val());
    if (rodadaEncerrada || !jogadores.every(j => !j.mao || j.mao.length === 0)) return;
    await new Promise(r => setTimeout(r, 350));
    if (baralho.length < jogadores.length * 3) {
      await encerrarRodada();
      executou = true;
    } else {
      const distribuidor = jogadores[indiceDistribuidor];
      if (distribuidor?.isBot) {
        await distribuirCartas(false);
        executou = true;
      }
    }
  } catch (erro) {
    console.error("Erro no fluxo automático de distribuição:", erro);
  } finally {
    if (liberar) await liberar(executou);
    window.botDistribuindo = false;
  }
}

// ===== PRESENÇA, DESCONEXÃO E SUBSTITUIÇÃO POR BOT =====
async function configurarDesconexao() {
  if (!salaAtual || !jogadorId) return;
  const codigoSala = salaAtual;
  const idJogador = jogadorId;
  const identidade = identidadeJogador;
  const chave = `${codigoSala}/${idJogador}/${identidade}`;
  if (presencaChave === chave && presencaUnsub) return;
  if (presencaUnsub) presencaUnsub();
  presencaChave = chave;
  const jogadorRef = ref(db, `salas/${codigoSala}/jogadores/${idJogador}`);

  // O Firebase pode perder a conexão por alguns instantes. Quando ela voltar,
  // registramos novamente o onDisconnect e restauramos o jogador como online.
  presencaUnsub = onValue(ref(db, ".info/connected"), async snap => {
    if (snap.val() !== true) return;
    if (salaAtual !== codigoSala || jogadorId !== idJogador || identidadeJogador !== identidade) return;
    try {
      await onDisconnect(jogadorRef).update({ desconectado: true, online: false, ultimaVez: Date.now() });
      const atual = await get(jogadorRef);
      if (!atual.exists()) return;
      const dados = atual.val();
      if (dados.identidadeId !== identidade || dados.isBot || dados.substituidoPorBot) return;
      await update(jogadorRef, { desconectado: false, online: true, ultimaVez: Date.now() });
    } catch (e) { console.error("Não foi possível atualizar a presença:", e); }
  });
}
function observarJogadoresSaindo() {
  if (!salaAtual) return;
  if (jogadoresSaindoUnsub) return; // evita criar um listener novo a cada snapshot da sala
  jogadoresSaindoUnsub = onValue(ref(db, `salas/${salaAtual}/jogadores`), snap => {
    if (!snap.exists()) return;
    const registros = snap.val() || {};
    Object.entries(registros).forEach(([id, j]) => {
      if (!j || j.isBot || !j.desconectado || j.substituidoPorBot) {
        const timerExistente = temporizadoresDesconexao.get(id);
        if (timerExistente) { clearTimeout(timerExistente); temporizadoresDesconexao.delete(id); }
        return;
      }
      // Dá 15 segundos para a conexão se recuperar antes de converter o jogador.
      if (temporizadoresDesconexao.has(id)) return;
      const identidadeEsperada = j.identidadeId || null;
      const codigoSala = salaAtual;
      const timer = setTimeout(async () => {
        temporizadoresDesconexao.delete(id);
        try {
          const atualSnap = await get(ref(db, `salas/${codigoSala}/jogadores/${id}`));
          if (!atualSnap.exists()) return;
          const atual = atualSnap.val();
          if (!atual || atual.isBot || !atual.desconectado || atual.substituidoPorBot) return;
          if (identidadeEsperada && atual.identidadeId !== identidadeEsperada) return;
          await substituirPorBot(id, atual, codigoSala, identidadeEsperada);
        } catch (e) { console.error("Erro ao confirmar desconexão:", e); }
      }, 15000);
      temporizadoresDesconexao.set(id, timer);
    });
  });
}
async function substituirPorBot(idVaga, dadosJogador, codigoSala = salaAtual, identidadeEsperada = null) {
  // Sempre usa a sala e a vaga capturadas no início da operação; nunca depende
  // de variáveis globais que podem ser limpas quando a aba sai da partida.
  if (!codigoSala || !idVaga) return false;
  const jogadorRef = ref(db, `salas/${codigoSala}/jogadores/${idVaga}`);
  const nomeOriginal = dadosJogador.nomeOriginal || String(dadosJogador.nome || "Jogador").replace(/\s*\(Bot\)$/i, "");
  const tx = await runTransaction(jogadorRef, atual => {
    // Proteção essencial: na saída manual, só converte a vaga se a identidade
    // gravada no Firebase pertencer exatamente à aba que solicitou a saída.
    if (!atual || atual.isBot || !atual.desconectado || atual.substituidoPorBot) return;
    if (identidadeEsperada && atual.identidadeId !== identidadeEsperada) return;
    return {
      ...atual,
      id: idVaga,
      nomeOriginal,
      nome: `${nomeOriginal} (Bot)`,
      isBot: true,
      substituidoPorBot: true,
      desconectado: true,
      online: false,
      identidadeId: atual.identidadeId || dadosJogador.identidadeId || null
    };
  });
  if (tx.committed) mostrarNotificacao(`${nomeOriginal} saiu. O BOT assumiu a mesma vaga!`, "info");
  return tx.committed;
}
async function sairDaPartida() {
  if (!salaAtual || !jogadorId) return;
  if (!confirm("Deseja sair da partida? Um BOT assumirá sua vaga e você poderá retornar depois usando o código da sala.")) return;
  // Congela a identidade desta aba antes de qualquer operação assíncrona.
  const codigo = salaAtual;
  const idSaindo = jogadorId;
  const identidadeSaindo = identidadeJogador;
  const jogadorRef = ref(db, `salas/${codigo}/jogadores/${idSaindo}`);
  try {
    const antes = await get(jogadorRef);
    if (!antes.exists()) throw new Error("A vaga deste jogador não foi encontrada.");
    const dadosAntes = antes.val();
    // Se o ID da aba apontar para outro participante, aborta em vez de
    // transformar incorretamente esse participante em BOT.
    if (dadosAntes.identidadeId !== identidadeSaindo) {
      throw new Error("A identidade desta aba não corresponde à vaga selecionada. A saída foi cancelada por segurança.");
    }
    if (presencaUnsub) { presencaUnsub(); presencaUnsub = null; presencaChave = null; }
    await update(jogadorRef, { desconectado: true, online: false, ultimaVez: Date.now() });
    const snap = await get(jogadorRef);
    if (snap.exists()) {
      const convertido = await substituirPorBot(idSaindo, snap.val(), codigo, identidadeSaindo);
      if (!convertido) throw new Error("Não foi possível confirmar a substituição da sua própria vaga por BOT.");
    }
  } catch (e) {
    console.error("Erro ao sair da partida:", e);
    mostrarNotificacao(e.message || "Não foi possível registrar sua saída. Verifique a conexão.", "erro");
    return;
  }
  if (salaUnsub) { salaUnsub(); salaUnsub = null; }
  if (jogadoresSaindoUnsub) { jogadoresSaindoUnsub(); jogadoresSaindoUnsub = null; }
  if (chatUnsub) { chatUnsub(); chatUnsub = null; }
  document.getElementById("chat-container").style.display = "none";
  sessionStorage.removeItem("escopa_sala");
  sessionStorage.removeItem("escopa_jogadorId");
  sessionStorage.removeItem("escopa_criadorId");
  // Não apagar chaves antigas do localStorage: ele é compartilhado entre abas.
  salaAtual = null; jogadorId = null; criadorId = null;
  document.getElementById("tela-lobby").style.display = "none";
  document.getElementById("tela-home").style.display = "flex";
  mostrarNotificacao("Você saiu. Sua vaga e suas cartas foram preservadas pelo BOT.", "sucesso");
}

// ===== CRIAR SALA =====
document.getElementById("btn-criar-sala").addEventListener("click", async () => {
  const nomeSalvo = localStorage.getItem("escopa_nome_jogador");
  const nome = prompt("Qual seu nome? (Jogador 1)", nomeSalvo || "");
  if (nome === null) return;
  const nomeFinal = nome.trim() || "Jogador 1";
  localStorage.setItem("escopa_nome_jogador", nomeFinal);

  const modo = prompt(`Como quer jogar?

1 - Jogar com BOTS (sozinho)
2 - Convidar AMIGOS

Digite 1 ou 2:`, "2");

  if (modo === "1") {
    const numBots = parseInt(prompt("Quantos bots? (1 a 3):", "1")) || 1;
    await criarSalaComBots(nomeFinal, Math.min(3, Math.max(1, numBots)));
  } else {
    await criarSalaMultiplayer(nomeFinal);
  }
});

function tratarErroCriacaoSala(erro) {
  console.error("[FIREBASE] Falha ao criar sala:", erro);
  const codigo = erro?.code || "erro-desconhecido";
  let orientacao = "Não foi possível gravar a sala no Firebase. Verifique sua conexão e as regras do Realtime Database.";
  if (codigo.includes("permission-denied") || codigo.includes("PERMISSION_DENIED")) {
    orientacao = "O Firebase recusou a gravação (PERMISSION_DENIED). É necessário conferir as regras de acesso do Realtime Database.";
  } else if (codigo.includes("network") || codigo.includes("unavailable")) {
    orientacao = "O Firebase não conseguiu se conectar. Verifique a internet e tente novamente.";
  }
  alert(`${orientacao}\n\nDetalhe: ${erro?.message || codigo}`);
  salaAtual = null; jogadorId = null; criadorId = null; modoBotsLocal = false;
  ["escopa_sala", "escopa_jogadorId", "escopa_criadorId"].forEach((k) => sessionStorage.removeItem(k));
  document.getElementById("tela-lobby").style.display = "flex";
  const inicial = document.getElementById("tela-inicial");
  if (inicial && !document.getElementById("btn-criar-sala")) {
    inicial.innerHTML = '<h2>Bem-vindo!</h2><div class="opcoes-inicio"><button id="btn-criar-sala" type="button">CRIAR NOVA SALA</button><div class="separador">OU</div><div class="entrar-sala"><input type="text" id="codigo-sala" placeholder="Código da sala (ex: ABC123)"/><button id="btn-entrar-sala" type="button">ENTRAR NA SALA</button></div></div>';
    // Recarrega apenas a página para religar os eventos originais com segurança.
    location.reload();
  }
}

async function criarSalaMultiplayer(nomeFinal) {
  salaAtual = gerarCodigoSala(); jogadorId = gerarIdJogador(); criadorId = jogadorId; salvarSessao();
  try {
    await set(ref(db, "salas/" + salaAtual), { criadoEm: Date.now(), estado: "aguardando", jogadores: {}, criadorId, baralho: [], mesa: [], distribuicoes: 0, jogadorAtual: 0, limitePartida: 20, indiceDistribuidor: 0, proximoDistribuidor: null, ultimoCapturador: null, rodadaEncerrada: false, vencedorPartida: null });
    await set(ref(db, `salas/${salaAtual}/jogadores/${jogadorId}`), { id: jogadorId, nome: nomeFinal, numeroJogador: 1, isBot: false, identidadeId: identidadeJogador, online: true, desconectado: false, mao: [], capturadas: [], escopas: 0, pontosRodada: 0, pontos: 0 });
    mostrarTelaEspera(salaAtual); observarSala(salaAtual); iniciarChat(salaAtual); await configurarDesconexao();
  } catch (erro) { tratarErroCriacaoSala(erro); }
}

async function criarSalaComBots(nomeJogador, numBots) {
  salaAtual = gerarCodigoSala(); jogadorId = gerarIdJogador(); criadorId = jogadorId; modoBotsLocal = true; salvarSessao();
  const nomesBot = ["Bot Celo", "Bot Ana", "Bot MCC", "Bot Zé"];
  try {
  await set(ref(db, "salas/" + salaAtual), { criadoEm: Date.now(), estado: "aguardando", jogadores: {}, criadorId, baralho: [], mesa: [], distribuicoes: 0, jogadorAtual: 0, limitePartida: 20, indiceDistribuidor: 0, proximoDistribuidor: null, ultimoCapturador: null, rodadaEncerrada: false, vencedorPartida: null, modoBot: true });
  const up = {};
  up[`salas/${salaAtual}/jogadores/${jogadorId}`] = { id: jogadorId, nome: nomeJogador, numeroJogador: 1, isBot: false, identidadeId: identidadeJogador, online: true, desconectado: false, mao: [], capturadas: [], escopas: 0, pontosRodada: 0, pontos: 0 };
  for (let i = 0; i < numBots; i++) {
    const botId = "bot_" + Math.random().toString(36).slice(2, 9);
    up[`salas/${salaAtual}/jogadores/${botId}`] = { id: botId, nome: nomesBot[i % nomesBot.length], numeroJogador: i + 2, isBot: true, mao: [], capturadas: [], escopas: 0, pontosRodada: 0, pontos: 0 };
  }
  await update(ref(db), up);
  mostrarNotificacao(`Sala criada com ${numBots} bot(s)!`, "sucesso");
  mostrarTelaEspera(salaAtual);
  observarSala(salaAtual);
  iniciarChat(salaAtual);
  await configurarDesconexao();
  // O criador inicia a partida manualmente.
  } catch (erro) { tratarErroCriacaoSala(erro); }
}

document.getElementById("btn-entrar-sala").addEventListener("click", () => { const c = document.getElementById("codigo-sala").value.trim().toUpperCase(); if (!c) return alert("Digite o código!"); entrarNaSala(c); });
async function entrarNaSala(codigo, viaConvite = false) {
  codigo = String(codigo || "").trim().toUpperCase();
  const snap = await get(ref(db, "salas/" + codigo));
  if (!snap.exists()) return alert("Sala não encontrada!");
  const dados = snap.val();
  const registros = dados.jogadores || {};
  const ids = Object.keys(registros);
  // Link de convite representa uma nova sessão de jogador, mesmo no mesmo navegador.
  const idSalvo = viaConvite ? null : (jogadorId || localStorage.getItem("escopa_jogadorId"));
  let vaga = idSalvo && registros[idSalvo] ? { id: idSalvo, jogador: registros[idSalvo] } : null;

  // Primeiro tenta recuperar pelo identificador persistente deste navegador.
  if (!viaConvite && !vaga) {
    const porIdentidade = Object.entries(registros).find(([id, j]) => j && j.identidadeId === identidadeJogador);
    if (porIdentidade) vaga = { id: porIdentidade[0], jogador: porIdentidade[1] };
  }

  let nomeFinal = "";
  if (viaConvite) {
    // Nunca reaproveita automaticamente a identidade da aba que criou a sala.
    const nomeDigitado = prompt("Qual seu nome?", "");
    if (nomeDigitado === null) return;
    nomeFinal = nomeDigitado.trim();
    if (!nomeFinal) return alert("Digite seu nome para entrar na sala.");
  } else if (!vaga) {
    const nomeDigitado = prompt("Qual seu nome? Para recuperar sua vaga, use o mesmo nome da partida.", localStorage.getItem("escopa_nome_jogador") || "");
    if (nomeDigitado === null) return;
    nomeFinal = nomeDigitado.trim() || `Jogador ${ids.length + 1}`;
  }

  const normalizarNome = n => String(n || "").replace(/\s*\(Bot\)$/i, "").trim().toLocaleLowerCase("pt-BR");

  // Primeiro, recupera uma vaga que pertença ao mesmo nome (BOT ou humano desconectado).
  if (!vaga && nomeFinal) {
    const candidata = Object.entries(registros).find(([id, j]) => j &&
      (j.isBot || j.desconectado || j.online === false) &&
      normalizarNome(j.nomeOriginal || j.nome) === normalizarNome(nomeFinal));
    if (candidata) vaga = { id: candidata[0], jogador: candidata[1] };
  }

  // Partida em andamento: se não houver vaga anterior com esse nome,
  // o convidado assume o primeiro BOT livre, preservando ID, posição e cartas.
  if (!vaga && dados.estado === "jogando" && viaConvite) {
    const botLivre = Object.entries(registros)
      .filter(([id, j]) => j && j.isBot === true)
      .sort((a, b) => (Number(a[1].numeroJogador) || 99) - (Number(b[1].numeroJogador) || 99))[0];
    if (botLivre) vaga = { id: botLivre[0], jogador: botLivre[1] };
  }

  // Reentrada ou substituição de BOT: atualizar o mesmo registro sem zerar estado da vaga.
  if (vaga) {
    const nomeDaVaga = String(nomeFinal || vaga.jogador.nomeOriginal || vaga.jogador.nome || "Jogador").replace(/\s*\(Bot\)$/i, "").trim();
    jogadorId = vaga.id;
    salaAtual = codigo;
    criadorId = dados.criadorId || ids[0] || null;
    localStorage.setItem("escopa_nome_jogador", nomeDaVaga);
    salvarSessao();
    await update(ref(db, `salas/${codigo}/jogadores/${vaga.id}`), {
      id: vaga.id, nome: nomeDaVaga, nomeOriginal: null, isBot: false,
      substituidoPorBot: false, desconectado: false, online: true,
      identidadeId: identidadeJogador, ultimaVez: Date.now()
    });
    mostrarTelaEspera(codigo); observarSala(codigo); iniciarChat(codigo); await configurarDesconexao();
    mostrarNotificacao("Você ocupou a vaga existente. Cartas, pontuação e posição foram preservadas.", "sucesso");
    return;
  }

  // Só permite criar uma vaga nova antes do início da partida.
  if (dados.estado !== "aguardando") return alert("A partida já começou e não há BOT disponível para substituir.");
  if (ids.length >= 4) return alert("Sala cheia!");
  const nome = nomeFinal || prompt(`Qual seu nome? (Jogador ${ids.length + 1})`, localStorage.getItem("escopa_nome_jogador") || "");
  if (nome === null) return;
  nomeFinal = String(nome).trim() || `Jogador ${ids.length + 1}`;
  const nomesExistentes = Object.values(registros).map(j => String(j.nomeOriginal || j.nome || "").replace(/\s*\(Bot\)$/i, "").trim().toLowerCase());
  if (nomesExistentes.includes(nomeFinal.toLowerCase())) return alert("Esse nome já está vinculado a uma vaga. Digite o mesmo nome para recuperar a vaga ou escolha outro.");
  localStorage.setItem("escopa_nome_jogador", nomeFinal);
  salaAtual = codigo; criadorId = dados.criadorId || ids[0]; jogadorId = gerarIdJogador(); salvarSessao();
  const numero = Math.max(0, ...Object.values(registros).map(j => Number(j?.numeroJogador) || 0)) + 1;
  await set(ref(db, `salas/${codigo}/jogadores/${jogadorId}`), { id: jogadorId, nome: nomeFinal, numeroJogador: numero, isBot: false, identidadeId: identidadeJogador, online: true, desconectado: false, mao: [], capturadas: [], escopas: 0, pontosRodada: 0, pontos: 0 });
  mostrarTelaEspera(codigo); observarSala(codigo); await configurarDesconexao(); iniciarChat(codigo);
}

const codigoURL = conviteNaURL;
if (codigoURL) {
  // Link de convite sempre abre uma identidade independente nesta aba.
  salaAtual = null; jogadorId = null; criadorId = null;
  sessionStorage.removeItem("escopa_sala");
  sessionStorage.removeItem("escopa_jogadorId");
  sessionStorage.removeItem("escopa_criadorId");
  entrarNaSala(codigoURL.toUpperCase(), true).catch(e => { console.error(e); alert("Não foi possível entrar na sala. Verifique a conexão e tente novamente."); });
} else if (salaAtual && jogadorId) {
  entrarNaSala(salaAtual).catch(e => { console.error(e); sessionStorage.removeItem("escopa_sala"); });
}

function mostrarLobby() { document.getElementById("tela-home").style.display = "none"; document.getElementById("tela-lobby").style.display = "flex"; }
async function voltarHome() {
  if (salaAtual && getMeuJogador()) {
    await sairDaPartida();
    // Só retorna à central se a saída tiver sido confirmada e concluída.
    if (salaAtual) return;
  }
  window.location.href = "../index.html";
}
document.getElementById("btn-voltar").addEventListener("click", voltarHome);

function mostrarTelaEspera(codigo) {
  mostrarLobby();
  const link = location.origin + location.pathname + "?sala=" + codigo;
  document.getElementById("tela-inicial").innerHTML = `<h2>Sala: ${codigo}</h2><p>Aguardando jogadores... (mínimo 2, máximo 4)</p><div id="lista-jogadores-espera"></div>${ehCriador() ? `<div class="configuracoes-sala"><label for="limite-partida-sala">Limite de pontos:</label><input type="number" id="limite-partida-sala" value="20" min="1" max="100"></div><button id="btn-iniciar-jogo" style="display:none">INICIAR JOGO</button><p><strong>Link da sala:</strong><br><input type="text" id="link-sala" readonly value="${link}"><div class="botoes-compartilhar"><button id="btn-copiar-link" type="button">📋 COPIAR</button><button id="btn-whatsapp" type="button">📱 WHATSAPP</button></div></p>` : `<p style="color:#f5d778">Aguardando o criador iniciar...</p>`}`;
  if (ehCriador()) {
    document.getElementById("btn-copiar-link").addEventListener("click", () => {
      const l = document.getElementById("link-sala").value;
      const btn = document.getElementById("btn-copiar-link");
      const ok = () => { btn.textContent = "✅ COPIADO!"; setTimeout(() => (btn.textContent = "📋 COPIAR"), 2000); somClique(); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(l).then(ok).catch(() => copiarFallback(l));
      else copiarFallback(l);
    });
    document.getElementById("btn-whatsapp").addEventListener("click", () => {
      const l = document.getElementById("link-sala").value;
      window.open(`https://wa.me/?text=${encodeURIComponent(`🃏 Bora jogar Escopa de 15? ${l}`)}`, "_blank");
    });
    document.getElementById("btn-iniciar-jogo").addEventListener("click", iniciarJogo);
  }
}

function observarSala(codigo) {
  if (salaUnsub) { salaUnsub(); salaUnsub = null; }
  if (jogadoresSaindoUnsub) { jogadoresSaindoUnsub(); jogadoresSaindoUnsub = null; }
  temporizadoresDesconexao.forEach(timer => clearTimeout(timer));
  temporizadoresDesconexao.clear();
  salaUnsub = onValue(ref(db, "salas/" + codigo), (snap) => {
    const dados = snap.val(); if (!dados) return;
    const antes = jogadores.length;
    jogadores = normalizarListaJogadores(dados.jogadores || {});
    if (dados.criadorId) criadorId = dados.criadorId;
    modoBotsLocal = !!dados.modoBot;
    if (antes > 0 && jogadores.length > antes) mostrarNotificacao("Um jogador entrou na sala!", "sucesso");
    numeroJogadoresAnterior = jogadores.length;
    if (dados.estado === "jogando") observarJogadoresSaindo();
    const lista = document.getElementById("lista-jogadores-espera");
    if (lista) {
      lista.innerHTML = jogadores.map(j => `<div class="cartao-jogador"><strong>${escapeHtml(j.nome)}${j.id === jogadorId ? " (você)" : ""}</strong>${j.isBot ? '<span class="status-jogador">🤖 Bot</span>' : '<span class="status-jogador">Conectado ✓</span>'}</div>`).join("");
      const b = document.getElementById("btn-iniciar-jogo");
      if (b && ehCriador()) b.style.display = jogadores.length >= 2 ? "block" : "none";
    }
    if (dados.estado !== "jogando") return;
    atualizarEstadoLocalDaSala(dados);
    if (dados.ultimaJogada?.timestamp > ultimaJogadaVista) mostrarAnimacaoJogada(dados.ultimaJogada);
    limparOverlayVencido();
    if (rodadaEncerrada) {
      const chaveResultado = `${partidaId}:${proximoDistribuidor}`;
      if (resultadoExibidoParaPartida !== chaveResultado) {
        resultadoExibidoParaPartida = chaveResultado;
        mostrarResultadoRodada();
      }
    } else {
      resultadoExibidoParaPartida = null;
      renderizarTela();
      verificarVezDoBot();
    }
  });
}

function iniciarJogo() {
  historicoPartidaSalvo = false;
  partidaId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  if (!ehCriador()) return alert("Somente o criador!");
  if (jogadores.length < 2) return alert("Precisa de 2+ jogadores!");
  const limite = Number(document.getElementById("limite-partida-sala")?.value) || 20;
  indiceDistribuidor = Math.floor(Math.random() * jogadores.length);
  criarBaralho(); mesa = []; ultimoCapturador = null;
  jogadores.forEach((j) => { j.mao = []; j.capturadas = []; j.escopas = 0; j.pontosRodada = 0; j.pontos = 0; });
  for (let i = 0; i < 4; i++) mesa.push(baralho.pop());
  if (mesa.reduce((t, c) => t + c.valor, 0) === 15) { jogadores[indiceDistribuidor].capturadas.push(...mesa); jogadores[indiceDistribuidor].escopas++; ultimoCapturador = indiceDistribuidor; mesa = []; }
  for (let i = 1; i <= jogadores.length; i++) { const ind = (indiceDistribuidor + i) % jogadores.length; for (let c = 0; c < 3; c++) jogadores[ind].mao.push(baralho.pop()); }
  distribuicoes = 1; jogadorAtual = (indiceDistribuidor + 1) % jogadores.length;
  cartaSelecionada = null; cartasMesaSelecionadas = [];
  update(ref(db, "salas/" + salaAtual), { estado: "jogando", partidaId, limitePartida: limite, indiceDistribuidor, jogadorAtual, baralho, mesa, distribuicoes, versaoEstado: 1, jogadores: Object.fromEntries(jogadores.map((j) => [j.id, j])) })
    .then(() => { renderizarTela(); registrarJogada("distribuicao", [], "Sistema", `🎴 ${jogadores[indiceDistribuidor].nome} distribuiu`); })
    .catch((e) => { console.error(e); alert("Erro ao iniciar!"); });
}

async function distribuirCartas(inicio = false) {
  if (rodadaEncerrada) return false;
  if (inicio) {
    mesa = []; ultimoCapturador = null;
    jogadores.forEach(j => { j.mao = []; j.capturadas = []; j.escopas = 0; j.pontosRodada = 0; });
    for (let i = 0; i < 4; i++) mesa.push(baralho.pop());
    if (mesa.reduce((t, c) => t + c.valor, 0) === 15) { jogadores[indiceDistribuidor].capturadas.push(...mesa); jogadores[indiceDistribuidor].escopas++; ultimoCapturador = indiceDistribuidor; mesa = []; }
  } else {
    if (!jogadores.every(j => !j.mao || j.mao.length === 0)) return false;
    if (baralho.length < jogadores.length * 3) { await encerrarRodada(); return false; }
  }
  jogadores.forEach(j => { j.mao = []; });
  for (let i = 1; i <= jogadores.length; i++) { const ind = (indiceDistribuidor + i) % jogadores.length; for (let c = 0; c < 3; c++) jogadores[ind].mao.push(baralho.pop()); }
  distribuicoes++; jogadorAtual = (indiceDistribuidor + 1) % jogadores.length;
  cartaSelecionada = null; cartasMesaSelecionadas = [];
  await salvarEstadoJogo(); renderizarTela();
  return true;
}
async function salvarEstadoJogo() {
  versaoEstado = (Number(versaoEstado) || 0) + 1;
  const mapaJogadores = Object.fromEntries(jogadores.map(j => [j.id, j]));
  return update(ref(db, "salas/" + salaAtual), { jogadores: mapaJogadores, baralho, mesa, distribuicoes, jogadorAtual, indiceDistribuidor, proximoDistribuidor, ultimoCapturador, rodadaEncerrada, vencedorPartida, resultadoRodada, versaoEstado });
}

function renderizarTela() {
  mostrarLobby();
  const meu = getMeuJogador();
  if (!meu) { document.getElementById("tela-inicial").innerHTML = '<h2>⚠️ Erro</h2><button onclick="location.reload()">Recarregar</button>'; return; }
  const jogador = meu.jogador;
  const todosSemCartas = jogadores.every((j) => !j.mao || j.mao.length === 0);
  const ehMinhaVez = jogadorAtual === meu.indice;
  const ehDistribuidor = meu.indice === indiceDistribuidor;
  const ord = [...jogadores].sort((a, b) => (Number(b.pontos) || 0) - (Number(a.pontos) || 0) || a.numeroJogador - b.numeroJogador);
  document.getElementById("tela-inicial").innerHTML = `<div class="mesa-jogo"><div class="area-superior"><div class="info-partida"><strong>ESCOPA DE 15</strong> • Sala: ${salaAtual} • Limite: ${limitePartida} pts <button id="btn-sair-partida" type="button" class="btn-acao">🚪 SAIR DA PARTIDA</button></div><div class="placar-jogadores">${ord.map((j) => { const ind = jogadores.findIndex((x) => x.id === j.id); const d = ind === indiceDistribuidor; const v = ind === jogadorAtual && !todosSemCartas; return `<div class="cartao-jogador ${v ? "jogador-da-vez" : ""} ${d ? "distribuidor" : ""}"><strong>${j.nome}${j.id === jogadorId ? " (você)" : ""}</strong><span class="pontos-jogador">${j.pontos || 0} pts</span>${d ? '<span class="indicador-distribuidor">DISTRIBUIDOR</span>' : ""}${v ? '<span class="indicador-vez">VEZ</span>' : ""}</div>`; }).join("")}</div></div><div class="area-central"><div class="cartas cartas-mesa">${mesa.length ? mesa.map((c, i) => mostrarCarta(c, i, "mesa")).join("") : '<em style="color:#f5d778">Mesa vazia</em>'}</div><div class="area-baralho"><div class="monte-cartas">${baralho.length ? mostrarVersoCarta() : ""}</div><div class="info-baralho"><strong>BARALHO</strong><br>${baralho.length} cartas<br>Dist. #${distribuicoes}</div></div></div><div class="area-inferior">${todosSemCartas ? `<div class="aviso-distribuir"><span>${baralho.length < jogadores.length * 3 ? "🏁 Baralho esgotado!" : "Todos terminaram!"}</span>${baralho.length >= jogadores.length * 3 ? (ehDistribuidor ? '<button id="btn-distribuir">DISTRIBUIR PRÓXIMAS CARTAS</button>' : `<em>Aguardando ${jogadores[indiceDistribuidor].nome}...</em>`) : "<em>Calculando...</em>"}</div>` : `<div class="controles-jogador">${ehMinhaVez ? '<button id="btn-capturar">CONFIRMAR CAPTURA</button><button id="btn-descartar">DESCARTAR CARTA</button>' : ""}<div class="cartas cartas-mao">${(jogador.mao || []).map((c, i) => mostrarCarta(c, i, "mao")).join("")}</div>${ehMinhaVez ? "" : `<em>Aguardando ${jogadores[jogadorAtual]?.nome || "..."}</em>`}</div><div class="turno-atual">Vez de: <strong>${jogadores[jogadorAtual]?.nome || "..."}</strong></div>`}</div></div>`;
  anexarEventos(ehMinhaVez, ehDistribuidor);
  document.getElementById("btn-sair-partida")?.addEventListener("click", sairDaPartida);
  verificarFluxoDistribuicao();
}

function anexarEventos(ehMinhaVez, ehDistribuidor) {
  document.querySelectorAll(".carta[data-origem='mao'], .carta[data-origem='mesa']").forEach((el) => el.replaceWith(el.cloneNode(true)));
  if (ehMinhaVez) {
    document.querySelectorAll(".carta[data-origem='mao']").forEach((el) => el.addEventListener("click", () => { cartaSelecionada = Number(el.dataset.indice); cartasMesaSelecionadas = []; renderizarTela(); }));
    document.querySelectorAll(".carta[data-origem='mesa']").forEach((el) => el.addEventListener("click", () => { const i = Number(el.dataset.indice); cartasMesaSelecionadas = cartasMesaSelecionadas.includes(i) ? cartasMesaSelecionadas.filter((x) => x !== i) : [...cartasMesaSelecionadas, i]; renderizarTela(); }));
    document.getElementById("btn-capturar")?.addEventListener("click", tentarCaptura);
    document.getElementById("btn-descartar")?.addEventListener("click", descartarCarta);
  }
  document.getElementById("btn-distribuir")?.addEventListener("click", () => { if (ehDistribuidor) distribuirManualComTrava(); });
}

async function distribuirManualComTrava() {
  const botao = document.getElementById("btn-distribuir");
  if (botao) { botao.disabled = true; botao.textContent = "DISTRIBUINDO..."; }
  let liberar = null;
  let executou = false;
  try {
    const chave = chaveEstadoAtual();
    liberar = await adquirirTravaAutomacao("distribuicao-manual", chave);
    if (!liberar) {
      mostrarNotificacao("A distribuição está sendo processada. Aguarde alguns segundos e tente novamente.", "info");
      return;
    }
    const snap = await get(ref(db, `salas/${salaAtual}`));
    if (!snap.exists()) {
      mostrarNotificacao("Não foi possível localizar a sala.", "erro");
      return;
    }
    await atualizarEstadoLocalDaSala(snap.val());
    const meu = getMeuJogador();
    if (!meu || meu.indice !== indiceDistribuidor) {
      mostrarNotificacao("Somente o distribuidor atual pode distribuir as cartas.", "info");
      return;
    }
    if (rodadaEncerrada || !jogadores.every(j => !j.mao || j.mao.length === 0)) {
      mostrarNotificacao("A distribuição não está disponível neste momento. Atualizando a mesa...", "info");
      renderizarTela();
      return;
    }
    executou = await distribuirCartas(false);
    if (!executou) mostrarNotificacao("Não foi possível distribuir. Confira o baralho e tente novamente.", "erro");
  } catch (erro) {
    console.error("Erro ao distribuir próximas cartas:", erro);
    mostrarNotificacao("Ocorreu um erro ao distribuir. Abra o Console (F12) para ver os detalhes.", "erro");
  } finally {
    if (liberar) await liberar(executou);
    const botaoAtual = document.getElementById("btn-distribuir");
    if (botaoAtual) { botaoAtual.disabled = false; botaoAtual.textContent = "DISTRIBUIR PRÓXIMAS CARTAS"; }
  }
}

async function descartarCarta(ator = null, cartaEsperada = null) {
  const meu = (ator && ator.jogador) ? ator : getMeuJogador();
  if (!meu || jogadorAtual !== meu.indice || rodadaEncerrada) return false;
  const jogador = meu.jogador;
  let indice = cartaEsperada ? jogador.mao.findIndex(c => chaveCarta(c) === cartaEsperada) : cartaSelecionada;
  const carta = jogador.mao[indice];
  if (!carta || (cartaEsperada && chaveCarta(carta) !== cartaEsperada)) { if (!ator) { alert("Carta não encontrada! Selecione novamente."); somErro(); } return false; }
  mesa.push(carta); jogador.mao.splice(indice, 1);
  cartaSelecionada = null; cartasMesaSelecionadas = [];
  jogadorAtual = (jogadorAtual + 1) % jogadores.length;
  await salvarEstadoJogo(); renderizarTela();
  await registrarJogada("descarte", [carta], jogador.nome, "descartou");
  return true;
}
async function tentarCaptura(ator = null, cartaEsperada = null, mesaEsperada = null) {
  const meu = (ator && ator.jogador) ? ator : getMeuJogador();
  if (!meu || jogadorAtual !== meu.indice || rodadaEncerrada) return false;
  const jogador = meu.jogador;
  const indiceMao = cartaEsperada ? jogador.mao.findIndex(c => chaveCarta(c) === cartaEsperada) : cartaSelecionada;
  const cartaMao = jogador.mao[indiceMao];
  if (!cartaMao || (cartaEsperada && chaveCarta(cartaMao) !== cartaEsperada)) { if (!ator) { alert("Carta não encontrada! Selecione novamente."); somErro(); } return false; }
  const indicesMesa = mesaEsperada ? mesaEsperada.map(k => mesa.findIndex(c => chaveCarta(c) === k)) : [...cartasMesaSelecionadas];
  if (!indicesMesa.length || indicesMesa.some(i => i < 0)) return false;
  const sel = indicesMesa.map(i => mesa[i]);
  const soma = sel.reduce((t, c) => t + c.valor, 0);
  if (cartaMao.valor + soma !== 15) { if (!ator) { alert(`Inválido! ${cartaMao.valor}+${soma}=${cartaMao.valor + soma}`); somErro(); } return false; }
  jogador.capturadas.push(cartaMao, ...sel);
  jogador.mao.splice(indiceMao, 1);
  indicesMesa.sort((a,b) => b-a).forEach(i => mesa.splice(i, 1));
  ultimoCapturador = meu.indice;
  const escopa = mesa.length === 0;
  if (escopa) jogador.escopas++;
  cartaSelecionada = null; cartasMesaSelecionadas = [];
  jogadorAtual = (jogadorAtual + 1) % jogadores.length;
  await salvarEstadoJogo(); renderizarTela();
  await registrarJogada(escopa ? "escopa" : "captura", [cartaMao, ...sel], jogador.nome, escopa ? "🎯 ESCOPA!" : "✓ CAPTUROU 15!");
  return true;
}

async function encerrarRodada() {
  if (rodadaEncerrada) return;
  rodadaEncerrada = true;

  // ✅ CORREÇÃO 2a: quem capturou por último leva as cartas restantes da mesa
  if (mesa.length > 0 && ultimoCapturador !== null && jogadores[ultimoCapturador]) {
    jogadores[ultimoCapturador].capturadas.push(...mesa);
    mesa = [];
  }

  proximoDistribuidor = (indiceDistribuidor + 1) % jogadores.length;
  await calcularPontuacao();
  mostrarResultadoRodada();
}
async function calcularPontuacao() {
  const est = jogadores.map((j) => {
    const cap = j.capturadas || [];
    return {
      id: j.id,
      nome: j.nome,
      ouros: cap.filter((c) => c.naipe === "Ouros").length,
      totalCartas: cap.length,
      setes: cap.filter((c) => c.valor === 7).length,
      pontoEscopas: j.escopas || 0,
      pontoMaiorOuros: 0,
      pontoMaiorCartas: 0,
      pontoMaiorSetes: 0,
      pontoAsOuros: cap.some((c) => c.nome === "Ás" && c.naipe === "Ouros") ? 1 : 0,
      pontoSeteOuros: cap.some((c) => c.valor === 7 && c.naipe === "Ouros") ? 1 : 0,
      pontoReiOuros: cap.some((c) => c.nome === "Rei" && c.naipe === "Ouros") ? 1 : 0,
      pontosRodada: 0,
    };
  });
  [["ouros", "pontoMaiorOuros"], ["totalCartas", "pontoMaiorCartas"], ["setes", "pontoMaiorSetes"]].forEach(([campo, ponto]) => {
    const mx = Math.max(...est.map((j) => j[campo]));
    const g = est.filter((j) => j[campo] === mx);
    if (g.length === 1) g[0][ponto] = 1;
  });
  est.forEach((j) => {
    j.pontosRodada = j.pontoEscopas + j.pontoMaiorOuros + j.pontoMaiorCartas + j.pontoMaiorSetes + j.pontoAsOuros + j.pontoSeteOuros + j.pontoReiOuros;
  });
  est.forEach((e) => {
    const j = jogadores.find((x) => x.id === e.id);
    if (j) { j.pontosRodada = e.pontosRodada; j.pontos = (j.pontos || 0) + e.pontosRodada; }
  });
  resultadoRodada = est;
  const classif = jogadores.filter((j) => j.pontos >= limitePartida);
  if (classif.length) { const mx = Math.max(...classif.map((j) => j.pontos)); const mel = classif.filter((j) => j.pontos === mx); vencedorPartida = mel.length === 1 ? mel[0].nome : "EMPATE"; } else vencedorPartida = null;
  rodadaEncerrada = true; await salvarEstadoJogo();
  if (vencedorPartida !== null) {
    salvarHistorico();
    if (vencedorPartida !== "EMPATE") atualizarRanking();
  }
}
async function salvarHistorico() {
  if (vencedorPartida === null || historicoPartidaSalvo || !salaAtual) return;
  if (!partidaId) {
    console.error("Não foi possível identificar a partida para gravar o histórico.");
    mostrarNotificacao("Identificador da partida ausente; histórico não gravado.", "erro");
    return;
  }

  historicoPartidaSalvo = true;
  const partida = {
    id: partidaId,
    data: new Date().toLocaleString("pt-BR", {
      day: "2-digit", month: "2-digit", year: "numeric",
      hour: "2-digit", minute: "2-digit"
    }),
    timestamp: Date.now(),
    sala: salaAtual,
    vencedor: vencedorPartida,
    limite: limitePartida,
    jogadores: jogadores.map((j) => ({
      nome: j.nome,
      pontos: Number(j.pontos) || 0,
      escopas: Number(j.escopas) || 0
    })),
    rodadas: distribuicoes
  };

  try {
    // O mesmo ID é compartilhado por todos os participantes; assim, a partida
    // não é duplicada e partidas diferentes nunca sobrescrevem umas às outras.
    await set(ref(db, `historico/${salaAtual}/${partidaId}`), partida);
    console.info("Partida gravada no histórico:", partidaId);
  } catch (e) {
    historicoPartidaSalvo = false;
    console.error("Erro ao gravar histórico:", e);
    mostrarNotificacao("Não foi possível gravar o histórico desta partida.", "erro");
  }
}
function atualizarRanking() {
  jogadores.forEach((j) => {
    const r = ref(db, "ranking/" + j.id);
    get(r).then((snap) => {
      const d = snap.exists() ? snap.val() : { id: j.id, nome: j.nome, vitorias: 0, partidas: 0, escopas: 0, pontos: 0 };
      d.nome = j.nome; d.partidas++; if (j.nome === vencedorPartida) d.vitorias++; d.escopas += j.escopas || 0; d.pontos += j.pontos || 0;
      update(r, d);
    });
  });
}
function mostrarResultadoRodada() {
  document.getElementById("tela-inicial").innerHTML = `<div class="tela-resultado"><div class="resultado-header"><h1 class="resultado-titulo">${vencedorPartida === null ? "🎴 Fim da Rodada" : vencedorPartida === "EMPATE" ? "🤝 Empate!" : "🏆 Vitória!"}</h1>${vencedorPartida && vencedorPartida !== "EMPATE" ? `<h2 class="resultado-vencedor">${vencedorPartida} venceu!</h2>` : ""}</div><div class="resultado-placar"><h3>📊 Pontuação da rodada</h3><div class="placar-cards">${jogadores.map((j) => { const r = resultadoRodada.find((x) => x.id === j.id) || {}; return `<div class="placar-card"><div class="placar-nome">${j.nome}</div><div class="placar-pontos">${r.pontosRodada || 0} pts</div><div class="quantidade-cartas">🃏 Cartas capturadas: <strong>${r.totalCartas || 0}</strong> • Ouros: <strong>${r.ouros || 0}</strong> • Setes: <strong>${r.setes || 0}</strong></div><div class="placar-detalhes"><div class="detalhe"><span>Escopas</span><strong>${r.pontoEscopas || 0}</strong></div><div class="detalhe"><span>Mais Ouros</span><strong>${r.pontoMaiorOuros || 0}</strong></div><div class="detalhe"><span>Mais Cartas</span><strong>${r.pontoMaiorCartas || 0}</strong></div><div class="detalhe"><span>Mais Setes</span><strong>${r.pontoMaiorSetes || 0}</strong></div><div class="detalhe"><span>Ás ♦</span><strong>${r.pontoAsOuros || 0}</strong></div><div class="detalhe"><span>7 ♦</span><strong>${r.pontoSeteOuros || 0}</strong></div><div class="detalhe"><span>Rei ♦</span><strong>${r.pontoReiOuros || 0}</strong></div></div></div>`; }).join("")}</div></div><div class="resultado-acumulado"><h3>🏅 Placar acumulado</h3><div class="acumulado-lista">${[...jogadores].sort((a, b) => (Number(b.pontos) || 0) - (Number(a.pontos) || 0) || a.numeroJogador - b.numeroJogador).map((j) => `<div class="acumulado-item"><span class="acumulado-nome">${j.nome}</span><span class="acumulado-total">${j.pontos || 0} pts</span></div>`).join("")}</div><div class="limite-info">Limite: ${limitePartida} pontos</div></div><div class="resultado-acoes">${vencedorPartida !== null ? '<button id="btn-nova-partida-final" class="btn-acao">🔄 NOVA PARTIDA</button><button id="btn-compartilhar-resultado" class="btn-acao">📱 COMPARTILHAR</button>' : '<button id="btn-proxima-rodada" class="btn-acao">▶️ PRÓXIMA RODADA</button>'}</div></div>`;
  document.getElementById("btn-proxima-rodada")?.addEventListener("click", iniciarProximaRodada);
  document.getElementById("btn-nova-partida-final")?.addEventListener("click", () => { sessionStorage.removeItem("escopa_sala"); localStorage.removeItem("escopa_sala"); location.reload(); });
  document.getElementById("btn-compartilhar-resultado")?.addEventListener("click", () => {
    const txt = `🏆 Escopa de 15 - Vencedor: ${vencedorPartida}\n${jogadores.map((j) => `${escapeHtml(j.nome || "Jogador")}: ${Number(j.pontos) || 0} pts`).join("\n")}\nJogue: ${location.origin + location.pathname}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, "_blank");
  });
}
async function iniciarProximaRodada() {
  if (!ehCriador()) { mostrarNotificacao("Aguardando o criador iniciar a próxima rodada.", "info"); return; }
  const chave = chaveEstadoAtual();
  const liberar = await adquirirTravaAutomacao("proxima-rodada", chave);
  if (!liberar) return;
  let executou = false;
  try {
    const snap = await get(ref(db, `salas/${salaAtual}`));
    if (!snap.exists()) return;
    await atualizarEstadoLocalDaSala(snap.val());
    if (!rodadaEncerrada || vencedorPartida !== null) return;
    indiceDistribuidor = proximoDistribuidor ?? ((indiceDistribuidor + 1) % jogadores.length);
    cartaSelecionada = null; cartasMesaSelecionadas = [];
    mesa = []; distribuicoes = 0; ultimoCapturador = null; rodadaEncerrada = false; resultadoRodada = []; vencedorPartida = null;
    jogadores.forEach(j => { j.mao = []; j.capturadas = []; j.escopas = 0; j.pontosRodada = 0; });
    criarBaralho();
    executou = await distribuirCartas(true);
  } finally {
    await liberar(executou);
  }
}

document.getElementById("btn-som").addEventListener("click", () => { somAtivo = !somAtivo; sessionStorage.setItem("escopa_som", somAtivo ? "on" : "off"); document.getElementById("btn-som").textContent = somAtivo ? "🔊" : "🔇"; if (somAtivo) somClique(); });
document.getElementById("btn-som").textContent = somAtivo ? "🔊" : "🔇";
document.addEventListener("click", () => { if (audioCtx?.state === "suspended") audioCtx.resume(); }, { once: true });
document.addEventListener("visibilitychange", () => { if (!document.hidden) limparOverlayVencido(); });
setInterval(limparOverlayVencido, 2000);

document.querySelectorAll(".game-card").forEach((card) => card.addEventListener("click", () => {
  if (card.dataset.jogo === "escopa") { mostrarLobby(); return; }
  const m = document.createElement("div"); m.className = "modal-construcao";
  m.innerHTML = `<div class="modal-box"><div class="modal-icone">🚧</div><h2>Em construção...</h2><p>Este jogo estará disponível em breve!</p><button class="btn-fechar-modal" type="button">Entendi!</button></div>`;
  document.body.appendChild(m);
  m.querySelector(".btn-fechar-modal").addEventListener("click", () => m.remove());
}));

// ===== MODAIS =====
document.getElementById("btn-fechar-historico").addEventListener("click", () => { document.getElementById("modal-historico").style.display = "none"; });
document.getElementById("btn-fechar-ranking").addEventListener("click", () => { document.getElementById("modal-ranking").style.display = "none"; });
document.getElementById("btn-fechar-ajuda").addEventListener("click", () => { document.getElementById("modal-ajuda").style.display = "none"; });
document.getElementById("btn-fechar-perfil").addEventListener("click", () => { document.getElementById("modal-perfil").style.display = "none"; });

document.getElementById("btn-ajuda").addEventListener("click", () => { document.getElementById("modal-ajuda").style.display = "flex"; });
document.getElementById("btn-perfil").addEventListener("click", () => {
  document.getElementById("modal-perfil").style.display = "flex";
  document.getElementById("input-nome-jogador").value = localStorage.getItem("escopa_nome_jogador") || "";
});
document.getElementById("btn-salvar-nome").addEventListener("click", () => {
  const n = document.getElementById("input-nome-jogador").value.trim();
  if (!n) return alert("Digite um nome!");
  localStorage.setItem("escopa_nome_jogador", n);
  mostrarNotificacao("Nome salvo!", "sucesso");
  document.getElementById("modal-perfil").style.display = "none";
});

document.getElementById("btn-historico").addEventListener("click", async () => {
  const modal = document.getElementById("modal-historico");
  const lista = document.getElementById("lista-historico");
  modal.style.display = "flex";
  lista.innerHTML = "<p>Carregando...</p>";
  try {
    const snap = await get(ref(db, "historico"));
    if (!snap.exists()) { lista.innerHTML = '<p class="sem-historico">Nenhuma partida registrada ainda.</p>'; return; }
    const todas = [];
    snap.forEach((item) => {
      const valor = item.val();
      if (valor && typeof valor === "object" && Array.isArray(valor.jogadores)) {
        // Registro direto (formato plano).
        todas.push(valor);
      } else if (valor && typeof valor === "object") {
        // Formato agrupado por sala, usado pelas versões anteriores.
        Object.values(valor).forEach((partida) => {
          if (partida && typeof partida === "object" && Array.isArray(partida.jogadores)) {
            todas.push(partida);
          }
        });
      }
    });
    todas.sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));
    if (!todas.length) { lista.innerHTML = '<p class="sem-historico">Nenhuma partida registrada ainda.</p>'; return; }
    lista.innerHTML = todas.slice(0, 30).map((p) => `<div class="item-historico"><div class="data">${escapeHtml(p.data || "")}</div><div class="vencedor">🏆 ${escapeHtml(p.vencedor || "?")}</div><div class="placar-mini">${(p.jogadores || []).map((j) => `<span class="${j.nome === p.vencedor ? "destaque" : ""}">${escapeHtml(j.nome || "Jogador")}: ${Number(j.pontos) || 0} pts</span>`).join("")}</div></div>`).join("");
  } catch (e) { console.error(e); lista.innerHTML = '<p class="sem-historico">Erro ao carregar histórico.</p>'; }
});

document.getElementById("btn-ranking").addEventListener("click", async () => {
  const modal = document.getElementById("modal-ranking");
  const lista = document.getElementById("lista-ranking");
  modal.style.display = "flex";
  lista.innerHTML = "<p>Carregando...</p>";
  try {
    const snap = await get(ref(db, "ranking"));
    if (!snap.exists()) { lista.innerHTML = '<p class="sem-historico">Nenhum ranking registrado ainda.</p>'; return; }
    const arr = []; snap.forEach((s) => arr.push(s.val()));
    arr.sort((a, b) => (b.vitorias || 0) - (a.vitorias || 0) || (b.pontos || 0) - (a.pontos || 0));
    lista.innerHTML = arr.slice(0, 30).map((j, i) => `<div class="item-ranking ${i < 3 ? "top3" : ""}"><span class="posicao">${i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : `#${i + 1}`}</span><span class="nome-jogador">${escapeHtml(j.nome || "?")}</span><span class="stats">🏆 ${j.vitorias || 0} vitórias • 🃏 ${j.escopas || 0} escopas</span></div>`).join("");
  } catch (e) { console.error(e); lista.innerHTML = '<p class="sem-historico">Erro ao carregar ranking.</p>'; }
});


// A central de jogos pode abrir diretamente o lobby da Escopa.
if (new URLSearchParams(location.search).get("abrir") === "escopa") {
  mostrarLobby();
}
