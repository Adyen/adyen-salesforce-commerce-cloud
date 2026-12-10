const store = require('../../../../../config/store');
const constants = require('../../../../../config/constants');
const { httpClient } = require('../commons/httpClient');
const getPaymentMethodsConfiguration = require('./paymentMethodsConfiguration');

async function handleOnChange(state) {
  const { type } = state.data.paymentMethod;
  store.isValid = state.isValid;
  if (!store.componentsObj[type]) {
    store.componentsObj[type] = {};
  }
  store.componentsObj[type].isValid = store.isValid;
  store.componentsObj[type].stateData = state.data;
}

const MODAL_DIALOG = '#adyenModalDialog';

function hasModalSpinner() {
  return $(`${MODAL_DIALOG} > .veil`).length > 0;
}

function startModalSpinner() {
  if (!hasModalSpinner()) {
    $(MODAL_DIALOG).spinner().start();
  }
}

function stopModalSpinner() {
  if (hasModalSpinner()) {
    $(MODAL_DIALOG).spinner().stop();
  }
}

// A 3DS2 fingerprint renders nothing and a redirect leaves the page, so the
// spinner stays until the next step shows something to the shopper.
function handleOnActionHandled({ componentType, actionDescription } = {}) {
  if (
    componentType !== '3DS2Fingerprint' &&
    actionDescription !== 'performing-redirect'
  ) {
    stopModalSpinner();
  }
}

const actionHandler = async (action) => {
  startModalSpinner();
  try {
    const checkout = await window.AdyenWeb.AdyenCheckout(
      store.checkoutConfiguration,
    );
    checkout.createFromAction(action).mount('#action-container');
  } catch (error) {
    stopModalSpinner();
    throw error;
  }
  $('#action-modal').modal({ backdrop: 'static', keyboard: false });
  if (action.type === constants.ACTIONTYPE.QRCODE) {
    document
      .getElementById('cancelQrMethodsButton')
      .classList.remove('invisible');
  }
};

async function handleOnAdditionalDetails(state) {
  startModalSpinner();
  const requestData = JSON.stringify({
    data: state.data,
    orderToken: window.orderToken,
  });
  const data = await httpClient({
    method: 'POST',
    url: window.paymentsDetailsURL,
    data: {
      csrf_token: $('#adyen-token').val(),
      data: requestData,
    },
  });
  if (!data.isFinal && typeof data.action === 'object') {
    await actionHandler(data.action);
  } else {
    // The spinner stays on until the browser leaves the page.
    window.location.href = data.redirectUrl;
  }
}

async function setCheckoutConfiguration({
  email,
  paymentMethodsResponse,
  amount,
}) {
  const { countryCode, AdyenPaymentMethods, imagePath, adyenTranslations } =
    paymentMethodsResponse;
  const paymentMethodsConfiguration = getPaymentMethodsConfiguration(
    email,
    amount || paymentMethodsResponse.amount,
    paymentMethodsResponse.AdyenPaymentMethods,
    actionHandler,
  );
  const { disclaimerMessages } = paymentMethodsResponse;
  if (disclaimerMessages) {
    Object.entries(disclaimerMessages).forEach(([type, disclaimerMessage]) => {
      paymentMethodsConfiguration[type] = {
        ...paymentMethodsConfiguration[type],
        disclaimerMessage,
      };
    });
  }
  store.checkoutConfiguration = {
    ...store.checkoutConfiguration,
    showPayButton: false,
    onChange: handleOnChange,
    onAdditionalDetails: handleOnAdditionalDetails,
    onActionHandled: handleOnActionHandled,
    clientKey: window.adyenClientKey,
    translations: adyenTranslations,
    amount: amount || paymentMethodsResponse.amount,
    countryCode,
    paymentMethodsResponse: {
      ...AdyenPaymentMethods,
      imagePath,
    },
  };
  store.paymentMethodsConfiguration = paymentMethodsConfiguration;
  store.checkout = await window.AdyenWeb.AdyenCheckout(
    store.checkoutConfiguration,
  );
}

// A Card remount in these Click to Pay states either starts identity
// validation again (a second OTP) or clears the OTP the shopper is typing.
const CLICK_TO_PAY_BUSY_STATES = new Set([
  'Idle',
  'Loading',
  'ShopperIdentified',
  'OneTimePassword',
]);

function getInstallmentOptions(cardConfig) {
  return cardConfig?.installmentOptions || {};
}

function canRemountCard(cardNode) {
  return (
    typeof cardNode?.update === 'function' &&
    !CLICK_TO_PAY_BUSY_STATES.has(cardNode.clickToPayService?.state)
  );
}

/**
 * Installment options are filtered by amount when the card config is built, so
 * they only change when the new amount crosses a configured minimum. Updating
 * them needs a Card remount, which is skipped while Click to Pay is busy with
 * the shopper; the next full render picks up the new options then.
 */
function updateCardInstallments(previousConfig, nextConfig) {
  const nextOptions = getInstallmentOptions(nextConfig);
  const isChanged =
    JSON.stringify(getInstallmentOptions(previousConfig)) !==
    JSON.stringify(nextOptions);
  const cardNode = store.componentsObj?.scheme?.node;
  if (isChanged && canRemountCard(cardNode)) {
    cardNode.update({
      installmentOptions: nextOptions,
      showInstallmentAmounts: !!nextConfig?.showInstallmentAmounts,
    });
  }
}

async function updateCheckoutAmount(amount, email) {
  try {
    store.checkoutConfiguration = { ...store.checkoutConfiguration, amount };
    // Without shouldReinitializeCheckout: false, Adyen Web remounts every
    // component. Remounting the Card while Click to Pay is identifying the
    // shopper starts identity validation again and sends a second OTP.
    await store.checkout.update(
      { amount },
      { shouldReinitializeCheckout: false },
    );
    const previousCardConfig = store.paymentMethodsConfiguration?.scheme;
    store.paymentMethodsConfiguration = getPaymentMethodsConfiguration(
      email,
      amount,
      store.checkoutConfiguration.paymentMethodsResponse,
      actionHandler,
    );
    updateCardInstallments(
      previousCardConfig,
      store.paymentMethodsConfiguration.scheme,
    );
    return true;
  } catch (error) {
    // Handled by falling back to a full render with the new amount.
    $('body').trigger('checkout:renderPaymentMethod', { email, amount });
    return false;
  }
}

module.exports = {
  setCheckoutConfiguration,
  updateCheckoutAmount,
  actionHandler,
};
