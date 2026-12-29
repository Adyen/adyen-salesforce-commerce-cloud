const BasketMgr = require('dw/order/BasketMgr');
const PaymentMgr = require('dw/order/PaymentMgr');
const Transaction = require('dw/system/Transaction');
const OrderMgr = require('dw/order/OrderMgr');
const Order = require('dw/order/Order');
const URLUtils = require('dw/web/URLUtils');
const Money = require('dw/value/Money');
const adyenCheckout = require('*/cartridge/adyen/scripts/payments/adyenCheckout');
const constants = require('*/cartridge/adyen/config/constants');
const collections = require('*/cartridge/scripts/util/collections');
const AdyenHelper = require('*/cartridge/adyen/utils/adyenHelper');
const AdyenConfigs = require('*/cartridge/adyen/utils/adyenConfigs');
const AdyenLogs = require('*/cartridge/adyen/logs/adyenCustomLogs');
const GiftCardsHelper = require('*/cartridge/adyen/utils/giftCardsHelper');
const setErrorType = require('*/cartridge/adyen/logs/setErrorType');
const { AdyenError } = require('*/cartridge/adyen/logs/adyenError');
const basketCalculationHelpers = require('*/cartridge/scripts/helpers/basketCalculationHelpers');
const {
  cancelPartialPaymentOrderHelper,
} = require('*/cartridge/adyen/scripts/partialPayments/cancelPartialPaymentOrder');
const failUnsuccessfulKlarnaInlineOrder = require('*/cartridge/adyen/utils/failUnsuccessfulKlarnaInlineOrder');

const expressMethods = [
  constants.PAYMENTMETHODS.APPLEPAY,
  constants.PAYMENTMETHODS.AMAZONPAY,
  constants.PAYMENTMETHODS.GOOGLEPAY,
];

function setBillingAndShippingAddress(reqDataObj, currentBasket) {
  let { billingAddress } = currentBasket;
  let { shippingAddress } = currentBasket.getDefaultShipment();
  Transaction.wrap(() => {
    if (!shippingAddress) {
      shippingAddress = currentBasket
        .getDefaultShipment()
        .createShippingAddress();
    }
    if (!billingAddress) {
      billingAddress = currentBasket.createBillingAddress();
    }
  });

  const shopperDetails = reqDataObj.customer;

  Transaction.wrap(() => {
    billingAddress.setFirstName(shopperDetails.billingAddressDetails.firstName);
    billingAddress.setLastName(shopperDetails.billingAddressDetails.lastName);
    billingAddress.setPhone(shopperDetails.profile.phone);
    billingAddress.setAddress1(shopperDetails.billingAddressDetails.address1);
    billingAddress.setCity(shopperDetails.billingAddressDetails.city);
    billingAddress.setCountryCode(
      shopperDetails.billingAddressDetails.countryCode.value,
    );
    billingAddress.setPostalCode(
      shopperDetails.billingAddressDetails.postalCode,
    );
    if (shopperDetails.billingAddressDetails.address2) {
      billingAddress.setAddress2(shopperDetails.billingAddressDetails.address2);
    }
    if (shopperDetails.billingAddressDetails.stateCode) {
      billingAddress.setStateCode(
        shopperDetails.billingAddressDetails.stateCode,
      );
    }

    currentBasket.setCustomerEmail(shopperDetails.profile.email);
    shippingAddress.setFirstName(shopperDetails.profile.firstName);
    shippingAddress.setLastName(shopperDetails.profile.lastName);
    shippingAddress.setPhone(shopperDetails.profile.phone);
    shippingAddress.setAddress1(
      shopperDetails.addressBook.preferredAddress.address1,
    );
    shippingAddress.setCity(shopperDetails.addressBook.preferredAddress.city);
    shippingAddress.setCountryCode(
      shopperDetails.addressBook.preferredAddress.countryCode.value,
    );
    shippingAddress.setPostalCode(
      shopperDetails.addressBook.preferredAddress.postalCode,
    );
    if (shopperDetails.addressBook.preferredAddress.address2) {
      shippingAddress.setAddress2(
        shopperDetails.addressBook.preferredAddress.address2,
      );
    }
    if (shopperDetails.addressBook.preferredAddress.stateCode) {
      shippingAddress.setStateCode(
        shopperDetails.addressBook.preferredAddress.stateCode,
      );
    }
  });
}

