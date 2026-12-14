/**
 * @jest-environment jsdom
 */
const store = require('../../../../../../config/store');
const helpers = require('../helpers');
const httpClient = require('../../commons/httpClient');
const constants = require('../../../../../../config/constants');
const {
  setCheckoutConfiguration,
  actionHandler,
  updateCheckoutAmount,
} = require('../checkoutConfiguration');
const KlarnaConfig = require("../paymentMethodsConfiguration/klarna/klarnaConfig");
const GooglePayConfig = require("../paymentMethodsConfiguration/googlePay/googlePayConfig");
const GiftCardsConfig = require("../paymentMethodsConfiguration/giftcards/giftcardsConfig");
const CashAppConfig = require("../paymentMethodsConfiguration/cashapp/cashappConfig");

let card;
let paypal;
let paywithgoogle;
let amazonpay;
let giftcardconfig;
let cashapp;
let applepay;
let klarna;
let querySelector;

// Mirrors SFRA's spinner: start adds a veil to the element, stop removes every veil.
function sfraSpinner() {
  const $element = this;
  return {
    start: () => $element.append('<div class="veil"></div>'),
    stop: () => $('.veil').remove(),
  };
}

jest.mock('../../commons/httpClient', () => ({
  httpClient: jest.fn().mockImplementation(() => ({
    balance: 100,
      resultCode: 'invalid'
  }))
}))

beforeEach(async () => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  querySelector = document.querySelector;
  window.Configuration = { environment: 'TEST' };
  window.klarnaWidgetEnabled = true;
  window.merchantAccount = 'test_merchant';
  window.customerEmail = 'test@email.com';
  window.AdyenWeb = {
    AdyenCheckout: jest.fn(async () => ({
      create: jest.fn(),
      paymentMethodsResponse: {
        storedPaymentMethods: [{ supportedShopperInteractions: ['Ecommerce'] }],
        paymentMethods: [{ type: 'amazonpay' }],
        adyenDescriptions: {
          amazonpay: 'testDescription'
        }
      },
    }))
  };
  store.checkoutConfiguration = {};
  const amount = { value: 150, currency: 'USD' };
  await setCheckoutConfiguration({email: window.customerEmail, paymentMethodsResponse: { amount }});
  card = store.paymentMethodsConfiguration.scheme
  paypal = store.paymentMethodsConfiguration.paypal
  amazonpay = store.paymentMethodsConfiguration.amazonpay
  cashapp = store.paymentMethodsConfiguration.cashapp
  applepay = store.paymentMethodsConfiguration.applepay
});

