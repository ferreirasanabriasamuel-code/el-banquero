'use strict';
/* ================================================================
   EL BANQUERO — flujo: modales, temporizador y tirada con animación.
   ================================================================ */

/* ---------------- MODALES ---------------- */
/* locked=true evita cerrar con clic en el fondo: obliga a decidir (compra, cartas) */
let modalLocked = false;
function openModal(html, locked = false){
  modalLocked = locked;
  $('#modal').classList.remove('restart-confirm');
  $('#modal').innerHTML = html;
  $('#overlay').classList.remove('hidden');
}
function closeModal(){
  $('#overlay').classList.add('hidden');
  $('#modal').classList.remove('rules', 'restart-confirm');
  modalLocked = false;
  if(window.Online) Online.onModalClosed();   /* anfitrión: limpia el modal espejo */
}

function cardModal(kind, txt){
  return new Promise(res => {
    const bg = kind.includes('SUERTE') ? '#A87E17' : '#1F6A50';
    /* el ñandutí flanquea el título: sello de identidad de los dos mazos */
    const lace = nandutiSVG();
    openModal(`
      <div class="deedhead" style="background:${bg}">
        <div class="cardtop">${lace}<div class="g">${kind}</div>${lace}</div>
        <div class="n" style="font-size:17px; line-height:1.35; margin-top:6px;">${txt}</div>
      </div>
      <div class="btnrow"><button class="btn" id="m-ok">¡Vale!</button></div>`, true);
    /* invitado online: la carta se cierra sola (quien decide es el que la
       leyó); el marcador evita cerrar un modal espejo que la reemplazó */
    if(window.Online && Online.active && !Online.isHost){
      const id = 'g' + Math.random().toString(36).slice(2, 8);
      $('#modal').dataset.gcard = id;
      let done = false;
      const fin = () => {
        if(done) return;
        done = true;
        if($('#modal').dataset.gcard === id) closeModal();
        res();
      };
      $('#m-ok').onclick = () => { Sfx.click(); fin(); };   /* o tocá ¡Vale! */
      setTimeout(fin, 2400);
      return;
    }
    $('#m-ok').onclick = () => { closeModal(); Sfx.click(); res(); };
  });
}

/* Decisión de compra: la dispara el botón local o la acción que llega por
   internet (invitado); el anfitrión siempre la aplica al motor. */
async function buyDecision(doBuy){
  closeModal();
  const gen = gameGen;
  const r = doBuy ? Engine.buy() : Engine.decline();
  if(r) await handleEvents(r.ev);
  /* la compra o el rechazo puede cerrar la partida (objetivo alcanzado):
     en ese caso va directo a la pantalla final */
  if(Engine.snapshot().phase === 'over'){ showWinnerModal(); return; }
  await autoEndTurn(gen);
}

function showBuyModal(tile){
  const st = Engine.snapshot();
  const t = TILES[tile];
  const p = st.players[st.curPi];
  const g = GROUPS[t.g];
  const remote = window.Online && Online.active && !Online.isMySeat(st.curPi);
  if(window.Online && Online.isHost) Online.noteModal({kind:'buy', tile, decider:st.curPi});
  openModal(`
      <div class="deedhead" style="background:${g.color}">
        <div class="g">Zona ${g.name} · Billete de ${money(g.den)}</div>
        <div class="n">${t.name}</div>
        <div class="p">Precio ${money(t.price)}</div>
      </div>
    <div class="rentrows">
      <div><span>Renta al comprarla (sin mejoras)</span><span>${money(t.price)}</span></div>
      <div><span>Mejorada (zona completa): nivel 1 → ×1,25 · nivel 2 → ×1,5 · nivel 3 → ×2</span><span class="hl">${money(t.price * 2)}</span></div>
      <div><span>Efectivo de ${p.name}</span><span>${money(p.cash)}</span></div>
    </div>
    <div class="mtext">Si no la compras, la casilla <b>queda libre</b> para futuros compradores.</div>
    ${remote
      ? `<div class="onwait">Esperando que <b>${p.name}</b> decida…</div>`
      : `<div class="btnrow">
          <button class="btn" id="m-buy" ${p.cash < t.price ? 'disabled' : ''}>Comprar</button>
          <button class="btn alt" id="m-skip">No comprar</button>
        </div>`}`, true);
  if(remote) return;
  /* one-shot: un doble toque disparaba buyDecision DOS veces y el segundo
     autoEndTurn avanzaba el turno de nuevo (endTurn no revalida la fase) */
  const once = fn => () => { $('#m-buy').onclick = null; $('#m-skip').onclick = null; fn(); };
  $('#m-buy').onclick = once(() => buyDecision(true));
  $('#m-skip').onclick = once(() => buyDecision(false));
}

/* ---------------- CONSTRUIR (zona completa) ---------------- */
/* Panel de construcciones: casillas de las zonas completas del jugador
   en turno. El coste es +15%, +20% y +35% sobre la base para los niveles 1, 2 y 3. */
function showBuildModal(){
  busy = true; renderAction(Engine.snapshot());   /* bloquea el resto de botones */
  const st0 = Engine.snapshot();
  /* ¿los botones deciden aquí? (local) o viajan por internet (invitado);
     viendo el panel de otro jugador, los importes quedan deshabilitados */
  const inter = !(window.Online && Online.active) || Online.isMySeat(st0.curPi);
  const guest = window.Online && Online.active && !Online.isHost;
  const draw = () => {
    const st = Engine.snapshot();
    const p = st.players[st.curPi];
    /* zonas completas del jugador: grupo → casillas */
    const owned = {};
    p.props.forEach(t => { const g = TILES[t].g; (owned[g] = owned[g] || []).push(t); });
    const fullGroups = Object.keys(owned).filter(g =>
      owned[g].length === TILES.filter(x => x.g === g).length);
    const rows = fullGroups.map(g => {
      const header = `<div class="bgroup" style="--gc:${GROUPS[g].color}">Zona ${GROUPS[g].name} · Billete de ${money(GROUPS[g].den)}</div>`;
      const items = owned[g].map(t => {
        const tt = TILES[t];
        const built = tt.built || 0;
        const cost = Engine.upgradeCost(t);
        const cur = Engine.rentOf(t);
        const next = built < 3 ? tt.price * Engine.builtMult[built + 1] : null;
        const dots = '●'.repeat(built) + '○'.repeat(3 - built);
        const btn = built >= 3
          ? `<button class="btn alt" disabled>MÁXIMO</button>`
          : inter
            ? `<button class="btn bbuild" data-t="${t}" ${p.cash < cost ? 'disabled' : ''}>${money(cost)}</button>`
            : `<button class="btn alt" disabled>${money(cost)}</button>`;
        return `<div class="brow">
          <div class="bi">
            <div class="bn">${tt.name}</div>
            <div class="bd">Renta ${money(cur)}${next ? ' → <b>' + money(next) + '</b>' : ' · máxima'}</div>
          </div>
          <div class="bl" title="Nivel ${built}/3">${dots}</div>
          ${btn}
        </div>`;
      }).join('');
      return header + items;
    }).join('');
    openModal(`
      <h3>Construir en tus zonas</h3>
      ${fullGroups.length ? `<div class="mtext">Al comprar, la casilla queda en <b>nivel 1</b>. Con la zona completa
        podés mejorar: <b>nivel 2</b> renta ×2 y <b>nivel 3</b> renta ×4. El coste de mejora es <b>+15%, +20% y +35%</b> sobre la base para los niveles 1, 2 y 3.</div>`
        : `<div class="mtext">Aún no tienes ninguna <b>zona completa</b>. Reúne todas las casillas
        del mismo color para poder mejorar (del nivel 1 al 2 y del 2 al 3).</div>`}
      ${rows}
      <div class="rentrows"><div><span>Efectivo de ${p.name}</span><span class="hl">${money(p.cash)}</span></div></div>
      <div class="btnrow"><button class="btn" id="m-ok">Listo</button></div>`, true);
    document.querySelectorAll('.bbuild').forEach(b => {
      b.onclick = async () => {
        b.onclick = null;   /* one-shot: el motor acepta mejorar de nuevo si la plata alcanza — el doble toque cobraba 2 niveles */
        if(guest){
          Online.sendAction({type:'upgrade', tile:+b.dataset.t});
          /* el anfitrión aplica la mejora y la publica: cuando el espejo
             llega, el panel refresca nivel, renta y efectivo (si sigue abierto) */
          const repaint = () => {
            if(document.querySelector('#overlay').classList.contains('hidden')) return;
            if(!document.querySelector('#modal .bbuild')) return;
            draw();
          };
          setTimeout(repaint, 700); setTimeout(repaint, 1800);
          return;
        }
        const r = Engine.upgrade(Engine.snapshot().curPi, +b.dataset.t);
        if(r) await handleEvents(r.ev);
        draw();                     /* refresca el panel con el nuevo nivel */
      };
    });
    $('#m-ok').onclick = () => {
      if(guest){ Online.sendAction({type:'buildDone'}); closeModal(); busy = false; renderAll(); return; }
      closeModal(); busy = false; renderAll();
    };
  };
  draw();
}
function onBuild(){
  if(busy) return;
  const st = Engine.snapshot();
  if(window.Online && Online.active){
    if(!Online.isMySeat(st.curPi)){ toast('No es tu turno: esperá al tuyo.', 'gold'); return; }
    /* construcción privada: el panel se abre en la pantalla de quien construye */
    if(!Online.isHost){ Online.sendAction({type:'build'}); showBuildModal(); return; }
  }
  showBuildModal();
}

