const BasketMgr = require('dw/order/BasketMgr');
const Transaction = require('dw/system/Transaction');
const AdyenHelper = require('*/cartridge/adyen/utils/adyenHelper');
const adyenCheckout = require('*/cartridge/adyen/scripts/payments/adyenCheckout');
const AdyenConfigs = require('*/cartridge/adyen/utils/adyenConfigs');
const constants = require('*/cartridge/adyen/config/constants');
const AdyenLogs = require('*/cartridge/adyen/logs/adyenCustomLogs');
const setErrorType = require('*/cartridge/adyen/logs/setErrorType');
const { AdyenError } = require('*/cartridge/adyen/logs/adyenError');

function addMinutes(minutes) {
  const date = new Date();
  return new Date(date.getTime() + minutes * 60000);
}

/**
 * Checks that the added gift cards and the amount that remains after them still
 * add up to the basket total, in the basket currency
 * @param {Object[]|null} giftCardsAdded - Gift cards stored on the basket
 * @param {Object} orderAmount - Current basket total in minor units
 * @throws {AdyenError} If the basket changed after a gift card was added
 */
function validateGiftCards(giftCardsAdded, orderAmount) {
  if (!giftCardsAdded) {
    return;
  }
  const { remainingAmount } = giftCardsAdded[giftCardsAdded.length - 1];
  const amounts = giftCardsAdded
    .map(({ giftCard }) => giftCard.amount)
    .concat(remainingAmount);
  const total = amounts.reduce((sum, { value }) => sum + value, 0);
  if (
    total !== orderAmount.value ||
    amounts.some(({ currency }) => currency !== orderAmount.currency)
  ) {
    throw new AdyenError('Cart has been edited after applying a gift card');
  }
}

function createPartialPaymentsOrder(req, res, next) {
  try {
    const currentBasket = BasketMgr.getCurrentBasket();
    const giftCardsAdded = currentBasket.custom?.adyenGiftCards
      ? JSON.parse(currentBasket.custom.adyenGiftCards)
      : null;

    const orderAmount = {
      currency: currentBasket.currencyCode,
      value: AdyenHelper.getCurrencyValueForApi(
        currentBasket.getTotalGrossPrice(),
      ).value,
    };
    validateGiftCards(giftCardsAdded, orderAmount);
    const amount = giftCardsAdded
      ? giftCardsAdded[giftCardsAdded.length - 1].remainingAmount
      : orderAmount;

    const date = addMinutes(constants.GIFTCARD_EXPIRATION_MINUTES);

    const partialPaymentsRequest = {
      amount,
      merchantAccount: AdyenConfigs.getAdyenMerchantAccount(),
      reference: currentBasket.custom.adyenGiftCardsOrderNo,
      expiresAt: date.toISOString(),
    };

    const response = adyenCheckout.doCreatePartialPaymentOrderCall(
      partialPaymentsRequest,
    );

    const partialPaymentAmounts = {
      remainingAmount: response?.remainingAmount,
      amount: orderAmount,
    };
    // Cache order data to reuse at payments
    Transaction.wrap(() => {
      currentBasket.custom.partialPaymentOrderData = JSON.stringify({
        order: {
          orderData: response?.orderData,
          pspReference: response?.pspReference,
        },
        ...partialPaymentAmounts,
      });
    });

    const responseData = {
      resultCode: response?.resultCode,
      remainingAmount: response?.remainingAmount,
      amount: orderAmount,
      expiresAt: date.toISOString(),
    };

    res.json(responseData);
  } catch (error) {
    AdyenLogs.error_log('Failed to create partial payments order:', error);
    setErrorType(error, res);
  }

  return next();
}

module.exports = createPartialPaymentsOrder;
