const OrderMgr = require('dw/order/OrderMgr');
const URLUtils = require('dw/web/URLUtils');
const adyenCheckout = require('*/cartridge/adyen/scripts/payments/adyenCheckout');
const AdyenHelper = require('*/cartridge/adyen/utils/adyenHelper');
const actualAdyenHelper = require('../../../utils/adyenHelper');
const showConfirmation = require('../showConfirmation');
const handlePaymentFromComponent = require('../handlePaymentFromComponent');

const PLACED = 'NEW';
const SAVED_DETAILS = {
  Adyen_pspReference: 'PSP123',
  authCode: 'Authorised',
  Adyen_log: 'original',
};

// The webhook job placed the order before the shopper came back
describe('Shopper returning after the order was placed', () => {
  let paymentInstrument;
  let order;
  let res;
  let next;

  beforeEach(() => {
    jest.clearAllMocks();
    AdyenHelper.savePaymentDetails.mockImplementation(
      actualAdyenHelper.savePaymentDetails,
    );
    paymentInstrument = {
      custom: {
        adyenPaymentData: '{ "paymentMethod": { "type": "mocked_type" } }',
      },
      paymentTransaction: {
        custom: {
          Adyen_merchantSig: 'mocked_signature',
          Adyen_authResult: null,
        },
      },
      getCreditCardToken: jest.fn(),
      setCreditCardToken: jest.fn(),
    };
    order = {
      orderNo: 'mocked_orderNo',
      orderToken: 'mocked_orderToken',
      status: { value: PLACED },
      custom: { Adyen_value: '1000' },
      getPaymentInstruments: jest.fn(() => [paymentInstrument]),
    };
    OrderMgr.getOrder.mockReturnValueOnce(order);
    res = { redirect: jest.fn(), render: jest.fn(), json: jest.fn() };
    next = jest.fn();
    adyenCheckout.doPaymentsDetailsCall.mockReturnValue({
      resultCode: 'Authorised',
      pspReference: 'PSP123',
      paymentMethod: { type: 'ideal' },
    });
  });

  describe('showConfirmation', () => {
    const run = (querystring) =>
      showConfirmation(
        {
          querystring: {
            merchantReference: 'mocked_orderNo',
            signature: 'mocked_signature',
            ...querystring,
          },
        },
        res,
        next,
      );

    afterEach(() => {
      expect(res.render).toHaveBeenCalledTimes(1);
      expect(res.render).toHaveBeenCalledWith('orderConfirmForm', {
        orderID: 'mocked_orderNo',
        orderToken: 'mocked_orderToken',
      });
      expect(next).toHaveBeenCalledTimes(1);
      expect(order.custom.Adyen_value).toBe('1000');
    });

    it('should save missing details of a redirect payment', () => {
      run({ redirectResult: 'mocked_redirect_result' });
      const { paymentTransaction } = paymentInstrument;
      expect(paymentTransaction.transactionID).toBe('PSP123');
      expect(paymentTransaction.custom.authCode).toBe('Authorised');
      expect(order.custom.Adyen_paymentMethod).toBe('ideal');
    });

    it('should save missing details from the stored 3DS response', () => {
      paymentInstrument.paymentTransaction.custom.Adyen_authResult =
        JSON.stringify({ resultCode: 'Authorised', pspReference: 'PSP3DS' });
      run();
      expect(adyenCheckout.doPaymentsDetailsCall).not.toHaveBeenCalled();
      expect(paymentInstrument.paymentTransaction.transactionID).toBe('PSP3DS');
    });

    it('should not call Adyen when the details are already saved', () => {
      Object.assign(paymentInstrument.paymentTransaction.custom, SAVED_DETAILS);
      run({ redirectResult: 'mocked_redirect_result' });
      expect(adyenCheckout.doPaymentsDetailsCall).not.toHaveBeenCalled();
      expect(paymentInstrument.paymentTransaction.custom).toMatchObject(
        SAVED_DETAILS,
      );
    });

    it('should save nothing when the signature does not match', () => {
      run({ redirectResult: 'mocked_redirect_result', signature: 'wrong' });
      expect(adyenCheckout.doPaymentsDetailsCall).not.toHaveBeenCalled();
      expect(AdyenHelper.savePaymentDetails).not.toHaveBeenCalled();
    });

    it('should save nothing without a stored or returned result', () => {
      run();
      expect(AdyenHelper.savePaymentDetails).not.toHaveBeenCalled();
    });

    it('should save nothing when the result is not successful', () => {
      adyenCheckout.doPaymentsDetailsCall.mockReturnValue({
        resultCode: 'Refused',
      });
      run({ redirectResult: 'mocked_redirect_result' });
      expect(AdyenHelper.savePaymentDetails).not.toHaveBeenCalled();
    });

    it('should show the confirmation when the details call fails', () => {
      adyenCheckout.doPaymentsDetailsCall.mockImplementation(() => {
        throw new Error('mocked_error');
      });
      run({ redirectResult: 'mocked_redirect_result' });
    });
  });

  describe('handlePaymentFromComponent', () => {
    const run = () =>
      handlePaymentFromComponent(
        { paymentData: 'mocked_paymentData', details: 'mocked_details' },
        order,
        { req: { form: { result: 'null' } }, res, next },
      );

    afterEach(() => {
      expect(URLUtils.url.mock.calls[0][0]).toBe('Order-Confirm');
      expect(order.custom.Adyen_value).toBe('1000');
    });

    it('should save missing details and keep the paid amount', () => {
      run();
      expect(paymentInstrument.paymentTransaction.transactionID).toBe('PSP123');
    });

    it('should only add the donation token to saved details', () => {
      Object.assign(paymentInstrument.paymentTransaction.custom, SAVED_DETAILS);
      adyenCheckout.doPaymentsDetailsCall.mockReturnValue({
        resultCode: 'Pending',
        pspReference: 'PSP123',
        donationToken: 'mocked_donation_token',
      });
      run();
      expect(paymentInstrument.paymentTransaction.custom).toEqual({
        ...SAVED_DETAILS,
        Adyen_merchantSig: 'mocked_signature',
        Adyen_authResult: null,
        Adyen_donationToken: 'mocked_donation_token',
      });
    });
  });
});
