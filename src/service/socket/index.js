const { Server } = require('socket.io');
const Logger = require('@/service/logger');
const initHandlers = require('./initHandlers');

let socketIo = null;

module.exports = {

  get io() { return socketIo; },

  getSocketIo: () => socketIo,

  listen: (server) => {

    const io = new Server(server, {
      transports: ['websocket', 'polling'],
      cors: { origin: true, credentials: true },
    });

    socketIo = io;

    io.on('connection', (socket) => {
      Logger.info(`[socket] connected: ${socket.id}`);

      initHandlers(io, socket);

      socket.on('disconnect', (reason) => {
        Logger.info(`[socket] disconnected: ${socket.id} (${reason})`);
      });
    });

    return io;
  },
};
