'use strict';
/* Chat de sala: interfaz independiente del motor de El Banquero. */
window.Chat = (() => {
  let enabled = false, opened = false, unread = 0;
  let list, panel, button, input, bound = false, keyboardBound = false, nativeKeyboardInset = 0;
  const escTime = value => {
    const d = new Date(value || Date.now());
    return d.toLocaleTimeString('es-PY', {hour:'2-digit', minute:'2-digit'});
  };
  function renderUnread(){
    if(!button) return;
    button.textContent = unread ? '☏ ' + (unread > 99 ? '99+' : unread) : '☏';
    button.setAttribute('aria-label', unread ? unread + ' mensajes sin leer' : 'Abrir chat');
    button.classList.toggle('has-unread', unread > 0);
  }
  function updateKeyboardLayout(){
    if(!panel) return;
    const viewport = window.visualViewport;
    const viewportHeight = viewport
      ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
      : 0;
    // En el APK, Android comunica el inset real del teclado porque adjustNothing
    // mantiene intacto el viewport de la WebView.
    const keyboardHeight = nativeKeyboardInset || viewportHeight;
    const typing = document.activeElement === input;
    const keyboardOpen = enabled && opened && typing && keyboardHeight > 80;
    panel.classList.toggle('chat-keyboard-open', keyboardOpen);
    if(keyboardOpen) panel.style.setProperty('--chat-keyboard-offset', Math.round(keyboardHeight) + 'px');
    else panel.style.removeProperty('--chat-keyboard-offset');
  }
  function setKeyboardInset(heightDp){
    nativeKeyboardInset = Math.max(0, Number(heightDp) || 0);
    updateKeyboardLayout();
  }
  function setOpen(value){
    opened = !!value && enabled;
    panel.classList.toggle('hidden', !opened);
    if(!opened) panel.classList.remove('chat-keyboard-open');
    if(opened){
      unread = 0; renderUnread();
      requestAnimationFrame(() => { list.scrollTop = list.scrollHeight; updateKeyboardLayout(); });
    }
  }
  function addMessage(message){
    if(!list) return;
    const empty = list.querySelector('.chat-empty');
    if(empty) empty.remove();
    const row = document.createElement('div');
    row.className = 'chat-message' + (message.slot === (window.Online && Online.mySlot) ? ' mine' : '');
    const meta = document.createElement('div');
    meta.className = 'chat-meta';
    const name = document.createElement('b');
    name.textContent = message.name || 'Jugador';
    const time = document.createElement('time');
    time.textContent = escTime(message.at);
    meta.append(name, time);
    const body = document.createElement('div');
    body.className = 'chat-bubble';
    body.textContent = String(message.text || '').slice(0, 240);
    row.append(meta, body);
    list.appendChild(row);
    while(list.children.length > 100) list.removeChild(list.firstChild);
    if(opened) list.scrollTop = list.scrollHeight;
    else { unread++; renderUnread(); }
  }
  function init(){
    const tools = document.querySelector('.topbar .tools');
    if(!tools) return;
    button = document.getElementById('chat-toggle');
    if(!button){
      button = document.createElement('button');
      button.id = 'chat-toggle'; button.className = 'iconbtn hidden';
      button.type = 'button'; button.textContent = '☏';
      button.title = 'Chat de la partida'; button.setAttribute('aria-label','Abrir chat');
      const history = document.getElementById('btn-history');
      tools.insertBefore(button, history ? history.nextSibling : tools.firstChild);
    }
    panel = document.getElementById('chat-panel');
    if(!panel){
      panel = document.createElement('aside');
      panel.id = 'chat-panel'; panel.className = 'chat-panel hidden';
    panel.setAttribute('aria-label','Chat de la partida');
    panel.innerHTML = '<div class="chat-head"><div><b>CHAT DE LA PARTIDA</b><small>Mensajes para todos los jugadores</small></div><button type="button" class="chat-close" aria-label="Cerrar chat">×</button></div><div class="chat-messages" id="chat-messages" aria-live="polite"><div class="chat-empty">Todavía no hay mensajes. ¡Saludá a la mesa!</div></div><form class="chat-compose"><input id="chat-input" maxlength="240" autocomplete="off" placeholder="Escribí un mensaje…" aria-label="Escribí un mensaje"><button type="submit" aria-label="Enviar mensaje">➤</button></form>';
      const zone = document.querySelector('#screen-game .board-zone');
      const actionbar = zone && zone.querySelector('.actionbar');
      if(zone && actionbar) actionbar.insertAdjacentElement('afterend', panel);
      else document.body.appendChild(panel);
    }
    button.classList.toggle('hidden', !enabled);
    list = panel.querySelector('#chat-messages');
    input = panel.querySelector('#chat-input');
    if(!keyboardBound){
      const viewport = window.visualViewport;
      if(viewport){
        viewport.addEventListener('resize', updateKeyboardLayout);
        viewport.addEventListener('scroll', updateKeyboardLayout);
      }
      input.addEventListener('focus', () => requestAnimationFrame(updateKeyboardLayout));
      input.addEventListener('blur', () => setTimeout(updateKeyboardLayout, 100));
      keyboardBound = true;
    }
    if(!bound){
    button.addEventListener('click', () => { if(enabled) setOpen(!opened); });
    panel.querySelector('.chat-close').addEventListener('click', () => setOpen(false));
    panel.querySelector('.chat-compose').addEventListener('submit', e => {
      e.preventDefault();
      const value = input.value.trim();
      if(!value || !window.Online || !Online.sendChat(value)) return;
      input.value = '';
    });
    document.addEventListener('keydown', e => {
      if(e.key === 'Escape' && opened){ e.stopPropagation(); setOpen(false); }
    });
    bound = true;
    }
  }
  function setEnabled(value){
    if(!panel || !button) init();
    enabled = !!value;
    button.classList.toggle('hidden', !enabled);
    button.disabled = false;
    button.classList.toggle('chat-unavailable', !enabled);
    button.title = enabled ? 'Chat de la partida' : 'Disponible en partidas online';
    if(!enabled) setOpen(false);
    else{
      unread = 0; renderUnread();
      list.innerHTML = '<div class="chat-empty">Todavía no hay mensajes. ¡Saludá a la mesa!</div>';
    }
  }
  return {init, setEnabled, receive:addMessage, setKeyboardInset};
})();
