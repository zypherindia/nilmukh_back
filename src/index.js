require('module-alias/register');
const http = require('http');
const vars = require('@/config/var');
const app = require('@/app');
const Logger = require('@/service/logger');
const Socket = require('@/service/socket');
const { initSocketBridge } = require('@/service/whatsappSocketBridge');

const { port, env } = vars;

const server = http.createServer(app);
const io = Socket.listen(server);

if (vars.whatsapp.service) {
  initSocketBridge(io);
}

Logger.info(`ENV : ${env}`);
if (vars.whatsapp.service) {
  if (vars.whatsapp.backendUrl) {
    Logger.info(`WhatsApp proxy : ${vars.whatsapp.backendUrl}`);
  } else {
    Logger.warn('WHATSAPP_SERVICE=true but WHATSAPP_BACKEND_URL is missing — restart server after updating .env');
  }
}

server.listen(port, '0.0.0.0', () => {
  Logger.info(`Server PORT : ${port}`);
});

module.exports = app;
