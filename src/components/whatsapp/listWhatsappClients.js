const whatsappProxy = require('@/service/whatsappProxy');

exports.controller = async (req, res, next) => {
  try {
    const clients = await whatsappProxy.listDevices();
    res.status(200).json(clients);
  } catch (error) {
    next(error);
  }
};
