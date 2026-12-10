import { Capacitor } from '@capacitor/core';
import { logEvent } from './telemetry.js';

const LIGHT_STATUS_BG = '#f5f6f8';
const DARK_STATUS_BG = '#0b0f17';

export function isNativeMobile() {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getRuntimePlatform() {
  try {
    return Capacitor.getPlatform();
  } catch {
    return 'web';
  }
}

function sanitizeFileName(name = 'attachment') {
  const cleaned = String(name || 'attachment')
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_')
    .trim();
  return cleaned || 'attachment';
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

async function urlToBase64(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error('Unable to read attachment bytes.');
  }
  const blob = await response.blob();
  const buffer = await blob.arrayBuffer();
  return arrayBufferToBase64(buffer);
}

function triggerWebDownload(url, name) {
  const link = document.createElement('a');
  link.href = url;
  link.download = name || 'attachment';
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function shareFileUri({ title, url, dialogTitle }) {
  const { Share } = await import('@capacitor/share');
  try {
    await Share.share({ title, url, dialogTitle });
  } catch (err) {
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('cancel') || msg.includes('dismiss')) {
      return false;
    }
    throw err;
  }
  return true;
}

export async function syncNativeStatusBar(theme = 'light') {
  if (!isNativeMobile()) return;
  try {
    const { StatusBar, Style } = await import('@capacitor/status-bar');
    const isDark = theme === 'dark';
    await StatusBar.setOverlaysWebView({ overlay: false });
    await StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light });
    await StatusBar.setBackgroundColor({ color: isDark ? DARK_STATUS_BG : LIGHT_STATUS_BG });
  } catch (err) {
    logEvent('warn', 'capacitor', 'StatusBar sync skipped', {
      message: err?.message || String(err),
    });
  }
}

export function registerWebServiceWorker() {
  if (isNativeMobile() || typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }
  const isSecureLocal =
    window.location.protocol === 'https:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';
  if (!isSecureLocal) return;

  const register = () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      logEvent('warn', 'pwa', 'Service worker registration skipped', {
        message: err?.message || String(err),
      });
    });
  };

  if (document.readyState === 'complete') {
    register();
  } else {
    window.addEventListener('load', register, { once: true });
  }
}

export function initNativeConnector({ theme = 'light' } = {}) {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-platform', getRuntimePlatform());
  }
  if (isNativeMobile()) {
    void syncNativeStatusBar(theme);
  } else {
    registerWebServiceWorker();
  }
}

const backHandlerStack = [];
let backListenerInitialized = false;

function ensureNativeBackListener() {
  if (backListenerInitialized || !isNativeMobile()) return;
  backListenerInitialized = true;

  import('@capacitor/app')
    .then(({ App: CapApp }) =>
      CapApp.addListener('backButton', ({ canGoBack }) => {
        try {
          for (let i = backHandlerStack.length - 1; i >= 0; i -= 1) {
            const fn = backHandlerStack[i];
            if (typeof fn === 'function' && fn({ canGoBack })) {
              return;
            }
          }
          if (canGoBack && typeof window !== 'undefined') {
            window.history.back();
            return;
          }
          void CapApp.exitApp();
        } catch (err) {
          logEvent('warn', 'capacitor', 'Back button handler failed', {
            message: err?.message || String(err),
          });
        }
      })
    )
    .catch(() => {
      backListenerInitialized = false;
    });
}

export function registerNativeBackHandler(handler) {
  if (!isNativeMobile() || typeof handler !== 'function') {
    return () => {};
  }

  ensureNativeBackListener();
  backHandlerStack.push(handler);

  return () => {
    const idx = backHandlerStack.lastIndexOf(handler);
    if (idx !== -1) {
      backHandlerStack.splice(idx, 1);
    }
  };
}

export async function openExternalUrl(url) {
  if (!url) return;
  if (isNativeMobile() && /^https?:\/\//i.test(url)) {
    const { Browser } = await import('@capacitor/browser');
    await Browser.open({ url });
    return;
  }
  const opened = window.open(url, '_blank', 'noopener,noreferrer');
  if (!opened) {
    triggerWebDownload(url, 'attachment');
  }
}

export async function openAttachmentOnPlatform({ url, name = 'attachment', previewKind = 'download' }) {
  if (!url) return;

  if (!isNativeMobile()) {
    if (previewKind === 'download') {
      triggerWebDownload(url, name);
      return;
    }
    const opened = window.open(url, '_blank', 'noopener,noreferrer');
    if (!opened) {
      triggerWebDownload(url, name);
    }
    return;
  }

  if (/^https?:\/\//i.test(url) && previewKind !== 'download') {
    const { Browser } = await import('@capacitor/browser');
    await Browser.open({ url });
    return;
  }

  const { Directory, Filesystem } = await import('@capacitor/filesystem');
  const safeName = sanitizeFileName(name);
  const base64Data = await urlToBase64(url);
  const cachePath = `attachments/${Date.now()}-${safeName}`;
  await Filesystem.writeFile({
    path: cachePath,
    data: base64Data,
    directory: Directory.Cache,
    recursive: true,
  });
  const { uri } = await Filesystem.getUri({
    path: cachePath,
    directory: Directory.Cache,
  });
  await shareFileUri({
    title: safeName,
    url: uri,
    dialogTitle: `Open ${safeName}`,
  });
}

export async function downloadAttachmentOnPlatform({ url, name = 'attachment' }) {
  if (!url) return { savedTo: 'none', fileName: name };

  const safeName = sanitizeFileName(name);
  if (!isNativeMobile()) {
    triggerWebDownload(url, safeName);
    return { savedTo: 'browser', fileName: safeName };
  }

  const { Directory, Filesystem } = await import('@capacitor/filesystem');
  const base64Data = await urlToBase64(url);

  try {
    const docPath = `NoteNest/${safeName}`;
    await Filesystem.writeFile({
      path: docPath,
      data: base64Data,
      directory: Directory.Documents,
      recursive: true,
    });
    return { savedTo: 'documents', fileName: safeName };
  } catch {
    const cachePath = `downloads/${Date.now()}-${safeName}`;
    await Filesystem.writeFile({
      path: cachePath,
      data: base64Data,
      directory: Directory.Cache,
      recursive: true,
    });
    const { uri } = await Filesystem.getUri({
      path: cachePath,
      directory: Directory.Cache,
    });
    const shared = await shareFileUri({
      title: safeName,
      url: uri,
      dialogTitle: `Save ${safeName}`,
    });
    return { savedTo: shared ? 'share' : 'canceled', fileName: safeName };
  }
}
