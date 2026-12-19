const path = require('path');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');
const Client = require('./whatsapp.client.class');
const ServerError = require('@/utils/serverError');
const Vars = require('@/config/var');

const constant = require('@/config/constant');

let whatsappClients = [];
let socketIo = null;

const createNewWhatsappClient = (name, storeId = null) => {
  if (!name) throw new Error('Name is required');
  if (!socketIo) throw new Error('Socket.io is not initialized');

  const id = uuidv4();
  const client = new Client(id, name, storeId);
  whatsappClients.push(client);
  return client.getMeta();
};

const initialize = (io) => {
  if (!Vars.whatsapp.service) return;
  socketIo = io;

  const existingClients = fs.readdirSync(constant.whatsappCachePath)
    .filter((file) => fs.statSync(path.join(constant.whatsappCachePath, file)).isDirectory());

  whatsappClients = existingClients.flatMap((clientId) => {
    const metaPath = path.join(constant.whatsappCachePath, clientId, 'meta.json');
    if (!fs.existsSync(metaPath)) return [];
    try {
      const client = new Client(clientId);
      if (client.status === 'active') client.activate(io);
      return [client];
    } catch (err) {
      console.error(`WhatsApp cache skip ${clientId}:`, err.message);
      return [];
    }
  });
};

const listClients = (storeId = null) => {
  const result = whatsappClients.map((client) => client.getMeta());
  if (!storeId) return result;
  return result.filter((client) => client.store_id === storeId);
};

const getClient = (id) => whatsappClients.find((client) => client.id === id)?.getMeta();

const deleteClient = (id) => {
  const client = whatsappClients.find((c) => c.id === id);
  if (!client) throw new ServerError('NOT_FOUND', 'Whatsapp Client not found');
  client.delete();
  whatsappClients = whatsappClients.filter((c) => c.id !== id);
};

function activateClient(id) {
  const client = whatsappClients.find((c) => c.id === id);
  if (!client) throw new ServerError('NOT_FOUND', 'Whatsapp Client not found');
  client.activate(socketIo);
}

const isValidWhatsappId = (id) => whatsappClients.some((c) => c.id === id);

const getClientConnection = (id) => {
  const client = whatsappClients.find((c) => c.id === id);
  if (!client) throw new ServerError('NOT_FOUND', 'Whatsapp Client not found');
  return client.connection;
};

const updateClient = (id, name) => {
  const client = whatsappClients.find((c) => c.id === id);
  if (!client) throw new ServerError('NOT_FOUND', 'Whatsapp Client not found');
  client.updateMeta({ name });
};

const safeWhatsapp = require('./safeWhatsapp');

module.exports = {
  createClient: createNewWhatsappClient,
  initialize,
  listClients,
  getClient,
  deleteClient,
  activateClient,
  isValidWhatsappId,
  getClientConnection,
  updateClient,
  isEnabled: Vars.whatsapp.service,
  ...safeWhatsapp,
};
