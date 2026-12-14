/**
 * @jest-environment jsdom
 */
const store = require('../../../../../../config/store');
const {
  setCheckoutConfiguration,
  updateCheckoutAmount,
} = require('../checkoutConfiguration');

describe('Google Pay at the end of checkout', () => {
  let component;
  let actions;
  let createFromAction;
  let mount;
  let submit;
  const originalModal = $.fn.modal;
  const originalSpinner = $.fn.spinner;
  const originalGlobalSpinner = $.spinner;
  const state = { data: { paymentMethod: { type: 'googlepay' } } };
  const amount = { value: 150, currency: 'EUR' };

  beforeEach(async () => {
    jest.clearAllMocks();
    $.ajax = jest.fn();
    window.history.replaceState({}, '', '/');
    document.body.innerHTML = `
      <input id="adyenStateData" />
      <input id="merchantReference" />
      <input id="orderToken" />
      <input id="result" />
      <input id="adyen-token" value="csrf-token" />
      <form id="showConfirmationForm"></form>
      <div id="action-modal"><div id="action-container"></div></div>
    `;
    submit = jest.fn();
    document.querySelector('#showConfirmationForm').submit = submit;
    $.fn.modal = jest.fn();
    $.fn.spinner = jest.fn(() => ({ start: jest.fn(), stop: jest.fn() }));
    $.spinner = jest.fn(() => ({ stop: jest.fn() }));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mount = jest.fn();
    createFromAction = jest.fn(() => ({ mount }));
    window.AdyenWeb = {
      AdyenCheckout: jest.fn(async () => ({ createFromAction })),
    };
    window.Configuration = { environment: 'TEST' };
    window.paymentFromComponentURL = '/payment-from-component';
    window.paymentsDetailsURL = '/payments-details';
    delete window.orderToken;
    store.checkoutConfiguration = {};
    store.partialPaymentsOrderObj = null;
    await setCheckoutConfiguration({
      email: 'shopper@example.com',
      paymentMethodsResponse: { amount },
    });
    component = { handleAction: jest.fn(), handleError: jest.fn() };
    actions = { resolve: jest.fn(), reject: jest.fn() };
  });

  afterEach(() => {
    $.fn.modal = originalModal;
    $.fn.spinner = originalSpinner;
    $.spinner = originalGlobalSpinner;
    jest.restoreAllMocks();
  });

  it('renders a Google Pay 3DS challenge in the modal, not inline', async () => {
    const action = { type: 'threeDS2', subtype: 'challenge' };
    $.ajax.mockResolvedValueOnce({
      resultCode: 'ChallengeShopper',
      orderNo: 'order-123',
      orderToken: 'order-token',
      fullResponse: { action },
    });

    await store.paymentMethodsConfiguration.googlepay.onSubmit(
      state,
      component,
      actions,
    );

    expect(createFromAction).toHaveBeenCalledWith(action, {
      onActionHandled: expect.any(Function),
      onError: expect.any(Function),
    });
    expect(mount).toHaveBeenCalledWith('#action-container');
    expect($.fn.modal).not.toHaveBeenCalled();
    createFromAction.mock.calls[0][1].onActionHandled({
      componentType: '3DS2Challenge',
    });
    expect($.fn.modal).toHaveBeenCalledWith({
      backdrop: 'static',
      keyboard: false,
    });
    expect(component.handleAction).not.toHaveBeenCalled();
    expect(window.orderToken).toBe('order-token');
    expect(document.querySelector('#merchantReference').value).toBe(
      'order-123',
    );
    expect(document.querySelector('#orderToken').value).toBe('order-token');
    expect(actions.resolve).toHaveBeenCalledWith({
      resultCode: 'ChallengeShopper',
    });
    expect(actions.reject).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it('shows the modal while the billing summary that contains it is hidden', async () => {
    const modal = document.querySelector('#action-modal');
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div class="payment-summary" style="display: none"></div>',
    );
    document.querySelector('.payment-summary').appendChild(modal);
    $.ajax.mockResolvedValueOnce({
      resultCode: 'ChallengeShopper',
      orderToken: 'order-token',
      fullResponse: { action: { type: 'threeDS2', subtype: 'challenge' } },
    });

    await store.paymentMethodsConfiguration.googlepay.onSubmit(
      state,
      component,
      actions,
    );

    expect(modal.parentElement).toBe(document.body);
    expect(document.querySelectorAll('#action-modal')).toHaveLength(1);
    createFromAction.mock.calls[0][1].onActionHandled({
      componentType: '3DS2Challenge',
    });
    expect($.fn.modal).toHaveBeenCalledTimes(1);
  });

  it('preserves confirmation for authorised payments without 3DS', async () => {
    const response = {
      resultCode: 'Authorised',
      skipSummaryPage: true,
      fullResponse: { paymentMethod: { type: 'googlepay' } },
    };
    $.ajax.mockResolvedValueOnce(response);

    await store.paymentMethodsConfiguration.googlepay.onSubmit(
      state,
      component,
      actions,
    );

    expect(JSON.parse(document.querySelector('#result').value)).toEqual(
      response,
    );
    expect(submit).toHaveBeenCalledTimes(1);
    expect(createFromAction).not.toHaveBeenCalled();
    expect(actions.resolve).toHaveBeenCalledWith({ resultCode: 'Authorised' });
    expect(actions.reject).not.toHaveBeenCalled();
  });

  it.each(['paymentError', 'error'])(
    'preserves component error handling for %s responses',
    async (errorField) => {
      $.ajax.mockResolvedValueOnce({
        resultCode: 'Refused',
        [errorField]: true,
      });

      await store.paymentMethodsConfiguration.googlepay.onSubmit(
        state,
        component,
        actions,
      );

      expect(component.handleError).toHaveBeenCalledTimes(1);
      expect(actions.resolve).toHaveBeenCalledWith({ resultCode: 'Refused' });
      expect(createFromAction).not.toHaveBeenCalled();
      expect(submit).not.toHaveBeenCalled();
    },
  );

  it('keeps the summary flow when the server does not skip it', async () => {
    $.ajax.mockResolvedValueOnce({ resultCode: 'Authorised' });

    await store.paymentMethodsConfiguration.googlepay.onSubmit(
      state,
      component,
      actions,
    );

    expect(actions.resolve).toHaveBeenCalledWith({ resultCode: 'Authorised' });
    expect(submit).not.toHaveBeenCalled();
    expect(createFromAction).not.toHaveBeenCalled();
    expect(JSON.parse(document.querySelector('#adyenStateData').value)).toEqual(
      state.data,
    );
  });

  it('prioritizes authentication over skipping the summary page', async () => {
    const action = { type: 'threeDS2', subtype: 'fingerprint' };
    $.ajax.mockResolvedValueOnce({
      resultCode: 'IdentifyShopper',
      orderToken: 'order-token',
      skipSummaryPage: true,
      fullResponse: { action },
    });

    await store.paymentMethodsConfiguration.googlepay.onSubmit(
      state,
      component,
      actions,
    );

    expect(createFromAction).toHaveBeenCalledWith(action, {
      onActionHandled: expect.any(Function),
      onError: expect.any(Function),
    });
    expect(submit).not.toHaveBeenCalled();
  });

  it.each(['googlepay', 'paywithgoogle'])(
    'retains modal routing for %s after the checkout amount changes',
    async (type) => {
      store.checkout.update = jest.fn().mockResolvedValue();
      await expect(
        updateCheckoutAmount(
          { value: 200, currency: 'EUR' },
          'shopper@example.com',
        ),
      ).resolves.toBe(true);
      const action = { type: 'threeDS2', subtype: 'challenge' };
      $.ajax.mockResolvedValueOnce({
        resultCode: 'ChallengeShopper',
        orderToken: 'order-token',
        fullResponse: { action },
      });

      await store.paymentMethodsConfiguration[type].onSubmit(
        { data: { paymentMethod: { type } } },
        component,
        actions,
      );

      expect(createFromAction).toHaveBeenCalledWith(action, {
        onActionHandled: expect.any(Function),
        onError: expect.any(Function),
      });
      expect(component.handleAction).not.toHaveBeenCalled();
      expect(actions.reject).not.toHaveBeenCalled();
    },
  );

  it('keeps fingerprint and challenge details in the modal until completion', async () => {
    const fingerprint = { type: 'threeDS2', subtype: 'fingerprint' };
    const challenge = { type: 'threeDS2', subtype: 'challenge' };
    $.ajax
      .mockResolvedValueOnce({
        resultCode: 'IdentifyShopper',
        orderToken: 'order-token',
        fullResponse: { action: fingerprint },
      })
      .mockResolvedValueOnce({ isFinal: false, action: challenge })
      .mockResolvedValueOnce({ isFinal: true, redirectUrl: '#confirmed' });

    await store.paymentMethodsConfiguration.googlepay.onSubmit(
      state,
      component,
      actions,
    );
    const modalConfiguration = window.AdyenWeb.AdyenCheckout.mock.calls[1][0];
    const details = { details: { threeDSResult: 'fingerprint-result' } };
    await modalConfiguration.onAdditionalDetails({ data: details });

    expect(createFromAction).toHaveBeenNthCalledWith(1, fingerprint, {
      onActionHandled: expect.any(Function),
      onError: expect.any(Function),
    });
    expect(createFromAction).toHaveBeenNthCalledWith(2, challenge, {
      onActionHandled: expect.any(Function),
      onError: expect.any(Function),
    });
    createFromAction.mock.calls[1][1].onActionHandled({
      componentType: '3DS2Challenge',
    });
    expect($.ajax.mock.calls[1][0]).toMatchObject({
      url: window.paymentsDetailsURL,
      method: 'POST',
      data: {
        csrf_token: 'csrf-token',
        data: JSON.stringify({ data: details, orderToken: 'order-token' }),
      },
    });
    expect(submit).not.toHaveBeenCalled();
    expect(window.location.hash).toBe('');

    await modalConfiguration.onAdditionalDetails({
      data: { details: { threeDSResult: 'challenge-result' } },
    });

    expect(window.location.hash).toBe('#confirmed');
    expect(component.handleAction).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect($.fn.modal).toHaveBeenCalledTimes(1);
  });

  it.each(['Refused', 'Cancelled'])(
    'uses the server redirect after %s authentication',
    async (resultCode) => {
      $.ajax
        .mockResolvedValueOnce({
          resultCode: 'ChallengeShopper',
          orderToken: 'order-token',
          fullResponse: { action: { type: 'threeDS2' } },
        })
        .mockResolvedValueOnce({
          isFinal: true,
          resultCode,
          redirectUrl: '#payment-error',
        });
      await store.paymentMethodsConfiguration.googlepay.onSubmit(
        state,
        component,
        actions,
      );
      // Adyen Web merges the method configuration with the checkout defaults.
      const configuration = {
        ...store.checkoutConfiguration,
        ...store.paymentMethodsConfiguration.googlepay,
      };

      await configuration.onAdditionalDetails({
        data: { details: { threeDSResult: resultCode } },
      });

      expect(window.location.hash).toBe('#payment-error');
      expect(submit).not.toHaveBeenCalled();
    },
  );

  it('rejects a failed payment request and allows a fresh retry', async () => {
    const action = { type: 'threeDS2', subtype: 'challenge' };
    $.ajax
      .mockRejectedValueOnce(new Error('Request failed'))
      .mockResolvedValueOnce({
        resultCode: 'ChallengeShopper',
        orderToken: 'retry-order-token',
        fullResponse: { action },
      });

    await store.paymentMethodsConfiguration.googlepay.onSubmit(
      state,
      component,
      actions,
    );

    expect(actions.reject).toHaveBeenCalledTimes(1);
    expect(actions.resolve).not.toHaveBeenCalled();
    expect(createFromAction).not.toHaveBeenCalled();

    await store.paymentMethodsConfiguration.googlepay.onSubmit(
      state,
      component,
      actions,
    );

    expect(actions.resolve).toHaveBeenCalledTimes(1);
    expect(createFromAction).toHaveBeenCalledTimes(1);
    expect(window.orderToken).toBe('retry-order-token');
  });

  it('rejects submission if the modal action cannot be created', async () => {
    window.AdyenWeb.AdyenCheckout.mockRejectedValueOnce(
      new Error('Action initialization failed'),
    );
    $.ajax.mockResolvedValueOnce({
      resultCode: 'ChallengeShopper',
      orderToken: 'order-token',
      fullResponse: { action: { type: 'threeDS2' } },
    });

    await store.paymentMethodsConfiguration.googlepay.onSubmit(
      state,
      component,
      actions,
    );

    expect(actions.reject).toHaveBeenCalledTimes(1);
    expect(actions.resolve).not.toHaveBeenCalled();
    expect(component.handleAction).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
});
