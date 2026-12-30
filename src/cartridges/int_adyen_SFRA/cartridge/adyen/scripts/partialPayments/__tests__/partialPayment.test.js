jest.mock('dw/value/Money', () =>
  jest.fn().mockImplementation((value, currency) => ({
    value,
    currency,
    divide: jest.fn().mockReturnThis(),
    toFormattedString: jest.fn(() => `${currency} ${value}`),
  })),
);

jest.mock(
  '*/cartridge/adyen/utils/adyenHelper',
  () => ({
    executeCall: jest.fn(),
    getDivisorForCurrency: jest.fn(() => 100),
    getCurrencyValueForApi: jest.fn(),
  }),
  { virtual: true },
);

const BasketMgr = require('dw/order/BasketMgr');
const AdyenHelper = require('*/cartridge/adyen/utils/adyenHelper');
const makePartialPayment = require('../partialPayment');

const ORDER_AMOUNT = 95000;
const GIFT_CARD_BALANCE = 5000;
const REMAINING_AMOUNT = ORDER_AMOUNT - GIFT_CARD_BALANCE;

let req;
let res;
let next;
let currentBasket;

function createPartialPaymentData(remainingValue) {
  return {
    order: {
      orderData: 'mocked_orderData',
      pspReference: 'mocked_orderPspReference',
    },
    remainingAmount: { currency: 'USD', value: remainingValue },
    amount: { currency: 'USD', value: ORDER_AMOUNT },
  };
}

describe('partial payment', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    req = {
      form: {
        data: JSON.stringify({
          encryptedCardNumber: 'mocked_encryptedCardNumber',
          encryptedSecurityCode: 'mocked_encryptedSecurityCode',
          brand: 'givex',
          giftCardBrand: 'Givex',
        }),
      },
    };
    res = { json: jest.fn() };
    next = jest.fn();
    currentBasket = {
      currencyCode: 'USD',
      getTotalGrossPrice: jest.fn(),
      custom: { adyenGiftCardsOrderNo: 'mocked_giftCardsOrderNo' },
    };
    BasketMgr.getCurrentBasket.mockReturnValue(currentBasket);
    AdyenHelper.getCurrencyValueForApi.mockReturnValue({ value: ORDER_AMOUNT });
    AdyenHelper.executeCall.mockReturnValue({
      resultCode: 'Authorised',
      pspReference: 'mocked_pspReference',
      amount: { currency: 'USD', value: GIFT_CARD_BALANCE },
      paymentMethod: { type: 'giftcard', brand: 'givex' },
      order: {
        orderData: 'mocked_orderData',
        pspReference: 'mocked_orderPspReference',
        remainingAmount: { currency: 'USD', value: REMAINING_AMOUNT },
      },
    });
    session.privacy.partialPaymentData = JSON.stringify(
      createPartialPaymentData(ORDER_AMOUNT),
    );
    session.privacy.giftCardBalance = JSON.stringify({
      currency: 'USD',
      value: GIFT_CARD_BALANCE,
    });
  });

  afterEach(() => {
    delete session.privacy.partialPaymentData;
    delete session.privacy.giftCardBalance;
    delete session.privacy.giftCardResponse;
  });

  it('should charge the gift card and keep the remaining amount', () => {
    makePartialPayment(req, res, next);

    expect(AdyenHelper.executeCall).toHaveBeenCalledWith(
      'AdyenPayment',
      expect.objectContaining({
        amount: { currency: 'USD', value: GIFT_CARD_BALANCE },
      }),
    );
    expect(JSON.parse(session.privacy.partialPaymentData)).toEqual(
      createPartialPaymentData(REMAINING_AMOUNT),
    );
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        orderAmount: { currency: 'USD', value: ORDER_AMOUNT },
        remainingAmount: { currency: 'USD', value: REMAINING_AMOUNT },
      }),
    );
    expect(next).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'the basket currency changed, with the same value',
      () => {
        currentBasket.currencyCode = 'KRW';
      },
    ],
    [
      'the basket total changed',
      () => {
        AdyenHelper.getCurrencyValueForApi.mockReturnValue({
          value: ORDER_AMOUNT * 2,
        });
      },
    ],
    [
      'the gift card balance has another currency',
      () => {
        session.privacy.giftCardBalance = JSON.stringify({
          currency: 'KRW',
          value: GIFT_CARD_BALANCE,
        });
      },
    ],
  ])('should not charge the gift card when %s', (_, changeBasket) => {
    const { partialPaymentData } = session.privacy;
    changeBasket();

    makePartialPayment(req, res, next);

    expect(AdyenHelper.executeCall).not.toHaveBeenCalled();
    expect(session.privacy.partialPaymentData).toBe(partialPaymentData);
    expect(currentBasket.custom.adyenGiftCards).toBeUndefined();
    expect(res.json).toHaveBeenCalledWith({
      error: true,
      errorType: 'AdyenError',
    });
    expect(next).toHaveBeenCalledTimes(1);
  });
});
