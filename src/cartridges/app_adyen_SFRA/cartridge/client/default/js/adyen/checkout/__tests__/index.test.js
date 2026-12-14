/**
 * @jest-environment jsdom
 */
jest.mock('../../commons', () => ({ getPaymentMethods: jest.fn() }));
jest.mock('../../commons/httpClient', () => ({ httpClient: jest.fn() }));
jest.mock('../renderPaymentMethod', () => ({ renderCheckout: jest.fn() }));
jest.mock('../giftcards', () => ({
  renderGiftCards: jest.fn(),
  removeGiftCardsIfInvalid: jest.fn(),
}));
jest.mock('../pos', () => ({ addStores: jest.fn() }));
jest.mock('../fastlane', () => ({
  mountFastlaneWatermark: jest.fn(),
  fastlaneAuthenticate: jest.fn(),
  initFastlane: jest.fn(),
  getFastlaneShopperDetails: jest.fn(),
}));
jest.mock('../../../checkout/billing', () => ({
  methods: { updatePaymentInformation: jest.fn() },
}));

const flush = async () => {
  for (let i = 0; i < 10; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

const buildResponse = (overrides = {}) => ({
  AdyenPaymentMethods: {
    paymentMethods: [{ type: 'scheme' }, { type: 'applepay' }],
    storedPaymentMethods: [],
  },
  countryCode: 'US',
  shopperEmail: 'shopper@example.com',
  amount: { value: 1000, currency: 'USD' },
  ...overrides,
});

const selectShippingMethod = () =>
  $(document).trigger('ajaxComplete', [
    { status: 200 },
    { url: '/CheckoutShippingServices-SelectShippingMethod' },
  ]);

describe('checkout index', () => {
  let checkoutIndex;
  let store;
  let getPaymentMethods;
  let renderCheckout;
  let checkoutInstance;
  let schemeNode;
  let applePayNode;
  let removeGiftCardsIfInvalid;

  beforeEach(() => {
    jest.resetModules();
    $(document).off();
    $('body').off();
    window.arePaymentMethodsRendering = false;
    window.AdyenWeb = {
      AdyenCheckout: jest.fn(async () => checkoutInstance),
      createComponent: jest.fn(),
    };
    checkoutInstance = { update: jest.fn(async () => checkoutInstance) };
    schemeNode = { update: jest.fn() };
    applePayNode = { update: jest.fn() };

    store = require('../../../../../../config/store');
    store.checkout = null;
    store.componentsObj = {};
    store.fastlane = {};
    store.addedGiftCards = null;
    ({ removeGiftCardsIfInvalid } = require('../giftcards'));
    ({ getPaymentMethods } = require('../../commons'));
    ({ renderCheckout } = require('../renderPaymentMethod'));
    renderCheckout.mockImplementation(async () => {
      store.componentsObj = {
        scheme: { node: schemeNode },
        applepay: { node: applePayNode },
      };
    });

    checkoutIndex = require('../index');
    checkoutIndex.registerRenderPaymentMethodListener();
    checkoutIndex.handlePaymentAction();
    checkoutIndex.registerUpdateCheckoutView();
  });

  async function renderInitially(response = buildResponse()) {
    getPaymentMethods.mockResolvedValueOnce(response);
    await checkoutIndex.refreshPaymentMethods();
    expect(renderCheckout).toHaveBeenCalledTimes(1);
    expect(window.AdyenWeb.AdyenCheckout).toHaveBeenCalledTimes(1);
  }

  it('updates the amount in place when only the amount changes', async () => {
    await renderInitially();
    const newAmount = { value: 1500, currency: 'USD' };
    getPaymentMethods.mockResolvedValueOnce(
      buildResponse({ amount: newAmount }),
    );

    selectShippingMethod();
    await flush();

    expect(window.AdyenWeb.AdyenCheckout).toHaveBeenCalledTimes(1);
    expect(renderCheckout).toHaveBeenCalledTimes(1);
    expect(window.AdyenWeb.createComponent).not.toHaveBeenCalled();
    expect(checkoutInstance.update).toHaveBeenCalledWith(
      { amount: newAmount },
      { shouldReinitializeCheckout: false },
    );
    expect(schemeNode.update).not.toHaveBeenCalled();
    expect(applePayNode.update).not.toHaveBeenCalled();
    expect(store.checkoutConfiguration.amount).toEqual(newAmount);
  });

  it('re-renders when the payment method list changes', async () => {
    await renderInitially();
    getPaymentMethods.mockResolvedValueOnce(
      buildResponse({
        AdyenPaymentMethods: {
          paymentMethods: [{ type: 'scheme' }],
          storedPaymentMethods: [],
        },
      }),
    );

    selectShippingMethod();
    await flush();

    expect(renderCheckout).toHaveBeenCalledTimes(2);
    expect(window.AdyenWeb.AdyenCheckout).toHaveBeenCalledTimes(2);
    expect(checkoutInstance.update).not.toHaveBeenCalled();
  });

  it('re-renders when the shipping country changes', async () => {
    await renderInitially();
    getPaymentMethods.mockResolvedValueOnce(buildResponse({ countryCode: 'NL' }));

    $('body').trigger('checkout:updateCheckoutView', {
      order: {
        orderEmail: 'shopper@example.com',
        shipping: [{ shippingAddress: { countryCode: { value: 'NL' } } }],
      },
    });
    await flush();

    expect(renderCheckout).toHaveBeenCalledTimes(2);
  });

  it('does not refresh when the shipping country stays the same', async () => {
    await renderInitially();

    $('body').trigger('checkout:updateCheckoutView', {
      order: {
        orderEmail: 'shopper@example.com',
        shipping: [{ shippingAddress: { countryCode: { value: 'US' } } }],
      },
    });
    await flush();

    expect(getPaymentMethods).toHaveBeenCalledTimes(1);
    expect(renderCheckout).toHaveBeenCalledTimes(1);
  });

  it('re-renders when the shopper email changes', async () => {
    await renderInitially();
    getPaymentMethods.mockResolvedValueOnce(buildResponse());

    await checkoutIndex.refreshPaymentMethods('other@example.com');

    expect(renderCheckout).toHaveBeenCalledTimes(2);
  });

  it('always re-renders on an explicit render request', async () => {
    await renderInitially();

    $('body').trigger('checkout:renderPaymentMethod', {
      email: 'shopper@example.com',
    });
    await flush();

    expect(renderCheckout).toHaveBeenCalledTimes(2);
  });

  it('fetches payment methods for a render request before the initial load', async () => {
    getPaymentMethods.mockResolvedValueOnce(buildResponse());

    $('body').trigger('checkout:renderPaymentMethod', {
      email: 'shopper@example.com',
    });
    await flush();

    expect(getPaymentMethods).toHaveBeenCalledTimes(1);
    expect(renderCheckout).toHaveBeenCalledTimes(1);
    expect(window.arePaymentMethodsRendering).toBe(false);
  });

  it('renders only once when two refreshes arrive together', async () => {
    getPaymentMethods.mockResolvedValue(buildResponse());

    checkoutIndex.refreshPaymentMethods();
    selectShippingMethod();
    selectShippingMethod();
    await flush();

    expect(renderCheckout).toHaveBeenCalledTimes(1);
    expect(window.AdyenWeb.AdyenCheckout).toHaveBeenCalledTimes(1);
    expect(getPaymentMethods).toHaveBeenCalledTimes(2);
    expect(window.arePaymentMethodsRendering).toBe(false);
  });

  it('re-checks applied gift cards after an in-place update', async () => {
    await renderInitially();
    store.addedGiftCards = [{ orderAmount: { value: 1000, currency: 'USD' } }];
    getPaymentMethods.mockResolvedValueOnce(
      buildResponse({ amount: { value: 1500, currency: 'USD' } }),
    );

    selectShippingMethod();
    await flush();

    expect(removeGiftCardsIfInvalid).toHaveBeenCalledTimes(1);
    expect(renderCheckout).toHaveBeenCalledTimes(1);
  });

  it('does not check gift cards when none are applied', async () => {
    await renderInitially();
    getPaymentMethods.mockResolvedValueOnce(
      buildResponse({ amount: { value: 1500, currency: 'USD' } }),
    );

    selectShippingMethod();
    await flush();

    expect(removeGiftCardsIfInvalid).not.toHaveBeenCalled();
  });

  it('builds the same signature regardless of method order', () => {
    const a = buildResponse();
    const b = buildResponse({
      AdyenPaymentMethods: {
        paymentMethods: [{ type: 'applepay' }, { type: 'scheme' }],
        storedPaymentMethods: [],
      },
    });
    expect(checkoutIndex.getRenderSignature(a, 'x@y.com')).toBe(
      checkoutIndex.getRenderSignature(b, 'x@y.com'),
    );
    expect(checkoutIndex.getRenderSignature(a, 'x@y.com')).not.toBe(
      checkoutIndex.getRenderSignature(a, 'z@y.com'),
    );
  });

  describe('place-order action recovery', () => {
    const originalModal = $.fn.modal;
    const originalSpinner = $.fn.spinner;
    const originalGlobalSpinner = $.spinner;
    let httpClient;
    let mount;
    let abort;
    let internalAbort;

    beforeEach(async () => {
      document.body.innerHTML = `
        <button class="place-order" data-action="/place-order"></button>
        <div class="error-message" style="display:none"><span class="error-message-text"></span></div>
        <div id="action-modal"><div id="adyenModalDialog"><div id="action-container"></div></div></div>
      `;
      $.fn.modal = jest.fn();
      $.fn.spinner = () => ({ start: jest.fn(), stop: jest.fn() });
      $.spinner = () => ({ stop: jest.fn() });
      jest.spyOn(console, 'error').mockImplementation(() => {});
      window.adyenPaymentErrorMessage = 'Payment could not be completed.';
      ({ httpClient } = require('../../commons/httpClient'));
      httpClient.mockReset();
      mount = jest.fn();
      checkoutInstance.createFromAction = jest.fn(() => ({ mount }));
      await renderInitially();
      abort = jest.fn();
      internalAbort = jest.fn();
    });

    afterEach(() => {
      $.fn.modal = originalModal;
      $.fn.spinner = originalSpinner;
      $.spinner = originalGlobalSpinner;
      jest.restoreAllMocks();
      delete window.adyenPaymentErrorMessage;
    });

    const placeOrder = (abortRequest) => {
      $(document).trigger('ajaxSend', [
        { abort: abortRequest },
        { url: '/place-order' },
      ]);
    };

    it('intercepts a fresh manual attempt after fingerprint failure without recursive requests', async () => {
      httpClient.mockImplementation(() => {
        placeOrder(internalAbort);
        return Promise.resolve({
          adyenAction: { type: 'threeDS2', subtype: 'fingerprint' },
          orderToken: 'order-token',
        });
      });

      placeOrder(abort);
      await flush();
      checkoutInstance.createFromAction.mock.calls[0][1].onError({
        name: 'NETWORK_ERROR',
      });

      expect(httpClient).toHaveBeenCalledTimes(1);
      expect(mount).toHaveBeenCalledTimes(1);
      expect(internalAbort).not.toHaveBeenCalled();

      const retryAbort = jest.fn();
      placeOrder(retryAbort);
      await flush();

      expect(abort).toHaveBeenCalledTimes(1);
      expect(retryAbort).toHaveBeenCalledTimes(1);
      expect(internalAbort).not.toHaveBeenCalled();
      expect(httpClient).toHaveBeenCalledTimes(2);
      expect(mount).toHaveBeenCalledTimes(2);
    });

    it('awaits action mount rejection and restores controls without an unhandled rejection', async () => {
      httpClient.mockResolvedValue({
        adyenAction: { type: 'threeDS2', subtype: 'fingerprint' },
      });
      mount.mockImplementationOnce(() => { throw new Error('Mount failed'); });
      const enableButtons = jest.fn();
      $('body').on('checkout:enableButton', enableButtons);

      placeOrder(abort);
      await flush();

      expect(enableButtons).toHaveBeenCalled();
      expect($('.error-message-text').text()).toBe(window.adyenPaymentErrorMessage);
      expect($.fn.modal).toHaveBeenCalledWith('hide');
      expect(httpClient).toHaveBeenCalledTimes(1);
    });
  });
});
