const URLUtils = require('dw/web/URLUtils');
const OrderMgr = require('dw/order/OrderMgr');
const Order = require('dw/order/Order');
const Transaction = require('dw/system/Transaction');
const adyenCheckout = require('*/cartridge/adyen/scripts/payments/adyenCheckout');
const constants = require('*/cartridge/adyen/config/constants');
const payment = require('*/cartridge/adyen/scripts/showConfirmation/handlePayment');
const clearForms = require('*/cartridge/adyen/utils/clearForms');
const AdyenLogs = require('*/cartridge/adyen/logs/adyenCustomLogs');
const AdyenHelper = require('*/cartridge/adyen/utils/adyenHelper');
const {
  hasPaymentDetails,
  savePaymentDetailsIfMissing,
} = require('*/cartridge/adyen/utils/paymentDetailsHelper');
const AdyenConfigs = require('*/cartridge/adyen/utils/adyenConfigs');
const setErrorType = require('*/cartridge/adyen/logs/setErrorType');
const { AdyenError } = require('*/cartridge/adyen/logs/adyenError');

function getPaymentDetailsPayload(querystring) {
  const details = querystring.redirectResult
    ? { redirectResult: querystring.redirectResult }
    : { payload: querystring.payload };
  return {
    details,
  };
}

function getPaymentsDetailsResult(
  adyenPaymentInstrument,
  redirectResult,
  payload,
  req,
) {
  const hasQuerystringDetails = !!(redirectResult || payload);
  // Saved response from Adyen-PaymentsDetails
  let result = JSON.parse(
    adyenPaymentInstrument.paymentTransaction.custom.Adyen_authResult,
  );
  if (hasQuerystringDetails) {
    const requestObject = getPaymentDetailsPayload(req.querystring);
    result = adyenCheckout.doPaymentsDetailsCall(requestObject);
  }
  clearForms.clearPaymentTransactionData(adyenPaymentInstrument);
  return result;
}

// Google Pay is submitted from the payment stage, so its shopper never reached
// the place order stage and has to pick a payment method again.
function getPaymentErrorStage(adyenPaymentInstrument) {
  return [
    constants.PAYMENTMETHODS.GOOGLEPAY,
    constants.PAYMENTMETHODS.PAYWITHGOOGLE,
  ].indexOf(adyenPaymentInstrument.custom.Adyen_Payment_Method_Variant) > -1
    ? 'payment'
    : 'placeOrder';
}

function handleOrderConfirm(
  adyenPaymentInstrument,
  result,
  order,
  { res, next },
) {
  Transaction.wrap(() => {
    savePaymentDetailsIfMissing(adyenPaymentInstrument, order, result);
  });

  clearForms.clearForms();
  // determines SFRA version for backwards compatibility
  if (AdyenConfigs.getAdyenSFRA6Compatibility() === true) {
    res.render('orderConfirmForm', {
      orderID: order.orderNo,
      orderToken: order.orderToken,
    });
  } else {
    res.redirect(
      URLUtils.url(
        'Order-Confirm',
        'ID',
        order.orderNo,
        'token',
        order.orderToken,
      ).toString(),
    );
  }
  return next();
}

function isSuccessfulResult(result) {
  return (
    [
      constants.RESULTCODES.AUTHORISED,
      constants.RESULTCODES.PENDING,
      constants.RESULTCODES.RECEIVED,
    ].indexOf(result?.resultCode) > -1
  );
}

function handlePaymentsDetailsResult(
  adyenPaymentInstrument,
  detailsResult,
  order,
  options,
) {
  if (isSuccessfulResult(detailsResult)) {
    return handleOrderConfirm(
      adyenPaymentInstrument,
      detailsResult,
      order,
      options,
    );
  }
  Transaction.wrap(() => {
    order.custom.Adyen_pspReference = detailsResult.pspReference;
    order.custom.Adyen_eventCode = detailsResult.resultCode;
  });
  return payment.handlePaymentError(
    order,
    getPaymentErrorStage(adyenPaymentInstrument),
    options,
  );
}

function isOrderAlreadyProcessed(order) {
  return (
    order.status.value !== Order.ORDER_STATUS_CREATED &&
    order.status.value !== Order.ORDER_STATUS_FAILED
  );
}

function isSignatureValid(adyenPaymentInstrument, signature) {
  return (
    adyenPaymentInstrument.paymentTransaction.custom.Adyen_merchantSig ===
    signature
  );
}

// The webhook job can place the order before the shopper returns. The order is
// already paid at this point, so a failure must not affect the confirmation.
function saveMissingPaymentDetails(adyenPaymentInstrument, order, req) {
  try {
    const { redirectResult, payload, signature } = req.querystring;
    if (
      hasPaymentDetails(adyenPaymentInstrument) ||
      !isSignatureValid(adyenPaymentInstrument, signature)
    ) {
      return;
    }
    const result = getPaymentsDetailsResult(
      adyenPaymentInstrument,
      redirectResult,
      payload,
      req,
    );
    if (isSuccessfulResult(result)) {
      Transaction.wrap(() => {
        savePaymentDetailsIfMissing(adyenPaymentInstrument, order, result);
      });
    }
  } catch (error) {
    AdyenLogs.error_log(
      `Could not save the payment details for order ${order.orderNo}`,
      error,
    );
  }
}

/*
 * Makes a payment details call to Adyen and calls for the order confirmation to be shown
 * if the payment was accepted.
 */
function showConfirmation(req, res, next) {
  try {
    const options = { req, res, next };
    const {
      redirectResult,
      payload,
      signature,
      merchantReference,
      orderToken,
    } = req.querystring;

    const order = OrderMgr.getOrder(merchantReference, orderToken);
    const adyenPaymentInstrument = order.getPaymentInstruments(
      AdyenHelper.getOrderMainPaymentInstrumentType(order),
    )[0];

    if (isOrderAlreadyProcessed(order)) {
      AdyenLogs.info_log(
        'ShowConfirmation called for an order which has already been processed. This is likely to be caused by shoppers using the back button after order confirmation',
      );
      saveMissingPaymentDetails(adyenPaymentInstrument, order, req);
      res.render('orderConfirmForm', {
        orderID: order.orderNo,
        orderToken: order.orderToken,
      });
      return next();
    }

    if (isSignatureValid(adyenPaymentInstrument, signature)) {
      if (order.status.value === Order.ORDER_STATUS_FAILED) {
        AdyenLogs.error_log(
          `Could not call payment/details for failed order ${order.orderNo}`,
        );
        return payment.handlePaymentError(
          order,
          getPaymentErrorStage(adyenPaymentInstrument),
          options,
        );
      }

      clearForms.clearAdyenData(adyenPaymentInstrument);

      const detailsResult = getPaymentsDetailsResult(
        adyenPaymentInstrument,
        redirectResult,
        payload,
        req,
      );
      return handlePaymentsDetailsResult(
        adyenPaymentInstrument,
        detailsResult,
        order,
        options,
      );
    }
    throw new AdyenError(`Incorrect signature for order ${merchantReference}`);
  } catch (error) {
    AdyenLogs.error_log('Could not verify /payment/details', error);
    setErrorType(error, res, {
      redirectUrl: URLUtils.url('Error-ErrorCode', 'err', 'general').toString(),
    });
    return next();
  }
}

module.exports = showConfirmation;
