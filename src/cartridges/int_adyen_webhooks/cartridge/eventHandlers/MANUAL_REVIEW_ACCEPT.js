const AdyenLogs = require('*/cartridge/adyen/logs/adyenCustomLogs');
const { isWebhookSuccessful } = require('*/cartridge/utils/webhookUtils');
const {
  handleSuccessfulAuthorisation,
} = require('*/cartridge/eventHandlers/AUTHORISATION');

function handle({ order, customObj, result, totalAmount }) {
  if (isWebhookSuccessful(customObj)) {
    // Partial payments are placed by ORDER_CLOSED
    const isFullAmount = parseFloat(customObj.custom.value) >= totalAmount;
    if (!isFullAmount) {
      const message = `Manual review accepted for amount ${customObj.custom.value}, order total is ${totalAmount}`;
      AdyenLogs.info_log(`${message} for order ${order.orderNo}`);
      order.trackOrderChange(message);
      return;
    }
    order.trackOrderChange(
      'Manual review is accepted in Adyen Customer Area, placing the order',
    );
    handleSuccessfulAuthorisation(order, result);
  }
}

module.exports = { handle };
