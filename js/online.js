'use strict';
/* ================================================================
   EL BANQUERO — modo online vía Supabase Realtime (broadcast + presence).
   Un anfitrión ejecuta el motor y publica paquetes {estado + guion};
   los invitados repiten el guion (dados, recorridos, cartas, toasts)
   y envían sus acciones al anfitrión por el mismo canal. No usa
   tablas: la sala vive en el canal y muere con el anfitrión.

   Protocolo (canal "eb:<código>", evento broadcast "m"):
     invitado → anfitrión : {t:'hello'|'act'}
     anfitrión → todos    : {t:'roster'|'start'|'st'|'note'|'reject'|'lobby'|'closed'}
   El paquete "st" lleva: seq, state (snapshot del motor), steps (guion:
   {k:'roll'|'ev'|'toast'}) y modal (espejo de la decisión en curso).
   ================================================================ */
window.Online = (() => {
  const URL = 'https://dimbdiqfhzshumztziyb.supabase.co';
  const KEY = 'sb_publishable_APuflAGd7CXQEgFUut5E5g_E6Gtp94L';

  let sb = null, ch = null;
  let active = false, isHost = false, started = false;
  let code = '', myCid = '', myName = '', hostName = '';
  let mySlot = -1, myRejoinSlot = -1;
  let roster = [];                    // [{slot, name, cid, off?}]
  let opts = null;                    // {target, rounds, dice} elegidos por el anfitrión
  let seq = 0, lastSeq = 0;
  let rec = [], pendingModal = null;  // guion pendiente y modal espejo (anfitrión)
  let pubTimer = null, evHandling = false, silent = false, lagUntil = 0;
  let guestQueue = [], guestBusy = false, shownWinner = false, mirrorOpen = false;
  let gotRoster = false, hostGoneTimer = null;
  let joinedAt = 0;                     /* cuándo entró este cliente: gracia inicial para juzgar al anfitrión */
  const presenceTimers = new Map();
  const heartbeatSeen = new Map();
  const HEARTBEAT_EVERY = 3000;
  const HEARTBEAT_TIMEOUT = 18000;
  /* (la subasta vive en flow.js: SB + mensajes topen/toffer/tcounter/tpass/tdone) */

  /* ganchos de interfaz que asigna main.js */
  const ui = { showLobby:null, onRoster:null, onStartGame:null,
               onBackToLobby:null, onClosed:null, onRejected:null };

  /* ---------------- utilidades ---------------- */
  const esc = s => String(s).replace(/[&<>"']/g, c =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const genCid = () => 'c' + Math.random().toString(36).slice(2, 10);
  const slotKey = c => 'banquero_on_' + c;
  function lib(){
    if(!window.supabase) return null;
    if(!sb) sb = window.supabase.createClient(URL, KEY);
    return sb;
  }
  /* broadcast devuelve el resultado del envío ('ok'/'failed'/…): flushPublish
     lo usa para REINTENTAR los paquetes perdidos (antes un 'st' perdido por
     red no se reenviaba jamás y los espejos quedaban congelados) */
  function broadcast(p){
    if(!ch) return Promise.resolve('no-channel');
    try{
      const r = ch.send({type:'broadcast', event:'m', payload:p});
      return (r && typeof r.then === 'function') ? r : Promise.resolve('ok');
    }catch(e){ return Promise.resolve('failed'); }
  }

  /* ---------------- suscripción al canal ---------------- */
  function subscribe(){
    const s = lib();
    ch = s.channel('eb:' + code, { config: { presence: { key: myCid } } });
    ch.on('broadcast', { event: 'm' }, ({ payload }) => {
      try{ handleMsg(payload); }catch(e){ console.warn('Online msg', e); }
    });
    ch.on('presence', { event: 'sync' }, onPresence);
    return new Promise(res => {
      let done = false;
      ch.subscribe(st => { if(!done){ done = true; res(st); } });
      setTimeout(() => { if(!done){ done = true; res('TIMEOUT'); } }, 8000);
    });
  }

  /* ---------------- creación y unión a salas ---------------- */
  const curRoster = () => roster.map(r => ({...r}));

  function broadcastRoster(){
    broadcast({t:'roster', roster:curRoster(), hostName});
    if(ui.onRoster) ui.onRoster(curRoster());
    if(!started && ui.showLobby) ui.showLobby({code, roster:curRoster(), isHost, hostName});
  }

  async function createRoom(name, o){
    const s = lib();
    if(!s) throw new Error('No se pudo cargar la conexión en línea (¿sin internet?).');
    isHost = true; active = true; started = false; gotRoster = false;
    myName = name; myCid = genCid(); mySlot = 0; hostName = name;
    roster = [{slot:0, name, cid:myCid}];   /* el anfitrión ocupa el puesto 0 */
    opts = {target:o.target, rounds:o.rounds, dice:o.dice};
    /* evita choques de código con salas vivas: si hay otro anfitrión en
       el canal, prueba con otro número */
    let libre = false;
    for(let k = 0; k < 4; k++){
      code = String(Math.floor(1000 + Math.random() * 9000));
      const stc = await subscribe();
      if(stc !== 'SUBSCRIBED') throw new Error('No se pudo conectar con el servidor online (¿sin internet?). Probá de nuevo.');
      await ch.track({name, host:true});
      heartbeatSeen.set(myCid, Date.now());
      heartbeatStart();
      await new Promise(r => setTimeout(r, 900));
      const st = ch.presenceState();
      const others = Object.keys(st).filter(cid => cid !== myCid && (st[cid][0] || {}).host);
      if(!others.length){ libre = true; break; }
      try{ await ch.untrack(); await ch.unsubscribe(); }catch(e){}
      sb = null; ch = null;
    }
    /* si los 4 códigos chocaron, NO seguir con un código duplicado:
       habría dos anfitriones autoritarios mezclando rosters y paquetes */
    if(!libre){
      active = false;
      throw new Error('No se pudo abrir una sala libre. Probá de nuevo en unos segundos.');
    }
    broadcastRoster();
    return code;
  }

  async function joinRoom(c, name){
    const s = lib();
    if(!s) throw new Error('No se pudo cargar la conexión en línea (¿sin internet?).');
    code = String(c).trim(); myName = String(name).slice(0, 12); myCid = genCid();
    isHost = false; active = true; started = false; gotRoster = false; mySlot = -1;
    try{
      const rawSlot = localStorage.getItem(slotKey(code));
      const n = rawSlot === null ? NaN : parseInt(rawSlot, 10);
      myRejoinSlot = Number.isInteger(n) && n >= 0 ? n : -1;   /* antes un slot guardado 0 leía como -1 */
    }catch(e){ myRejoinSlot = -1; }
    const stj = await subscribe();
    if(stj !== 'SUBSCRIBED'){ leave(); throw new Error('No se pudo conectar con el servidor online (¿sin internet?). Probá de nuevo.'); }
    await ch.track({name:myName});
    heartbeatSeen.set(myCid, Date.now());
    joinedAt = Date.now();
    heartbeatStart();
    /* pide plaza al anfitrión hasta que llegue el roster (con reintentos) */
    for(let k = 0; k < 8 && !gotRoster && active; k++){
      broadcast({t:'hello', cid:myCid, name:myName, rejoin:myRejoinSlot});
      await new Promise(r => setTimeout(r, 1100));
    }
    if(!gotRoster){
      leave();
      throw new Error('Sala no encontrada o llena. Revisá el código y probá otra vez.');
    }
    return true;
  }

  /* ---------------- chat de sala ---------------- */
  const chatLast = new Map();
  function receiveChat(p){
    if(!p || !started || !active) return;
    const clean = String(p.text || '').replace(/[\x00-\x1F\x7F]/g, ' ').trim().slice(0, 240);
    if(!clean) return;
    if(p.t === 'chat' && isHost){
      const sender = roster.find(r => r.cid === p.cid && r.slot === p.slot);
      if(!sender) return;
      const now = Date.now(), last = chatLast.get(sender.cid) || 0;
      if(now - last < 800) return;
      chatLast.set(sender.cid, now);
      const message = {t:'chatmsg', slot:sender.slot, text:clean, at:now};
      broadcast(message);
      if(ui.onChat) ui.onChat({slot:sender.slot, name:sender.name, text:clean, at:now});
      return;
    }
    if(p.t === 'chatmsg'){
      const sender = roster.find(r => r.slot === p.slot);
      if(!sender) return;
      if(ui.onChat) ui.onChat({slot:sender.slot, name:sender.name, text:clean, at:Number(p.at) || Date.now()});
    }
  }
  function sendChat(text){
    if(!active || !started || !ch) return false;
    const clean = String(text || '').replace(/[\x00-\x1F\x7F]/g, ' ').trim().slice(0, 240);
    if(!clean) return false;
    if(isHost){
      const now = Date.now();
      const message = {t:'chatmsg', slot:mySlot, text:clean, at:now};
      broadcast(message);
      if(ui.onChat) ui.onChat({slot:mySlot, name:myName, text:clean, at:now});
    }else{
      broadcast({t:'chat', cid:myCid, slot:mySlot, text:clean});
    }
    return true;
  }

  /* ---------------- mensajes entrantes ---------------- */
  function handleMsg(p){
    if(!p || !p.t) return;
    if(p.t === 'hb'){ onHeartbeat(p); return; }
    if(p.t === 'chat' || p.t === 'chatmsg'){ receiveChat(p); return; }
    if(isHost){
      if(p.t === 'hello') onHello(p);
      else if(p.t === 'act') hostDispatch(p);   /* acción de un invitado */
      /* subasta (Bankroll): mensajes directos de invitados */
      else if(p.t === 'toffer' && started && typeof subastaRecvOffer === 'function'
        && typeof SB !== 'undefined' && SB && !SB.confirm){
        subastaRecvOffer(+p.ta);
      }
      else if(p.t === 'tcounter' && started && typeof subastaRecvCounter === 'function'
        && typeof SB !== 'undefined' && SB && !SB.confirm){
        subastaRecvCounter(+p.pb, +p.tb);
      }
      else if(p.t === 'tpass' && started && typeof subastaRecvPass === 'function'
        && typeof SB !== 'undefined' && SB){
        subastaRecvPass(+p.pb);
      }
      return;
    }
    switch(p.t){
      case 'roster': {
        roster = p.roster || [];
        hostName = p.hostName || hostName;
        const me = roster.find(r => r.cid === myCid);
        if(me){
          mySlot = me.slot; gotRoster = true;
          try{ localStorage.setItem(slotKey(code), mySlot); }catch(e){}
        }
        if(ui.onRoster) ui.onRoster(curRoster());
        if(!started && ui.showLobby) ui.showLobby({code, roster:curRoster(), isHost:false, hostName});
        break;
      }
      case 'reject':
        if(p.to === myCid){
          leave();
          if(ui.onRejected) ui.onRejected(p.reason || 'No pudiste entrar a la sala.');
        }
        break;
      case 'start': {
        if(p.to && p.to !== myCid) break;     /* reingreso ajeno: solo la pantalla del que vuelve se reconstruye */
        const me = (p.roster || []).find(r => r.cid === myCid);
        if(!me) break;                        // espectador accidental
        mySlot = me.slot;
        started = true; shownWinner = false; lastSeq = 0;
        guestQueue = []; guestBusy = false;
        if(ui.onStartGame) ui.onStartGame(curRoster(), p.cfg, false);
        break;
      }
      case 'st':
        if(started) queuePacket(p);
        break;
      case 'note':
        toast(p.text, p.kind || 'bad');
        break;
      case 'topen':
        /* subasta (Bankroll): el que cayó en la casilla abre el panel —
           a TODOS los jugadores; el turno queda bloqueado hasta resolver */
        if(started && typeof subastaRecvOpen === 'function') subastaRecvOpen(+p.id, +p.pa);
        break;
      case 'toffer':
        if(started && typeof subastaRecvOffer === 'function') subastaRecvOffer(+p.ta);
        break;
      case 'tcounter':
        if(started && typeof subastaRecvCounter === 'function') subastaRecvCounter(+p.pb, +p.tb);
        break;
      case 'tpass':
        if(started && typeof subastaRecvPass === 'function') subastaRecvPass(+p.pb);
        break;
      case 'tdone':
        if(started && typeof subastaRecvDone === 'function') subastaRecvDone(!!p.ok);
        break;
      case 'tconfirm':
        if(started && typeof subastaRecvConfirm === 'function') subastaRecvConfirm(+p.pb, +p.tb);
        break;
      case 'tdeloffer':
        if(started && typeof subastaRecvDelOffer === 'function') subastaRecvDelOffer(+p.pb);
        break;
      case 'lobby':
        started = false; shownWinner = false; lastSeq = 0;
        guestQueue = []; guestBusy = false; pendingModal = null; mirrorOpen = false;
        if(typeof subastaClose === 'function') subastaClose();   /* panel de subasta fuera */
        if(ui.onBackToLobby) ui.onBackToLobby({code, roster:p.roster || curRoster(), isHost:false, hostName});
        break;
      case 'closed':
        leave();
        if(typeof subastaClose === 'function') subastaClose();
        if(ui.onClosed) ui.onClosed(p.reason || 'La sala se cerró.');
        break;
    }
  }

  function onHello(p){
    if(!p || !p.cid) return;
    /* un hello es prueba de vida, igual que un latido: sin esto, un recién
       llegado podía caer en 'off' por un parpadeo de Presence antes de que
       llegara su primer heartbeat (la falsa desconexión de siempre) */
    if(isHost) heartbeatSeen.set(p.cid, Date.now());
    const known = roster.find(r => r.cid === p.cid);
    if(started){
      /* reingreso tras refrescar la página: misma plaza si nombre y plaza coinciden */
      const rs = roster.find(r => r.slot === p.rejoin && r.name === p.name);
      if(rs){
        rs.cid = p.cid; rs.off = false;
        broadcastRoster();
        broadcast({t:'start', to:p.cid, roster:curRoster(),
          cfg:{target:opts.target, roundLimit:opts.rounds, dice:opts.dice, idle:60}});
        lastPubJson = null;          /* el que vuelve necesita el estado completo */
        flushPublish();
      } else {
        broadcast({t:'reject', to:p.cid, reason:'La partida ya empezó. Te esperamos en la próxima.'});
      }
      return;
    }
    if(known){ known.name = p.name || known.name; broadcastRoster(); return; }
    if(roster.length >= 6){
      broadcast({t:'reject', to:p.cid, reason:'La sala está llena (máximo 6 jugadores).'});
      return;
    }
    const used = new Set(roster.map(r => r.slot));
    let slot = 0; while(used.has(slot)) slot++;
    roster.push({slot, name:(p.name || 'Invitado').slice(0, 12), cid:p.cid});
    broadcastRoster();
  }

  /* ---------------- presencia y desconexiones ---------------- */
  function onHeartbeat(p){
    if(!active || !p || !p.cid) return;
    const now = Date.now();
    if(isHost){
      const seat = roster.find(r => r.cid === p.cid && r.slot === p.slot);
      if(!seat || seat.slot === 0) return;
      heartbeatSeen.set(p.cid, now);
      if(seat.off){
        seat.off = false;
        toast(seat.name + ' volvió a la sala.', 'good');
        broadcast({t:'note', text:seat.name + ' volvió a la sala.', kind:'good'});
        broadcastRoster();
      }
    } else {
      const host = roster.find(r => r.slot === 0);
      if(host && host.cid === p.cid && p.host){
        heartbeatSeen.set(p.cid, now);
        if(hostGoneTimer){ clearTimeout(hostGoneTimer); hostGoneTimer = null; }
      }
    }
  }

  function checkLiveness(){
    if(!active || !ch) return;
    const now = Date.now();
    const present = new Set(Object.keys(ch.presenceState()));
    if(isHost){
      roster.forEach(r => {
        if(r.slot === 0 || r.off) return;
        const seen = heartbeatSeen.get(r.cid) || 0;
        /* No declaramos desconexión por un sync incompleto: exigimos que
           falten simultáneamente Presence y varios latidos consecutivos. */
        if(!present.has(r.cid) && now - seen > HEARTBEAT_TIMEOUT){
          r.off = true;
          presenceTimers.delete(r.cid);
          if(started){
            toast(r.name + ' se desconectó.', 'bad');
            broadcast({t:'note', text:r.name + ' se desconectó.', kind:'bad'});
          } else {
            roster = roster.filter(x => x.cid !== r.cid);
            broadcastRoster();
          }
        }
      });
    } else {
      const host = roster.find(r => r.slot === 0);
      /* el anfitrión se da por perdido sólo si desaparece de Presence Y
         llevamos demasiado tiempo sin su latido. Antes del PRIMER latido
         recibido, la gracia corre desde la propia entrada a la sala: sin
         ella, un sync incompleto de Presence nada más entrar cerraba la
         sala al instante. */
      if(host && !present.has(host.cid)
         && now - (heartbeatSeen.get(host.cid) || joinedAt) > HEARTBEAT_TIMEOUT){
        leave();
        if(ui.onClosed) ui.onClosed('El anfitrión se desconectó: la sala se cerró.');
      }
    }
  }

  function onPresence(){
    if(!active || !ch) return;
    /* Presence sigue siendo una señal útil, pero no decide sola:
       checkLiveness exige además que los latidos estén ausentes. */
    checkLiveness();
  }

  /* ---------------- arranque y fin de partida ---------------- */
  function hostStart(){
    if(!isHost || !active || started || roster.length < 2) return;
    started = true; rec = []; pendingModal = null;
    lastPubJson = null;
    /* seq NO se reinicia: monótono por sesión del anfitrión — un invitado
       que perdiera el 'lobby' con lastSeq alto no descartaría los estados
       nuevos si los seq volvieran a empezar en 1 */
    heartbeatStart();
    const cfg = {target:opts.target, roundLimit:opts.rounds, dice:opts.dice, idle:60};
    broadcast({t:'start', roster:curRoster(), cfg});
    if(ui.onStartGame) ui.onStartGame(curRoster(), cfg, true);
  }

  function backToLobby(){
    if(!isHost || !active) return;
    started = false; shownWinner = false; rec = []; pendingModal = null;
    presenceTimers.forEach(timer => clearTimeout(timer));
    presenceTimers.clear();
    lastPubJson = null;
    /* el panel flotante de subasta no sobrevive al lobby: si quedaba abierto
       con su reloj de 90 s, mutaba el motor viejo y toasteaba sobre la sala */
    if(typeof subastaClose === 'function') subastaClose();
    roster.forEach(r => { r.off = false; });
    broadcast({t:'lobby', roster:curRoster(), hostName});
    if(ui.onBackToLobby) ui.onBackToLobby({code, roster:curRoster(), isHost:true, hostName});
  }

  function leave(){
    presenceTimers.forEach(timer => clearTimeout(timer));
    presenceTimers.clear();
    heartbeatSeen.clear();
    if(hostGoneTimer){ clearTimeout(hostGoneTimer); hostGoneTimer = null; }
    if(isHost && active && ch) broadcast({t:'closed', reason:'El anfitrión cerró la sala.'});
    heartbeatStop();
    lastPubJson = null;
    try{ if(ch){ ch.untrack(); ch.unsubscribe(); } }catch(e){}
    sb = null; ch = null;
    active = false; isHost = false; started = false; gotRoster = false;
    roster = []; mySlot = -1; myRejoinSlot = -1; joinedAt = 0;
    chatLast.clear();
    seq = 0; lastSeq = 0; rec = []; pendingModal = null;
    guestQueue = []; guestBusy = false; shownWinner = false; mirrorOpen = false;
    evHandling = false; silent = false; lagUntil = 0;   /* higiene de estado para la próxima sala */
    try{ localStorage.removeItem(slotKey(code)); }catch(e){}
    if(hostGoneTimer){ clearTimeout(hostGoneTimer); hostGoneTimer = null; }
    if(pubTimer){ clearTimeout(pubTimer); pubTimer = null; }
  }

  /* ---------------- publicación del anfitrión ---------------- */
  function recStep(s){ if(isHost && active && started) rec.push(s); }
  function recToast(text, kind){
    if(isHost && active && started && !evHandling && !silent) rec.push({k:'toast', text, kind});
  }
  /* graba el array de eventos del motor y suprime el eco de sus toasts */
  function preEv(ev){
    if(isHost && active && started){ rec.push({k:'ev', ev}); evHandling = true; }
  }
  function postEv(){ evHandling = false; }
  function silentRec(v){ silent = !!v; }

  function onHostRender(){
    if(isHost && active && started) schedulePublish(220);
  }
  function schedulePublish(ms){
    if(pubTimer || !isHost) return;
    pubTimer = setTimeout(() => { pubTimer = null; flushPublish(); }, ms);
  }
  /* latido: cada 3 s cada cliente anuncia que vive y el anfitrión
     re-publica el estado para curar paquetes 'st' perdidos (un espejo
     nunca queda congelado) */
  let hbTimer = null;
  function heartbeatStart(){
    if(hbTimer || !active) return;
    hbTimer = setInterval(() => {
      if(!active || !ch) return;
      broadcast({t:'hb', cid:myCid, slot:mySlot, host:isHost});
      checkLiveness();
      if(isHost && started) flushPublish();
    }, HEARTBEAT_EVERY);
  }
  function heartbeatStop(){ if(hbTimer){ clearInterval(hbTimer); hbTimer = null; } }
  function noteModal(m){
    if(isHost && active && started){ pendingModal = m; flushPublish(); }
  }
  function onModalClosed(){
    if(isHost && active && started && pendingModal){ pendingModal = null; flushPublish(); }
  }
  let lastPubJson = null;
  let publishing = false;
  async function flushPublish(){
    if(publishing || !isHost || !active || !started) return;
    if(pubTimer){ clearTimeout(pubTimer); pubTimer = null; }
    const st = Engine.snapshot();
    if(!st) return;
    /* si el estado y los pasos no cambiaron, no reenviar: los espejos no
       reconstruyen su UI sin motivo (y el latido no genera tráfico inútil) */
    const j = JSON.stringify({s:st, m:pendingModal});
    if(j === lastPubJson && rec.length === 0) return;
    const steps = rec.slice();
    const mySeq = seq + 1;
    publishing = true;
    let res = 'failed';
    try{ res = await broadcast({t:'st', seq:mySeq, state:st, steps, modal:pendingModal}); }
    catch(e){ res = 'failed'; }
    publishing = false;
    /* solo se confirma lo que SALIÓ: si el canal lo rechazó (o no hay canal),
       ni lastPubJson ni rec ni seq avanzan — el latido reintenta el mismo
       paquete en ≤3 s y ningún espejo queda congelado por un paquete perdido */
    if(res === 'ok' || res === true){
      lastPubJson = j;
      seq = mySeq;
      rec = rec.slice(steps.length);   /* pasos grabados durante el envío se conservan */
    }
  }

  /* ---------------- despacho de acciones (anfitrión) ---------------- */
  async function hostDispatch(p){
    if(!started || !isHost) return;
    const a = p.a || {};
    /* el invitado abrió/cerró su panel de construcción: no es una acción de
       juego — solo rearma el reloj de inactividad del anfitrión (antes el
       anfitrión expulsaba al invitado mientras pensaba con el panel abierto) */
    if(a.type === 'build' || a.type === 'buildDone'){
      const seatB = roster.find(r => r.slot === p.slot);
      if(seatB && seatB.cid === p.cid && typeof idleT !== 'undefined' && idleT){
        idleDeadline = Date.now() + idleT * 1000;
      }
      return;
    }
    /* ---- subasta (Bankroll): mensajes de la fase auction ----
       El iniciador de la subasta puede NO ser el jugador en turno local del
       anfitrión (si un invitado cayó en la casilla), así que se validan por
       identidad de asiento y no por turno. */
    if(a.type === 'tstop' && typeof SB !== 'undefined' && SB && SB.amHost){
      const rs = roster.find(r => r.slot === p.slot);
      if(rs && rs.cid === p.cid && p.slot === SB.pa){ subastaCancel(false); }
      return;
    }
    if(a.type === 'taccept' && typeof SB !== 'undefined' && SB && SB.amHost && !SB.confirm){
      const rs = roster.find(r => r.slot === p.slot);
      const pb = +a.pb, tb = +a.tb;
      const ok = rs && rs.cid === p.cid && p.slot === SB.pa
        && TILES[tb] && TILES[tb].t === 'prop' && TILES[tb].owner === pb
        && TILES[SB.ta] && TILES[SB.ta].owner === SB.pa;
      if(ok){
        SB.offers[pb] = tb;          /* queda registrada para el desenlace */
        subastaAccept(pb);            /* ahora: reparte la confirmación final */
      }
      return;
    }
    if(a.type === 'tconfirmok' && typeof SB !== 'undefined' && SB && SB.amHost && SB.confirm
      && typeof sbHostConfirmOk === 'function'){
      const rs = roster.find(r => r.slot === p.slot);
      if(rs && rs.cid === p.cid && p.slot === SB.confirm.pb){ sbHostConfirmOk(); }
      return;
    }
    if(a.type === 'tconfirmno' && typeof SB !== 'undefined' && SB && SB.amHost && SB.confirm
      && typeof sbHostConfirmNo === 'function'){
      const rs = roster.find(r => r.slot === p.slot);
      if(rs && rs.cid === p.cid && p.slot === SB.confirm.pb){ sbHostConfirmNo(); }
      return;
    }
    const st = Engine.snapshot();
    if(!st || st.phase === 'over') return;   /* (turno normal: juego vivo) */
    const seat = roster.find(r => r.slot === p.slot);
    if(!seat || seat.cid !== p.cid || p.slot === 0 || p.slot !== st.curPi) return;
    if(a.type === 'roll' && st.phase === 'roll'){ onRoll(true); }
    else if(a.type === 'buy' && st.phase === 'buy'){ buyDecision(true); }
    else if(a.type === 'decline' && st.phase === 'buy'){ buyDecision(false); }
    /* la construcción es privada: cada jugador abre su panel en su propia
       pantalla; al anfitrión solo le llega la mejora a aplicar */
    else if(a.type === 'upgrade' && st.phase === 'roll'){
      const r = Engine.upgrade(Engine.snapshot().curPi, +a.tile);
      if(r) await handleEvents(r.ev);
      flushPublish();
    }
    /* la venta también es privada: cada jugador vende desde su pantalla;
       el motor valida que la casilla sea del jugador en turno (nunca una
       ajena, ni dos veces la misma) y el estado viaja en el paquete */
    else if(a.type === 'sell' && st.phase === 'roll'){
      const r = Engine.sell(Engine.snapshot().curPi, +a.tile);
      if(r) await handleEvents(r.ev);
      flushPublish();
    }
    /* Tacumbú decidido por el invitado: EXACTAMENTE el mismo camino que la
       decisión local (applyJailDecision) — si no, el turno quedaba clavado
       en fase 'end' y el juego se trababa hasta que pasaban las rondas. */
    else if(a.type === 'jailPay' && st.phase === 'jail'){
      const r = Engine.jailPay();
      pendingModal = null;
      await applyJailDecision(r);
    }
    else if(a.type === 'jailStay' && st.phase === 'jail'){
      const r = Engine.jailStay();
      pendingModal = null;
      await applyJailDecision(r);
    }
  }

  /* ---------------- aplicación en invitados ---------------- */
  function queuePacket(p){
    if(!p || typeof p.seq !== 'number' || p.seq <= lastSeq) return;
    lastSeq = p.seq;
    /* si la pantalla se atrasó muchísimo, saltar al último snapshot completo:
       la cola sin tope repetía minutos de guion viejo paso a paso */
    if(guestQueue.length > 10) guestQueue.length = 0;
    guestQueue.push(p);
    pump();
  }
  async function pump(){
    if(guestBusy) return;
    guestBusy = true;
    while(guestQueue.length){
      const p = guestQueue.shift();
      try{ await applyPacket(p); }catch(e){ console.warn('Online packet', e); }
    }
    guestBusy = false;
  }

  function syncTiles(st){
    if(!st) return;
    TILES.forEach((t, i) => {
      if(t.t !== 'prop') return;
      t.owner = st.owners[i] === undefined ? null : st.owners[i];
      t.built = (st.built && st.built[i]) || 0;
    });
  }

  async function applyPacket(p){
    Engine.setMirror(p.state);
    syncTiles(p.state);
    for(const s of (p.steps || [])){
      if(s.k === 'roll') await replayRoll(s);
      else if(s.k === 'ev'){
        /* los desplazamientos por carta se animan antes de sus avisos,
           igual que hace el anfitrión en su flujo principal */
        const sm = (s.ev || []).find(e => e.type === 'stepmove');
        if(sm) await animatePath(sm.pi, sm.path, []);
        await handleEvents(s.ev || [], true);
      }
      else if(s.k === 'toast') toast(s.text, s.kind || '');
    }
    applyModal(p.modal);
    renderAll();
    if(p.state.phase === 'over' && !shownWinner){ shownWinner = true; showWinnerModal(); }
  }

  async function replayRoll(s){
    const dice = [...document.querySelectorAll('#dome .die:not(.hidden)')];
    nudgeDice();
    const ms = Sfx.rollDice((Engine.snapshot().cfg || {}).dice);   /* lanzamiento al azar, como el anfitrión */
    await Promise.all(dice.map((d, i) => tumbleTo(d, i === 0 ? s.d1 : (s.d2 || s.d1), ms)));
    await animatePath(s.pi, s.path || [], s.ev || []);
  }

  function applyModal(m){
    if(!m){
      if(mirrorOpen){ closeModal(); mirrorOpen = false; busy = false; }
      return;
    }
    if(m.kind === 'buy'){
      mirrorOpen = true;
      showBuyModalGuest(m);
    } else if(m.kind === 'jail' && typeof showJailModal === 'function'){
      mirrorOpen = true;
      showJailModal(m.pi);       /* espejo de la decisión de Tacumbú */
    }
  }

  /* espejo del billete de compra: con botones si decidís vos, sino espera */
  function showBuyModalGuest(m){
    const st = Engine.snapshot();
    const t = TILES[m.tile];
    if(!t || t.t !== 'prop' || !st) return;
    const p = st.players[m.decider];
    const g = GROUPS[t.g];
    const mine = isMySeat(m.decider);
    openModal(`
      <div class="deedhead" style="background:${g.color}">
        <div class="g">Zona ${g.name} · Billete de ${money(g.den)}</div>
        <div class="n">${t.name}</div>
        <div class="p">Precio ${money(t.price)}</div>
      </div>
      <div class="rentrows">
        <div><span>Renta al comprarla (sin mejoras)</span><span>${money(t.price)}</span></div>
        <div><span>Mejorada (zona completa): nivel 1 → ×1,25 · nivel 2 → ×1,5 · nivel 3 → ×2</span><span class="hl">${money(t.price * 2)}</span></div>
        <div><span>Efectivo de ${esc(p.name)}</span><span>${money(p.cash)}</span></div>
      </div>
      ${mine
        ? `<div class="btnrow">
             <button class="btn" id="g-buy" ${p.cash < t.price ? 'disabled' : ''}>Comprar</button>
             <button class="btn alt" id="g-skip">No comprar</button>
           </div>`
        : `<div class="onwait">Esperando que <b>${esc(p.name)}</b> decida…</div>`}`, true);
    if(mine){
      $('#g-buy').onclick = () => sendAction({type:'buy'});
      $('#g-skip').onclick = () => sendAction({type:'decline'});
    }
  }

  /* ---------------- subasta (sistema Bankroll de Plato) ---------------- */
  /* Al caer en la casilla de SUBASTA el que cayó ofrece UNA casilla y todos
     los rivales pueden contraofertar; él acepta una o cancela. El canje lo
     aplica el anfitrión (motor) y los eventos viajan por el estado publicado. */

  /* el anfitrión abre la subasta de pa: panel en TODAS las pantallas */
  function subastaBroadcast(id, pa){
    broadcast({t:'topen', id, pa});
    flushPublish();
  }
  /* el iniciador (sea anfitrión o invitado) publica su casilla ofertada */
  function subastaOfferTa(ta){
    broadcast({t:'toffer', ta});
  }
  /* un rival contraoferta con SU casilla (viaja al anfitrión y a todos) */
  function subastaCounter(id, tb){
    broadcast({t:'tcounter', pb:mySlot, tb});   /* idéntico para anfitrión e invitado: el if/else era código muerto */
  }
  /* un rival pasa (no participa) */
  function subastaPass(id){
    broadcast({t:'tpass', pb:mySlot});
  }
  /* el iniciador corta la subasta para todos */
  function subastaStop(){
    if(isHost){
      broadcast({t:'tdone', ok:false});
      flushPublish();
    } else {
      sendAction({type:'tstop'});
    }
  }
  /* el iniciador acepta la contraoferta tb de pb: el anfitrión aplica el
     canje y todos cierran el panel con el resultado */
  function subastaAcceptTrade(pa, pb, ta, tb){
    if(isHost){
      /* se DEVUELVE la promesa: los llamadores (flow.js) la esperan — si no,
         su autoEndTurn corría en paralelo con el canje y el turno se clavaba */
      return Promise.resolve(applyTrade(pa, pb, ta, tb)).then(ok => {
        broadcast({t:'tdone', ok:!!ok});
        flushPublish();
        return ok;
      });
    }
    sendAction({type:'taccept', pb, tb});
    return Promise.resolve(null);
  }
  /* el anfitrión reparte a todos la confirmación final del canje */
  function subastaConfirm(pb, tb){
    if(isHost){ broadcast({t:'tconfirm', pb, tb}); }
  }
  /* el rival que confirma dice SÍ (el anfitrión aplica el canje) */
  function subastaConfirmOk(){
    if(!isHost) sendAction({type:'tconfirmok'});
  }
  /* el rival que confirma dice NO */
  function subastaConfirmNo(){
    if(!isHost) sendAction({type:'tconfirmno', pb:mySlot});
  }
  /* el anfitrión reparte que la contraoferta de pb quedó rechazada */
  function subastaDelOffer(pb){
    if(isHost){ broadcast({t:'tdeloffer', pb}); }
  }


  /* ---------------- API pública ---------------- */
  function sendAction(a){
    if(!ch || isHost || !active) return;
    lagUntil = Date.now() + 1500;
    broadcast({t:'act', slot:mySlot, cid:myCid, a});
  }
  function isMySeat(pi){ return isHost ? pi === 0 : pi === mySlot; }
  function lagged(){ return Date.now() < lagUntil; }

  /* diagnóstico interno (consola) */
  function _dbg(){
    return {chState: ch ? ch.state : null, code, active, isHost, started, gotRoster,
      roster: curRoster(), myCid, mySlot, seq, lastSeq, pasosPendientes: rec.length,
      modal: pendingModal, colaInvitado: guestQueue.length};
  }

  return {
    ui,
    get active(){ return active; },
    get isHost(){ return isHost; },
    get isGuest(){ return active && !isHost; },
    get code(){ return code; },
    get roster(){ return curRoster(); },
    get started(){ return started; },
    createRoom, joinRoom, leave, hostStart, backToLobby,
    sendChat, sendAction, isMySeat, lagged, hostDispatch,
    subastaBroadcast, subastaOfferTa, subastaCounter, subastaPass, subastaStop, subastaAcceptTrade,
    subastaConfirm, subastaConfirmOk, subastaConfirmNo, subastaDelOffer,
    get mySlot(){ return mySlot; },
    recStep, recToast, preEv, postEv, silentRec,
    onHostRender, noteModal, onModalClosed, flushPublish, _dbg,
  };
})();
