/**
 * XHOUSE - Ruleta personalizable
 * - Agrega / edita / elimina opciones
 * - Gira con animación
 * - Guarda en localStorage
 */
(() => {
  'use strict';

  // ---------------------------
  // Config
  // ---------------------------
  const STORAGE_KEY = 'xhouse_ruleta_options_v1';
  const DRAFT_KEY = 'xhouse_draft_v1';
  const MAX_OPTIONS = 200;
  const MAX_OPTION_LENGTH = 120;
  const DEFAULT_OPTIONS = [
    'Opción 1',
    'Opción 2',
    'Opción 3',
    'Opción 4',
    'Opción 5',
    'Opción 6'
  ];

  // Paleta de la ruleta (rojo/negro/grises)
  const SLICE_COLORS = [
    '#d91f30', // rojo
    '#141212', // negro
    '#a81726', // rojo oscuro
    '#2a2525', // gris oscuro
    '#e02a3a', // rojo brillante
    '#1b1818', // negro suave
    '#8f1320', // borgoña
    '#332c2c'  // gris
  ];

  // ---------------------------
  // Estado
  // ---------------------------
  let options = loadOptions();
  let rotation = 0;          // radianes actuales
  let isSpinning = false;
  let spinAnimId = null;

  // Sync (GitHub)
  let syncToken = '';
  let remoteSha = null;
  let isSyncing = false;
  let pushTimer = null;

  // Ronda / ganadora
  let lastWinnerIndex = null;
  let discardedThisRound = [];
  let roundNumber = 1;

  // ---------------------------
  // DOM
  // ---------------------------
  const canvas = document.getElementById('wheelCanvas');
  const ctx = canvas.getContext('2d');
  const spinBtn = document.getElementById('spinBtn');
  const resultValue = document.getElementById('resultValue');
  const resultCard = document.getElementById('resultCard');
  const winnerTile = document.getElementById('winnerTile');
  const winnerTileText = document.getElementById('winnerTileText');
  const resultActions = document.getElementById('resultActions');
  const resultRound = document.getElementById('resultRound');
  const discardWinnerBtn = document.getElementById('discardWinnerBtn');
  const restartBtn = document.getElementById('restartBtn');
  const addForm = document.getElementById('addForm');
  const optionInput = document.getElementById('optionInput');
  const optionsList = document.getElementById('optionsList');
  const emptyState = document.getElementById('emptyState');
  const optionCountLabel = document.getElementById('optionCountLabel');
  const optionsListCount = document.getElementById('optionsListCount');
  const resetBtn = document.getElementById('resetBtn');
  const formHint = document.getElementById('formHint');

  // ---------------------------
  // Init
  // ---------------------------
  function init() {
    initLock();
    applyHashOptions();
    restoreDraft();
    bindEvents();
    initTimer();
    initSync();
    render();
    // Redibujar al cambiar tamaño (el canvas es responsive)
    window.addEventListener('resize', debounce(() => {
      drawWheel(rotation);
    }, 120));
  }

  // ---------------------------
  // Password gate (básico, lado cliente)
  // ---------------------------
  const ACCESS_PASSWORD = '2208';
  const ACCESS_KEY = 'xhouse_access_v1';

  function initLock() {
    const lockScreen = document.getElementById('lockScreen');
    const lockForm = document.getElementById('lockForm');
    const lockInput = document.getElementById('lockInput');
    const lockError = document.getElementById('lockError');
    if (!lockScreen || !lockForm || !lockInput) return;

    const unlocked = sessionStorage.getItem(ACCESS_KEY) === 'ok';
    if (unlocked) {
      lockScreen.classList.add('is-hidden');
      document.body.classList.remove('is-locked');
      return;
    }

    document.body.classList.add('is-locked');
    lockScreen.classList.remove('is-hidden');

    lockForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const value = String(lockInput.value || '').trim();
      if (value === ACCESS_PASSWORD) {
        sessionStorage.setItem(ACCESS_KEY, 'ok');
        lockScreen.classList.add('is-hidden');
        document.body.classList.remove('is-locked');
        if (lockError) lockError.textContent = '';
        lockInput.value = '';
      } else {
        if (lockError) lockError.textContent = 'Contraseña incorrecta. Inténtalo de nuevo.';
        lockInput.focus();
        lockInput.select();
      }
    });
  }

  function bindEvents() {
    spinBtn.addEventListener('click', spin);

    addForm.addEventListener('submit', (e) => {
      e.preventDefault();
      addOption(optionInput.value);
    });

    optionInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        addForm.requestSubmit();
      }
    });

    optionInput.addEventListener('input', () => {
      clearHint();
      saveDraft();
    });

    resetBtn.addEventListener('click', () => {
      if (isSpinning) return;
      const ok = window.confirm('¿Restaurar las opciones de ejemplo? Se reemplazará tu lista actual.');
      if (!ok) return;
      options = DEFAULT_OPTIONS.slice();
      discardedThisRound = [];
      lastWinnerIndex = null;
      saveOptions();
      setResult('Lista restaurada. Pulsa <span class="accent">GIRAR</span>.', false);
      render();
    });

    // Delegación para editar/eliminar
    optionsList.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const index = Number(btn.getAttribute('data-index'));
      if (Number.isNaN(index)) return;
      const action = btn.getAttribute('data-action');
      if (action === 'delete') {
        removeOption(index);
      } else if (action === 'edit') {
        startEdit(index);
      }
    });

    // Guardar edición al perder foco o Enter
    optionsList.addEventListener('keydown', (e) => {
      const el = e.target.closest('[data-role="option-text"]');
      if (!el) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        el.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        el.dataset.cancelled = 'true';
        el.blur();
      }
    });

    optionsList.addEventListener('focusout', (e) => {
      const el = e.target.closest('[data-role="option-text"]');
      if (!el) return;
      commitEdit(el);
    });

    // Sincronización
    const syncForm = document.getElementById('syncForm');
    const syncTokenInput = document.getElementById('syncTokenInput');
    const syncDisconnectBtn = document.getElementById('syncDisconnectBtn');
    const copyLinkBtn = document.getElementById('copyLinkBtn');

    if (syncForm && syncTokenInput) {
      syncForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const token = normalizeOption(syncTokenInput.value);
        if (!token) {
          setSyncFeedback('Pega un token antes de conectar.', true);
          syncTokenInput.focus();
          return;
        }
        connectSync(token);
      });
    }
    if (syncDisconnectBtn) {
      syncDisconnectBtn.addEventListener('click', disconnectSync);
    }
    if (copyLinkBtn) {
      copyLinkBtn.addEventListener('click', copyShareLink);
    }

    const discardAllBtn = document.getElementById('discardAllBtn');
    if (discardAllBtn) {
      discardAllBtn.addEventListener('click', () => {
        if (isSpinning || options.length === 0) return;
        const ok = window.confirm('¿Descartar todas las opciones de la lista?');
        if (!ok) return;
        options = [];
        discardedThisRound = [];
        lastWinnerIndex = null;
        saveOptions();
        setResult('Lista descartada. <span class="accent">Agrega opciones</span> para girar.', false);
        render();
      });
    }

    if (discardWinnerBtn) {
      discardWinnerBtn.addEventListener('click', discardWinner);
    }
    if (restartBtn) {
      restartBtn.addEventListener('click', restartRound);
    }
  }

  function discardWinner() {
    if (isSpinning || lastWinnerIndex === null) return;
    const index = lastWinnerIndex;
    const value = options[index];
    if (typeof value === 'string') {
      discardedThisRound.push({ index: index, value: value });
      removeOption(index);
    }
    lastWinnerIndex = null;
    setResult('Ganadora <span class="accent">descartada</span>. Pulsa GIRAR para seguir.', false);
    updateRoundLabel();
  }

  function restartRound() {
    if (isSpinning) return;
    // Recupera las ganadoras descartadas en esta ronda
    if (discardedThisRound.length > 0) {
      const sorted = discardedThisRound.slice().sort((a, b) => a.index - b.index);
      for (const item of sorted) {
        const exists = options.some((o) => o.toLowerCase() === item.value.toLowerCase());
        if (!exists) {
          options.splice(Math.min(item.index, options.length), 0, item.value);
        }
      }
      discardedThisRound = [];
      saveOptions();
      render();
    }
    lastWinnerIndex = null;
    roundNumber++;
    setResult('Ronda reiniciada. Pulsa <span class="accent">GIRAR</span> para empezar', false);
    updateRoundLabel();
  }

  function updateRoundLabel() {
    if (!resultRound) return;
    if (discardedThisRound.length > 0) {
      resultRound.textContent = 'Ronda ' + roundNumber + ' · ' + discardedThisRound.length + ' descartada(s)';
      resultRound.hidden = false;
    } else {
      resultRound.hidden = true;
    }
  }

  // ---------------------------
  // Storage
  // ---------------------------
  function loadOptions() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return DEFAULT_OPTIONS.slice();
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return DEFAULT_OPTIONS.slice();
      const cleaned = parsed
        .map((x) => (typeof x === 'string' ? x.trim() : ''))
        .filter((x) => x.length > 0)
        .slice(0, MAX_OPTIONS);
      return cleaned.length > 0 ? cleaned : DEFAULT_OPTIONS.slice();
    } catch (err) {
      return DEFAULT_OPTIONS.slice();
    }
  }

  function saveOptions() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(options));
    } catch (err) {
      // Ignorar (modo privado, etc.)
    }
    updateShareHash();
    scheduleRemotePush();
  }

  // Guardar el texto que se está escribiendo (aunque aún no se pulse Agregar)
  function saveDraft() {
    try {
      localStorage.setItem(DRAFT_KEY, String(optionInput.value || ''));
    } catch (err) {
      // Ignorar
    }
  }

  function restoreDraft() {
    try {
      const draft = localStorage.getItem(DRAFT_KEY);
      if (draft) optionInput.value = draft;
    } catch (err) {
      // Ignorar
    }
  }

  // La URL lleva siempre las opciones: basta con abrir ese enlace en otro dispositivo
  function updateShareHash() {
    try {
      const encoded = toBase64Url(JSON.stringify(options));
      const base = window.location.href.split('#')[0];
      const next = encoded.length <= 6000 ? base + '#o=' + encoded : base;
      if (next !== window.location.href) {
        window.history.replaceState(null, '', next);
      }
    } catch (err) {
      // Ignorar (p. ej. file:// con restricciones)
    }
  }

  // ===========================================
  // Sincronización vía GitHub (options.json)
  // ===========================================
  const SYNC_OWNER = 'aguemun206-lgtm';
  const SYNC_REPO = 'xhome';
  const SYNC_PATH = 'options.json';
  const SYNC_BRANCH = 'main';
  const SYNC_TOKEN_KEY = 'xhouse_sync_token_v1';
  const SYNC_API = 'https://api.github.com/repos/' + SYNC_OWNER + '/' + SYNC_REPO + '/contents/' + SYNC_PATH;

  function setSyncStatus(state, text) {
    const el = document.getElementById('syncStatus');
    if (!el) return;
    el.setAttribute('data-state', state);
    el.textContent = text;
  }

  function setSyncFeedback(text, isError) {
    const el = document.getElementById('syncFeedback');
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('is-error', !!isError);
  }

  function updateSyncUI() {
    const input = document.getElementById('syncTokenInput');
    const disconnectBtn = document.getElementById('syncDisconnectBtn');
    if (input) input.value = syncToken;
    if (disconnectBtn) disconnectBtn.hidden = !syncToken;
    if (!syncToken) {
      setSyncStatus('local', 'Solo local');
    }
  }

  function initSync() {
    let stored = '';
    try {
      stored = localStorage.getItem(SYNC_TOKEN_KEY) || '';
    } catch (err) {
      stored = '';
    }
    updateSyncUI();
    if (stored) {
      connectSync(stored, true);
    }
  }

  async function connectSync(token, isAuto) {
    syncToken = token;
    remoteSha = null;
    try {
      localStorage.setItem(SYNC_TOKEN_KEY, token);
    } catch (err) {
      // Ignorar
    }
    updateSyncUI();
    setSyncStatus('syncing', 'Conectando...');
    setSyncFeedback('Comprobando acceso al repositorio...', false);

    const ok = await loadRemoteOptions();
    if (ok) {
      setSyncStatus('ok', 'Sincronizado');
      setSyncFeedback('Conectado. Tus opciones se guardan en options.json y se cargan en cualquier dispositivo con este enlace.', false);
      if (!isAuto) {
        const input = document.getElementById('syncTokenInput');
        if (input) input.value = '';
      }
    } else {
      syncToken = '';
      try {
        localStorage.removeItem(SYNC_TOKEN_KEY);
      } catch (err) {
        // Ignorar
      }
      updateSyncUI();
      setSyncStatus('error', 'Error');
      if (!isAuto) {
        const input = document.getElementById('syncTokenInput');
        if (input) input.focus();
      }
    }
  }

  function disconnectSync() {
    syncToken = '';
    remoteSha = null;
    if (pushTimer) {
      window.clearTimeout(pushTimer);
      pushTimer = null;
    }
    try {
      localStorage.removeItem(SYNC_TOKEN_KEY);
    } catch (err) {
      // Ignorar
    }
    updateSyncUI();
    setSyncFeedback('Desconectado. Ahora solo se guarda en este navegador.', false);
  }

  function syncHeaders() {
    return {
      'Authorization': 'Bearer ' + syncToken,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
  }

  function githubFetch(url, options) {
    const opts = Object.assign({}, options || {});
    opts.headers = Object.assign(syncHeaders(), opts.headers || {});
    return fetch(url, opts);
  }

  async function loadRemoteOptions() {
    if (!syncToken) return false;
    isSyncing = true;
    try {
      const res = await githubFetch(SYNC_API + '?ref=' + encodeURIComponent(SYNC_BRANCH) + '&t=' + Date.now(), { method: 'GET' });
      if (!res.ok) {
        setSyncFeedback('No se pudo leer options.json (HTTP ' + res.status + '). Revisa el token y sus permisos (Contents: Read and write).', true);
        return false;
      }
      const data = await res.json();
      if (!data || typeof data.content !== 'string') {
        setSyncFeedback('options.json no contiene datos válidos.', true);
        return false;
      }
      remoteSha = data.sha || null;
      let parsed;
      try {
        parsed = JSON.parse(fromBase64Utf8(data.content));
      } catch (err) {
        setSyncFeedback('options.json tiene un formato inválido.', true);
        return false;
      }
      if (!Array.isArray(parsed)) {
        setSyncFeedback('options.json debe ser una lista.', true);
        return false;
      }
      const cleaned = parsed
        .map((x) => (typeof x === 'string' ? normalizeOption(x) : ''))
        .filter((x) => x.length > 0 && x.length <= MAX_OPTION_LENGTH)
        .slice(0, MAX_OPTIONS);
      if (cleaned.length > 0) {
        options = cleaned;
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(options));
        } catch (err) {
          // Ignorar
        }
      }
      updateShareHash();
      render();
      return true;
    } catch (err) {
      setSyncFeedback('Error de red al conectar con GitHub: ' + (err && err.message ? err.message : 'desconocido'), true);
      return false;
    } finally {
      isSyncing = false;
    }
  }

  function scheduleRemotePush() {
    if (!syncToken || isSyncing) return;
    if (pushTimer) window.clearTimeout(pushTimer);
    pushTimer = window.setTimeout(() => {
      pushTimer = null;
      pushRemoteOptions();
    }, 900);
  }

  async function pushRemoteOptions() {
    if (!syncToken) return;
    isSyncing = true;
    setSyncStatus('syncing', 'Guardando...');
    const payload = toBase64Utf8(JSON.stringify(options, null, 2));
    try {
      // Si no tenemos SHA, lo consultamos antes
      if (!remoteSha) {
        const getRes = await githubFetch(SYNC_API + '?ref=' + encodeURIComponent(SYNC_BRANCH), { method: 'GET' });
        if (getRes.ok) {
          const getData = await getRes.json();
          remoteSha = getData.sha || null;
        }
      }
      const body = {
        message: 'Update options from XHouse',
        content: payload,
        branch: SYNC_BRANCH
      };
      if (remoteSha) body.sha = remoteSha;

      let res = await githubFetch(SYNC_API, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });

      if (res.status === 409 && !body.sha) {
        // Conflicto: reintentar con SHA actual
        const getRes = await githubFetch(SYNC_API + '?ref=' + encodeURIComponent(SYNC_BRANCH), { method: 'GET' });
        if (getRes.ok) {
          const getData = await getRes.json();
          body.sha = getData.sha;
          res = await githubFetch(SYNC_API, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
          });
        }
      }

      if (!res.ok) {
        let detail = '';
        try {
          const errData = await res.json();
          detail = errData && errData.message ? ' ' + errData.message : '';
        } catch (e) {
          // Ignorar
        }
        setSyncStatus('error', 'Error');
        setSyncFeedback('No se pudo guardar en GitHub (HTTP ' + res.status + ').' + detail, true);
        return;
      }
      const data = await res.json();
      remoteSha = data.content && data.content.sha ? data.content.sha : null;
      setSyncStatus('ok', 'Sincronizado');
      setSyncFeedback('Guardado en options.json (' + new Date().toLocaleTimeString() + ').', false);
    } catch (err) {
      setSyncStatus('error', 'Error');
      setSyncFeedback('Error de red al guardar: ' + (err && err.message ? err.message : 'desconocido'), true);
    } finally {
      isSyncing = false;
    }
  }

  // Enlace portátil con las opciones codificadas en el hash
  function applyHashOptions() {
    try {
      const hash = window.location.hash || '';
      const match = hash.match(/[#&]o=([A-Za-z0-9_-]+)/);
      if (!match) return;
      const parsed = JSON.parse(fromBase64Url(match[1]));
      if (!Array.isArray(parsed)) return;
      const cleaned = parsed
        .map((x) => (typeof x === 'string' ? normalizeOption(x) : ''))
        .filter((x) => x.length > 0 && x.length <= MAX_OPTION_LENGTH)
        .slice(0, MAX_OPTIONS);
      if (cleaned.length > 0) {
        options = cleaned;
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(options));
        } catch (err) {
          // Ignorar
        }
      }
    } catch (err) {
      // Hash inválido: ignorar
    }
  }

  async function copyShareLink() {
    const url = window.location.href.split('#')[0] + '#o=' + toBase64Url(JSON.stringify(options));
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(url);
      } else {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setSyncFeedback('Enlace copiado. Ábrelo en tu otro dispositivo para cargar estas opciones.', false);
    } catch (err) {
      setSyncFeedback('No se pudo copiar automáticamente. Copia la URL de la barra del navegador.', true);
      window.prompt('Copia este enlace:', url);
    }
  }

  function toBase64Utf8(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }

  function fromBase64Utf8(b64) {
    const binary = atob(String(b64).replace(/\s/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function toBase64Url(str) {
    return toBase64Utf8(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fromBase64Url(str) {
    let b64 = String(str).replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    return fromBase64Utf8(b64);
  }

  // ---------------------------
  // Opciones CRUD
  // ---------------------------
  function addOption(rawValue) {
    // Permite pegar varias opciones, una por línea
    const lines = String(rawValue || '').split(/\r?\n/);
    const candidates = lines.map(normalizeOption).filter((x) => x.length > 0);

    if (candidates.length === 0) {
      showHint('Escribe una opción antes de agregar.', true);
      optionInput.focus();
      return;
    }

    let added = 0;
    let duplicates = 0;
    let tooLong = 0;
    let limitReached = false;

    for (const value of candidates) {
      if (options.length >= MAX_OPTIONS) {
        limitReached = true;
        break;
      }
      if (value.length > MAX_OPTION_LENGTH) {
        tooLong++;
        continue;
      }
      const exists = options.some((o) => o.toLowerCase() === value.toLowerCase());
      if (exists) {
        duplicates++;
        continue;
      }
      options.push(value);
      added++;
    }

    if (added === 0) {
      if (limitReached) showHint('Llegaste al máximo de ' + MAX_OPTIONS + ' opciones.', true);
      else if (tooLong > 0) showHint('Una opción supera los ' + MAX_OPTION_LENGTH + ' caracteres.', true);
      else if (duplicates > 0) showHint('Esa opción ya existe.', true);
      else showHint('No se pudo agregar la opción.', true);
      return;
    }

    optionInput.value = '';
    saveDraft();
    const parts = ['Se ' + (added === 1 ? 'agregó 1 opción' : 'agregaron ' + added + ' opciones') + '.'];
    if (duplicates > 0) parts.push(duplicates + ' duplicada(s) omitida(s).');
    if (tooLong > 0) parts.push(tooLong + ' demasiado larga(s).');
    if (limitReached) parts.push('Máximo ' + MAX_OPTIONS + ' opciones alcanzado.');
    showHint(parts.join(' '), duplicates > 0 || tooLong > 0 || limitReached);
    saveOptions();
    render();
    // Scroll al final de la lista
    requestAnimationFrame(() => {
      optionsList.scrollTop = optionsList.scrollHeight;
    });
  }

  function removeOption(index) {
    if (isSpinning) return;
    if (index < 0 || index >= options.length) return;
    options.splice(index, 1);
    saveOptions();
    if (options.length < 2) {
      setResult('Agrega al menos <span class="accent">2 opciones</span> para girar.', false);
    }
    render();
  }

  function startEdit(index) {
    if (isSpinning) return;
    const el = optionsList.querySelector('[data-role="option-text"][data-index="' + index + '"]');
    if (!el) return;
    el.dataset.original = options[index];
    el.dataset.cancelled = 'false';
    el.contentEditable = 'true';
    el.focus();
    // Seleccionar todo el texto
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function commitEdit(el) {
    if (el.contentEditable !== 'true') return;
    const index = Number(el.getAttribute('data-index'));
    el.contentEditable = 'false';

    if (el.dataset.cancelled === 'true') {
      el.textContent = el.dataset.original || options[index] || '';
      return;
    }

    const value = normalizeOption(el.textContent);
    const original = el.dataset.original || '';

    if (!value) {
      // Si lo dejó vacío, revertir
      el.textContent = original;
      showHint('La opción no puede quedar vacía.', true);
      return;
    }

    // Duplicado (permitiendo el mismo índice)
    const duplicate = options.some((o, i) => i !== index && o.toLowerCase() === value.toLowerCase());
    if (duplicate) {
      el.textContent = original;
      showHint('Ya existe otra opción con ese nombre.', true);
      return;
    }

    if (value.length > MAX_OPTION_LENGTH) {
      el.textContent = original;
      showHint('La opción supera los ' + MAX_OPTION_LENGTH + ' caracteres.', true);
      return;
    }

    options[index] = value;
    el.textContent = value;
    saveOptions();
    drawWheel(rotation);
  }

  function normalizeOption(str) {
    return String(str || '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // ---------------------------
  // Render
  // ---------------------------
  function render() {
    renderList();
    renderCounts();
    drawWheel(rotation);
    updateSpinState();
  }

  function renderCounts() {
    const n = options.length;
    const label = n === 1 ? '1 opción' : n + ' opciones';
    optionCountLabel.textContent = label;
    optionsListCount.textContent = String(n);
    const discardAllBtn = document.getElementById('discardAllBtn');
    if (discardAllBtn) {
      discardAllBtn.disabled = n === 0 || isSpinning;
    }
  }

  function renderList() {
    optionsList.innerHTML = '';

    if (options.length === 0) {
      emptyState.classList.add('is-visible');
      return;
    }
    emptyState.classList.remove('is-visible');

    options.forEach((opt, index) => {
      const li = document.createElement('li');
      li.className = 'option-item';

      const num = document.createElement('span');
      num.className = 'option-index';
      num.textContent = String(index + 1).padStart(2, '0');

      const color = document.createElement('span');
      color.className = 'option-color';
      color.style.backgroundColor = SLICE_COLORS[index % SLICE_COLORS.length];
      color.setAttribute('aria-hidden', 'true');

      const text = document.createElement('span');
      text.className = 'option-text';
      text.textContent = opt;
      text.setAttribute('data-role', 'option-text');
      text.setAttribute('data-index', String(index));
      text.setAttribute('title', 'Clic en editar para modificar');

      const actions = document.createElement('div');
      actions.className = 'option-actions';

      actions.appendChild(makeIconButton({
        action: 'edit',
        index: index,
        label: 'Editar "' + opt + '"',
        className: 'icon-btn',
        svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/></svg>'
      }));

      actions.appendChild(makeDiscardButton(index, opt));

      li.appendChild(num);
      li.appendChild(color);
      li.appendChild(text);
      li.appendChild(actions);
      optionsList.appendChild(li);
    });
  }

  function makeIconButton({ action, index, label, className, svg }) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.setAttribute('data-action', action);
    btn.setAttribute('data-index', String(index));
    btn.setAttribute('aria-label', label);
    btn.title = 'Editar';
    btn.innerHTML = svg;
    return btn;
  }

  function makeDiscardButton(index, opt) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-discard';
    btn.setAttribute('data-action', 'delete');
    btn.setAttribute('data-index', String(index));
    btn.setAttribute('aria-label', 'Descartar "' + opt + '" de la lista');
    btn.title = 'Descartar de la lista';
    btn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg><span>Descartar</span>';
    return btn;
  }

  function updateSpinState() {
    const canSpin = options.length >= 2 && !isSpinning;
    spinBtn.disabled = !canSpin;
    if (options.length < 2) {
      spinBtn.title = 'Agrega al menos 2 opciones';
    } else if (isSpinning) {
      spinBtn.title = 'Girando...';
    } else {
      spinBtn.title = 'Girar la ruleta';
    }
  }

  // ---------------------------
  // Wheel drawing
  // ---------------------------
  function drawWheel(rotationRad) {
    const size = canvas.width; // 700
    const cx = size / 2;
    const cy = size / 2;
    const outerR = size / 2 - 8;
    const rimR = outerR;
    const wheelR = outerR - 18;
    const innerR = 78; // hueco central (debajo del botón)

    ctx.clearRect(0, 0, size, size);

    // Fondo general
    ctx.save();
    ctx.translate(cx, cy);

    // Aro exterior
    ctx.beginPath();
    ctx.arc(0, 0, rimR, 0, Math.PI * 2);
    ctx.fillStyle = '#1a1717';
    ctx.fill();

    // Disco de la ruleta (gira)
    ctx.save();
    ctx.rotate(rotationRad);

    const n = options.length;

    if (n === 0) {
      // Disco vacío
      drawEmptyWheel(wheelR);
    } else {
      const slice = (Math.PI * 2) / n;
      for (let i = 0; i < n; i++) {
        const start = -Math.PI / 2 + i * slice;
        const end = start + slice;

        // Porción
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, wheelR, start, end);
        ctx.closePath();
        ctx.fillStyle = SLICE_COLORS[i % SLICE_COLORS.length];
        ctx.fill();

        // Borde entre porciones
        ctx.strokeStyle = 'rgba(0,0,0,0.35)';
        ctx.lineWidth = 2;
        ctx.stroke();

        // Texto
        drawSliceText(options[i], start, end, wheelR, innerR);
      }

      // Línea sutil en el borde interno de las porciones
      ctx.beginPath();
      ctx.arc(0, 0, wheelR, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    ctx.restore(); // fin rotación

    // Centro (fijo)
    drawCenter(innerR);

    // Borde exterior brillante
    ctx.beginPath();
    ctx.arc(0, 0, wheelR + 2, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 80, 90, 0.18)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.restore();
  }

  function drawEmptyWheel(radius) {
    const n = 8;
    const slice = (Math.PI * 2) / n;
    for (let i = 0; i < n; i++) {
      const start = -Math.PI / 2 + i * slice;
      const end = start + slice;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, radius, start, end);
      ctx.closePath();
      ctx.fillStyle = i % 2 === 0 ? '#1a1717' : '#231f1f';
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Mensaje central
    ctx.save();
    ctx.rotate(0);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = '700 22px "DM Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Agrega opciones', 0, -10);
    ctx.font = '500 14px "DM Sans", sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillText('para empezar', 0, 18);
    ctx.restore();
  }

  function drawSliceText(text, start, end, wheelR, innerR) {
    const mid = start + (end - start) / 2;
    const sliceAngle = end - start;

    ctx.save();
    ctx.rotate(mid);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    // Config de texto según cantidad de porciones
    const maxWidth = wheelR - innerR - 36;
    let fontSize = 22;
    if (options.length > 60) fontSize = 9;
    else if (options.length > 36) fontSize = 10;
    else if (options.length > 24) fontSize = 11;
    else if (options.length > 16) fontSize = 12;
    else if (options.length > 12) fontSize = 14;
    else if (options.length > 8) fontSize = 16;
    else if (options.length > 6) fontSize = 18;
    else if (options.length > 4) fontSize = 20;

    // Si la porción es muy delgada, reducir un poco
    const arcLen = sliceAngle * (wheelR * 0.62);
    if (arcLen < 40) fontSize = Math.min(fontSize, 13);
    if (arcLen < 28) fontSize = Math.min(fontSize, 11);
    if (arcLen < 18) fontSize = Math.min(fontSize, 9);

    // Con muchísimas porciones, omitir texto para evitar solapamientos
    if (arcLen < 11) {
      ctx.restore();
      return;
    }

    ctx.font = '700 ' + fontSize + 'px "DM Sans", sans-serif';
    ctx.fillStyle = '#f6f2ef';

    const label = truncateToWidth(text, maxWidth, fontSize);

    // Sombra para legibilidad
    ctx.shadowColor = 'rgba(0,0,0,0.65)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 1;

    // Texto en horizontal, apuntando hacia el centro desde el borde derecho
    // En el ángulo "mid" (que ya incluye el -PI/2 base), dibujamos hacia afuera
    ctx.fillText(label, wheelR - 22, 0);

    ctx.restore();
  }

  function truncateToWidth(text, maxWidth, fontSize) {
    ctx.save();
    ctx.font = '700 ' + fontSize + 'px "DM Sans", sans-serif';
    if (ctx.measureText(text).width <= maxWidth) {
      ctx.restore();
      return text;
    }
    let t = text;
    while (t.length > 1 && ctx.measureText(t + '…').width > maxWidth) {
      t = t.slice(0, -1);
    }
    ctx.restore();
    return t.trimEnd() + '…';
  }

  function drawCenter(innerR) {
    // Sombra del centro
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, innerR + 8, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fill();
    ctx.restore();

    // Anillo
    const grad = ctx.createLinearGradient(0, -innerR, 0, innerR);
    grad.addColorStop(0, '#3a3333');
    grad.addColorStop(1, '#100e0e');
    ctx.beginPath();
    ctx.arc(0, 0, innerR + 2, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    // Disco central
    ctx.beginPath();
    ctx.arc(0, 0, innerR - 4, 0, Math.PI * 2);
    ctx.fillStyle = '#151313';
    ctx.fill();

    // Anillo rojo fino
    ctx.beginPath();
    ctx.arc(0, 0, innerR - 4, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(225, 29, 46, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // ===========================================
  // Temporizador personalizable
  // ===========================================
  const TIMER_KEY = 'xhouse_timer_duration_v1';
  let timerDuration = 300;   // segundos configurados
  let timerRemaining = 300;  // segundos restantes
  let timerRunning = false;
  let timerEndAt = 0;
  let timerInterval = null;

  function initTimer() {
    const card = document.getElementById('timerCard');
    const toggleBtn = document.getElementById('timerToggleBtn');
    const resetBtn = document.getElementById('timerResetBtn');
    const applyBtn = document.getElementById('timerApplyBtn');
    const minInput = document.getElementById('timerMin');
    const secInput = document.getElementById('timerSec');
    if (!card || !toggleBtn || !resetBtn || !applyBtn || !minInput || !secInput) return;

    timerDuration = loadTimerDuration();
    timerRemaining = timerDuration;
    syncTimerInputs();

    toggleBtn.addEventListener('click', () => {
      if (timerRunning) pauseTimer();
      else startTimer();
    });

    resetBtn.addEventListener('click', resetTimer);

    applyBtn.addEventListener('click', () => {
      const min = Math.max(0, Math.min(180, parseInt(minInput.value, 10) || 0));
      const sec = Math.max(0, Math.min(59, parseInt(secInput.value, 10) || 0));
      const total = min * 60 + sec;
      if (total < 1) {
        minInput.value = '0';
        secInput.value = '5';
        setTimerDuration(5);
        return;
      }
      setTimerDuration(total);
    });

    for (const preset of card.querySelectorAll('.timer-preset')) {
      preset.addEventListener('click', () => {
        const minutes = Number(preset.getAttribute('data-minutes')) || 1;
        setTimerDuration(minutes * 60);
      });
    }

    renderTimer();
  }

  function loadTimerDuration() {
    try {
      const stored = parseInt(localStorage.getItem(TIMER_KEY), 10);
      if (Number.isFinite(stored) && stored >= 1 && stored <= 10800) return stored;
    } catch (err) {
      // Ignorar
    }
    return 300;
  }

  function saveTimerDuration() {
    try {
      localStorage.setItem(TIMER_KEY, String(timerDuration));
    } catch (err) {
      // Ignorar
    }
  }

  function syncTimerInputs() {
    const minInput = document.getElementById('timerMin');
    const secInput = document.getElementById('timerSec');
    if (!minInput || !secInput) return;
    minInput.value = String(Math.floor(timerDuration / 60));
    secInput.value = String(timerDuration % 60);
  }

  function setTimerDuration(seconds) {
    stopTimerInterval();
    timerDuration = Math.max(1, Math.min(10800, Math.round(seconds)));
    timerRemaining = timerDuration;
    saveTimerDuration();
    syncTimerInputs();
    renderTimer();
  }

  function startTimer() {
    if (timerRemaining <= 0) timerRemaining = timerDuration;
    timerEndAt = Date.now() + timerRemaining * 1000;
    timerRunning = true;
    stopTimerInterval();
    timerInterval = window.setInterval(tickTimer, 200);
    renderTimer();
  }

  function pauseTimer() {
    timerRemaining = Math.max(0, Math.ceil((timerEndAt - Date.now()) / 1000));
    stopTimerInterval();
    timerRunning = false;
    renderTimer();
  }

  function resetTimer() {
    stopTimerInterval();
    timerRunning = false;
    timerRemaining = timerDuration;
    renderTimer();
  }

  function stopTimerInterval() {
    if (timerInterval !== null) {
      window.clearInterval(timerInterval);
      timerInterval = null;
    }
  }

  function tickTimer() {
    timerRemaining = Math.max(0, Math.ceil((timerEndAt - Date.now()) / 1000));
    if (timerRemaining === 0) {
      stopTimerInterval();
      timerRunning = false;
      renderTimer();
      beepTimer();
    } else {
      renderTimer();
    }
  }

  function formatTimer(sec) {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const mm = String(m).padStart(2, '0');
    const ss = String(s).padStart(2, '0');
    return h > 0 ? h + ':' + mm + ':' + ss : mm + ':' + ss;
  }

  function renderTimer() {
    const card = document.getElementById('timerCard');
    const display = document.getElementById('timerDisplay');
    const progress = document.getElementById('timerProgress');
    const toggleBtn = document.getElementById('timerToggleBtn');
    if (!card || !display || !progress || !toggleBtn) return;

    const finished = timerRemaining === 0;
    display.textContent = finished ? '¡TIEMPO!' : formatTimer(timerRemaining);
    progress.style.width = (timerDuration > 0 ? (timerRemaining / timerDuration) * 100 : 0) + '%';

    card.classList.toggle('is-running', timerRunning);
    card.classList.toggle('is-urgent', timerRunning && timerRemaining > 0 && timerRemaining <= 10);
    card.classList.toggle('is-finished', finished);

    toggleBtn.textContent = timerRunning ? 'Pausar' : (finished ? 'Reiniciar' : (timerRemaining < timerDuration ? 'Continuar' : 'Iniciar'));

    for (const preset of card.querySelectorAll('.timer-preset')) {
      const minutes = Number(preset.getAttribute('data-minutes'));
      preset.classList.toggle('is-active', timerDuration === minutes * 60);
    }
  }

  function beepTimer() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctxAudio = new AudioCtx();
      for (let i = 0; i < 3; i++) {
        const osc = ctxAudio.createOscillator();
        const gain = ctxAudio.createGain();
        osc.type = 'sine';
        osc.frequency.value = 720;
        const t = ctxAudio.currentTime + i * 0.28;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        osc.connect(gain);
        gain.connect(ctxAudio.destination);
        osc.start(t);
        osc.stop(t + 0.2);
      }
      window.setTimeout(() => ctxAudio.close(), 1200);
    } catch (err) {
      // Audio bloqueado: ignorar
    }
  }

  // ---------------------------
  // Spin logic
  // ---------------------------
  function spin() {
    if (isSpinning) return;
    if (options.length < 2) {
      setResult('Agrega al menos <span class="accent">2 opciones</span> para girar.', false);
      showHint('Necesitas mínimo 2 opciones.', true);
      optionInput.focus();
      return;
    }

    isSpinning = true;
    updateSpinState();
    resultCard.classList.remove('is-winner');
    setResult('Girando...', false);

    const n = options.length;
    const slice = (Math.PI * 2) / n;

    // Elegimos un ganador al azar
    const winnerIndex = Math.floor(Math.random() * n);

    // Queremos que el centro de la porción ganadora quede bajo el puntero (arriba, -PI/2).
    // La porción i (sin rotación extra) tiene su centro en: -PI/2 + i*slice + slice/2
    // Tras rotar "rotation", su centro está en: rotation + (-PI/2 + i*slice + slice/2)
    // Queremos que eso = -PI/2 (mod 2PI)  => rotation + i*slice + slice/2 = 0 (mod 2PI)
    // => rotation_target ≡ -(i*slice + slice/2) (mod 2PI)

    const current = rotation;
    const currentNorm = mod2pi(current);

    // Un pequeño offset aleatorio dentro de la porción (para que no caiga siempre al centro exacto)
    const padding = slice * 0.12;
    const offsetWithin = (Math.random() * (slice - padding * 2)) - (slice / 2 - padding);

    let targetBase = mod2pi(-(winnerIndex * slice + slice / 2) + offsetWithin);

    // Asegurar que gire hacia adelante varias vueltas
    const extraSpins = 5 + Math.floor(Math.random() * 3); // 5-7 vueltas
    let delta = targetBase - currentNorm;
    if (delta < 0) delta += Math.PI * 2;
    delta += extraSpins * Math.PI * 2;

    const startRotation = current;
    const endRotation = current + delta;
    const duration = 4200 + Math.random() * 800; // ms
    const startTime = performance.now();

    function animate(now) {
      const elapsed = now - startTime;
      const t = Math.min(elapsed / duration, 1);
      const eased = easeOutCubic(t);
      rotation = startRotation + (endRotation - startRotation) * eased;
      drawWheel(rotation);

      if (t < 1) {
        spinAnimId = requestAnimationFrame(animate);
      } else {
        rotation = endRotation;
        drawWheel(rotation);
        isSpinning = false;
        updateSpinState();
        announceWinner(winnerIndex);
      }
    }

    spinAnimId = requestAnimationFrame(animate);
  }

  function announceWinner(index) {
    const winner = options[index];
    if (typeof winner !== 'string') {
      setResult('Listo.', false);
      return;
    }
    lastWinnerIndex = index;

    // Forzar reflow para reiniciar animaciones aunque caiga la misma opción
    resultCard.classList.remove('is-winner');
    void resultCard.offsetWidth;
    resultCard.classList.add('is-winner');

    if (winnerTile && winnerTileText) {
      winnerTileText.textContent = winner;
      winnerTile.hidden = false;
      // Reiniciar animación del cuadrado
      winnerTile.style.animation = 'none';
      void winnerTile.offsetWidth;
      winnerTile.style.animation = '';
    }
    if (resultValue) resultValue.hidden = true;
    if (resultActions) resultActions.hidden = false;
    updateRoundLabel();
  }

  function setResult(html, isWinner) {
    // Permitimos HTML controlado solo para acentos que generamos nosotros
    resultValue.innerHTML = html;
    resultValue.hidden = false;
    if (winnerTile) winnerTile.hidden = true;
    if (resultActions) resultActions.hidden = true;
    if (!isWinner) {
      resultCard.classList.remove('is-winner');
      lastWinnerIndex = null;
    }
    updateRoundLabel();
  }

  // ---------------------------
  // Helpers
  // ---------------------------
  function mod2pi(a) {
    const two = Math.PI * 2;
    return ((a % two) + two) % two;
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showHint(msg, isError) {
    formHint.textContent = msg;
    formHint.classList.toggle('is-error', !!isError);
  }

  function clearHint() {
    formHint.textContent = 'Hasta 200 opciones · 120 caracteres c/u · Enter para agregar, Mayús+Enter para salto de línea.';
    formHint.classList.remove('is-error');
  }

  function debounce(fn, ms) {
    let timer = null;
    return function (...args) {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => fn.apply(this, args), ms);
    };
  }

  // ---------------------------
  // Arranque
  // ---------------------------
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
