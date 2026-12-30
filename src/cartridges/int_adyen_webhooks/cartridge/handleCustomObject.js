// script includes
const OrderMgr = require('dw/order/OrderMgr');
const adyenHelper = require('*/cartridge/adyen/utils/adyenHelper');
const AdyenConfigs = require('*/cartridge/adyen/utils/adyenConfigs');
const AdyenLogs = require('*/cartridge/adyen/logs/adyenCustomLogs');
const { createLogMessage } = require('*/cartridge/utils/customObjectHelper');

/**
 * Extracts and processes the order ID from the custom object
 * @param {Object} customObj - The custom object containing order information
 * @returns {string} The processed order ID
 */
function extractOrderId(customObj) {
  const { orderId, eventCode } = customObj.custom;
  // split order ID by - and remove last split (which is the date)
  const orderIdParts = orderId.split('-');
  orderIdParts.pop();
  const merchantReference = orderIdParts.join('-');
  if (eventCode !== 'DONATION') {
    return merchantReference;
  }
  // donation references have the merchant account in front of the order number
  const donationPrefix = `${AdyenConfigs.getAdyenMerchantAccount()}-`;
  return merchantReference.indexOf(donationPrefix) === 0
    ? merchantReference.slice(donationPrefix.length)
    : orderIdParts.slice(-1).join('-');
}

function setProcessedCOInfo(customObj) {
  customObj.custom.processedDate = new Date();
  customObj.custom.updateStatus = 'SUCCESS';
  customObj.custom.processedStatus = 'SUCCESS';
}

/**
 * Validates the order and handles null order scenarios
 * @param {Object} order - The order object
 * @param {Object} customObj - The custom object
 * @param {Object} result - The result object to modify
 * @returns {boolean} True if order is valid and processing should continue
 */
function validateOrder(order, customObj, result) {
  if (order === null) {
    // check to see if this was a $0.00 auth for recurring payment. if yes, CO can safely be deleted
    const orderIdParts = customObj.custom.orderId.split('-');
    if (orderIdParts.indexOf('recurringPayment') > -1) {
      result.SkipOrder = true;
      setProcessedCOInfo(customObj);
    } else {
      AdyenLogs.error_log(
        `Notification for not existing order ${customObj.custom.orderId} received.`,
      );
    }
    return false;
  }
  return true;
}

function createDelayOrderDate(orderCreateDate) {
  // AdyenNotificationDelayMinutes
  const adyenDelayMin = 1;

  // Variable in milliseconds
  const newDate = new Date();
  newDate.setTime(orderCreateDate.getTime() + adyenDelayMin * 60 * 1000);
  return newDate;
}

/**
 * Validates if the order is ready for processing based on creation date
 * @param {Object} order - The order object
 * @param {Object} result - The result object to modify
 * @returns {boolean} True if order is ready for processing
 */
function validateOrderTiming(order, result) {
  const orderCreateDate = order.creationDate;
  const orderCreateDateDelay = createDelayOrderDate(orderCreateDate);
  const currentDate = new Date();
  AdyenLogs.debug_log(
    `Order date ${orderCreateDate} , orderCreateDateDelay ${orderCreateDateDelay} , currentDate ${currentDate}`,
  );

  if (orderCreateDateDelay >= currentDate) {
    AdyenLogs.debug_log('Order date > current Date.');
    result.SkipOrder = true;
    result.status = PIPELET_NEXT;
    return false;
  }
  return true;
}

/**
 * Handles the result from an event handler and extracts pending status
 * @param {Object} handlerResult - The result from the event handler
 * @param {string} eventCode - The event code being processed
 * @returns {boolean} The pending status
 */
function extractPendingStatus(handlerResult, eventCode) {
  if (eventCode === 'PENDING' && handlerResult && handlerResult.pending) {
    return handlerResult.pending;
  }
  return false;
}

/**
 * Resolves the event handler for an event code through the cartridge path, so
 * that merchants can override a handler or add one for a new event code
 * @param {string} eventCode - The event code to resolve a handler for
 * @returns {Object|null} The handler module, or null when none is available
 */
function resolveEventHandler(eventCode) {
  try {
    // eslint-disable-next-line
    return require(`*/cartridge/eventHandlers/${eventCode}`);
  } catch (error) {
    // A module that is absent and a module that fails to load both land here,
    // and a load failure reports the offending file, so the two cannot be told
    // apart by their message. The error is always logged rather than swallowed,
    // so that a broken merchant override stays debuggable
    AdyenLogs.error_log(
      `Could not load a handler module for event code ${eventCode}`,
      error,
    );
    return null;
  }
}

/**
 * Processes the event using the appropriate event handler
 * @param {Object} order - The order object
 * @param {Object} customObj - The custom object
 * @param {Object} result - The result object
 * @param {number} totalAmount - The total amount
 * @returns {Object} An object containing isHandled status and pending status
 */
function processEventHandler(order, customObj, result, totalAmount) {
  const { eventCode } = customObj.custom;
  const handlerModule = resolveEventHandler(eventCode);

  if (handlerModule && typeof handlerModule.handle === 'function') {
    try {
      const handlerResult = handlerModule.handle({
        order,
        customObj,
        result,
        totalAmount,
      });
      return {
        isHandled: true,
        pending: extractPendingStatus(handlerResult, eventCode),
      };
    } catch (error) {
      AdyenLogs.error_log(
        `Handler for event code ${eventCode} failed for order ${order.orderNo}`,
        error,
      );
    }
  }

  // Handle unhandled event types
  AdyenLogs.info_log(
    `Order ${order.orderNo} received unhandled status ${eventCode}`,
  );
  return { isHandled: false, pending: false };
}

/**
 * Finalizes the order by updating PSP reference and adding notes
 * @param {Object} order - The order object
 * @param {Object} customObj - The custom object
 */
function finalizeOrder(order, customObj) {
  // Add received information to order
  if (
    empty(order.custom.Adyen_pspReference) &&
    !empty(customObj.custom.pspReference)
  ) {
    order.custom.Adyen_pspReference = customObj.custom.pspReference;
  }
  // Add a note with all details
  order.addNote(
    'Adyen Payment Notification',
    createLogMessage(customObj.custom),
  );
  setProcessedCOInfo(customObj);
}

/**
 * Main handler function for processing custom objects
 * @param {Object} customObj - The custom object to process
 * @returns {Object} The result object with processing status
 */
function handle(customObj) {
  const result = {
    status: PIPELET_ERROR,
    EventCode: customObj.custom.eventCode,
    SubmitOrder: false,
    SkipOrder: false,
  };

  const orderId = extractOrderId(customObj);
  const order = OrderMgr.getOrder(orderId);
  result.Order = order;

  if (!validateOrder(order, customObj, result)) {
    return result;
  }

  if (!validateOrderTiming(order, result)) {
    return result;
  }

  const totalAmount = adyenHelper.getCurrencyValueForApi(
    order.getTotalGrossPrice(),
  ).value;

  const processingResult = processEventHandler(
    order,
    customObj,
    result,
    totalAmount,
  );
  if (processingResult.isHandled) {
    finalizeOrder(order, customObj);
  }

  result.status = PIPELET_NEXT;
  result.Pending = processingResult.pending;

  return result;
}

function execute(args) {
  const result = handle(args.CustomObj);

  args.EventCode = result.EventCode;
  args.SubmitOrder = result.SubmitOrder;

  args.Pending = result.Pending;
  args.SkipOrder = result.SkipOrder;
  args.Order = result.Order;

  return result.status;
}

module.exports = {
  execute,
  handle,
};
