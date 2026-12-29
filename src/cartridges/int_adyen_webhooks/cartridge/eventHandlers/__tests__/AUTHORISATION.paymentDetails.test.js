jest.mock('dw/order/Order');
jest.mock('dw/order/OrderMgr', () => ({ undoFailOrder: jest.fn() }));
jest.mock('*/cartridge/adyen/logs/adyenCustomLogs', () => ({
  info_log: jest.fn(),
  error_log: jest.fn(),
}));
jest.mock('../../utils/paymentUtils', () => ({ placeOrder: jest.fn() }));

const Order = require('dw/order/Order');
const AdyenLogs = require('*/cartridge/adyen/logs/adyenCustomLogs');
const AdyenHelper = require('*/cartridge/adyen/utils/adyenHelper');
const actualAdyenHelper = require('../../../../int_adyen_SFRA/cartridge/adyen/utils/adyenHelper');
const { placeOrder } = require('../../utils/paymentUtils');
const { handle } = require('../AUTHORISATION');

Order.PAYMENT_STATUS_PAID = 'PAID';
Order.PAYMENT_STATUS_PARTPAID = 'PARTPAID';
Order.ORDER_STATUS_FAILED = 'FAILED';

const PSP_REFERENCE = 'PSP123';

function createPaymentInstrument(transactionCustom = {}) {
  return {
    custom: {},
    paymentTransaction: { custom: transactionCustom },
    getCreditCardToken: jest.fn(() => null),
    setCreditCardToken: jest.fn(),
  };
}

function createNotification(paymentMethod, overrides = {}) {
  const { log, ...custom } = overrides;
  return {
    custom: {
      success: 'true',
      value: '1000',
      eventCode: 'AUTHORISATION',
      pspReference: PSP_REFERENCE,
      paymentMethod,
      Adyen_log: JSON.stringify({
        pspReference: PSP_REFERENCE,
        paymentMethod,
        'additionalData.authCode': '012345',
        'additionalData.hmacSignature': 'mocked_hmac',
        ...log,
      }),
      ...custom,
    },
  };
}