/* ---------------- VENDER PROPIEDADES ---------------- */
/* Panel de venta de tus casillas: cada una devuelve EXACTAMENTE su
   precio original de compra (no el valor con mejoras ni el de canje).
   Como construir: en tu turno, antes de tirar. La casilla queda libre
   para otros compradores; las mejoras construidas se pierden sin
   reembolso (vuelven al banco, como en una bancarrota). */
function showSellModal(){
  busy = true; renderAction(Engine.snapshot());   /* bloquea el resto de botones */
  const guest = window.Online && Online.active && !Online.isHost;
  const draw = () => {
    const st = Engine.snapshot();
    const p = st.players[st.curPi];
    /* tus casillas agrupadas por zona (todas, no solo las completas) */
    const zones = {};
    p.props.forEach(t => { const g = TILES[t].g; (zones[g] = zones[g] || []).push(t); });
    const rows = Object.keys(zones).map(g => {
      const header = `<div class="bgroup" style="--gc:${GROUPS[g].color}">Zona ${GROUPS[g].name} · Billete de ${money(GROUPS[g].den)}</div>`;
      const items = zones[g].map(t => {
        const tt = TILES[t];
        const built = tt.built || 0;
        return `<div class="brow">
          <div class="bi">
            <div class="bn">${tt.name}</div>
            <div class="bd">Renta ${money(Engine.rentOf(t))}${built ? ' · nivel ' + built + '/3: se pierde al vender' : ''}</div>
          </div>
          <button class="btn warn bsell" data-t="${t}">${money(tt.price)}</button>
        </div>`;
      }).join('');
      return header + items;
    }).join('');
    openModal(`
      <h3>Vender propiedades</h3>
      ${rows ? `<div class="mtext">El banco te paga <b>el precio original de compra</b> de cada casilla y queda libre para otros compradores. Las mejoras construidas se pierden <b>sin reembolso</b>.</div>` : '<div class="mtext">No tenés propiedades para vender todavía.</div>'}
      ${rows}
      <div class="rentrows"><div><span>Efectivo de ${p.name}</span><span class="hl">${money(p.cash)}</span></div></div>
      <div class="btnrow"><button class="btn" id="m-ok">Listo</button></div>`, true);
    document.querySelectorAll('.bsell').forEach(b => {
      b.onclick = () => {
        Sfx.click();
        const t = +b.dataset.t;
        const tt = TILES[t];
        const built = tt.built || 0;
        /* confirmación: qué casilla, cuánto vuelve y qué se pierde */
        openModal(`
          <h3>Vender ${tt.name}</h3>
          <div class="mtext">El banco te paga el <b>precio original de compra</b>: <b>${money(tt.price)}</b>.
            La casilla queda libre${built ? ` y sus <b>${built} mejora(s) se pierden sin reembolso</b>` : ''}.</div>
          <div class="btnrow">
            <button class="btn alt" id="m-no">Cancelar</button>
            <button class="btn warn" id="m-yes">Vender por ${money(tt.price)}</button>
          </div>`, true);
        $('#m-no').onclick = () => { Sfx.click(); draw(); };
        $('#m-yes').onclick = async () => {
          Sfx.click();
          if(guest){
            /* invitado: la valida y aplica el anfitrión; el estado llega en
               el espejo (igual que la mejora) */
            Online.sendAction({type:'sell', tile:t});
            Online.sendAction({type:'buildDone'});
            closeModal(); busy = false; renderAll();
            toast('Venta pedida: el banco la aplica en un momento.', 'gold');
            return;
          }
          const r = Engine.sell(Engine.snapshot().curPi, t);
          if(r) await handleEvents(r.ev);
          draw();                     /* refresca el panel: la vendida desaparece */
        };
      };
    });
    $('#m-ok').onclick = () => {
      if(guest){ Online.sendAction({type:'buildDone'}); closeModal(); busy = false; renderAll(); return; }
      closeModal(); busy = false; renderAll();
    };
  };
  draw();
}
function onSell(){
  if(busy) return;
  const st = Engine.snapshot();
  if(window.Online && Online.active){
    if(!Online.isMySeat(st.curPi)){ toast('No es tu turno: esperá al tuyo.', 'gold'); return; }
    /* panel privado: se abre en la pantalla de quien vende (como construir) */
    if(!Online.isHost){ Online.sendAction({type:'build'}); showSellModal(); return; }
  }
  showSellModal();
}

/* ================= TACUMBÚ: fianza o 3 rondas ================= */
/* Al CAER en la cárcel se abre la decisión: pagar Gs. 300.000 y tirar el
   dado normalmente, o no pagar y perder 3 rondas sin tirar. En línea el
   panel se espeja al dispositivo del que decide; los demás esperan. */
