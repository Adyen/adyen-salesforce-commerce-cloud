jest.mock('dw/order/Order', () => ({
  ORDER_STATUS_CREATED: 0,
  ORDER_STATUS_NEW: 3,
  ORDER_STATUS_CANCELLED: 6,
  ORDER_STATUS_FAILED: 8,
  PAYMENT_STATUS_NOTPAID: 0,
  PAYMENT_STATUS_PARTPAID: 1,
  PAYMENT_STATUS_PAID: 2,
  EXPORT_STATUS_NOTEXPORTED: 0,
  EXPORT_STATUS_READY: 2,
  CONFIRMATION_STATUS_NOTCONFIRMED: 0,
  CONFIRMATION_STATUS_CONFIRMED: 2,
}));

jest.mock('dw/order/OrderMgr', () => ({
  getOrder: jest.fn(),
  failOrder: jest.fn(),
  undoFailOrder: jest.fn(),
  undoCancelOrder: jest.fn(),
}));

const Order = require('dw/order/Order');
const OrderMgr = require('dw/order/OrderMgr');
const AdyenHelper = require('*/cartridge/adyen/utils/adyenHelper');
const COHelpers = require('*/cartridge/scripts/checkout/checkoutHelpers');
const { handle } = require('../handleCustomObject');

global.PIPELET_NEXT = 1;
global.PIPELET_ERROR = 0;
global.empty = (value) => !value;

const TEN_MINUTES = 10 * 60 * 1000;
const ORDER_TOTAL = '95000';
const PAYMENT_EVENTS = [
  'AUTHORISATION',
  'ORDER_CLOSED',
  'MANUAL_REVIEW_ACCEPT',
];

function createOrder({
  status = Order.ORDER_STATUS_CREATED,
  paymentStatus = Order.PAYMENT_STATUS_NOTPAID,
  exportStatus = Order.EXPORT_STATUS_NOTEXPORTED,
} = {}) {
  const order = {
    orderNo: '00001234',
    creationDate: new Date(Date.now() - TEN_MINUTES),
    custom: { Adyen_pspReference: '' },
    status: { value: status },
    paymentStatus: { value: paymentStatus },
    exportStatus: { value: exportStatus },
    addNote: jest.fn(),
    trackOrderChange: jest.fn(),
    getTotalGrossPrice: () => ({ value: 950, currencyCode: 'USD' }),
    getPaymentInstruments: () => [],
    setConfirmationStatus: jest.fn(),
  };
  order.setPaymentStatus = (value) => {
    order.paymentStatus.value = value;
  };
  order.setExportStatus = (value) => {
    order.exportStatus.value = value;
  };
  return order;
}

function createCustomObj(custom = {}) {
  return {
    custom: {
      orderId: '00001234-20240101',
      eventCode: 'AUTHORISATION',
      success: 'true',
      pspReference: 'mocked_pspReference',
      currency: 'USD',
      value: ORDER_TOTAL,
      Adyen_log: '{}',
      ...custom,
    },
  };
}

function process(order, custom) {
  const customObj = createCustomObj(custom);
  OrderMgr.getOrder.mockReturnValue(order);
  return { customObj, result: handle(customObj) };
}

function expectPaid(order) {
  expect(order.paymentStatus.value).toBe(Order.PAYMENT_STATUS_PAID);
  expect(order.exportStatus.value).toBe(Order.EXPORT_STATUS_READY);
}

function expectUnpaid(order) {
  expect(order.paymentStatus.value).not.toBe(Order.PAYMENT_STATUS_PAID);
  expect(order.exportStatus.value).toBe(Order.EXPORT_STATUS_NOTEXPORTED);
}