describe('AUTHORISATION eventHandler payment details', () => {
  let instruments;
  let order;
  let result;

  const run = (customObj) =>
    handle({ order, customObj, result, totalAmount: 1000 });

  const savedLog = () =>
    JSON.parse(instruments[0].paymentTransaction.custom.Adyen_log);

  const expectSavedDetails = (paymentMethod) => {
    const { paymentTransaction } = instruments[0];
    expect(paymentTransaction.transactionID).toBe(PSP_REFERENCE);
    expect(paymentTransaction.custom.Adyen_pspReference).toBe(PSP_REFERENCE);
    expect(paymentTransaction.custom.authCode).toBe('Authorised');
    expect(savedLog().pspReference).toBe(PSP_REFERENCE);
    expect(order.custom.Adyen_paymentMethod).toBe(paymentMethod);
    expect(order.custom.Adyen_value).toBe('1000');
  };

  beforeEach(() => {
    jest.clearAllMocks();
    AdyenHelper.savePaymentDetails.mockImplementation(
      actualAdyenHelper.savePaymentDetails,
    );
    AdyenHelper.getOrderMainPaymentInstrumentType.mockReturnValue(
      'AdyenComponent',
    );
    placeOrder.mockReturnValue({ error: false });
    instruments = [createPaymentInstrument()];
    result = { SubmitOrder: false };
    order = {
      orderNo: 'TEST-ORDER-123',
      paymentStatus: { value: 'NOTPAID' },
      status: { value: 'CREATED' },
      setPaymentStatus: jest.fn(),
      setExportStatus: jest.fn(),
      setConfirmationStatus: jest.fn(),
      trackOrderChange: jest.fn(),
      getPaymentInstruments: jest.fn(() => instruments),
      custom: {},
    };
  });

  it.each(['ideal', 'visa_applepay', 'paypal', 'mc'])(
    'should save the details of a %s payment from the notification',
    (paymentMethod) => {
      run(createNotification(paymentMethod));
      expectSavedDetails(paymentMethod);
      expect(result.SubmitOrder).toBe(true);
    },
  );

  it('should nest the additional data and leave out the HMAC signature', () => {
    run(
      createNotification('visa', {
        log: { 'additionalData.recurring.recurringDetailReference': 'token' },
      }),
    );
    expect(savedLog().additionalData).toEqual({
      authCode: '012345',
      'recurring.recurringDetailReference': 'token',
    });
    expect(instruments[0].setCreditCardToken).toHaveBeenCalledWith('token');
  });

  it('should prefer the stored 3DS response', () => {
    const stored = {
      resultCode: 'Authorised',
      pspReference: PSP_REFERENCE,
      additionalData: { paymentMethod: 'visa' },
      donationToken: 'mocked_donation_token',
    };
    instruments = [
      createPaymentInstrument({ Adyen_authResult: JSON.stringify(stored) }),
    ];
    run(createNotification('mc'));
    expectSavedDetails('visa');
    expect(savedLog()).toEqual(stored);
    expect(instruments[0].paymentTransaction.custom.Adyen_donationToken).toBe(
      'mocked_donation_token',
    );
  });

  it('should prefer the stored PayPal Express response and keep it', () => {
    const stored = JSON.stringify({
      resultCode: 'Authorised',
      pspReference: PSP_REFERENCE,
      paymentMethod: { type: 'paypal' },
      orderNo: 'TEST-ORDER-123',
    });
    order.custom.Adyen_paypalExpressResponse = stored;
    instruments[0].custom.adyenPaymentData = 'mocked_payment_data';
    run(createNotification('paypal'));
    expectSavedDetails('paypal');
    expect(savedLog()).toEqual(JSON.parse(stored));
    // Both are still read when the shopper returns after the job ran
    expect(order.custom.Adyen_paypalExpressResponse).toBe(stored);
    expect(instruments[0].custom.adyenPaymentData).toBe('mocked_payment_data');
  });

  it.each([
    [
      'an intermediate response',
      JSON.stringify({
        resultCode: 'ChallengeShopper',
        pspReference: PSP_REFERENCE,
      }),
    ],
    [
      'a refused response',
      JSON.stringify({ resultCode: 'Refused', pspReference: PSP_REFERENCE }),
    ],
    [
      'a response of another payment',
      JSON.stringify({ resultCode: 'Authorised', pspReference: 'OTHER' }),
    ],
    ['invalid JSON', '{'],
    ['a null response', 'null'],
  ])('should use the notification instead of %s', (_name, stored) => {
    instruments = [createPaymentInstrument({ Adyen_authResult: stored })];
    run(createNotification('visa'));
    expectSavedDetails('visa');
  });

  it('should not overwrite details that are already saved', () => {
    const saved = {
      Adyen_pspReference: PSP_REFERENCE,
      authCode: 'Authorised',
      Adyen_log: 'original',
    };
    instruments = [createPaymentInstrument({ ...saved })];
    order.custom.Adyen_paymentMethod = 'visa';
    run(createNotification('mc'));
    expect(instruments[0].paymentTransaction).toEqual({ custom: saved });
    expect(order.custom.Adyen_paymentMethod).toBe('visa');
    expect(order.custom.Adyen_value).toBe('1000');
    expect(placeOrder).toHaveBeenCalled();
  });

  it('should save the details before the order is placed', () => {
    let referenceAtPlacement;
    placeOrder.mockImplementation(() => {
      referenceAtPlacement =
        instruments[0].paymentTransaction.custom.Adyen_pspReference;
      return { error: false };
    });
    run(createNotification('ideal'));
    expect(referenceAtPlacement).toBe(PSP_REFERENCE);
  });

  it('should save the details of a recovered failed order', () => {
    order.status.value = 'FAILED';
    run(createNotification('ideal'));
    expectSavedDetails('ideal');
  });

  it('should place the order when saving the details fails', () => {
    AdyenHelper.savePaymentDetails.mockImplementation(() => {
      throw new Error('mocked_error');
    });
    run(createNotification('ideal'));
    expect(AdyenLogs.error_log).toHaveBeenCalled();
    expect(result.SubmitOrder).toBe(true);
  });

  it('should place the order when there is no payment instrument', () => {
    instruments = [];
    run(createNotification('ideal'));
    expect(AdyenLogs.error_log).not.toHaveBeenCalled();
    expect(result.SubmitOrder).toBe(true);
  });

  it('should save the details without placing an order under review', () => {
    run(
      createNotification('visa', {
        log: { 'additionalData.fraudResultType': 'AMBER' },
      }),
    );
    expectSavedDetails('visa');
    expect(placeOrder).not.toHaveBeenCalled();
  });

  it('should only update the main payment instrument', () => {
    const giftCard = { Adyen_pspReference: 'GIFTCARD', Adyen_log: 'giftcard' };
    instruments = [
      createPaymentInstrument(),
      createPaymentInstrument({ ...giftCard }),
    ];
    run(createNotification('visa'));
    expectSavedDetails('visa');
    expect(instruments[1].paymentTransaction).toEqual({ custom: giftCard });
  });

  it.each([
    ['partial', { value: '500' }, 'NOTPAID'],
    ['duplicate', {}, 'PAID'],
    ['failed', { success: 'false' }, 'NOTPAID'],
  ])(
    'should not save details from a %s notification',
    (_name, overrides, paymentStatus) => {
      order.paymentStatus.value = paymentStatus;
      run(createNotification('visa', overrides));
      expect(instruments[0].paymentTransaction).toEqual({ custom: {} });
    },
  );
});
