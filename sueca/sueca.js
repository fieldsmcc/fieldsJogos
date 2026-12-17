(() => {
  'use strict';
  // Sueca Fields — primeira versão jogável para testes locais.
  // Sentido anti-horário representado pela sequência: 0 (Você) → 3 (Bot 2) → 2 (Parceiro) → 1 (Bot 1).
  const SUITS = [
    { key: 'ouros', symbol: '♦', label: 'Ouros', red: true },
    { key: 'copas', symbol: '♥', label: 'Copas', red: true },
    { key: 'espadas', symbol: '♠', label: 'Espadas', red: false },
    { key: 'paus', symbol: '♣', label: 'Paus', red: false }
  ];
  const RANKS = [
    { name: '2', power: 1, points: 0 }, { name: '3', power: 2, points: 0 },
    { name: '4', power: 3, points: 0 }, { name: '5', power: 4, points: 0 },
    { name: '6', power: 5, points: 0 }, { name: 'Q', power: 6, points: 2 },
    { name: 'J', power: 7, points: 3 }, { name: 'K', power: 8, points: 4 },
    { name: '7', power: 9, points: 10 }, { name: 'A', power: 10, points: 11 }
  ];
  const ORDER = [0, 3, 2, 1]; // sequência anti-horária da mesa
  const $ = id => document.getElementById(id);
  const state = { hands: [[],[],[],[]], trump: null, trick: [], leader: 0, turn: 0, leadSuit: null, tricks: [0,0], points: [0,0], score: [0,0], accumulated: 0, round: 1, playing: false, finished: false, lastWinner: 0 };
  const players = [
    { name: 'Você', team: 0, bot: false },
    { name: 'Bot 1', team: 1, bot: true },
    { name: 'Parceiro', team: 0, bot: true },
    { name: 'Bot 2', team: 1, bot: true }
  ];
  const makeDeck = () => SUITS.flatMap(s => RANKS.map(r => ({ suit: s.key, symbol: s.symbol, suitName: s.label, red: s.red, rank: r.name, power: r.power, points: r.points, id: `${s.key}-${r.name}` })));
  const shuffle = a => { for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];} return a; };
  const nextPlayer = p => ORDER[(ORDER.indexOf(p)+1)%4];
  const teamOf = p => players[p].team;
  const cardHTML = c => `<div class="playing-card ${c.red?'red':''}"><strong>${c.rank}</strong><span class="suit">${c.symbol}</span></div>`;
  function render(){
    $('scoreA').textContent=state.score[0]; $('scoreB').textContent=state.score[1]; $('roundNumber').textContent=`RODADA ${state.round}`;
    $('accumulated').textContent=`Acumulado: ${state.accumulated} ponto${state.accumulated===1?'':'s'}`;
    $('tricksA').textContent=`A ${state.tricks[0]}`; $('tricksB').textContent=`B ${state.tricks[1]}`;
    $('handCount').textContent=`${state.hands[0].length} cartas`;
    $('trumpCard').innerHTML=state.trump?`<span style="color:${state.trump.red?'#b52d32':'#222'}">${state.trump.rank}${state.trump.symbol}</span>`:'—';
    $('trumpSuit').textContent=state.trump?state.trump.suitName:'Aguardando distribuição';
    $('hand').innerHTML=state.hands[0].length?state.hands[0].map(c=>`<button class="hand-card ${c.red?'red':''}" data-card="${c.id}" ${!state.playing||state.turn!==0||state.finished?'disabled':''}><strong>${c.rank}</strong><span class="big-suit">${c.symbol}</span><small>${c.suitName}</small></button>`).join(''):'<div class="empty-hand">Suas cartas foram jogadas.</div>';
    for(let p=1;p<4;p++){$(`backs${p}`).innerHTML=Array.from({length:state.hands[p].length},()=>'<span class="back-card"></span>').join('');}
    for(let p=0;p<4;p++){$(`trick${p}`).innerHTML='';const seat=$(`seat${p}`);seat.classList.toggle('is-turn',state.playing&&state.turn===p);}
    state.trick.forEach(t=>$(`trick${t.player}`).innerHTML=cardHTML(t.card));
    $('trickHint').style.display=state.trick.length?'none':'grid';
    $('status').textContent=!state.playing?'Distribua as cartas para começar':state.finished?'Rodada encerrada':state.turn===0?'Sua vez de jogar':`Vez de ${players[state.turn].name}`;
    $('turnIndicator').textContent=state.turn===0?'SUA VEZ':'';
    $('handTip').textContent=state.turn!==0?'Aguarde sua vez.':state.leadSuit?`Siga o naipe ${SUITS.find(s=>s.key===state.leadSuit).label}, se tiver.`:'Escolha uma carta para iniciar a vaza.';
    $('dealBtn').disabled=state.playing&&!state.finished;
    $('newRoundBtn').disabled=!state.finished;
  }
  function deal(){
    state.hands=[[],[],[],[]];state.trick=[];state.tricks=[0,0];state.points=[0,0];state.leadSuit=null;state.finished=false;
    const deck=shuffle(makeDeck());
    // 40 cartas: 10 para cada jogador; a última carta distribuída determina o trunfo.
    for(let n=0;n<10;n++) for(const p of ORDER) state.hands[p].push(deck.pop());
    state.trump=deck.pop()||null;
    // A carta de trunfo é retirada da mão do carteador nesta versão de teste? Não: usa-se a última carta virada como referência.
    // Para manter 40 cartas em jogo, o trunfo é a última carta da distribuição, já na mão do último jogador.
    state.trump=state.hands[1][state.hands[1].length-1];
    state.hands[1].sort((a,b)=>SUITS.findIndex(s=>s.key===a.suit)-SUITS.findIndex(s=>s.key===b.suit)||a.power-b.power);
    state.hands[0].sort((a,b)=>SUITS.findIndex(s=>s.key===a.suit)-SUITS.findIndex(s=>s.key===b.suit)||a.power-b.power);
    state.hands[2].sort((a,b)=>SUITS.findIndex(s=>s.key===a.suit)-SUITS.findIndex(s=>s.key===b.suit)||a.power-b.power);
    state.hands[3].sort((a,b)=>SUITS.findIndex(s=>s.key===a.suit)-SUITS.findIndex(s=>s.key===b.suit)||a.power-b.power);
    state.leader=0;state.turn=0;state.playing=true;$('status').textContent='Cartas distribuídas. Você começa esta rodada de teste.';render();
  }
  function legalCards(p){const hand=state.hands[p];if(!state.leadSuit)return hand;const suited=hand.filter(c=>c.suit===state.leadSuit);return suited.length?suited:hand;}
  function play(p,cardId){
    if(!state.playing||state.finished||state.turn!==p)return;
    const hand=state.hands[p],card=hand.find(c=>c.id===cardId);if(!card)return;
    if(!legalCards(p).some(c=>c.id===cardId)){if(p===0){$('handTip').textContent=`Você precisa assistir ao naipe ${SUITS.find(s=>s.key===state.leadSuit).label}.`; }return;}
    hand.splice(hand.findIndex(c=>c.id===cardId),1);
    if(!state.trick.length)state.leadSuit=card.suit;
    state.trick.push({player:p,card});
    if(state.trick.length<4){state.turn=nextPlayer(p);render();if(state.turn!==0)setTimeout(botPlay,650);}
    else{render();setTimeout(resolveTrick,900);}
  }
  function botPlay(){if(!state.playing||state.turn===0||state.finished)return;const legal=legalCards(state.turn);const sorted=[...legal].sort((a,b)=>a.power-b.power);let chosen=sorted[0];if(state.trick.length){const current=winningPlay();const canWin=sorted.filter(c=>beats(c,state.turn,current.card,current.player));if(canWin.length)chosen=canWin[0];}play(state.turn,chosen.id);}
  function beats(a,player,b,bPlayer){if(a.suit===state.trump.suit&&b.suit!==state.trump.suit)return true;if(a.suit!==state.trump.suit&&b.suit===state.trump.suit)return false;if(a.suit!==b.suit)return false;return a.power>b.power;}
  function winningPlay(){let win=state.trick[0];for(const t of state.trick.slice(1)){if(beats(t.card,t.player,win.card,win.player))win=t;}return win;}
  function resolveTrick(){const win=winningPlay(),team=teamOf(win.player);state.tricks[team]++;state.points[team]+=state.trick.reduce((sum,t)=>sum+t.card.points,0);state.lastWinner=win.player;state.trick=[];state.leadSuit=null;state.leader=win.player;state.turn=win.player;render();$('status').textContent=`${players[win.player].name} venceu a vaza!`;if(state.hands.every(h=>h.length===0)){finishRound();return;}if(state.turn!==0)setTimeout(botPlay,700);}
  function finishRound(){state.playing=false;state.finished=true;let a=state.points[0],b=state.points[1],winner=a>b?0:b>a?1:-1;let earned=0;if(winner!==-1){if(Math.max(a,b)===120)earned=4;else if(Math.max(a,b)>=91)earned=2;else if(Math.max(a,b)>=61)earned=1;state.score[winner]+=earned;}const title=winner===-1?'Empate em 60 a 60':winner===0?'Dupla A venceu!':'Dupla B venceu!';const text=winner===-1?`Cada dupla fez 60 pontos. O placar acumulado permanece: ${state.accumulated} ponto(s).`:`Dupla ${winner===0?'A':'B'} fez ${Math.max(a,b)} pontos e ganhou ${earned} ponto(s) no placar geral. Resultado da rodada: ${a} × ${b}.`;if(winner===-1)state.accumulated+=1;else{state.score[winner]+=state.accumulated;state.accumulated=0;}if(state.score[winner]>=4&&winner!==-1){$('resultTitle').textContent=`${title} Partida encerrada!`;}else{$('resultTitle').textContent=title;}$('resultText').textContent=text;$('resultModal').hidden=false;render();}
  $('hand').addEventListener('click',e=>{const btn=e.target.closest('[data-card]');if(btn)play(0,btn.dataset.card);});
  $('dealBtn').addEventListener('click',deal);$('newRoundBtn').addEventListener('click',()=>{state.round++;$('resultModal').hidden=true;deal();});$('modalNext').addEventListener('click',()=>{$('resultModal').hidden=true;state.round++;deal();});
  render();
})();
