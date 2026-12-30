const AdyenHelper = require('*/cartridge/adyen/utils/adyenHelper');

/**
 * Checks whether the payment details were already saved on the transaction
 * @param {dw.order.OrderPaymentInstrument} paymentInstrument - The payment instrument
 * @returns {boolean} True if the payment details are present
 */
function hasPaymentDetails(paymentInstrument) {
  return !!paymentInstrument.paymentTransaction.custom.Adyen_pspReference;
}

/**
 * Saves the payment details unless they are already present. Must be called
 * within a transaction.
 * @param {dw.order.OrderPaymentInstrument} paymentInstrument - The payment instrument
 * @param {dw.order.Order} order - The order object
 * @param {Object} result - The payment result, in the shape of a /payments/details response
 */
function savePaymentDetailsIfMissing(paymentInstrument, order, result) {
  if (!hasPaymentDetails(paymentInstrument)) {
    AdyenHelper.savePaymentDetails(paymentInstrument, order, result);
    return;
  }

  // Details saved from a webhook have no donation token, which Adyen Giving
  // needs on the confirmation page
  const { custom } = paymentInstrument.paymentTransaction;
  const donationToken =
    result.donationToken || result.fullResponse?.donationToken;
  if (donationToken && !custom.Adyen_donationToken) {
    custom.Adyen_donationToken = donationToken;
  }
}

module.exports = {
  hasPaymentDetails,
  savePaymentDetailsIfMissing,
};
