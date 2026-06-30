/**
 * Electron Preload — 安全暴露后端 API 给渲染进程
 */
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('deepaudio', {
  // NCM Login
  loginQR: () => ipcRenderer.invoke('ncm:login-qr'),
  loginPhone: (phone, password) => ipcRenderer.invoke('ncm:login-phone', { phone, password }),
  checkLogin: () => ipcRenderer.invoke('ncm:check-login'),
  syncData: () => ipcRenderer.invoke('ncm:sync'),

  // Natural Language
  nlQuery: (text) => ipcRenderer.invoke('nl:query', text),

  // Player
  playerControl: (action, payload) => ipcRenderer.invoke('player:control', { action, payload }),
  playerSearch: (query) => ipcRenderer.invoke('player:search', query),

  // Taste
  getTaste: () => ipcRenderer.invoke('taste:get'),

  // Events (Main → Renderer)
  on: (channel, callback) => {
    const valid = ['player:state', 'ncm:login-status', 'ncm:login-done', 'taste:profile'];
    if (valid.includes(channel)) {
      ipcRenderer.on(channel, (_e, data) => callback(data));
    }
  },
});
