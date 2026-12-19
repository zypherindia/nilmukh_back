const { io: ioClient } = require('socket.io-client');
const Vars = require('@/config/var');
const Logger = require('@/service/logger');

const BRIDGE_EVENTS = [
  'whatsapp-qr',
  'whatsapp-authenticated',
  'whatsapp-ready',
  'whatsapp-disconnected',
];

let bridgeSocket = null;

function initSocketBridge(serverIo) {
  if (!Vars.whatsapp.service || !Vars.whatsapp.backendUrl) return;

  if (bridgeSocket) {
    bridgeSocket.removeAllListeners();
    bridgeSocket.disconnect();
    bridgeSocket = null;
  }

  const backendUrl = Vars.whatsapp.backendUrl.replace('localhost', '127.0.0.1');

  bridgeSocket = ioClient(backendUrl, {
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 2000,
  });

  bridgeSocket.on('connect', () => {
    Logger.info('[whatsappSocketBridge] connected to WhatsApp backend');
  });

  bridgeSocket.on('disconnect', (reason) => {
    Logger.warn(`[whatsappSocketBridge] disconnected: ${reason}`);
  });

  bridgeSocket.on('connect_error', (err) => {
    Logger.error(`[whatsappSocketBridge] connect error: ${err?.message || err}`);
  });

  BRIDGE_EVENTS.forEach((event) => {
    bridgeSocket.on(event, (payload) => {
      serverIo.emit(event, payload);
    });
  });
}

module.exports = { initSocketBridge };
