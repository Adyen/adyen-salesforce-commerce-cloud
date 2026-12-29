const AdyenHelper = require('*/cartridge/adyen/utils/adyenHelper');
const AdyenLogs = require('*/cartridge/adyen/logs/adyenCustomLogs');
const { RESULTCODES } = require('*/cartridge/adyen/config/constants');
const {
  hasPaymentDetails,
  savePaymentDetailsIfMissing,
} = require('*/cartridge/adyen/utils/paymentDetailsHelper');

const ADDITIONAL_DATA_PREFIX = 'additionalData.';
const HMAC_SIGNATURE_KEY = 'additionalData.hmacSignature';

/**
 * Parses a stored Adyen response. The stored response can belong to an
 * intermediate step (e.g. ChallengeShopper) or to an earlier attempt, so it is
 * only used when it describes the authorisation of this notification.
 * @param {string} storedResponse - The stored response JSON
 * @param {string} pspReference - The PSP reference of the notification
 * @returns {Object|null} The parsed response, or null when it cannot be used
 */
function parseAuthorisedResponse(storedResponse, pspReference) {
  if (!storedResponse) {
    return null;
  }
  try {
    const response = JSON.parse(storedResponse);
    return response?.resultCode === RESULTCODES.AUTHORISED &&
      response.pspReference === pspReference
      ? response
      : null;
  } catch (error) {
    AdyenLogs.error_log('Could not parse the stored payment response', error);
    return null;
  }
}

/**
 * Builds a payment result from the notification, in the shape of a
 * /payments/details response
 * @param {Object} customObj - Custom object from webhook
 * @returns {Object} The payment result
 */
function createResultFromNotification(customObj) {
  const { pspReference, paymentMethod, Adyen_log: log } = customObj.custom;
  const notification = JSON.parse(log);
  const additionalData = {};
  Object.keys(notification).forEach((key) => {
    if (
      key.indexOf(ADDITIONAL_DATA_PREFIX) === 0 &&
      key !== HMAC_SIGNATURE_KEY
    ) {
      additionalData[key.slice(ADDITIONAL_DATA_PREFIX.length)] =
        notification[key];
    }
  });
  return {
    pspReference,
    resultCode: RESULTCODES.AUTHORISED,
    paymentMethod: { type: paymentMethod },
    additionalData,
  };
}

/**
 * Gets the payment result from the stored responses, or from the notification
 * when no stored response can be used
 * @param {dw.order.OrderPaymentInstrument} paymentInstrument - The main payment instrument
 * @param {dw.order.Order} order - The order object
 * @param {Object} customObj - Custom object from webhook
 * @returns {Object} The payment result
 */
function getPaymentResult(paymentInstrument, order, customObj) {
  const { pspReference } = customObj.custom;
  return (
    parseAuthorisedResponse(
      paymentInstrument.paymentTransaction.custom.Adyen_authResult,
      pspReference,
    ) ||
    parseAuthorisedResponse(
      order.custom.Adyen_paypalExpressResponse,
      pspReference,
    ) ||
    createResultFromNotification(customObj)
  );
}

/**
 * Saves the payment details of an authorised payment when the shopper's browser
 * did not reach the confirmation step. The stored responses are left in place,
 * because the confirmation step still reads them if the shopper returns later.
 * @param {dw.order.Order} order - The order object
 * @param {Object} customObj - Custom object from webhook
 */
function savePaymentDetailsFromWebhook(order, customObj) {
  try {
    const paymentInstrument = order.getPaymentInstruments(
      AdyenHelper.getOrderMainPaymentInstrumentType(order),
    )[0];
    if (!paymentInstrument) {
      AdyenLogs.info_log(
        `No Adyen payment instrument found for order ${order.orderNo}, payment details are not saved.`,
      );
      return;
    }
    if (hasPaymentDetails(paymentInstrument)) {
      return;
    }

    savePaymentDetailsIfMissing(
      paymentInstrument,
      order,
      getPaymentResult(paymentInstrument, order, customObj),
    );
  } catch (error) {
    // The payment is authorised, so the order still has to be placed
    AdyenLogs.error_log(
      `Could not save the payment details for order ${order.orderNo}`,
      error,
    );
  }
}

module.exports = { savePaymentDetailsFromWebhook };
