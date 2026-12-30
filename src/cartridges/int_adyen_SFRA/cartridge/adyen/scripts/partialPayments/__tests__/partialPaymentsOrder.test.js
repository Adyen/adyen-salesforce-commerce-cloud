/* eslint-disable global-require */
const BasketMgr = require('dw/order/BasketMgr');
const adyenCheckout = require('*/cartridge/adyen/scripts/payments/adyenCheckout');
const AdyenLogs = require('*/cartridge/adyen/logs/adyenCustomLogs');
const createPartialPaymentsOrder = require('../partialPaymentsOrder');

const ORDER_AMOUNT = 1000;

let res;
let req;
let currentBasket;
let sessionWrite;

beforeEach(() => {
  jest.clearAllMocks();
  res = { redirect: jest.fn(), json: jest.fn() };

  currentBasket = {
    currencyCode: 'EUR',
    getTotalGrossPrice: jest.fn(() => ({
      currencyCode: 'EUR',
      isAvailable: jest.fn(() => true),
    })),
    custom: { adyenGiftCardsOrderNo: 'mocked_giftCardsOrderNo' },
  };
  BasketMgr.getCurrentBasket.mockReturnValue(currentBasket);
  adyenCheckout.doCreatePartialPaymentOrderCall.mockReturnValue({
    resultCode: 'Success',
    orderData: 'mocked_orderData',
    pspReference: 'mocked_orderPspReference',
    remainingAmount: { currency: 'EUR', value: ORDER_AMOUNT },
  });

  sessionWrite = jest.fn();
  Object.defineProperty(session.privacy, 'partialPaymentAmounts', {
    configurable: true,
    get: () => undefined,
    set: sessionWrite,
  });
});

afterEach(() => {
  delete session.privacy.partialPaymentAmounts;
});

describe('partial payments order', () => {
  it('should cache order data on the basket to reuse at payments', () => {
    createPartialPaymentsOrder(req, res, jest.fn());

    expect(JSON.parse(currentBasket.custom.partialPaymentOrderData)).toEqual({
      order: {
        orderData: 'mocked_orderData',
        pspReference: 'mocked_orderPspReference',
      },
      remainingAmount: { currency: 'EUR', value: ORDER_AMOUNT },
      amount: { currency: 'EUR', value: ORDER_AMOUNT },
    });
    expect(AdyenLogs.error_log).not.toHaveBeenCalled();
  });

  describe('with gift cards already added', () => {
    const giftCard = (currency, value, remainingValue) => ({
      giftCard: { amount: { currency, value } },
      remainingAmount: { currency, value: remainingValue },
    });

    it.each([
      ['one gift card', [giftCard('EUR', 300, 700)], 700],
      [
        'two gift cards',
        [giftCard('EUR', 300, 700), giftCard('EUR', 200, 500)],
        500,
      ],
    ])(
      'should create an order for the remaining amount after %s',
      (_, giftCards, remainingValue) => {
        currentBasket.custom.adyenGiftCards = JSON.stringify(giftCards);

        createPartialPaymentsOrder(req, res, jest.fn());

        expect(
          adyenCheckout.doCreatePartialPaymentOrderCall,
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            amount: { currency: 'EUR', value: remainingValue },
          }),
        );
        expect(res.json).toHaveBeenCalledWith(
          expect.objectContaining({ resultCode: 'Success' }),
        );
      },
    );

    it.each([
      [
        'the basket currency changed, with the same value',
        [giftCard('KRW', 300, 700)],
      ],
      [
        'only one of the gift cards has another currency',
        [giftCard('KRW', 300, 700), giftCard('EUR', 200, 500)],
      ],
      [
        'only the remaining amount has another currency',
        [
          {
            giftCard: { amount: { currency: 'EUR', value: 300 } },
            remainingAmount: { currency: 'KRW', value: 700 },
          },
        ],
      ],
      ['the basket total increased', [giftCard('EUR', 300, 200)]],
      ['the basket total decreased', [giftCard('EUR', 300, 900)]],
    ])('should not create an order when %s', (_, giftCards) => {
      const next = jest.fn();
      currentBasket.custom.adyenGiftCards = JSON.stringify(giftCards);
      currentBasket.custom.partialPaymentOrderData = 'mocked_existingData';

      createPartialPaymentsOrder(req, res, next);

      expect(
        adyenCheckout.doCreatePartialPaymentOrderCall,
      ).not.toHaveBeenCalled();
      expect(currentBasket.custom.partialPaymentOrderData).toBe(
        'mocked_existingData',
      );
      expect(res.json).toHaveBeenCalledWith({
        error: true,
        errorType: 'AdyenError',
      });
      expect(next).toHaveBeenCalledTimes(1);
    });
  });

  it('should not cache order data in the session', () => {
    createPartialPaymentsOrder(req, res, jest.fn());

    expect(sessionWrite).not.toHaveBeenCalled();
  });
});
