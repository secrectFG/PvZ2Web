(function () {
  'use strict';

  // iPadOS can identify itself as a Mac, including with a connected trackpad.
  const isIPad = /iPad/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIPad) {
    document.body.classList.add('pvz-ipad');
  }

  // Launched from Home Screen (PWA standalone mode): already frameless fullscreen,
  // avoiding WebKit's Fullscreen API keyboard-spoofing warning dialog.
  const isStandalone = window.navigator.standalone === true ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  if (isStandalone) {
    document.body.classList.add('pvz-standalone');
  }

  const toolbar = document.getElementById('save-toolbar');
  const button = document.getElementById('pvz-fullscreen-btn');
  const container = document.getElementById('canvas-container');
  const canvas = document.getElementById('canvas');
  if (!toolbar || !button || !container) return;

  if (isStandalone) {
    button.hidden = true;
  }

  if (canvas && isIPad) {
    // Avoid giving the canvas focus on touch in iPadOS WebKit Fullscreen, which can
    // make WebKit treat focus/typing heuristics more aggressively.
    canvas.removeAttribute('tabindex');
  }

  let hideTimer;
  toolbar.addEventListener('pointerdown', function (event) {
    event.stopPropagation();
    if (event.pointerType !== 'touch') return;
    toolbar.classList.add('pvz-toolbar-open');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(function () {
      toolbar.classList.remove('pvz-toolbar-open');
    }, 2500);
  });
  toolbar.addEventListener('click', function (event) { event.stopPropagation(); });

  function fullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement;
  }

  function reflow() {
    if (typeof resizeCanvas === 'function') resizeCanvas();
    const active = !!fullscreenElement();
    button.textContent = active ? '⛶ 退出全屏' : '⛶ 全屏';
    button.title = active ? '退出全屏 / Exit fullscreen' : '全屏 / Enter fullscreen';
    button.setAttribute('aria-pressed', String(active));
  }

  button.addEventListener('click', async function () {
    if (isStandalone) return;
    try {
      if (fullscreenElement()) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (exit) await exit.call(document);
      } else {
        const enter = container.requestFullscreen || container.webkitRequestFullscreen;
        if (enter) await enter.call(container);
      }
    } catch (error) {
      console.warn('Fullscreen failed:', error);
    }
  });

  window.addEventListener('resize', reflow);
  window.addEventListener('orientationchange', function () { setTimeout(reflow, 250); });
  document.addEventListener('fullscreenchange', reflow);
  document.addEventListener('webkitfullscreenchange', reflow);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', reflow);
    window.visualViewport.addEventListener('scroll', reflow);
  }
  reflow();
})();