function failOrder(order) {
  Transaction.wrap(() => {
    OrderMgr.failOrder(order, true);
  });
}

function handleGiftCardPayment(currentBasket, order) {
  const giftCards = currentBasket.custom?.adyenGiftCards
    ? JSON.parse(currentBasket.custom.adyenGiftCards)
    : null;
  if (giftCards) {
    const mainPaymentInstrument = order.getPaymentInstruments(
      AdyenHelper.getOrderMainPaymentInstrumentType(order),
    )[0];
    giftCards.forEach((giftCard) => {
      const divideBy = AdyenHelper.getDivisorForCurrency(
        mainPaymentInstrument.paymentTransaction.getAmount(),
      );
      const amount = {
        value: giftCard.remainingAmount.value,
        currency: giftCard.remainingAmount.currency,
      };
      const formattedAmount = new Money(amount.value, amount.currency).divide(
        divideBy,
      );
      Transaction.wrap(() => {
        mainPaymentInstrument.paymentTransaction.setAmount(formattedAmount);
      });
      GiftCardsHelper.createGiftCardPaymentInstrument(
        giftCard,
        divideBy,
        order,
      );
    });
  }
}

function handleCancellation(res, next, reqDataObj) {
  AdyenLogs.info_log(
    `Shopper cancelled paymentFromComponent transaction for order ${reqDataObj.merchantReference}`,
  );

  const order = OrderMgr.getOrder(
    reqDataObj.merchantReference,
    reqDataObj.orderToken,
  );
  // The order is already failed when the basket was restored from another tab
  if (order?.status?.value === Order.ORDER_STATUS_CREATED) {
    failOrder(order);
  }
  const currentBasket = BasketMgr.getCurrentBasket();
  const giftCardsAdded = currentBasket?.custom?.adyenGiftCards
    ? JSON.parse(currentBasket.custom.adyenGiftCards)
    : null;
  if (giftCardsAdded) {
    cancelPartialPaymentOrderHelper(currentBasket);
  }
  res.redirect(URLUtils.url('Checkout-Begin', 'stage', 'placeOrder'));
  return next();
}

function handleRefusedResultCode(result, reqDataObj, order) {
  AdyenLogs.error_log(`Payment refused for order ${order.orderNo}`, '');
  result.paymentError = true;

  // Decline flow for Amazonpay or Applepay is handled different from other Component PMs
  // Order needs to be failed here to handle decline flow.
  if (expressMethods.indexOf(reqDataObj.paymentMethod) > -1) {
    failOrder(order);
  }
}

function isExpressPayment(reqDataObj) {
  return reqDataObj.paymentType === 'express';
}

function isShippingMethodApplicable(currentBasket) {
  const shipment = currentBasket.getDefaultShipment();
  const applicableMethods = AdyenHelper.getApplicableShippingMethods(shipment);
  return !!applicableMethods?.some(
    (method) => method.ID === shipment.shippingMethodID,
  );
}

// The payment amount is taken from the basket total, so the submitted
// address has to be applied and priced before the payment instrument exists.
// Returns false when the payment must be rejected.
function handleExpressPayment(reqDataObj, currentBasket) {
  if (!isExpressPayment(reqDataObj)) {
    return true;
  }
  const shownTotal = currentBasket.totalGrossPrice;
  setBillingAndShippingAddress(reqDataObj, currentBasket);
  if (!isShippingMethodApplicable(currentBasket)) {
    AdyenLogs.warning_log(
      'Express payment rejected: selected shipping method is not applicable to the submitted shipping address',
    );
    return false;
  }
  Transaction.wrap(() => {
    basketCalculationHelpers.calculateTotals(currentBasket);
  });
  const recalculatedTotal = currentBasket.totalGrossPrice;
  if (
    recalculatedTotal.value !== shownTotal.value ||
    recalculatedTotal.currencyCode !== shownTotal.currencyCode
  ) {
    AdyenLogs.warning_log(
      `Express basket total changed after applying the submitted address: ${shownTotal.value} ${shownTotal.currencyCode} -> ${recalculatedTotal.value} ${recalculatedTotal.currencyCode}`,
    );
  }
  return true;
}

function getBasket(isExpressPdp) {
  return isExpressPdp
    ? BasketMgr.getTemporaryBasket(session.privacy.temporaryBasketId)
    : BasketMgr.getCurrentBasket();
}