describe('handleCustomObject payment validation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    AdyenHelper.getCurrencyValueForApi.mockReturnValue({
      value: Number(ORDER_TOTAL),
    });
    COHelpers.placeOrder.mockImplementation((order) => {
      order.status.value = Order.ORDER_STATUS_NEW;
      return { error: false };
    });
    OrderMgr.failOrder.mockImplementation((order) => {
      order.status.value = Order.ORDER_STATUS_FAILED;
    });
    OrderMgr.undoFailOrder.mockImplementation((order) => {
      order.status.value = Order.ORDER_STATUS_CREATED;
    });
    OrderMgr.undoCancelOrder.mockImplementation((order) => {
      order.status.value = Order.ORDER_STATUS_NEW;
    });
  });

  it.each(PAYMENT_EVENTS)(
    'places the order for %s in the order currency',
    (eventCode) => {
      const order = createOrder();

      const { result } = process(order, { eventCode });

      expectPaid(order);
      expect(OrderMgr.failOrder).not.toHaveBeenCalled();
      expect(order.custom.Adyen_pspReference).toBe('mocked_pspReference');
      expect(result.status).toBe(PIPELET_NEXT);
    },
  );

  it.each(PAYMENT_EVENTS)(
    'fails a created order for %s in another currency with the same value',
    (eventCode) => {
      const order = createOrder();

      const { customObj, result } = process(order, {
        eventCode,
        currency: 'KRW',
      });

      expect(COHelpers.placeOrder).not.toHaveBeenCalled();
      expectUnpaid(order);
      expect(OrderMgr.failOrder).toHaveBeenCalledWith(order, false);
      expect(order.trackOrderChange).toHaveBeenCalledWith(
        `${eventCode} currency KRW does not match order currency USD`,
      );
      expect(order.addNote).toHaveBeenCalledWith(
        'Adyen Payment Notification',
        expect.stringContaining('currency : KRW'),
      );
      // PIPELET_ERROR makes the job fail the order again and reopen the basket
      expect(result.status).toBe(PIPELET_NEXT);
      expect(result.SubmitOrder).toBe(false);
      expect(customObj.custom.processedStatus).toBe('SUCCESS');
    },
  );

  it('fails a created order when the currency is missing', () => {
    const order = createOrder();

    process(order, { currency: undefined });

    expectUnpaid(order);
    expect(OrderMgr.failOrder).toHaveBeenCalledWith(order, false);
  });

  it('keeps an order that is already paid', () => {
    const order = createOrder({
      status: Order.ORDER_STATUS_NEW,
      paymentStatus: Order.PAYMENT_STATUS_PAID,
      exportStatus: Order.EXPORT_STATUS_READY,
    });

    const { customObj } = process(order, { currency: 'KRW' });

    expectPaid(order);
    expect(order.status.value).toBe(Order.ORDER_STATUS_NEW);
    expect(OrderMgr.failOrder).not.toHaveBeenCalled();
    expect(order.addNote).toHaveBeenCalled();
    expect(customObj.custom.processedStatus).toBe('SUCCESS');
  });

  it('recovers the order with a later payment in the order currency', () => {
    const order = createOrder();
    process(order, { currency: 'KRW', pspReference: 'mocked_krwReference' });
    expect(order.status.value).toBe(Order.ORDER_STATUS_FAILED);
    expect(order.custom.Adyen_pspReference).toBe('');

    process(order, { pspReference: 'mocked_usdReference' });

    expectPaid(order);
    expect(order.custom.Adyen_pspReference).toBe('mocked_usdReference');
  });

  it.each([
    ['USD', Order.ORDER_STATUS_NEW, Order.PAYMENT_STATUS_PAID],
    ['KRW', Order.ORDER_STATUS_CANCELLED, Order.PAYMENT_STATUS_NOTPAID],
  ])(
    'handles a %s CAPTURE for a cancelled USD order',
    (currency, status, paymentStatus) => {
      const order = createOrder({ status: Order.ORDER_STATUS_CANCELLED });

      process(order, { eventCode: 'CAPTURE', currency });

      expect(order.status.value).toBe(status);
      expect(order.paymentStatus.value).toBe(paymentStatus);
    },
  );

  it.each([
    ['an unsuccessful AUTHORISATION', { success: 'false' }],
    ['an event that cannot mark the order as paid', { eventCode: 'REFUND' }],
  ])('does not fail the order for %s in another currency', (_, custom) => {
    const order = createOrder();

    process(order, { currency: 'KRW', ...custom });

    expect(OrderMgr.failOrder).not.toHaveBeenCalled();
    expect(order.status.value).toBe(Order.ORDER_STATUS_CREATED);
  });

  it.each(['95000', '95001'])(
    'places the order when the accepted manual review amount %s covers the total',
    (value) => {
      const order = createOrder();

      const { result } = process(order, {
        eventCode: 'MANUAL_REVIEW_ACCEPT',
        value,
      });

      expectPaid(order);
      expect(result.SubmitOrder).toBe(true);
    },
  );

  it.each(['500', '94999', undefined])(
    'does not place the order when the accepted manual review amount is %s',
    (value) => {
      const order = createOrder();

      const { customObj, result } = process(order, {
        eventCode: 'MANUAL_REVIEW_ACCEPT',
        value,
      });

      expect(COHelpers.placeOrder).not.toHaveBeenCalled();
      expectUnpaid(order);
      expect(order.trackOrderChange).toHaveBeenCalledWith(
        `Manual review accepted for amount ${value}, order total is ${ORDER_TOTAL}`,
      );
      expect(result.SubmitOrder).toBe(false);
      expect(customObj.custom.processedStatus).toBe('SUCCESS');
    },
  );

  it.each(['USD', 'KRW'])(
    'does not place the order for an unsuccessful manual review in %s',
    (currency) => {
      const order = createOrder();

      process(order, {
        eventCode: 'MANUAL_REVIEW_ACCEPT',
        success: 'false',
        currency,
      });

      expect(COHelpers.placeOrder).not.toHaveBeenCalled();
      expectUnpaid(order);
      expect(OrderMgr.failOrder).not.toHaveBeenCalled();
    },
  );
});
