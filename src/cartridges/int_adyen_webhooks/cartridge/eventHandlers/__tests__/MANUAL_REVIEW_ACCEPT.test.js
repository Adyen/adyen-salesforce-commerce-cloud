jest.mock(
  '*/cartridge/eventHandlers/AUTHORISATION',
  () => ({ handleSuccessfulAuthorisation: jest.fn() }),
  { virtual: true },
);

const {
  handleSuccessfulAuthorisation,
} = require('*/cartridge/eventHandlers/AUTHORISATION');
const { handle } = require('../MANUAL_REVIEW_ACCEPT');

const TOTAL_AMOUNT = 95000;

describe('MANUAL_REVIEW_ACCEPT eventHandler', () => {
  let order;
  let result;

  function handleWebhook(custom) {
    handle({
      order,
      customObj: { custom: { success: 'true', ...custom } },
      result,
      totalAmount: TOTAL_AMOUNT,
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    order = { orderNo: 'mocked_orderNo', trackOrderChange: jest.fn() };
    result = {};
  });

  it.each(['95000', '95001'])(
    'places the order when the accepted amount %s covers the total',
    (value) => {
      handleWebhook({ value });

      expect(handleSuccessfulAuthorisation).toHaveBeenCalledWith(order, result);
      expect(order.trackOrderChange).toHaveBeenCalledWith(
        'Manual review is accepted in Adyen Customer Area, placing the order',
      );
    },
  );

  it.each(['500', '94999', undefined])(
    'does not place the order when the accepted amount is %s',
    (value) => {
      handleWebhook({ value });

      expect(handleSuccessfulAuthorisation).not.toHaveBeenCalled();
      expect(order.trackOrderChange).toHaveBeenCalledWith(
        `Manual review accepted for amount ${value}, order total is ${TOTAL_AMOUNT}`,
      );
    },
  );

  it('ignores an unsuccessful webhook', () => {
    handleWebhook({ success: 'false', value: '95000' });

    expect(handleSuccessfulAuthorisation).not.toHaveBeenCalled();
    expect(order.trackOrderChange).not.toHaveBeenCalled();
  });
});
