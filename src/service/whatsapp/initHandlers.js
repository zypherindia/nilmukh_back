const Logger = require('@/service/logger');
const { patchSendSeen } = require('./safeWhatsapp');

/**
 *
 * @param {object} client
 * @param {object} client.connection
 * @param {object} client.id
 * @param {object} client.info
 * @param {object} io
 */
module.exports = (client, io) => {
  if (client._handlersBound) return;
  client._handlersBound = true;

  const handleDisconnect = (reason) => {
    Logger.error(`WhatsApp disconnected: ${reason}`);
    try {
      if (client.connection) {
        client.deactivate();
      }
      io.emit('whatsapp-disconnected', client.id);
    } catch (error) {
      Logger.error(`Error during WhatsApp disconnect cleanup: ${error.message}`);
    }
  };

  const markActive = () => {
    client.updateMeta({ status: 'active', info: client.connection?.info || null });
  };

  const applySendSeenPatch = () => {
    patchSendSeen(client.connection).catch((err) => {
      Logger.error(`[whatsapp] patchSendSeen on ready failed: ${err?.message || err}`);
    });
  };

  client.connection.on('ready', () => {
    Logger.info('WhatsApp client ready');
    markActive();
    applySendSeenPatch();
    io.emit('whatsapp-ready', {
      id: client.id,
      name: client.name,
      status: 'active',
      info: client.connection?.info || null,
    });
  });

  client.connection.on('message', (message) => {
    Logger.info(`Message received from store ${client.id}: ${message.body}`);
    Logger.info(`phone number from store ${client.id}: ${message.from}`);
  });

  client.connection.on('qr', (qr) => {
    Logger.info(`WhatsApp QR received: ${qr}`);
    client.updateMeta({ status: 'inactive', info: null });
    io.emit('whatsapp-qr', { id: client.id, qr });
  });

  client.connection.on('authenticated', () => {
    Logger.info('WhatsApp authenticated');
    markActive();
    applySendSeenPatch();
    io.emit('whatsapp-authenticated', client.id);
  });

  client.connection.on('auth_failure', () => {
    handleDisconnect('Auth failure');
  });

  client.connection.on('disconnected', (reason) => {
    handleDisconnect(reason);
  });
};
