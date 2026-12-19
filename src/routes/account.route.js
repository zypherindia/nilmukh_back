const express = require('express');
const { validate } = require('@/utils/validationHelper');
const { privateRoute } = require('@/middleware/auth');
const withDatabase = require('@/utils/withDatabase');

const createAccountTransaction = require('@/components/accounts/createAccountTransaction');
const listAccountTransaction = require('@/components/accounts/listAccountTransaction');
const transferAccountBalance = require('@/components/accounts/transferAccountBalance');

const getAccount = require('@/components/accounts/getAccount');
const updateAccount = require('@/components/accounts/updateAccount');

const createChainSettelment = require('@/components/accounts/chainSettlement/createChainSettelment');
const listChainSettelment = require('@/components/accounts/chainSettlement/listChainSettelment');
const getChainSettlement = require('@/components/accounts/chainSettlement/getChainSettlement');
const deleteChainSettelment = require('@/components/accounts/chainSettlement/deleteChainSettelment');
const shareChainSettlementPhoto = require('@/components/accounts/chainSettlement/shareChainSettlementPhoto');

const router = express.Router();

router.route('/transfer')
  .post(validate(transferAccountBalance.validationSchema), privateRoute, transferAccountBalance.controller);

router.route('/chain-settlements')
  .get(validate(listChainSettelment.validationSchema), privateRoute, listChainSettelment.controller)
  .post(validate(createChainSettelment.validationSchema), privateRoute, createChainSettelment.controller);

router.route('/chain-settlements/:chain_settlement_id/share-photo')
  .post(
    validate(shareChainSettlementPhoto.validationSchema),
    privateRoute,
    shareChainSettlementPhoto.controller,
  );

router.route('/chain-settlements/:chain_settlement_id')
  .get(validate(getChainSettlement.validationSchema), privateRoute, getChainSettlement.controller)
  .delete(validate(deleteChainSettelment.validationSchema), privateRoute, withDatabase(deleteChainSettelment.controller));


router.route('/:account_id')
  .get(validate(getAccount.validationSchema), privateRoute, getAccount.controller)
  .put(validate(updateAccount.validationSchema), privateRoute, updateAccount.controller);

router.route('/:account_id/transactions')
  .get(validate(listAccountTransaction.validationSchema), privateRoute, listAccountTransaction.controller)
  .post(validate(createAccountTransaction.validationSchema), privateRoute, createAccountTransaction.controller);

router.route('/:account_id/transfer')
  .post(validate(transferAccountBalance.validationSchema), privateRoute, transferAccountBalance.controller);


module.exports = router;
