const isRootUser = require('./isRootUser');
const privateRoute = require('./privateRoute');
const validateToken = require('./validateToken');
const ecommerceCustomerRoute = require('./ecommerceCustomerRoute');

module.exports = {
  isRootUser,
  validateToken,
  privateRoute,
  ecommerceCustomerRoute,
};
