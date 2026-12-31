const Transaction = require('dw/system/Transaction');
const Money = require('dw/value/Money');
const BasketMgr = require('dw/order/BasketMgr');
const Resource = require('dw/web/Resource');
const AdyenConfigs = require('*/cartridge/adyen/utils/adyenConfigs');
const AdyenHelper = require('*/cartridge/adyen/utils/adyenHelper');
const AdyenLogs = require('*/cartridge/adyen/logs/adyenCustomLogs');
const constants = require('*/cartridge/adyen/config/constants');
const setErrorType = require('*/cartridge/adyen/logs/setErrorType');
const { AdyenError } = require('*/cartridge/adyen/logs/adyenError');

function doPartialPaymentsCall(paymentRequest) {
  try {
    return AdyenHelper.executeCall(constants.SERVICE.PAYMENT, paymentRequest);
  } catch (error) {
    AdyenLogs.fatal_log('Partial payments call failed:', error);
    return {
      error: true,
      args: {
        adyenErrorMessage: Resource.msg(
          'confirm.error.declined',
          'checkout',
          null,
        ),
      },
    };
  }
}

function responseContainsErrors(response) {
  return (
    response?.error || response?.resultCode !== constants.RESULTCODES.AUTHORISED
  );
}

function getGiftCardErrorMessage(resultCode) {
  const messageKeys = {
    [constants.RESULTCODES.REFUSED]: 'message.error.giftcard.refused',
    [constants.RESULTCODES.CANCELLED]: 'message.error.giftcard.cancelled',
  };
  return Resource.msg(
    messageKeys[resultCode] || 'message.error.giftcard',
    'error',
    null,
  );
}

/**
 * Checks that the basket total still matches the partial payments order, and
 * that the gift card is charged in the same currency
 * @param {Object} orderAmount - Current basket total in minor units
 * @param {Object} partialPaymentAmount - Basket total when the order was created
 * @param {Object} giftCardBalance - Balance to charge
 * @throws {AdyenError} If the amounts do not match
 */
function validateAmounts(orderAmount, partialPaymentAmount, giftCardBalance) {
  if (
    partialPaymentAmount?.value !== orderAmount.value ||
    partialPaymentAmount?.currency !== orderAmount.currency ||
    giftCardBalance?.currency !== orderAmount.currency
  ) {
    throw new AdyenError('Cart has been edited after applying a gift card');
  }
}

function makePartialPayment(req, res, next) {
  try {
    const request = JSON.parse(req.form.data);
    const currentBasket = BasketMgr.getCurrentBasket();

    const { encryptedCardNumber, encryptedSecurityCode, brand, giftCardBrand } =
      request;
    const paymentMethod = {
      encryptedCardNumber,
      encryptedSecurityCode,
      brand,
      type: 'giftcard',
    };
    if (!currentBasket?.custom?.partialPaymentOrderData) {
      throw new AdyenError('No partial payment order data found');
    }

    const partialPaymentOrderData = JSON.parse(
      currentBasket.custom.partialPaymentOrderData,
    );
    const orderAmount = {
      currency: currentBasket.currencyCode,
      value: AdyenHelper.getCurrencyValueForApi(
        currentBasket.getTotalGrossPrice(),
      ).value,
    };
    const giftCardBalance = JSON.parse(
      currentBasket.custom.adyenGiftCardBalance,
    );
    validateAmounts(
      orderAmount,
      partialPaymentOrderData.amount,
      giftCardBalance,
    );

    const { order } = partialPaymentOrderData;
    const partialPaymentRequest = {
      merchantAccount: AdyenConfigs.getAdyenMerchantAccount(),
      amount: giftCardBalance,
      reference: currentBasket.custom.adyenGiftCardsOrderNo,
      paymentMethod,
      order,
      shopperInteraction: constants.SHOPPER_INTERACTIONS.ECOMMERCE,
      shopperConversionId: session.sessionID.slice(0, 200),
    };

    const response = doPartialPaymentsCall(partialPaymentRequest);

    if (responseContainsErrors(response)) {
      const resultCode = response?.resultCode;
      // Refusal reasons are diagnostic only and must not reach the shopper.
      AdyenLogs.error_log(
        `Gift card partial payment not authorised. resultCode: ${resultCode}, refusalReason: ${response?.refusalReason}, refusalReasonCode: ${response?.refusalReasonCode}, pspReference: ${response?.pspReference}`,
      );
      res.json({
        error: true,
        resultCode,
        errorMessage: getGiftCardErrorMessage(resultCode),
      });
      return next();
    }

    const discountAmount = new Money(
      response.amount.value,
      response.amount.currency,
    );
    const remainingAmount = new Money(
      response.order.remainingAmount.value,
      response.order.remainingAmount.currency,
    );

    partialPaymentOrderData.remainingAmount = response?.order?.remainingAmount;

    const divideBy = AdyenHelper.getDivisorForCurrency(remainingAmount);
    const remainingAmountFormatted = remainingAmount
      .divide(divideBy)
      .toFormattedString();
    response.remainingAmountFormatted = remainingAmountFormatted;

    const discountAmountFormatted = discountAmount
      .divide(divideBy)
      .toFormattedString();
    response.discountAmountFormatted = discountAmountFormatted;

    const addedGiftCards = currentBasket?.custom?.adyenGiftCards
      ? JSON.parse(currentBasket.custom?.adyenGiftCards)
      : [];

    const dataToStore = {
      discountedAmount: discountAmountFormatted,
      expiresAt: response.order.expiresAt,
      giftCard: {
        ...response.paymentMethod,
        amount: response.amount,
        name: giftCardBrand,
        pspReference: response.pspReference,
      },
      orderAmount,
      orderCreated: !!response?.order?.orderData,
      remainingAmount: response.order.remainingAmount,
      remainingAmountFormatted,
    };

    addedGiftCards.push(dataToStore);

    Transaction.wrap(() => {
      currentBasket.custom.adyenGiftCards = JSON.stringify(addedGiftCards);
      currentBasket.custom.partialPaymentOrderData = JSON.stringify({
        ...partialPaymentOrderData,
        order: {
          orderData: response?.order?.orderData,
          pspReference: response?.order?.pspReference,
        },
      });
    });

    const totalDiscountedAmount = new Money(
      addedGiftCards.reduce(
        (accumulator, currentValue) =>
          accumulator + currentValue.giftCard.amount.value,
        0,
      ),
      response.order.remainingAmount.currency,
    );

    res.json({
      ...dataToStore,
      totalDiscountedAmount: totalDiscountedAmount
        .divide(divideBy)
        .toFormattedString(),
      giftCards: addedGiftCards,
      message: Resource.msgf(
        'infoMessage.giftCard',
        'adyen',
        null,
        remainingAmountFormatted,
      ),
    });
  } catch (error) {
    AdyenLogs.error_log('Failed to create partial payment:', error);
    setErrorType(error, res);
  }
  return next();
}

module.exports = makePartialPayment;