function showJailModal(pi){
  const decider = !(window.Online && Online.active) || Online.isMySeat(pi);
  if(window.Online && Online.isHost) Online.noteModal({kind:'jail', pi});
  const st = Engine.snapshot();
  const p = st.players[pi];
  const can = p.cash >= JAIL_FINE;
  openModal(`
    <div class="deedhead" style="background:#20304A">
      <div class="g">CÁRCEL DE TACUMBÚ</div>
      <div class="n" style="font-size:16px;">${sbEsc(p.name)}</div>
    </div>
    <div class="mtext">${decider
      ? 'Caíste en Tacumbú. Elegí: pagás la fianza y tirás el dado normalmente, o no pagás y cumplís <b>3 rondas</b> preso sin tirar.'
      : p.name + ' está decidiendo en Tacumbú…'}</div>
    <div class="btnrow">
      <button class="btn" id="j-pay" ${(!decider || !can) ? 'disabled' : ''}>PAGAR ${money(JAIL_FINE)} Y TIRAR</button>
      <button class="btn alt" id="j-stay" ${decider ? '' : 'disabled'}>NO PAGAR: 3 RONDAS</button>
    </div>
    ${decider && !can ? '<div class="mtext">No te alcanza para la fianza: te quedás preso.</div>' : ''}
  `, true);
  $('#j-pay').onclick = () => {
    $('#j-pay').onclick = null; $('#j-stay').onclick = null;   /* one-shot: el doble toque aplicaba la fianza dos veces */
    if(window.Online && Online.active && !Online.isHost){
      Online.sendAction({type:'jailPay'}); closeModal(); return;
    }
    applyJailDecision(Engine.jailPay());
  };
  $('#j-stay').onclick = () => {
    $('#j-pay').onclick = null; $('#j-stay').onclick = null;
    if(window.Online && Online.active && !Online.isHost){
      Online.sendAction({type:'jailStay'}); closeModal(); return;
    }
    applyJailDecision(Engine.jailStay());
  };
}

async function applyJailDecision(r){
  closeModal();
  if(r) await handleEvents(r.ev);
  renderAll();
  await autoEndTurnSafe();
}

/* ---------------- SUBASTA · esquina inferior derecha ---------------- */
/* ================= SUBASTA · sistema Bankroll de Plato ================= */
/* Al CAER en la casilla de SUBASTA se abre el intercambio y el turno queda
   bloqueado hasta resolver. Flujo:
   1) El que cayó ve sus propiedades parpadear en el tablero y ofrece UNA
      (o cancela).
   2) Los rivales contraofertan con una casilla suya:
      · EN LÍNEA cada uno desde su propio dispositivo, a la vez.
      · PRESENCIAL se le pasa el teléfono a cada rival por turno (handoff)
        y luego vuelve al que cayó para decidir.
   3) El que cayó revisa las ofertas y ELIGE la que más le convenga.
   4) CONFIRMACIÓN FINAL: el rival elegido ve la vista previa de las dos
      casillas (grupo, casas y renta) y decide si canjea o rechaza.
   Si todos los rivales pasan o rechazan, la subasta se cierra sola y el
   turno sigue. La cuenta regresiva (~90 s) solo corre en línea; en
   presencial el teléfono pasa de mano en mano sin reloj (como mesa real). */
