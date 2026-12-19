const Logger = require('@/service/logger');

module.exports = (io, socket) => {
  socket.on('join-user', (userId) => {
    if (!userId) return;
    socket.join(`user:${userId}`);
    Logger.info(`[socket] ${socket.id} joined user:${userId}`);
  });

  socket.on('join-store', (storeId) => {
    if (!storeId) return;
    socket.join(`store:${storeId}`);
    Logger.info(`[socket] ${socket.id} joined store:${storeId}`);
  });

  socket.on('leave-store', (storeId) => {
    if (!storeId) return;
    socket.leave(`store:${storeId}`);
    Logger.info(`[socket] ${socket.id} left store:${storeId}`);
  });
};
