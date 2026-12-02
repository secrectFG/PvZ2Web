(function () {
  'use strict';

  const input = document.getElementById('pvz-soft-keyboard');
  const panel = document.getElementById('pvz-input-panel');
  const canvas = document.getElementById('canvas');
  if (!input || !panel || !canvas) return;

  let state;
  let composing = false;
  const encoder = new TextEncoder();

  function focusInput() {
    // iOS WebKit (Safari and Chrome for iPad) can silently ignore
    // focus({preventScroll:true}) and refuse to show the keyboard.
    // Always use the plain form, and do not gate it on state.active: a real
    // tap on the field must open the keyboard even if state got out of sync.
    try { input.focus(); }
    catch (_) { try { input.focus({ preventScroll: true }); } catch (__) {} }
  }

  function placePanel() {
    const viewport = window.visualViewport;
    const bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
    const inset = Math.max(0, panel.parentElement.getBoundingClientRect().bottom - bottom);
    panel.style.setProperty('--pvz-keyboard-inset', inset + 'px');
  }

  function fullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement;
  }

  function isIPadOS() {
    return /iPad/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function syncInput() {
    if (!state || !state.active || composing) return;
    const nextValue = input.value;
    const previous = Array.from(state.lastValue);
    const next = Array.from(nextValue);
    let prefix = 0;
    while (prefix < previous.length && prefix < next.length && previous[prefix] === next[prefix]) prefix++;
    for (let i = previous.length; i > prefix; i--) state.pendingKeys.push(8);
    for (const byte of encoder.encode(next.slice(prefix).join(''))) state.pendingChars.push(byte);
    state.lastValue = nextValue;
  }

  function confirmInput() {
    if (!state || !state.active || composing) return;
    if (!input.reportValidity()) {
      focusInput();
      return;
    }
    syncInput();
    state.pendingKeys.push(13);
  }

  input.addEventListener('input', function (event) {
    if (!event.isComposing) syncInput();
  });
  input.addEventListener('compositionstart', function () { composing = true; });
  input.addEventListener('compositionend', function () {
    composing = false;
    syncInput();
  });
  input.addEventListener('keydown', function (event) {
    event.stopPropagation();
    if (!state || !state.active || composing || event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      confirmInput();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      state.pendingKeys.push(27);
    }
    // Let the native input handle deletion, selection and cursor movement;
    // input events send the resulting text to the game exactly once.
  });
  input.addEventListener('beforeinput', function (event) {
    if (!composing && !event.isComposing &&
        (event.inputType === 'insertLineBreak' || event.inputType === 'insertParagraph')) {
      event.preventDefault();
      confirmInput();
    }
  });
  // Focus as early as possible in the gesture. WebKit opens the keyboard only
  // when focus() happens inside a trusted user event, so cover pointerdown and
  // touchstart in addition to the later events.
  for (const type of ['pointerdown', 'touchstart', 'touchend', 'mousedown', 'click']) {
    input.addEventListener(type, focusInput);
  }
  // Expose a plain entry point for the fallback "show keyboard" button.
  window.PvzSoftKeyboardFocus = focusInput;
  const trigger = document.getElementById('pvz-keyboard-trigger');
  if (trigger) {
    for (const type of ['pointerdown', 'touchstart', 'click']) {
      trigger.addEventListener(type, function (event) {
        // Keep focus in this trusted gesture; never preventDefault here.
        focusInput();
      });
    }
  }
  panel.addEventListener('submit', function (event) {
    event.preventDefault();
    confirmInput();
  });

  // Keep native editing gestures and keystrokes away from SDL's canvas handlers.
  // Do not cancel their default action: Safari needs it to open the keyboard.
  for (const type of ['pointerdown', 'pointerup', 'touchstart', 'touchend',
    'mousedown', 'mouseup', 'click', 'keydown', 'keyup', 'keypress']) {
    panel.addEventListener(type, function (event) { event.stopPropagation(); });
  }

  window.PvzSoftKeyboard = {
    open: function (module) {
      state = module.wasmSoftKeyboardState || (module.wasmSoftKeyboardState = {
        active: false, pendingChars: [], pendingKeys: [], lastValue: ''
      });
      state.active = true;
      state.pendingChars.length = 0;
      state.pendingKeys.length = 0;
      state.lastValue = '';
      composing = false;
      input.value = '';
      // WebKit Fullscreen blocks the software keyboard on iPadOS. Leave
      // fullscreen on any touch device, then retry focus after it settles.
      if (fullscreenElement()) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (exit) {
          try { Promise.resolve(exit.call(document)).catch(function () {}); } catch (_) {}
        }
      }
      document.body.classList.add('pvz-needs-input');
      placePanel();
      focusInput();
      // Fallbacks for WebKit: layout may not be ready in the same tick, and
      // fullscreen exit is asynchronous. These cannot replace a real tap but
      // often succeed where the synchronous focus was ignored.
      setTimeout(focusInput, 0);
      setTimeout(function () {
        if (fullscreenElement()) {
          const label = panel.querySelector('label');
          if (label) label.textContent = '请先点右上角「退出全屏」，再点下面输入框输入名字 / Exit fullscreen first, then tap the field';
        } else {
          focusInput();
        }
      }, 200);
      window.dispatchEvent(new Event('pvz-input-open'));
    },
    close: function () {
      if (state) {
        state.active = false;
        state.pendingChars.length = 0;
        state.pendingKeys.length = 0;
        state.lastValue = '';
      }
      composing = false;
      input.value = '';
      input.blur();
      document.body.classList.remove('pvz-needs-input');
      if (!isIPadOS() && canvas.hasAttribute('tabindex')) {
        canvas.focus({ preventScroll: true });
      }
      window.dispatchEvent(new Event('pvz-input-close'));
    }
  };

  window.addEventListener('resize', placePanel);
  document.addEventListener('fullscreenchange', placePanel);
  document.addEventListener('webkitfullscreenchange', placePanel);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', placePanel);
    window.visualViewport.addEventListener('scroll', placePanel);
  }
})();