function canSkipSummaryPage(reqDataObj) {
  return (
    constants.CAN_SKIP_SUMMARY_PAGE.indexOf(reqDataObj.paymentMethod?.type) >= 0
  );
}

function handleKlarnaInlinePayment(result, reqDataObj) {
  if (
    result.resultCode === constants.RESULTCODES.PENDING &&
    reqDataObj.paymentMethod?.type.includes('klarna') &&
    AdyenConfigs.getKlarnaInlineWidgetEnabled()
  ) {
    session.privacy.attemptedKlarnaPayment = true;
  }
}

// Lets Checkout-Begin restore the basket if the shopper navigates
// back from the PayPal popup that iOS Safari opens as a new tab.
// Limited to PayPal: other component methods (QR codes, MB WAY) keep the order
// CREATED while the shopper is still paying, so restoring would fail it.
// Express PDP uses a temporary basket, so there is nothing to restore.
function cacheOrderForBasketRestore(req, order, reqDataObj, isExpressPdp) {
  if (
    isExpressPdp ||
    reqDataObj.paymentMethod?.type !== constants.PAYMENTMETHODS.PAYPAL
  ) {
    return;
  }
  req.session.privacyCache.set('currentOrderNumber', order.orderNo);
  req.session.privacyCache.set('currentOrderToken', order.orderToken);
}

/**
 * Make a payment from inside a component, skipping the summary page. (paypal, QRcodes, MBWay)
 */
function paymentFromComponent(req, res, next) {
  try {
    failUnsuccessfulKlarnaInlineOrder();
    session.privacy.orderNo = null;
    const { isExpressPdp, ...reqDataObj } = JSON.parse(req.form.data);
    if (reqDataObj.cancelTransaction) {
      return handleCancellation(res, next, reqDataObj);
    }

    const currentBasket = getBasket(isExpressPdp);
    if (!handleExpressPayment(reqDataObj, currentBasket)) {
      setErrorType(
        new AdyenError('Express shipping method is not applicable'),
        res,
      );
      return next();
    }
    let paymentInstrument;
    Transaction.wrap(() => {
      collections.forEach(currentBasket.getPaymentInstruments(), (item) => {
        currentBasket.removePaymentInstrument(item);
      });

      const paymentInstrumentType = constants.METHOD_ADYEN_COMPONENT;

      paymentInstrument = currentBasket.createPaymentInstrument(
        paymentInstrumentType,
        currentBasket.totalGrossPrice,
      );
      const { paymentProcessor } = PaymentMgr.getPaymentMethod(
        paymentInstrument.paymentMethod,
      );
      paymentInstrument.paymentTransaction.paymentProcessor = paymentProcessor;
      paymentInstrument.custom.adyenMainPaymentInstrument =
        paymentInstrumentType;
      paymentInstrument.custom.adyenPaymentData = req.form.data;

      if (currentBasket.custom.partialPaymentOrderData) {
        paymentInstrument.custom.adyenPartialPaymentsOrder =
          currentBasket.custom.partialPaymentOrderData;
      }
    });

    const order = AdyenHelper.createOrder(currentBasket);
    session.privacy.orderNo = order.orderNo;
    cacheOrderForBasketRestore(req, order, reqDataObj, isExpressPdp);

    let result;
    Transaction.wrap(() => {
      result = adyenCheckout.createPaymentRequest({
        Order: order,
        OrderNo: order.orderNo,
        OrderToken: order.orderToken,
      });
      order.custom.Adyen_eventCode = result.resultCode;
    });

    currentBasket.custom.amazonExpressShopperDetails = null;

    if (result.resultCode === constants.RESULTCODES.REFUSED) {
      handleRefusedResultCode(result, reqDataObj, order);
    }

    handleKlarnaInlinePayment(result, reqDataObj);

    handleGiftCardPayment(currentBasket, order);

    // Check if summary page can be skipped in case payment is already authorized
    result.skipSummaryPage = canSkipSummaryPage(reqDataObj);

    result.orderNo = order.orderNo;
    result.orderToken = order.orderToken;
    res.json(result);
  } catch (error) {
    AdyenLogs.fatal_log('Failed payment from component', error);
    setErrorType(error, res);
  }
  return next();
}

module.exports = paymentFromComponent;
