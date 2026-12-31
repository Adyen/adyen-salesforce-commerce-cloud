/* eslint-disable global-require */
let createPartialPaymentsOrder;
let res;
let req;

beforeEach(() => {
  const { adyen } = require('../../../../controllers/middlewares/index');
  createPartialPaymentsOrder = adyen.partialPaymentsOrder;
  jest.clearAllMocks();
  res = { redirect: jest.fn(), json: jest.fn() };
});

afterEach(() => {
  jest.resetModules();
});

describe('partial payments order', () => {
  it('should cache order data to reuse at payments', () => {
    createPartialPaymentsOrder(req, res, jest.fn());
    expect(session.privacy.partialPaymentData).toContain('remainingAmount');
  });

  describe('with gift cards already added', () => {
    const ORDER_AMOUNT = 1000;
    let adyenCheckout;
    let currentBasket;

    beforeEach(() => {
      const BasketMgr = require('dw/order/BasketMgr');
      adyenCheckout = require('*/cartridge/adyen/scripts/payments/adyenCheckout');
      currentBasket = {
        currencyCode: 'EUR',
        getTotalGrossPrice: jest.fn(),
        custom: { adyenGiftCardsOrderNo: 'mocked_giftCardsOrderNo' },
      };
      BasketMgr.getCurrentBasket.mockReturnValueOnce(currentBasket);
      adyenCheckout.doCreatePartialPaymentOrderCall.mockReturnValue({
        resultCode: 'Success',
        remainingAmount: { currency: 'EUR', value: ORDER_AMOUNT },
      });
    });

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
      session.privacy.partialPaymentData = 'mocked_existingData';

      createPartialPaymentsOrder(req, res, next);

      expect(
        adyenCheckout.doCreatePartialPaymentOrderCall,
      ).not.toHaveBeenCalled();
      expect(session.privacy.partialPaymentData).toBe('mocked_existingData');
      expect(res.json).toHaveBeenCalledWith({
        error: true,
        errorType: 'AdyenError',
      });
      expect(next).toHaveBeenCalledTimes(1);
    });
  });
});