const SUBASTA_SECS = 90;
const sbEsc = s => String(s).replace(/[&<>"']/g, c =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
let SB = null;      /* {pa, ta, offers:{pb->tb}, passed, confirm, deadline, hand} */
let sbTick = null;  /* intervalo de la cuenta regresiva */

/* ---- helpers del motor auxiliares ---- */
/* rivales del iniciador pa que aún pueden competir: vivos y con casillas */
function sbRivals(st, pa){
  return st.order.filter(i => i !== pa && st.players[i].alive && st.players[i].props.length);
}

/* arranca la subasta al caer en la casilla (la abre el anfitrión/turno local
   y la reparten los invitados cuando les llega el paquete) */
function subastaOpen(pa){
  const st = Engine.snapshot();
  SB = {
    pa, ta:null, offers:{}, passed:{}, confirm:null, open:true,
    deadline: Date.now() + SUBASTA_SECS * 1000,
    online: !!(window.Online && Online.active),
    amHost: !!(window.Online && Online.isHost),
    id: 0,
    /* presencial: orden de handoff — el que cayó, luego cada rival con
       propiedades, y al final vuelve al que cayó para decidir */
    hand: null,
  };
  if(SB.online && SB.amHost){ SB.id = ++sbTradeSeq; Online.subastaBroadcast(SB.id, pa); }
  sbStopTick();
  if(!SB.online){
    /* PRESENCIAL: cadena de manos — inicia el que cayó */
    SB.hand = {stage:'offer', next:0};
  }
  drawSubasta();
  sbTick = setInterval(() => {
    if(!SB){ sbStopTick(); return; }
    if(!SB.online) return;                        /* el reloj es solo online */
    const left = Math.max(0, Math.ceil((SB.deadline - Date.now()) / 1000));
    const el = document.getElementById('sb-count');
    if(el) el.innerHTML = 'Subasta cierra en <b>' + left + '</b> seg';
    if(left <= 0) subastaCancel(true);
  }, 1000);
}
function sbStopTick(){ if(sbTick){ clearInterval(sbTick); sbTick = null; } }

/* cierra el panel y despega el parpadeo de las casillas */
function subastaClose(){
  sbStopTick();
  SB = null;
  const w = document.getElementById('subasta-wrap');
  if(w) w.remove();
  if(typeof sbBlinkClear === 'function') sbBlinkClear();
  busy = false;
}

/* CANCELAR (o cierre por tiempo): sin canje, el turno sigue.
   En línea SOLO el anfitrión resuelve: si un invitado corre la resolución
   en su espejo (tradeClose + endTurn) la aplica EN PARALELO con la real del
   anfitrión — doble desenlace y turno fantasma. El invitado cierra su
   panel y espera el tdone/estado que viene del anfitrión. */
function subastaCancel(timeout = false){
  const sb = SB; if(!sb) return;
  Sfx.click();
  const msg = timeout ? 'La subasta se cerró por tiempo.' : 'Subasta cancelada.';
  if(sb.online && !sb.amHost){
    if(sb.pa === myPi()) Online.subastaStop();   /* el que abrió la corta para todos */
    subastaClose();
    toast(msg, 'gold');
    return;
  }
  if(sb.online){ Online.subastaStop(); }
  subastaFinishLocal(false, msg);
}

/* aplica el cierre local (anfitrión o modo local): termina la fase auction */
async function subastaFinishLocal(applied, msg){
  const sb = SB; if(!sb) return;
  if(!applied) Sfx.subastaOff();   /* cancelada o todos pasaron */
  subastaClose();
  busy = true;
  const r = Engine.tradeClose();
  if(r) await handleEvents(r.ev);
  if(msg) toast(msg, applied ? 'good' : 'gold');
  busy = false; renderAll();
  await autoEndTurnSafe();
}

/* autoEndTurn protegido: la fase tras tradeClose es 'end' o 'roll' (6 extra) */
async function autoEndTurnSafe(){
  const st = Engine.snapshot();
  if(!st) return;
  if(st.phase === 'over'){ showWinnerModal(); return; }
  if(st.phase === 'end') await autoEndTurn(gameGen);
  else renderAll();
}

/* el iniciador elige la contraoferta de pb: NO canjea todavía — va a
   confirmación final y pb ve la vista previa de las dos casillas */
function subastaAccept(pb){
  const sb = SB; if(!sb || sb.confirm) return;
  const tb = sb.offers[pb];
  if(tb === undefined || tb === null) return;
  Sfx.click();
  sb.confirm = {pa:sb.pa, pb, ta:sb.ta, tb};
  if(sb.online){
    if(sb.amHost) Online.subastaConfirm(pb, tb);          /* reparte la confirmación */
    else Online.subastaAcceptTrade(sb.pa, pb, sb.ta, tb); /* invitado: la pide al anfitrión */
  }
  if(sb.hand){                        /* presencial: el teléfono pasa a pb */
    sb.hand.stage = 'confirm'; sb.hand.pb = pb; sb.open = false;
  }
  drawSubasta();
}

/* vista previa de una casilla dentro de la confirmación del canje */
function sbPrevHtml(i, verb){
  const t = TILES[i], g = GROUPS[t.g] || {};
  const st = Engine.snapshot();
  const built = (st.built && st.built[i]) || 0;
  return `<div class="sbp-prev">
    <span class="sbp-prevchip" style="background:${g.color || '#9AA5B1'}"></span>
    <div class="sbp-prevtxt"><b>${sbEsc(t.name)}</b>
      <span>${g.name ? sbEsc(g.name) : ''}${built ? ' · nivel ' + built + '/3' : ''}</span>
      <span class="sbp-rent">renta ${money(Engine.rentOf(i))}</span></div>
    <span class="sbp-prevverb">${verb}</span>
  </div>`;
}

/* el rival CONFIRMA el canje: se aplica con el bono para ambos */
async function sbConfirmYes(){
  const sb = SB; if(!sb || !sb.confirm) return;
  Sfx.click();
  const {pa, pb, ta, tb} = sb.confirm;
  if(sb.online && !sb.amHost){
    Online.subastaConfirmOk();               /* el anfitrión aplica y reparte */
    sb.confirm = null; drawSubasta();        /* este panel espera el cierre */
    return;
  }
  subastaClose();
  busy = true;
  if(sb.online) await Online.subastaAcceptTrade(pa, pb, ta, tb);  /* anfitrión: aplica + avisa — se ESPERA: sin esto autoEndTurn competía con el canje y el turno quedaba clavado */
  else { const r = Engine.tradeProps(pa, pb, ta, tb); if(r) await handleEvents(r.ev); }
  toast('¡SUBASTA COMPLETA! El banco paga ' + money(TRADE_BONUS) + ' a cada uno.', 'good');
  busy = false; renderAll();
  await autoEndTurnSafe();
}

/* el rival RECHAZA: la contraoferta muere y la subasta sigue (o se cierra sola) */
function sbConfirmNo(){
  const sb = SB; if(!sb || !sb.confirm) return;
  Sfx.click();
  const pb = sb.confirm.pb;
  const nm = Engine.snapshot().players[pb].name;
  if(sb.online && !sb.amHost){
    Online.subastaConfirmNo();
    sb.confirm = null; drawSubasta();
    toast('Rechazaste el canje: esperando que ' + Engine.snapshot().players[sb.pa].name + ' decida.', 'gold');
    return;
  }
  if(sb.online) Online.subastaDelOffer(pb);
  if(sb.hand) sb.hand.stage = 'decide';      /* presencial: el teléfono vuelve al que cayó */
  subastaRecvDelOffer(pb);
  toast(nm + ' rechazó el canje.', 'gold');
}

/* llega la confirmación pendiente (repartida por el anfitrión) */
function subastaRecvConfirm(pb, tb){
  if(!SB) return;
  SB.confirm = {pa:SB.pa, pb, ta:SB.ta, tb};
  drawSubasta();
}

/* la contraoferta de pb murió (la rechazó él mismo en la confirmación) */
function subastaRecvDelOffer(pb){
  if(!SB) return;
  delete SB.offers[pb];
  SB.passed = SB.passed || {}; SB.passed[pb] = true;
  if(SB.confirm && SB.confirm.pb === pb) SB.confirm = null;
  drawSubasta();
  sbCheckAutoClose();
}

/* ¿ya pasaron o rechazaron TODOS los rivales que pueden competir? */
function sbAllPassed(){
  const sb = SB; if(!sb) return false;
  const rivals = sbRivals(Engine.snapshot(), sb.pa);
  if(!rivals.length) return true;
  return rivals.every(i => sb.passed && sb.passed[i]);
}

/* si el iniciador ya ofreció y nadie puede (o quiere) canjear: cierre
   automático. Se llama tras CADA cambio de la subasta: pasar, rechazar
   una confirmación y también cuando el iniciador por fin ofrece su
   casilla con todos los rivales ya pasados (antes ese caso quedaba
   esperando a que el iniciador cancelara: el panel decía "esperando
   contraofertas" que ya no podían llegar). */
function sbCheckAutoClose(){
  const sb = SB;
  if(!sb || sb.confirm) return;
  if(sb.ta === null || sb.ta === undefined) return;
  if(!sbAllPassed()) return;
  if(sb.online){
    if(sb.amHost){
      Online.subastaStop();
      subastaFinishLocal(false, 'Todos los rivales pasaron: la subasta se cerró sin canje.');
    }
  } else {
    subastaFinishLocal(false, 'Todos los rivales pasaron: la subasta se cerró sin canje.');
  }
}

/* el anfitrión recibe la decisión final del rival que confirmaba */
async function sbHostConfirmOk(){
  const sb = SB; if(!sb || !sb.confirm) return;
  const {pa, pb, ta, tb} = sb.confirm;
  subastaClose();
  busy = true;
  await Online.subastaAcceptTrade(pa, pb, ta, tb);   /* aplica el canje y avisa a todos — esperado, ídem sbConfirmYes */
  toast('¡SUBASTA COMPLETA! El banco paga ' + money(TRADE_BONUS) + ' a cada uno.', 'good');
  busy = false; renderAll();
  await autoEndTurnSafe();
}
function sbHostConfirmNo(){
  const sb = SB; if(!sb || !sb.confirm) return;
  const pb = sb.confirm.pb;
  const nm = Engine.snapshot().players[pb].name;
  Online.subastaDelOffer(pb);
  subastaRecvDelOffer(pb);
  toast(nm + ' rechazó el canje.', 'gold');
}

/* panel flotante — estructura visual del video de Plato: una ranura blanca
   con la ficha del dueño asomando a la izquierda, PASAR arriba a la derecha,
   ✓ dorado al costado, línea de espera y al pie bono + cuenta regresiva */
function sbMount(){
  let w = document.getElementById('subasta-wrap');
  if(!w){
    w = document.createElement('div');
    w.id = 'subasta-wrap';
    w.innerHTML = '<div id="sbp"></div>';
    document.body.appendChild(w);
  }
  subastaPlace();
  return w;
}

/* el panel flota sobre el CENTRO DEL TABLERO (no de la pantalla): cubre
   justo el rectángulo de #board y deja ver las casillas de alrededor;
   se reacomoda al redimensionar la ventana */
function subastaPlace(){
  const w = document.getElementById('subasta-wrap');
  const b = document.getElementById('board');
  if(!w || !b) return;
  const r = b.getBoundingClientRect();
  if(!r.width) return;
  w.style.left = Math.max(0, r.left - 6) + 'px';
  w.style.top = Math.max(0, r.top - 6) + 'px';
  w.style.width = Math.min(window.innerWidth, r.width + 12) + 'px';
  w.style.height = Math.min(window.innerHeight, r.height + 12) + 'px';
}
if(!window.__subastaPlaceHook){
  window.__subastaPlaceHook = true;
  window.addEventListener('resize', subastaPlace);
  window.addEventListener('orientationchange', subastaPlace);
}

/* Oculta temporalmente el panel al mantener pulsado el fondo de subasta,
   dejando ver el tablero; vuelve al soltar o cancelar el gesto. */
let sbPeekActive = false;
function sbPeekStart(e){
  const wrap = document.getElementById('subasta-wrap');
  if(!SB || !wrap || !wrap.contains(e.target) || e.target.closest('#sbp')) return;
  sbPeekActive = true;
  wrap.classList.add('sbp-peeking');
  /* Si el gesto comenzó sobre una casilla del tablero, usa esa casilla
     como selección de oferta/contraoferta antes de volver a mostrar el panel. */
  const tile = document.elementFromPoint(e.clientX, e.clientY);
  const tileEl = tile && tile.closest ? tile.closest('#board .tile[data-tile]') : null;
  if(tileEl) sbSelectTile(+tileEl.dataset.tile);
}
function sbPeekEnd(){
  if(!sbPeekActive) return;
  sbPeekActive = false;
  const wrap = document.getElementById('subasta-wrap');
  if(wrap) wrap.classList.remove('sbp-peeking');
}
if(!window.__subastaPeekHook){
  window.__subastaPeekHook = true;
  document.addEventListener('pointerdown', sbPeekStart, true);
  document.addEventListener('pointerup', sbPeekEnd, true);
  document.addEventListener('pointercancel', sbPeekEnd, true);
  window.addEventListener('blur', sbPeekEnd);
}

/* ranura: ficha del jugador al costado + cuerpo según estado */
function sbSlot(color, name, bodyHtml, tap){
  return `<div class="sbp-slot${tap ? ' tap' : ''}"${tap ? ' data-act="open"' : ''}>
    <span class="sbp-tok" style="--c:${color}"></span>
    <div class="sbp-name">${sbEsc(name)}</div>
    ${bodyHtml}
  </div>`;
}
/* lista de casillas para elegir dentro de la ranura */
function sbRows(items){
  return `<div class="sbp-list">` + items.map(r =>
    `<button class="sbp-row${r.sel ? ' sel' : ''}" data-t="${r.t}">
       <span>${r.name}</span><span class="sbp-rent">${r.sub}</span>
     </button>`).join('') + `</div>`;
}
/* casilla puesta: nombre + renta de hoy */
function sbPropHtml(i){
  return `<div class="sbp-prop"><b>${tileName(i)}</b><span>renta ${money(Engine.rentOf(i))}</span></div>`;
}

/* ¿quién actúa en esta pantalla?
   · EN LÍNEA: tu asiento (anfitrión 0, invitado mySlot).
   · PRESENCIAL: quien tenga el teléfono ahora (handoff de la subasta);
     fuera de subasta, el jugador en turno. */
function myPi(){
  const st = Engine.snapshot();
  if(!st) return -1;
  if(window.Online && Online.active){
    return Online.isHost ? 0 : (Online.mySlot !== undefined ? Online.mySlot : -1);
  }
  if(SB && SB.hand){
    const h = SB.hand;
    if(h.stage === 'offer' || h.stage === 'decide') return SB.pa;
    if(h.stage === 'counter' || h.stage === 'confirm') return h.pb;
  }
  return st.curPi;
}

/* presencial: avanza la cadena de manos tras cada paso */
function sbHandNext(){
  const sb = SB; if(!sb || !sb.hand) return;
  const rivals = sbRivals(Engine.snapshot(), sb.pa);
  const h = sb.hand;
  if(h.stage === 'offer'){
    if(sb.ta === null || sb.ta === undefined){ h.stage = 'offer'; return; }  /* sin casilla: sigue él */
    if(!rivals.length){ h.stage = 'decide'; sbCheckAutoClose(); return; }    /* nadie puede competir: cierre, no esperar una decisión vacía */
    h.stage = 'counter'; h.idx = 0; h.pb = rivals[0];
  } else if(h.stage === 'counter'){
    const passed = sb.passed || {};
    let k = (h.idx || 0) + 1;
    while(k < rivals.length && passed[rivals[k]]) k++;      /* los que pasaron no reciben el teléfono */
    if(k < rivals.length){ h.idx = k; h.pb = rivals[k]; }
    else h.stage = 'decide';
  }
  sb.open = false;
  sbCheckAutoClose();     /* si ya pasaron todos: la subasta se cierra sola */
}

/* Selecciona una propiedad tanto desde la lista como directamente
   sobre el tablero cuando el panel está oculto temporalmente. */
function sbSelectTile(t){
  const sb = SB; if(!sb || sb.confirm) return;
  const st = Engine.snapshot();
  const me = myPi();
  if(me === sb.pa){
    if(sb.ta !== null && sb.ta !== undefined) return;
    if(!st.players[sb.pa].props.includes(t)) return;
    sb.ta = t; sb.open = false; sbBlink([t]);
    /* el iniciador ofreció tarde (todos ya pasaron): puede tocar el cierre
       automático, tanto si es anfitrión (resuelve acá) como invitado
       (lo resuelve el anfitrión al llegar su 'toffer') */
    if(sb.online){ Online.subastaOfferTa(t); sbCheckAutoClose(); }
    else if(sb.hand) sbHandNext();
  } else {
    const p = st.players[me];
    if(!p || !p.props.includes(t) || (sb.passed && sb.passed[me])) return;
    sb.offers = sb.offers || {}; sb.offers[me] = t; sb.open = false;
    if(sb.online) Online.subastaCounter(sb.id, t);
    else if(sb.hand) sbHandNext();
  }
  drawSubasta();
}

/* dibuja el panel según el papel de esta pantalla */
function drawSubasta(){
  const sb = SB; if(!sb) return;
  const st = Engine.snapshot();
  const A = st.players[sb.pa];
  const me = myPi();
  const iAmA = me === sb.pa;
  const open = !!sb.open;
  const presencial = !sb.online;
  const h = sb.hand || null;

  /* ranura del iniciador: su casilla en oferta (o la elige tocando) */
  let top;
  if(sb.ta !== null && sb.ta !== undefined){
    top = sbSlot(A.color, A.name, sbPropHtml(sb.ta), false);
  } else if(iAmA){
    const rows = A.props.map(i => ({t:i, name:tileName(i), sub:money(Engine.rentOf(i))}));
    top = sbSlot(A.color, A.name + ' · vos',
      open ? sbRows(rows) : '<div class="sbp-add">Tocá acá para ofrecer tu casilla</div>', true);
  } else {
    top = sbSlot(A.color, A.name, '<div class="sbp-emp">eligiendo su casilla…</div>', false);
  }

  /* cuerpo central: según papel */
  let mid;
  if(sb.confirm){
    const C = sb.confirm, B = st.players[C.pb];
    if(me === C.pb){
      mid = `<div class="sbp-confirm">
        <div class="sbp-ctitle">Vista previa del canje — ¿lo cerrás, <b>${sbEsc(B.name)}</b>?</div>
        ${sbPrevHtml(C.ta, 'RECIBÍS')}
        ${sbPrevHtml(C.tb, 'DÁS')}
        <div class="sbp-cbtns">
          <button class="sbp-cno" id="sb-no">RECHAZAR</button>
          <button class="sbp-cyes" id="sb-yes">ACEPTAR CANJE</button>
        </div>
        <div class="sbp-cnote">Al confirmar, el banco paga ${money(TRADE_BONUS)} a cada uno.</div>
      </div>`;
    } else {
      mid = `<div class="sbp-own"><b>${sbEsc(B.name)}</b> está viendo la vista previa y decide si confirma el canje…</div>`;
    }
  } else if(iAmA){
    /* iniciador: lista de contraofertas recibidas (aceptar la que quieras) */
    const offers = Object.keys(sb.offers).map(k => ({pb:+k, tb:sb.offers[k]}));
    if(sb.ta === null || sb.ta === undefined){
      mid = `<div class="sbp-own">Primero ofrecé tu casilla (la de arriba).</div>`;
    } else if(offers.length){
      mid = `<div class="sbp-offers">` + offers.map(o => {
        const B = st.players[o.pb];
        return `<button class="sbp-off" data-accept="${o.pb}">
          <span class="sbp-tok mini" style="--c:${B.color}"></span>
          <span class="sbp-offtxt"><b>${sbEsc(B.name)}</b> ofrece <b>${tileName(o.tb)}</b>
            <span class="sbp-rent">renta ${money(Engine.rentOf(o.tb))}</span></span>
          <span class="sbp-offbtn">ACEPTAR</span>
        </button>`;
      }).join('') + `</div>`;
    } else {
      mid = `<div class="sbp-own">Esperando contraofertas de los rivales…</div>`;
    }
  } else {
    /* rival: elegís tu contraoferta (una casilla tuya) */
    const B = st.players[me];
    const passed = sb.passed && sb.passed[me];
    const canAnswer = !presencial || (h && h.stage === 'counter' && h.pb === me);
    if(B && B.props.length && !passed && canAnswer){
      const mine = (sb.offers[me] !== undefined);
      const rows = B.props.map(i => ({t:i, name:tileName(i), sub:money(Engine.rentOf(i)), sel:i === sb.offers[me]}));
      mid = `<div class="sbp-own">${mine ? 'Tu contraoferta: <b>' + tileName(sb.offers[me]) + '</b> — tocá otra para cambiarla' : 'Contraofertá con una casilla tuya'}</div>` +
        (mine && !open ? '' : sbRows(rows));
    } else if(presencial && !canAnswer && h && h.stage === 'offer'){
      mid = `<div class="sbp-emp"><b>${sbEsc(A.name)}</b> está eligiendo su casilla…</div>`;
    } else if(presencial && !canAnswer && h && h.stage === 'decide'){
      mid = `<div class="sbp-emp">Terminaron las contraofertas: le pasás el teléfono a <b>${sbEsc(A.name)}</b> para decidir.</div>`;
    } else if(presencial && !canAnswer){
      mid = `<div class="sbp-emp">No es tu turno de contraofertar: esperá.</div>`;
    } else {
      mid = `<div class="sbp-own">${passed ? 'Pasaste esta subasta: esperando que ' + sbEsc(A.name) + ' decida…' : 'No tenés casillas para contraofertar.'}</div>`;
    }
  }

  /* pie y botones: PASAR arriba; el iniciador tiene ✕ para cancelar la
     subasta; el rival con contraoferta hecha ve su ✓ dorado */
  sbMount().querySelector('#sbp').innerHTML = `
    <div class="sbp-main">
      <div class="sbp-slots">${top}
        <div class="sbp-slot">
          <div class="sbp-name">CONTRAOFERTAS</div>
          ${mid}
        </div>
      </div>
      <div class="sbp-side">
        ${!(sb.confirm && me === sb.confirm.pb) ? `<button class="sbp-pass" id="sb-pass">PASAR</button>` : ''}
        ${iAmA ? `<button class="sbp-ok sbp-cancel" id="sb-cancel" title="Cancelar subasta">✕</button>`
               : ((sb.confirm && me === sb.confirm.pb) ? ''
                   : (sb.offers[me] !== undefined
                   ? `<button class="sbp-ok" id="sb-ok" title="Contraoferta lista">✓</button>` : ''))}
      </div>
    </div>
    ${presencial && h && (h.stage === 'counter' || h.stage === 'decide' || h.stage === 'confirm')
      ? `<div class="sbp-wait hand">📲 Pasale el dispositivo a <b>${sbEsc(st.players[h.stage === 'decide' ? sb.pa : h.pb].name)}</b>
           ${h.stage === 'counter' ? 'para su contraoferta' : h.stage === 'confirm' ? 'para confirmar el canje con la vista previa' : 'para aceptar una oferta o cancelar'}</div>`
      : `<div class="sbp-wait">${iAmA
          ? (sb.ta === null ? 'Elegí tu casilla y esperá las contraofertas…' : 'Tocá ACEPTAR en la oferta que más te convenga')
          : 'Contraofertá con una casilla tuya antes de que cierre'}</div>`}
    <div class="sbp-foot">
      <div class="sbp-bonus"><b>${money(TRADE_BONUS)}</b> de bono para ambos jugadores al completar la subasta</div>
      ${sb.online ? `<div class="sbp-count" id="sb-count">Subasta cierra en <b>${SUBASTA_SECS}</b> seg</div>` : ''}
    </div>`;

  /* clicks: elegir casilla (iniciador o rival), aceptar oferta, cancelar */
  document.querySelectorAll('#subasta-wrap .sbp-row[data-t]').forEach(b => {
    b.onclick = e => {
      e.stopPropagation();
      Sfx.click();
      const t = +b.dataset.t;
      sbSelectTile(t);
    };
  });
  document.querySelectorAll('#subasta-wrap .sbp-off[data-accept]').forEach(b => {
    b.onclick = e => { e.stopPropagation(); subastaAccept(+b.dataset.accept); };
  });
  const slot = document.querySelector('#subasta-wrap .sbp-slot[data-act="open"]');
  if(slot) slot.onclick = () => { Sfx.click(); sb.open = true; drawSubasta(); };
  const pp = document.getElementById('sb-pass');
  if(pp) pp.onclick = () => { Sfx.click(); subastaPass(); };
  const cancel = document.getElementById('sb-cancel');
  if(cancel) cancel.onclick = () => subastaCancel(false);
  const ok = document.getElementById('sb-ok');
  if(ok) ok.onclick = () => { Sfx.click(); sb.open = false;
    if(sb.hand) sbHandNext();                   /* presencial: pasa a la siguiente mano */
    drawSubasta(); };
  const yb = document.getElementById('sb-yes');
  if(yb) yb.onclick = () => sbConfirmYes();
  const nb = document.getElementById('sb-no');
  if(nb) nb.onclick = () => sbConfirmNo();
}

/* PASAR: iniciador = cancelar subasta; rival = no participa (sigue viendo) */
function subastaPass(){
  const sb = SB; if(!sb) return;
  const me = myPi();
  if(me === sb.pa){ subastaCancel(false); return; }
  if(sb.offers[me] !== undefined) return;   /* ya contraofertó: no puede pasar */
  if(sb.confirm && me === sb.confirm.pb) return;   /* está confirmando: usa sus botones */
  sb.passed = sb.passed || {};
  sb.passed[me] = true;
  toast('Pasás esta subasta.', 'gold');
  if(sb.online) Online.subastaPass(sb.id);
  else if(sb.hand) sbHandNext();             /* presencial: siguiente mano */
  drawSubasta();
  sbCheckAutoClose();                        /* si ya pasaron todos: cierra sola */
}

/* quita el parpadeo y sus anillos de las casillas */
function sbBlinkClear(){
  document.querySelectorAll('.tile.sbblink').forEach(el => {
    el.classList.remove('sbblink');
    el.querySelectorAll('.blinkring').forEach(r => r.remove());
  });
}

/* parpadeo de las casillas del iniciador mientras elige (como en el video):
   el anillo dorado es un elemento propio que anima SOLO opacity (compositable,
   sin repaint por frame); la versión vieja animaba box-shadow+filter de la
   casilla entera */
function sbBlink(tiles){
  sbBlinkClear();
  tiles.forEach(i => {
    const el = document.querySelector('#board .tile[data-tile="' + i + '"]');
    if(!el) return;
    el.classList.add('sbblink');
    const ring = document.createElement('i');
    ring.className = 'blinkring';
    el.appendChild(ring);
  });
}

/* ---- puente con Online ---- */
let sbTradeSeq = 0;
/* llega (anfitrión → invitados) el inicio de la subasta de pa */
function subastaRecvOpen(id, pa){
  SB = {pa, ta:null, offers:{}, passed:{}, confirm:null, open:true, online:true, amHost:false,
         deadline:Date.now() + SUBASTA_SECS * 1000, id};
  sbStopTick(); drawSubasta();
  sbTick = setInterval(() => {
    if(!SB){ sbStopTick(); return; }
    const left = Math.max(0, Math.ceil((SB.deadline - Date.now()) / 1000));
    const el = document.getElementById('sb-count');
    if(el) el.innerHTML = 'Subasta cierra en <b>' + left + '</b> seg';
    if(left <= 0) subastaCancel(true);
  }, 1000);
}
/* llega la casilla ofrecida por el iniciador. Si todos los rivales ya
   pasaron antes de esta oferta, la subasta se cierra sola: en el
   anfitrión esto dispara la resolución real (tdone + tradeClose). */
function subastaRecvOffer(ta){ if(!SB) return; SB.ta = ta; drawSubasta(); sbCheckAutoClose(); }
/* llega la contraoferta tb del jugador pb */
function subastaRecvCounter(pb, tb){ if(!SB) return; SB.offers[pb] = tb; drawSubasta(); }
/* llega que pb pasó (sin contraoferta) */
function subastaRecvPass(pb){ if(!SB) return; SB.passed = SB.passed || {}; SB.passed[pb] = true; delete SB.offers[pb]; drawSubasta(); sbCheckAutoClose(); }
/* llegó el desenlace: cierre total (el motor ya aplicó el canje en el host) */
function subastaRecvDone(applied){
  if(!SB) return;
  subastaClose();
  if(applied) toast('¡SUBASTA COMPLETA! El banco paga ' + money(TRADE_BONUS) + ' a cada uno.', 'good');
  else { Sfx.subastaOff(); toast('La subasta terminó sin canje.', 'gold'); }
  renderAll();
  /* el turno del jugador en línea estaba bloqueado en 'auction':
     el siguiente paquete de estado llega con la fase ya resuelta */
}

/* aplica el canje que llega resuelto desde el canal (anfitrión) */
async function applyTrade(pa, pb, ta, tb){
  const gen = gameGen;
  busy = true;
  const r = Engine.tradeProps(pa, pb, ta, tb);
  if(!r){ busy = false; renderAll(); return null; }
  await handleEvents(r.ev);
  if(gen !== gameGen) return r;
  busy = false; renderAll();
  return r;
}

function showRules(){
  openModal(`
    <h3>Reglas de El Banquero</h3>    <div class="rulegrid">
      <div class="rulecard"><span class="rt">Objetivo</span>Ser el primero en alcanzar el patrimonio neto
        objetivo (efectivo + propiedades). También gana el último en pie o el de mayor patrimonio al
        agotarse las rondas.</div>
      <div class="rulecard"><span class="rt">Movimiento</span>Recorrido antihorario desde la <b>SALIDA</b>.
        Con 1 dado un <b>6</b> da otra tirada; con 2 dados, los <b>dobles</b>. Tres seguidas →
        <b>Tacumbú</b>. Al pasar por la salida cobrás <b>${money(SALARY)}</b>.</div>
      <div class="rulecard"><span class="rt">Propiedades</span>Caí en una libre: comprá o quedará libre.
        Propiedad ajena: pagás renta, <b>doble</b> si el dueño tiene la zona completa. Cada zona lleva el
        color de un billete (Gs. 2.000 a Gs. 100.000). En tu turno, antes de tirar, podés <b>vender al
        banco</b> tus casillas por su <b>precio original de compra</b> (las mejoras se pierden).</div>
      <div class="rulecard"><span class="rt">Construcciones</span>Con <b>zona completa</b> construís antes
        de tirar: el coste de mejora es <b>+15%</b> para nivel 1, <b>+20%</b> para nivel 2 y <b>+35%</b> para nivel 3 —
        <b>casa</b> ×4, <b>2.ª casa</b> ×6, <b>edificio</b> ×10 la renta. Cuentan en tu patrimonio.</div>
      <div class="rulecard"><span class="rt">Tacumbú · la cárcel</span>
        <span class="rl">Caés con el dado: <b>elegís</b> — pagás la fianza de <b>${money(JAIL_FINE)}</b>
          y seguís tu turno tirando normalmente, o cumplís <b>3 rondas</b> preso sin tirar
          (si no te alcanza para la fianza, quedás preso).</span>
        <span class="rl">Una carta te manda directo a Tacumbú, o sacás <b>tres 6 o dobles seguidos</b>:
          quedás preso <b>sin fianza</b> y perdés tu próximo turno.</span>
        <span class="rl">Cumplidas las rondas, salís solo y volvés a jugar con normalidad.</span></div>
      <div class="rulecard"><span class="rt">Ueno Bank</span>
        <span class="rl">La casilla verde de la columna derecha sortea un evento:</span>
        <span class="rl"><b>mocachino</b> +${money(15000)}, <b>Masivo bro</b> +${money(100000)},
          <b>intereses</b> −${money(25000)} a −${money(60000)} o <b>Inforcom</b> −${money(200000)}.</span>
        <span class="rl">O el golpe del <b>BCP</b>: congela TODO tu efectivo ${BCP_ROUNDS} rondas.</span></div>
      <div class="rulecard"><span class="rt">Subasta</span>Al <b>caer</b> en la casa de subastas se abre el
        intercambio y el juego se detiene hasta resolverlo. Tu casilla parpadea en el tablero: tocá
        <b>una para ofrecer</b> (o PASAR). Los rivales contraofertan con casillas suyas y vos
        <b>ELIGÍS la que más te convenga</b> y el rival la <b>confirma con vista previa</b> de las
        dos casillas (grupo, casas y renta): canje + <b>${money(TRADE_BONUS)}</b> de bono para ambos,
        o la rechaza. Si todos pasan, <b>la subasta se cierra sola</b>. ~90 segundos y cierra sola en línea.</div>
      <div class="rulecard"><span class="rt">Bote</span>Impuestos y multas se acumulan. Quien cae
        en la <b>Plaza Uruguaya</b> se lo lleva TODO.</div>
      <div class="rulecard gwide"><span class="rt">Bancarrota e inactividad</span>Bancarrota: patrimonio ≤
        Gs. 0 o efectivo por debajo de <b>${money(DEBT_LIMIT)}</b>; las propiedades vuelven al banco. Si
        activaste el temporizador, un jugador sin actuar es expulsado y pierde todo.</div>
    </div>
    <div class="btnrow"><button class="btn" id="m-ok">Entendido</button></div>`);
  $('#modal').classList.add('rules');   /* grilla compacta: sin barra de desplazamiento */
  $('#m-ok').onclick = closeModal;
}

/* ---------------- TEMPORIZADOR DE INACTIVIDAD ---------------- */
let idleDeadline = 0, idleInt = null, idleT = 0, idlePausedLeft = null;
function armIdleTick(){
  idleInt = setInterval(async () => {
    const snap = Engine.snapshot();
    if(!snap) return;
    if(snap.phase === 'over'){ clearInterval(idleInt); idleInt = null; return; }
    if(snap.phase === 'auction' || SB){                 /* subasta abierta: no corre el reloj de inactividad (tiene reloj propio) */
      idleDeadline = Date.now() + idleT * 1000;
      return;
    }
    /* busy ya NO protege la fase 'buy': si el que decide se desconectó, el
       latido republishaba el modal para siempre y la mesa entera quedaba
       congelada — justo para eso existe la expulsión. El resto de esperas
       con busy (animaciones, cartas, construcción) sí posponen el reloj. */
    if(busy && snap.phase !== 'buy'){ idleDeadline = Date.now() + idleT * 1000; return; }
    const left = Math.max(0, Math.ceil((idleDeadline - Date.now()) / 1000));
    const el = document.getElementById('tmr-' + snap.curPi);
    if(el) el.textContent = ' ⏱' + left + 's';
    if(left <= 0){
      clearInterval(idleInt); idleInt = null;
      busy = true;
      closeModal();                                     /* cierra la decisión espejada (compra/cárcel) en esta pantalla */
      const r = Engine.expel(snap.curPi);               /* el motor avanza el turno en roll/buy/end/resolve/jail */
      if(r) await handleEvents(r.ev, true);
      busy = false;
      renderAll();
    }
  }, 250);
}
function startIdleTimer(st){
  if(window.Online && Online.active && !Online.isHost) return;   /* solo el anfitrión cronometra */
  if(idleInt){ clearInterval(idleInt); idleInt = null; }
  idlePausedLeft = null;
  idleT = st.cfg.idle || 0;
  if(!idleT || st.phase === 'over' || !st.players[st.curPi].alive) return;
  idleDeadline = Date.now() + idleT * 1000;
  armIdleTick();
}
function stopIdleTimer(){
  if(idleInt){ clearInterval(idleInt); idleInt = null; }
  idlePausedLeft = null;
}
/* Con la app/pestaña en segundo plano el reloj se pausa: al volver,
   el jugador recupera el tiempo que le quedaba en lugar de ser expulsado. */
document.addEventListener('visibilitychange', () => {
  if(document.hidden){
    if(idleInt){
      clearInterval(idleInt); idleInt = null;
      idlePausedLeft = Math.max(0, idleDeadline - Date.now());
    }
  } else if(idlePausedLeft !== null && idleT){
    idleDeadline = Date.now() + idlePausedLeft;
    idlePausedLeft = null;
    armIdleTick();
  }
});

/* ---------------- FLUJO PRINCIPAL ---------------- */
let busy = false;
let gameGen = 0;   // se incrementa al iniciar partida: invalida los flujos asíncronos de la anterior

async function animatePath(pi, path, ev = []){
  const gen0 = gameGen;
  const salaryEv = ev.find(e => e.type === 'cash' && (e.reason || '').includes('Salario'));
  const el = document.getElementById('tok-' + pi);
  /* duración del deslizamiento por casilla: recorridos largos corren más
     para que el turno no se haga eterno */
  const dur = path.length <= 4 ? 300 : path.length <= 8 ? 270 : 245;
  if(el) el.style.transitionDuration = dur + 'ms';
  for(let k = 0; k < path.length; k++){
    if(gameGen !== gen0) return;   /* la partida se reinició a mitad del recorrido: no seguir animando el juego viejo */
    const pos = path[k];
    const c = tileCenter(pos);            /* centro exacto de la casilla visitada */
    tokenTrail(pi);                        /* estela: copia en el punto anterior (vídeo 1) */
    if(el && c){
      el.style.transform = 'translate(' + c.x + 'px,' + c.y + 'px) translate(-50%,-50%)';
    }
    /* esperar a que el deslizamiento TERMINE de verdad: el toque y los
       efectos suenan cuando la ficha PISA la casilla — antes se disparaban
       al arrancar el paso y el sonido se adelantaba a la ficha */
    await sleep(dur + 40);
    hopToken(pi);                          /* aplastamiento elástico al aterrizar */
    Sfx.step();                            /* toque sonoro AL LLEGAR a la casilla */
    if(pos === 0 && salaryEv){
      coinBurst(pi);
      /* el toast del salario ya viaja dentro del paso del guion: no duplicar */
      if(window.Online) Online.silentRec(true);
      toast(salaryEv.reason + ': +' + money(SALARY), 'good');
      if(window.Online) Online.silentRec(false);
      Sfx.gain();
      log('💰 <b>' + Engine.snapshot().players[pi].name + '</b> cobra salario en SALIDA');
      salaryEv.done = true;
    }
    await sleep(path.length > 6 ? 40 : 70);
  }
  hopToken(pi, true);                      /* rebote de aterrizaje */
  if(el) el.style.transitionDuration = ''; /* restaurar la duración del CSS */
  if(salaryEv && !salaryEv.done){
    coinBurst(pi);
    if(window.Online) Online.silentRec(true);
    toast(salaryEv.reason, 'good'); Sfx.gain();
    if(window.Online) Online.silentRec(false);
  }
  renderTokens(Engine.snapshot());
}

/* ---------------- FIN DE TURNO AUTOMÁTICO ---------------- */
/* Tras resolver la jugada, el turno pasa solo: una pausa breve deja leer
   qué pasó (toasts) y el siguiente jugador recibe el mando directamente.
   Sin botón "Terminar turno". */
async function autoEndTurn(gen){
  const st = Engine.snapshot();
  if(st.phase === 'over'){ busy = false; renderAll(); showWinnerModal(); return; }
  if(st.phase !== 'end'){ busy = false; renderAll(); return; }
  renderAll();                        /* muestra "terminó su jugada…" */
  await sleep(1100);
  if(gen !== gameGen) return;
  const r = Engine.endTurn();
  if(r) await handleEvents(r.ev, true);
  if(gen !== gameGen) return;
  busy = false;
  if(Engine.snapshot().phase === 'over'){ renderAll(); showWinnerModal(); return; }
  renderAll();
}

async function onRoll(remote = false){
  if(busy) return;
  if(window.Online && Online.active && !remote){
    if(!Online.isMySeat(Engine.snapshot().curPi)){ toast('No es tu turno: esperá al tuyo.', 'gold'); return; }
    if(!Online.isHost){ Online.sendAction({type:'roll'}); return; }
  }
  busy = true; renderAction(Engine.snapshot());
  const gen = gameGen;
  const st0 = Engine.snapshot();
  const pi = st0.curPi;
  const pname = st0.players[pi].name;
  const res = Engine.rollDice();               /* el número se decide ANTES de animar */
  if(!res){ busy = false; renderAll(); return; }
  /* el paso del guion sale ya: los invitados animan su tirada en paralelo */
  if(window.Online && Online.isHost){
    Online.recStep({k:'roll', d1:res.d1, d2:res.d2, pi, path:res.path, ev:res.ev});
    Online.flushPublish();
  }
  const dice = [...document.querySelectorAll('#dome .die:not(.hidden)')];
  nudgeDice();                                 /* se acomoda en un punto nuevo (vídeo) */
  /* el cubo gira durante TODO el sonido y planta el número al acabarse,
     sin rebote final: la ficha arranca inmediatamente */
  const soundMs = Sfx.rollDice(st0.cfg.dice);   /* lanzamiento grabado al azar */
  await Promise.all(dice.map((d, i) => tumbleTo(d, i === 0 ? res.d1 : res.d2, soundMs)));
  if(gen !== gameGen) return;
  log('🎲 <b>' + pname + '</b> saca ' + (res.d2 ? res.d1 + ' + ' + res.d2 + ' = ' + (res.d1 + res.d2) : res.d1));

  if(res.triples){
    toast('¡Tres tiradas máximas seguidas! Directo a Tacumbú.', 'bad');
    await handleEvents(res.ev);
    if(gen !== gameGen) return;
    await autoEndTurn(gen);
    return;
  }

  await animatePath(pi, res.path, res.ev);
  if(gen !== gameGen) return;
  let r = Engine.resolveLanding();
  let guard = 0;
  while(guard++ < 8){
    const stepEv = r.ev.find(e => e.type === 'stepmove');
    await handleEvents(r.ev);
    if(gen !== gameGen) return;
    if(r.offer){ showBuyModal(r.offer.tile); return; }   // busy sigue true hasta decidir
    if(r.over) break;
    if(r.chain === undefined) break;
    if(stepEv && r.chain !== 0){
      await animatePath(pi, stepEv.path, r.ev);
      if(gen !== gameGen) return;
    } else {
      renderTokens(Engine.snapshot());
      await sleep(430);
      if(gen !== gameGen) return;
    }
    r = Engine.resolveLanding();
  }
  if(r && r.over){ busy = false; renderAll(); showWinnerModal(); return; }
  await autoEndTurn(gen);                       /* el turno pasa solo */
}