describe('Checkout Configuration', () => {
  describe('Card', () => {
    it('handles onChange', () => {
      store.selectedMethod = 'scheme';
      store.componentsObj = { scheme: {} };
      const data = { paymentMethod: { type: 'scheme' } };
      card.onChange({ isValid: true, data }, { props: { holderName: 'test' } });
      expect(store.selectedPayment.isValid).toBeTruthy();
      expect(card.clickToPayConfiguration.shopperEmail).toBe(window.customerEmail);
      expect(card.clickToPayConfiguration.merchantDisplayName).toBe(window.merchantAccount);
    });

    it('handles onFieldValid', () => {
      const mockedInput = "<input id='cardNumber' />";
      document.body.innerHTML = mockedInput;

      card.onFieldValid({ endDigits: 4444 });
      const cardNumber = document.querySelector('#cardNumber');
      expect(cardNumber.value).toEqual('************4444');
    });

    it('handles onBrand', () => {
      const mockedInput = "<input id='cardType' />";
      document.body.innerHTML = mockedInput;

      card.onBrand({ brand: 'visa' });
      const cardType = document.querySelector('#cardType');
      expect(cardType.value).toEqual('visa');
    });

    it('handles onSubmit', () => {
      document.body.innerHTML = `
        <div id="lb_scheme">Cards</div>
        <div id="adyenPaymentMethodName"></div>
        <button value="submit-payment"></button>
      `;
      const spy = jest.fn();
      const submitButton = document.querySelector(
        'button[value="submit-payment"]',
      );
      submitButton.addEventListener('click', () => {
        spy();
      });
      store.selectedMethod = 'scheme';
      card.onSubmit({ data: {} });
      expect(spy).toBeCalledTimes(1);
      expect(submitButton.disabled).toBeFalsy();
    });
  });
  describe('PayPal', () => {
    it('handles onSubmit', async () => {
      const stateData = { foo: 'bar' };
      const response = { fullResponse: { resultCode: 'Authorised' } };
      const actions = { resolve: jest.fn(), reject: jest.fn() };
      jest
        .spyOn(helpers, 'paymentFromComponent')
        .mockResolvedValueOnce(response);
      document.body.innerHTML = `
        <div id="lb_paypal">PayPal</div>
        <div id="adyenPaymentMethodName"></div>
        <div id="adyenStateData"></div>
      `;
      store.selectedMethod = 'paypal';
      store.componentsObj = { paypal: { stateData: { foo: 'bar' } } };
      await paypal.onSubmit({ data: stateData }, {}, actions);
      expect(document.getElementById('adyenStateData').value).toBe(
        JSON.stringify(stateData),
      );
      expect(helpers.paymentFromComponent).toHaveBeenCalledWith(
        stateData,
        {},
        { handleComponentChanges: false },
      );
      expect(actions.resolve).toHaveBeenCalledWith(response.fullResponse);
    });

    it('settles a refused payment so the PayPal modal can close', async () => {
      const stateData = { paymentMethod: { type: 'paypal' } };
      const response = {
        paymentError: true,
        fullResponse: { resultCode: 'Refused' },
      };
      const actions = { resolve: jest.fn(), reject: jest.fn() };
      jest
        .spyOn(helpers, 'paymentFromComponent')
        .mockResolvedValueOnce(response);
      document.body.innerHTML = '<input id="adyenStateData">';

      await paypal.onSubmit({ data: stateData }, {}, actions);

      expect(actions.resolve).toHaveBeenCalledWith(response.fullResponse);
      expect(actions.reject).not.toHaveBeenCalled();
    });

    it('rejects the PayPal flow when the payment request fails', async () => {
      const error = new Error('Payment request failed');
      const actions = { resolve: jest.fn(), reject: jest.fn() };
      jest
        .spyOn(helpers, 'paymentFromComponent')
        .mockRejectedValueOnce(error);
      document.body.innerHTML = '<input id="adyenStateData">';

      await paypal.onSubmit({ data: {} }, {}, actions);

      expect(actions.reject).toHaveBeenCalledWith(error);
      expect(actions.resolve).not.toHaveBeenCalled();
    });

    it('cleans up the order when PayPal reports a failed payment', async () => {
      const component = { setStatus: jest.fn() };
      const paymentFromComponent = jest
        .spyOn(helpers, 'paymentFromComponent')
        .mockResolvedValueOnce({});
      document.body.innerHTML = `
        <input id="merchantReference" value="00001234">
        <input id="orderToken" value="order-token">
        <form id="showConfirmationForm"></form>
      `;
      document.querySelector('#showConfirmationForm').submit = jest.fn();
      store.paypalTerminatedEarly = true;

      await paypal.onPaymentFailed({}, component);

      expect(paymentFromComponent).toHaveBeenCalledWith(
        {
          cancelTransaction: true,
          merchantReference: '00001234',
          orderToken: 'order-token',
        },
        component,
      );
      expect(store.paypalTerminatedEarly).toBe(false);
      expect(component.setStatus).toHaveBeenCalledWith('ready');
      expect(document.querySelector('#showConfirmationForm').submit).toHaveBeenCalled();

      await paypal.onError(new Error('Payment failed'), component);

      expect(paymentFromComponent).toHaveBeenCalledTimes(1);
      expect(component.setStatus).toHaveBeenCalledTimes(1);
      expect(document.querySelector('#showConfirmationForm').submit).toHaveBeenCalledTimes(1);
    });

    it('continues failed-payment handling when order cleanup fails', async () => {
      const component = { setStatus: jest.fn() };
      jest
        .spyOn(helpers, 'paymentFromComponent')
        .mockRejectedValueOnce(new Error('Cleanup failed'));
      document.body.innerHTML = `
        <input id="merchantReference" value="00001234">
        <input id="orderToken" value="order-token">
        <form id="showConfirmationForm"></form>
      `;
      document.querySelector('#showConfirmationForm').submit = jest.fn();
      store.paypalTerminatedEarly = true;

      await paypal.onPaymentFailed({}, component);

      expect(component.setStatus).toHaveBeenCalledWith('ready');
      expect(document.querySelector('#showConfirmationForm').submit).toHaveBeenCalled();
    });

    it('handles onError', async () => {
      jest
        .spyOn(helpers, 'paymentFromComponent')
        .mockResolvedValueOnce({});
      document.body.innerHTML = `
        <div id="showConfirmationForm"></div>
      `;
      document.querySelector = jest.fn();
      document.querySelector.mockReturnValue({
        value: '',
        submit: jest.fn(),
      });
      store.paypalTerminatedEarly = true;
      const error = new Error('Test error'); 
      const component = { setStatus: jest.fn() }; 
      await paypal.onError(error, component);
      expect(store.paypalTerminatedEarly).toBe(false);
      expect(component.setStatus).toBeCalledWith('ready');
      expect(document.querySelector('#showConfirmationForm').submit).toBeCalled();
      document.querySelector = querySelector;
    });

    it('handles onClick when paypalTerminatedEarly is set to true', () => {
      document.body.innerHTML = `
        <div id="lb_paypal">PayPal</div>
        <div id="adyenPaymentMethodName"></div>
        <div id="merchantReference"></div>
      `;
      store.selectedMethod = 'paypal';
      store.paypalTerminatedEarly = true;
      const actions = { resolve: jest.fn() };
      paypal.onClick({}, actions);
      expect(actions.resolve).toBeCalledTimes(1);
    });

    it('handles onClick fail', () => {
      document.body.innerHTML = `
      <div id="lb_paypal">PayPal</div>
      <div id="adyenPaymentMethodName"></div>
      <div id="adyenStateData"></div>
      `;
      store.selectedMethod = 'paypal';
      store.formErrorsExist = true;
      store.componentsObj = { paypal: { stateData: { foo: 'bar' } } };
      const actions = { resolve: jest.fn(), reject: jest.fn() };
      paypal.onClick({}, actions);
      expect(actions.resolve).toBeCalledTimes(0);
      expect(actions.reject).toBeCalledTimes(1);
    });

    it('handles onAdditionalDetails', () => {
      document.body.innerHTML = `
        <div id="lb_paypal">PayPal</div>
        <div id="additionalDetailsHidden"></div>
        <div id="showConfirmationForm"></div>
      `;
      document.querySelector = jest.fn();
      document.querySelector.mockReturnValue({
        value: '',
        submit: jest.fn(),
      });
      store.selectedMethod = 'paypal';
      paypal.onAdditionalDetails({});
      expect(document.querySelector).toHaveBeenCalledWith('#additionalDetailsHidden');
      expect(document.querySelector).toHaveBeenCalledWith('#showConfirmationForm');
      document.querySelector = querySelector;
    });
  });

  describe('GooglePay', () => {
    it('handles onSubmit', () => {
      paywithgoogle = new GooglePayConfig(helpers)
      document.body.innerHTML = `
        <div id="lb_paywithgoogle">GooglePay</div>
        <input type="text" id="adyenStateData" />
        <div id="adyenPaymentMethodName"></div>
        <button value="submit-payment"></button>
      `;
      store.selectedMethod = 'paywithgoogle';
      $.ajax = jest.fn().mockReturnValue({
        resultCode: 'Authorised',
      });
      paywithgoogle.onSubmit({ data: {} }, null, { resolve: jest.fn(), reject: jest.fn() });
      expect($.ajax).toHaveBeenCalledTimes(1);
    });
  });

  describe('AmazonPay', () => {
    it('handles onClick success', () => {
      document.body.innerHTML = `
        <div id="lb_amazonpay">AmazonPay</div>
        <div id="adyenPaymentMethodName"></div>
        <div id="adyenStateData"></div>
      `;
      store.selectedMethod = 'amazonpay';
      store.formErrorsExist = false;
      store.componentsObj = { amazonpay: { stateData: { foo: 'bar' } } };
      const resolve = jest.fn();
      const reject = jest.fn();
      amazonpay.onClick(resolve, reject);
      expect(resolve).toBeCalledTimes(1);
      expect(reject).toBeCalledTimes(0);
    });

    it('handles onClick fail', () => {
      document.body.innerHTML = `
        <div id="lb_amazonpay">AmazonPay</div>
        <div id="adyenPaymentMethodName"></div>
        <div id="adyenStateData"></div>
      `;
      store.selectedMethod = 'amazonpay';
      store.formErrorsExist = true;
      store.componentsObj = { amazonpay: { stateData: { foo: 'bar' } } };
      const resolve = jest.fn();
      const reject = jest.fn();
      amazonpay.onClick(resolve, reject);
      expect(resolve).toBeCalledTimes(0);
      expect(reject).toBeCalledTimes(1);
    });
  });

  describe('ApplePay', () => {
    it('handles onSubmit', () => {
      document.body.innerHTML = `
        <div id="lb_applepay">ApplePay</div>
        <div id="adyenPaymentMethodName"></div>
        <div id="adyenStateData"></div>
      `;
      store.selectedMethod = 'applepay';
      store.componentsObj = { applepay: { stateData: { foo: 'bar' }  } };
      $.ajax = jest.fn().mockReturnValue({
        resultCode: 'Authorised',
      });
      applepay.onSubmit({ data: {} }, null, { resolve: jest.fn(), reject: jest.fn() });
      expect($.ajax).toHaveBeenCalledTimes(1);
    });
  });

  describe('CashApp', () => {
    it('handles onSubmit', () => {
      document.body.innerHTML = `
        <div id="lb_cashapp">CashApp</div>
        <div id="adyenPaymentMethodName"></div>
        <button value="submit-payment"></button>
      `;
      store.selectedMethod = 'cashapp';
      store.componentsObj = { cashapp: { stateData: { foo: 'bar' } } };
      $.ajax = jest.fn().mockReturnValue({
        resultCode: 'Authorised',
      });
      cashapp.onSubmit({ data: {} });
      expect($.ajax).toHaveBeenCalledTimes(1);
    });

    it('does not request storage when tokenisation is unavailable', () => {
      expect(window.showCashAppStoreDetails).toBeFalsy();
      expect(cashapp.storePaymentMethod).toBeUndefined();
    });

    it('requests the on-file grant when tokenisation is enabled', () => {
      window.showCashAppStoreDetails = true;
      const config = new CashAppConfig(helpers).getConfig();
      expect(config.storePaymentMethod).toBe(true);
      delete window.showCashAppStoreDetails;
    });

    it('does not request the on-file grant when tokenisation is disabled', () => {
      window.showCashAppStoreDetails = false;
      const config = new CashAppConfig(helpers).getConfig();
      expect(config.storePaymentMethod).toBeUndefined();
      delete window.showCashAppStoreDetails;
    });
  });

  describe('Giftcards', () => {
    it('should update selected payment on change with valid state', () => {
      store.updateSelectedPayment = jest.fn();
      giftcardconfig = new GiftCardsConfig(store, httpClient).getConfig();
      giftcardconfig.onChange({ isValid: true, data: 'testData' });
      expect(store.updateSelectedPayment).toHaveBeenCalledWith("giftcard", "isValid", true);
      expect(store.updateSelectedPayment).toHaveBeenCalledWith(
        'giftcard',
        'stateData',
        'testData'
      );
    });

  it('should call onBalanceCheck and resolve with valid data', async () => {
    document.body.innerHTML = `
    <button value="submit-payment" disabled></button>
    <div id="cancelGiftCardButton"></div>
    <div id="giftCardsInfoMessage"></div>
  `;
    store.partialPaymentsOrderObj = {};
    const mockResolve = jest.fn();
    const mockReject = jest.fn();
    const requestData = {resultCode: 'success', remainingAmountFormatted: 50, totalAmountFormatted: 100};
    store.checkout = {
      options: {}
     };
    jest.spyOn($, 'ajax').mockReturnValue({ balance: 100, resultCode: 'Success'});
    const httpClient = jest.fn().mockReturnValue({balance: 100, resultCode: 'Success'});
    giftcardconfig = new GiftCardsConfig(store, httpClient).getConfig();
    await giftcardconfig.onBalanceCheck(mockResolve, mockReject, requestData);
    expect(mockResolve).toHaveBeenCalled();
    expect(mockReject).not.toHaveBeenCalled();
  });

  it('should call onBalanceCheck and reject with invalid result code', async () => {
    document.body.innerHTML = `
    <button value="submit-payment" disabled></button>
    <div id="cancelGiftCardButton"></div>
  `;
    store.partialPaymentsOrderObj = {};
    const mockResolve = jest.fn();
    const mockReject = jest.fn();
    const requestData = {resultCode: 'invalid', remainingAmountFormatted: 50, totalAmountFormatted: 100};
    jest.spyOn($, 'ajax').mockReturnValue({ balance: 100, resultCode: 'Error'});
    await giftcardconfig.onBalanceCheck(mockResolve, mockReject, requestData);
    expect(mockReject).toHaveBeenCalled();
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it('should handle onSubmit correctly', () => {
    document.body.innerHTML = `
      <input name="brandCode">
      <button value="submit-payment" disabled></button>
    `;
    const spy = jest.fn();
    const submitButton = document.querySelector(
      'button[value="submit-payment"]',
    );
    submitButton.addEventListener('click', () => {
      spy();
    });
    const stateData = {
      data: {
        paymentMethod: {
          type: 'giftcard',
        },
      },
    };
    const config = giftcardconfig;
    config.onSubmit(stateData, {});
    expect(document.querySelector('input[name="brandCode"]').checked).toBeFalsy();
    expect(document.querySelector('button[value="submit-payment"]').disabled).toBeFalsy();
    expect(spy).toBeCalledTimes(1);
  });

  it('should make gift card payment request on successful order request', () => {
  });

  it('should reject gift card payment request onOrderRequest if partialPaymentResponse contains error', () => {
  });

  it('should make payments call including giftcard data and order data', () => {
  })
});

  describe('updateCheckoutAmount', () => {
    const newAmount = { value: 2000, currency: 'USD' };

    afterEach(() => {
      $('body').off('checkout:renderPaymentMethod');
    });

    it('updates the amount without reinitializing or remounting components', async () => {
      const schemeNode = { update: jest.fn() };
      const applePayNode = { update: jest.fn() };
      store.checkout = { update: jest.fn().mockResolvedValue({}) };
      store.componentsObj = {
        scheme: { node: schemeNode },
        applepay: { node: applePayNode },
      };
      window.AdyenWeb.AdyenCheckout.mockClear();

      const result = await updateCheckoutAmount(newAmount, window.customerEmail);

      expect(result).toBe(true);
      expect(window.AdyenWeb.AdyenCheckout).not.toHaveBeenCalled();
      expect(store.checkout.update).toHaveBeenCalledWith(
        { amount: newAmount },
        { shouldReinitializeCheckout: false },
      );
      expect(schemeNode.update).not.toHaveBeenCalled();
      expect(applePayNode.update).not.toHaveBeenCalled();
      expect(store.checkoutConfiguration.amount).toEqual(newAmount);
      expect(store.paymentMethodsConfiguration.applepay.amount).toEqual(newAmount);
    });

    it('falls back to a full render when an update throws', async () => {
      const listener = jest.fn();
      $('body').on('checkout:renderPaymentMethod', listener);
      store.checkout = { update: jest.fn().mockRejectedValue(new Error('fail')) };

      const result = await updateCheckoutAmount(newAmount, window.customerEmail);

      expect(result).toBe(false);
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener.mock.calls[0][1]).toEqual({
        email: window.customerEmail,
        amount: newAmount,
      });
    });

    describe('card installments', () => {
      const installmentsEmail = 'installments@example.com';

      beforeEach(async () => {
        window.Configuration = { environment: 'TEST', locale: 'pt_BR' };
        window.installments = JSON.stringify([
          [1000, 3, ['visa']],
          [3000, 6, ['visa']],
        ]);
        await setCheckoutConfiguration({
          email: installmentsEmail,
          paymentMethodsResponse: { amount: { value: 1500, currency: 'BRL' } },
        });
        store.checkout = { update: jest.fn().mockResolvedValue({}) };
      });

      afterEach(() => {
        delete window.installments;
        window.Configuration = { environment: 'TEST' };
      });

      const mountCard = (clickToPayState) => {
        const node = {
          update: jest.fn(),
          clickToPayService: clickToPayState ? { state: clickToPayState } : undefined,
        };
        store.componentsObj = { scheme: { node } };
        return node;
      };

      it('remounts the Card with new installment options when the amount crosses a minimum', async () => {
        const node = mountCard('Ready');

        await updateCheckoutAmount({ value: 3500, currency: 'BRL' }, installmentsEmail);

        expect(node.update).toHaveBeenCalledTimes(1);
        const { installmentOptions, showInstallmentAmounts } = node.update.mock.calls[0][0];
        expect(installmentOptions.visa.values).toEqual([1, 3, 6]);
        expect(showInstallmentAmounts).toBe(true);
      });

      it('remounts the Card when Click to Pay is not available', async () => {
        const node = mountCard('NotAvailable');

        await updateCheckoutAmount({ value: 3500, currency: 'BRL' }, installmentsEmail);

        expect(node.update).toHaveBeenCalledTimes(1);
      });

      it('does not remount the Card when the installment options stay the same', async () => {
        const node = mountCard('Ready');

        await updateCheckoutAmount({ value: 2000, currency: 'BRL' }, installmentsEmail);

        expect(node.update).not.toHaveBeenCalled();
      });

      it.each(['Idle', 'Loading', 'ShopperIdentified', 'OneTimePassword'])(
        'does not remount the Card while Click to Pay is in state %s',
        async (state) => {
          const node = mountCard(state);

          await updateCheckoutAmount({ value: 3500, currency: 'BRL' }, installmentsEmail);

          expect(node.update).not.toHaveBeenCalled();
        },
      );
    });
  });

describe('Klarna', () => {
  it('handles onSubmit', () => {
    klarna = new KlarnaConfig(helpers, window.klarnaWidgetEnabled).getConfig();
    document.body.innerHTML = `
      <div id="lb_klarna">Klarna</div>
      <div id="adyenPaymentMethodName"></div>
      <div id="adyenStateData"></div>
    `;
    store.selectedMethod = 'klarna';
    store.componentsObj = { klarna: { stateData: { foo: 'bar' }  } };
    klarna.onSubmit({ data: {} });
    expect($.ajax).toHaveBeenCalledTimes(1);
  });

  it('handles onAdditionalDetails', () => {
    klarna = new KlarnaConfig(helpers, window.klarnaWidgetEnabled).getConfig();
    document.body.innerHTML = `
      <div id="additionalDetailsHidden"></div>
      <div id="showConfirmationForm"></div>
    `;
    document.querySelector = jest.fn();
    document.querySelector.mockReturnValue({
      value: '',
      submit: jest.fn(),
    });
    store.selectedMethod = 'klarna';
    klarna.onAdditionalDetails({});
    expect(document.querySelector).toHaveBeenCalledWith('#additionalDetailsHidden');
    expect(document.querySelector).toHaveBeenCalledWith('#showConfirmationForm');
    document.querySelector = querySelector;
  });
});

  describe('actionHandler', () => {
    const originalSpinner = $.fn.spinner;
    let mount;
    let originalModal;

    beforeEach(() => {
      document.body.innerHTML = `
        <div class="modal fade" id="action-modal" role="dialog">
          <div class="modal-dialog" id="adyenModalDialog">
            <div class="invisible" id="cancelQrMethodsButton">
              <button id="cancelQrMethodsButtonStyling"></button>
            </div>
            <div id="action-container"></div>
          </div>
        </div>
      `;
      $.fn.spinner = sfraSpinner;
      originalModal = $.fn.modal;
      $.fn.modal = jest.fn();
      // adyen-web replaces the contents of the mount target
      mount = jest.fn((selector) => {
        document.querySelector(selector).innerHTML = '<div class="adyen-checkout__qr-loader"></div>';
      });
      window.AdyenWeb = {
        AdyenCheckout: jest.fn(async () => ({
          createFromAction: jest.fn(() => ({ mount })),
        })),
      };
    });

    afterEach(() => {
      $.fn.spinner = originalSpinner;
      $.fn.modal = originalModal;
    });

    it('keeps the cancel button visible after mounting a QR code action', async () => {
      await actionHandler({ type: constants.ACTIONTYPE.QRCODE });
      const cancelButton = document.getElementById('cancelQrMethodsButton');
      expect(mount).toHaveBeenCalledWith('#action-container');
      expect(cancelButton).not.toBeNull();
      expect(cancelButton.classList.contains('invisible')).toBe(false);
      expect($.fn.modal).toHaveBeenCalledWith({ backdrop: 'static', keyboard: false });
    });

    it('keeps the cancel button hidden for non QR code actions', async () => {
      await actionHandler({ type: 'threeDS2' });
      const cancelButton = document.getElementById('cancelQrMethodsButton');
      expect(cancelButton).not.toBeNull();
      expect(cancelButton.classList.contains('invisible')).toBe(true);
    });
  });

  describe('action error recovery', () => {
    const originalSpinner = $.fn.spinner;
    let originalModal;
    let component;
    let createFromAction;
    let enableButtons;

    beforeEach(() => {
      document.body.innerHTML = `
        <div class="error-message" style="display:none"><span class="error-message-text"></span></div>
        <div id="action-modal"><div id="adyenModalDialog">
          <div id="action-container"></div>
          <div id="cancelQrMethodsButton" class="invisible"></div>
        </div></div>
      `;
      window.adyenPaymentErrorMessage = 'Payment could not be completed. Please try again.';
      $.fn.spinner = sfraSpinner;
      originalModal = $.fn.modal;
      $.fn.modal = jest.fn();
      component = {
        mount: jest.fn(() => $('#action-container').html('<iframe></iframe>')),
        unmount: jest.fn(),
      };
      createFromAction = jest.fn(() => component);
      $.ajax = jest.fn();
      window.AdyenWeb.AdyenCheckout.mockResolvedValue({ createFromAction });
      enableButtons = jest.fn();
      $('body').on('checkout:enableButton.recovery', enableButtons);
      jest.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
      $.fn.spinner = originalSpinner;
      $.fn.modal = originalModal;
      $('body').off('.recovery');
      delete window.adyenPaymentErrorMessage;
    });

    it('does not open the modal for fingerprint-only actions', async () => {
      const action = { type: 'threeDS2', subtype: 'fingerprint' };
      await actionHandler(action);

      expect(component.mount).toHaveBeenCalledWith('#action-container');
      expect(createFromAction).toHaveBeenCalledWith(action, {
        onActionHandled: expect.any(Function),
        onError: expect.any(Function),
      });
      createFromAction.mock.calls[0][1].onActionHandled({
        componentType: '3DS2Fingerprint',
      });
      expect($.fn.modal).not.toHaveBeenCalled();
    });

    it.each(['fingerprint', 'challenge'])(
      'opens the modal when the challenge loads after a %s action',
      async (subtype) => {
        await actionHandler({ type: 'threeDS2', subtype });
        expect($.fn.modal).not.toHaveBeenCalled();

        createFromAction.mock.calls[0][1].onActionHandled({
          componentType: '3DS2Challenge',
        });

        expect($.fn.modal).toHaveBeenCalledWith({
          backdrop: 'static',
          keyboard: false,
        });
        expect($('#adyenModalDialog > .veil')).toHaveLength(0);
      },
    );

    it('recovers from fingerprint NETWORK_ERROR without submitting details or retrying', async () => {
      await actionHandler({ type: 'threeDS2', subtype: 'fingerprint' });
      const error = {
        name: 'NETWORK_ERROR',
        options: { code: '903', cause: new Error('sensitive request') },
        message: 'sensitive payment token',
      };

      createFromAction.mock.calls[0][1].onError(error);
      createFromAction.mock.calls[0][1].onError(error);
      createFromAction.mock.calls[0][1].onActionHandled({
        componentType: '3DS2Challenge',
      });

      expect($('.veil')).toHaveLength(0);
      expect($.fn.modal).toHaveBeenCalledWith('hide');
      expect($.fn.modal).not.toHaveBeenCalledWith({
        backdrop: 'static',
        keyboard: false,
      });
      expect($('#action-container').children()).toHaveLength(0);
      expect(component.unmount).toHaveBeenCalledTimes(1);
      expect(enableButtons).toHaveBeenCalledWith(
        expect.anything(),
        '.next-step-button button',
      );
      expect($('.error-message').css('display')).not.toBe('none');
      expect($('.error-message-text').text()).toBe(window.adyenPaymentErrorMessage);
      expect(console.error).toHaveBeenCalledWith('Adyen checkout error', {
        name: 'NETWORK_ERROR',
        code: '903',
      });
      expect($.ajax).not.toHaveBeenCalled();
      expect(createFromAction).toHaveBeenCalledTimes(1);
    });

    it('does not show the payment error for errors outside an action', async () => {
      await setCheckoutConfiguration({
        email: 'test@example.com',
        paymentMethodsResponse: { AdyenPaymentMethods: {} },
      });

      expect(store.checkoutConfiguration.onError).toBeUndefined();
      expect($('.error-message').css('display')).toBe('none');
      expect(enableButtons).not.toHaveBeenCalled();
    });

    it('ignores a late error from a replaced action component', async () => {
      await actionHandler({ type: 'threeDS2', subtype: 'fingerprint' });
      const previousOnError = createFromAction.mock.calls[0][1].onError;
      createFromAction.mockReturnValueOnce({ mount: jest.fn(), unmount: jest.fn() });
      await actionHandler({ type: 'threeDS2', subtype: 'fingerprint' });

      previousOnError({ name: 'NETWORK_ERROR' });

      expect($('.error-message').css('display')).toBe('none');
      expect($.fn.modal).not.toHaveBeenCalledWith('hide');
    });

    it('does not log unsafe error names, codes, or payloads', async () => {
      await actionHandler({ type: 'threeDS2', subtype: 'fingerprint' });
      createFromAction.mock.calls[0][1].onError({
        name: 'NETWORK_ERROR\npayment-token',
        options: { code: { token: 'sensitive' } },
        message: 'sensitive',
      });

      expect(console.error).toHaveBeenCalledWith('Adyen checkout error', {
        name: undefined,
        code: undefined,
      });
    });

    it('closes a loaded challenge modal when the SDK reports an error', async () => {
      await actionHandler({ type: 'threeDS2', subtype: 'challenge' });
      createFromAction.mock.calls[0][1].onActionHandled({
        componentType: '3DS2Challenge',
      });

      createFromAction.mock.calls[0][1].onError({ name: 'NETWORK_ERROR' });

      expect($.fn.modal).toHaveBeenLastCalledWith('hide');
      expect($('#action-container').children()).toHaveLength(0);
      expect($('.veil')).toHaveLength(0);
      expect(component.unmount).toHaveBeenCalledTimes(1);
    });

    it('ignores a late challenge callback from a failed attempt after a manual retry', async () => {
      await actionHandler({ type: 'threeDS2', subtype: 'fingerprint' });
      const previousCallback = createFromAction.mock.calls[0][1].onActionHandled;
      createFromAction.mock.calls[0][1].onError({ name: 'NETWORK_ERROR' });
      const nextComponent = { mount: jest.fn(), unmount: jest.fn() };
      createFromAction.mockReturnValueOnce(nextComponent);
      await actionHandler({ type: 'threeDS2', subtype: 'fingerprint' });
      $.fn.modal.mockClear();

      previousCallback({ componentType: '3DS2Challenge' });

      expect($.fn.modal).not.toHaveBeenCalled();
      expect($('body > .veil')).toHaveLength(1);

      createFromAction.mock.calls[1][1].onActionHandled({
        componentType: '3DS2Challenge',
      });
      expect($.fn.modal).toHaveBeenCalledWith({
        backdrop: 'static',
        keyboard: false,
      });
      expect($('#adyenModalDialog > .veil')).toHaveLength(0);
    });

    it.each(['initialization', 'mount'])('recovers from action %s failure', async (stage) => {
      const error = new Error('Action failed');
      if (stage === 'initialization') {
        window.AdyenWeb.AdyenCheckout.mockRejectedValueOnce(error);
      } else {
        component.mount.mockImplementationOnce(() => { throw error; });
      }

      await expect(actionHandler({ type: 'threeDS2', subtype: 'fingerprint' }))
        .rejects.toThrow('Action failed');

      expect($('.veil')).toHaveLength(0);
      expect($.fn.modal).toHaveBeenCalledWith('hide');
      expect($('.error-message-text').text()).toBe(window.adyenPaymentErrorMessage);
    });

    it('recovers when additional-details submission rejects', async () => {
      await actionHandler({ type: 'threeDS2', subtype: 'challenge' });
      $.ajax.mockRejectedValueOnce(new Error('Details failed'));

      await store.checkoutConfiguration.onAdditionalDetails({ data: {} });

      expect($('.veil')).toHaveLength(0);
      expect($('#adyenModalDialog > .veil')).toHaveLength(0);
      expect($.fn.modal).toHaveBeenCalledWith('hide');
      expect($('.error-message-text').text()).toBe(window.adyenPaymentErrorMessage);
      expect($.ajax).toHaveBeenCalledTimes(1);
      expect(createFromAction).toHaveBeenCalledTimes(1);
    });

    it.each(['qrCode', 'voucher', 'await'])('preserves immediate modal opening for %s', async (type) => {
      await actionHandler({ type });

      expect($.fn.modal).toHaveBeenCalledWith({
        backdrop: 'static',
        keyboard: false,
      });
    });
  });

  describe('action spinner', () => {
    const originalSpinner = $.fn.spinner;
    const originalGlobalSpinner = $.spinner;
    let originalModal;
    let createFromAction;
    let mount;
    const veil = () => document.querySelectorAll('.veil');
    const pageVeil = () => document.querySelectorAll('body > .veil');
    const modalVeil = () => document.querySelectorAll('#adyenModalDialog > .veil');
    const adyenWebConfiguration = () =>
      window.AdyenWeb.AdyenCheckout.mock.calls.at(-1)[0];

    beforeEach(async () => {
      document.body.innerHTML = `
        <input id="adyen-token" value="csrf-token" />
        <div class="modal fade" id="action-modal" role="dialog">
          <div class="modal-dialog" id="adyenModalDialog">
            <div class="invisible" id="cancelQrMethodsButton"></div>
            <div id="action-container"></div>
          </div>
        </div>
      `;
      $.fn.spinner = sfraSpinner;
      $.spinner = () => ({ stop: () => $('.veil').remove() });
      jest.spyOn(console, 'error').mockImplementation(() => {});
      originalModal = $.fn.modal;
      $.fn.modal = jest.fn();
      mount = jest.fn();
      createFromAction = jest.fn(() => ({ mount }));
      window.AdyenWeb = {
        AdyenCheckout: jest.fn(async () => ({ createFromAction })),
      };
      window.paymentsDetailsURL = '/payments-details';
      window.history.replaceState({}, '', '/');
      await setCheckoutConfiguration({
        email: window.customerEmail,
        paymentMethodsResponse: { amount: { value: 150, currency: 'USD' } },
      });
    });

    afterEach(() => {
      $.fn.spinner = originalSpinner;
      $.spinner = originalGlobalSpinner;
      $.fn.modal = originalModal;
    });

    it('waits for the challenge to load before showing its modal', async () => {
      await actionHandler({ type: 'threeDS2', subtype: 'challenge' });

      expect(pageVeil()).toHaveLength(1);
      expect(modalVeil()).toHaveLength(0);
      expect($.fn.modal).not.toHaveBeenCalled();

      adyenWebConfiguration().onActionHandled({
        componentType: '3DS2Challenge',
        actionDescription: '3DS2 challenge iframe loaded',
      });

      expect(veil()).toHaveLength(0);
      expect($.fn.modal).toHaveBeenCalledWith({ backdrop: 'static', keyboard: false });
    });

    it.each([
      ['3DS2Fingerprint', '3DS2 fingerprint iframe loaded'],
      ['scheme', 'performing-redirect'],
    ])(
      'keeps the spinner while %s has nothing to show (%s)',
      async (componentType, actionDescription) => {
        await actionHandler({ type: 'threeDS2' });

        adyenWebConfiguration().onActionHandled({ componentType, actionDescription });

        expect(veil()).toHaveLength(1);
      },
    );

    it('removes the spinner if the action cannot be created', async () => {
      window.AdyenWeb.AdyenCheckout.mockRejectedValueOnce(new Error('init failed'));

      await expect(actionHandler({ type: 'threeDS2' })).rejects.toThrow('init failed');

      expect(veil()).toHaveLength(0);
      expect($.fn.modal).toHaveBeenCalledWith('hide');
    });

    it('shows the spinner in the modal for actions rendered in the modal', async () => {
      await actionHandler({ type: constants.ACTIONTYPE.QRCODE });

      expect(modalVeil()).toHaveLength(1);
      expect(pageVeil()).toHaveLength(0);
      expect($.fn.modal).toHaveBeenCalledWith({ backdrop: 'static', keyboard: false });
    });

    it('shows a page spinner without the modal while redirecting', async () => {
      await actionHandler({ type: 'redirect', url: 'https://example.com' });
      adyenWebConfiguration().onActionHandled({
        componentType: 'redirect',
        actionDescription: 'performing-redirect',
      });

      expect(mount).toHaveBeenCalledWith('#action-container');
      expect(pageVeil()).toHaveLength(1);
      expect(modalVeil()).toHaveLength(0);
      expect($.fn.modal).not.toHaveBeenCalled();
    });

    it('shows a page spinner through a frictionless flow until the redirect', async () => {
      await actionHandler({ type: 'threeDS2', subtype: 'fingerprint' });
      adyenWebConfiguration().onActionHandled({
        componentType: '3DS2Fingerprint',
        actionDescription: '3DS2 fingerprint iframe loaded',
      });
      $.ajax = jest.fn().mockResolvedValueOnce({
        isFinal: true,
        redirectUrl: '#frictionless',
      });

      expect(pageVeil()).toHaveLength(1);

      await store.checkoutConfiguration.onAdditionalDetails({ data: {} });

      expect(window.location.hash).toBe('#frictionless');
      expect(pageVeil()).toHaveLength(1);
      expect(modalVeil()).toHaveLength(0);
      expect($.fn.modal).not.toHaveBeenCalled();
    });

    it('keeps the spinner after the challenge until the shopper is redirected', async () => {
      $('#action-modal').addClass('show');
      $.ajax = jest.fn().mockResolvedValueOnce({
        isFinal: true,
        redirectUrl: '#redirected',
      });

      await store.checkoutConfiguration.onAdditionalDetails({ data: {} });

      expect(window.location.hash).toBe('#redirected');
      expect(modalVeil()).toHaveLength(1);
      expect(pageVeil()).toHaveLength(0);
    });

    it.each([
      ['the challenge loads', () => adyenWebConfiguration().onActionHandled({
        componentType: '3DS2Challenge',
        actionDescription: '3DS2 challenge iframe loaded',
      })],
      ['the action fails', () => createFromAction.mock.calls[0][1].onError({ name: 'NETWORK_ERROR' })],
    ])('removes the page spinner when %s with a spinner that only clears its own veil', async (_, settle) => {
      $.fn.spinner = function scopedSpinner() {
        const $element = this;
        return {
          start: () => $element.append('<div class="veil"></div>'),
          stop: () => $element.children('.veil').remove(),
        };
      };
      await actionHandler({ type: 'threeDS2', subtype: 'fingerprint' });
      expect(pageVeil()).toHaveLength(1);

      settle();

      expect(veil()).toHaveLength(0);
    });

    it('shows one spinner from fingerprint through to the loaded challenge', async () => {
      await actionHandler({ type: 'threeDS2', subtype: 'fingerprint' });
      adyenWebConfiguration().onActionHandled({
        componentType: '3DS2Fingerprint',
        actionDescription: '3DS2 fingerprint iframe loaded',
      });
      $.ajax = jest.fn().mockResolvedValueOnce({
        isFinal: false,
        action: { type: 'threeDS2', subtype: 'challenge' },
      });

      await store.checkoutConfiguration.onAdditionalDetails({ data: {} });

      expect(createFromAction).toHaveBeenCalledTimes(2);
      expect(veil()).toHaveLength(1);

      adyenWebConfiguration().onActionHandled({
        componentType: '3DS2Challenge',
        actionDescription: '3DS2 challenge iframe loaded',
      });

      expect(veil()).toHaveLength(0);
    });
  });

describe('BNPL disclaimer', () => {
  const klarnaDisclaimer = {
    message: 'Borrowing money costs money. See %{link}',
    linkText: 'more information',
    link: 'https://www.example.com/bnpl-terms',
  };
  const rivertyDisclaimer = { message: 'Riverty message' };
  const paymentMethodsResponse = (extra = {}) => ({
    amount: { value: 150, currency: 'EUR' },
    AdyenPaymentMethods: {
      paymentMethods: [
        { type: 'klarna_account' },
        { type: 'riverty' },
        { type: 'scheme' },
        { type: 'paypal' },
      ],
    },
    ...extra,
  });

  it('attaches each disclaimer to its own payment method', async () => {
    await setCheckoutConfiguration({
      email: window.customerEmail,
      paymentMethodsResponse: paymentMethodsResponse({
        disclaimerMessages: {
          klarna_account: klarnaDisclaimer,
          riverty: rivertyDisclaimer,
        },
      }),
    });
    const config = store.paymentMethodsConfiguration;
    expect(config.klarna_account.disclaimerMessage).toEqual(klarnaDisclaimer);
    expect(config.riverty).toEqual({ disclaimerMessage: rivertyDisclaimer });
    expect(config.scheme.disclaimerMessage).toBeUndefined();
    expect(config.paypal.disclaimerMessage).toBeUndefined();
  });

  it('leaves configurations unchanged without disclaimers', async () => {
    await setCheckoutConfiguration({
      email: window.customerEmail,
      paymentMethodsResponse: paymentMethodsResponse(),
    });
    const config = store.paymentMethodsConfiguration;
    expect(config.klarna_account.disclaimerMessage).toBeUndefined();
    expect(config.riverty).toBeUndefined();
  });
});
});
