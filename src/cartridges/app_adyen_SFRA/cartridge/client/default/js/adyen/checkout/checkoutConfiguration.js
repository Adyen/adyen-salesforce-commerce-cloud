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
let actionComponent;

function hasActionSpinner() {
  return $(`${MODAL_DIALOG} > .veil, body > .veil`).length > 0;
}

// These actions show nothing in the modal up front: a redirect leaves the page,
// and a 3DS2 action opens the modal only once a challenge loads, so the spinner
// covers the page instead.
const PAGE_SPINNER_ACTIONS = new Set(['threeDS2', 'redirect']);

function getSpinnerTarget(action) {
  const isModalOpen = $('#action-modal').hasClass('show');
  return isModalOpen || (action && !PAGE_SPINNER_ACTIONS.has(action.type))
    ? MODAL_DIALOG
    : 'body';
}

function startActionSpinner(action) {
  if (!hasActionSpinner()) {
    $(getSpinnerTarget(action)).spinner().start();
  }
}

// Stopping on both targets keeps this working with spinner overrides that only
// remove the veil inside their own element, unlike SFRA's global removal.
function removeActionSpinner() {
  $(`${MODAL_DIALOG}, body`).spinner().stop();
}

function stopActionSpinner() {
  if (hasActionSpinner()) {
    removeActionSpinner();
  }
}

function sanitizeErrorIdentifier(value) {
  const identifier = typeof value === 'number' ? String(value) : value;
  return typeof identifier === 'string' &&
    /^[a-zA-Z0-9_-]{1,64}$/.test(identifier)
    ? identifier
    : undefined;
}

function handleOnError(error = {}) {
  removeActionSpinner();
  actionComponent?.unmount?.();
  actionComponent = null;
  $('#action-modal').modal('hide');
  $('#action-container').empty();
  $('#cancelQrMethodsButton').addClass('invisible');
  $('body').trigger('checkout:enableButton', '.next-step-button button');
  $('.error-message-text').text(window.adyenPaymentErrorMessage);
  $('.error-message').show();
  // eslint-disable-next-line no-console
  console.error('Adyen checkout error', {
    name: sanitizeErrorIdentifier(error?.name),
    code: sanitizeErrorIdentifier(error?.options?.code),
  });
}

// A 3DS2 fingerprint renders nothing and a redirect leaves the page, so the
// spinner stays until the next step shows something to the shopper.
function handleOnActionHandled({ componentType, actionDescription } = {}) {
  if (componentType === '3DS2Challenge' && actionComponent) {
    $('#action-modal').modal({ backdrop: 'static', keyboard: false });
  }
  if (
    componentType !== '3DS2Fingerprint' &&
    actionDescription !== 'performing-redirect'
  ) {
    stopActionSpinner();
  }
}

const actionHandler = async (action) => {
  startActionSpinner(action);
  try {
    const checkout = await window.AdyenWeb.AdyenCheckout(
      store.checkoutConfiguration,
    );
    // onError is scoped to the action: a checkout-level onError also fires for
    // payment method components before the shopper has submitted anything.
    const component = checkout.createFromAction(action, {
      onActionHandled: (details) => {
        if (actionComponent === component) {
          handleOnActionHandled(details);
        }
      },
      onError: (error) => {
        if (actionComponent === component) {
          handleOnError(error);
        }
      },
    });
    actionComponent = component;
    component.mount('#action-container');
  } catch (error) {
    handleOnError(error);
    throw error;
  }
  if (!PAGE_SPINNER_ACTIONS.has(action.type)) {
    $('#action-modal').modal({ backdrop: 'static', keyboard: false });
  }
  if (action.type === constants.ACTIONTYPE.QRCODE) {
    document
      .getElementById('cancelQrMethodsButton')
      .classList.remove('invisible');
  }
};

async function handleOnAdditionalDetails(state) {
  startActionSpinner();
  let keepSpinner = false;
  try {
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
      window.location.href = data.redirectUrl;
    }
    // The next action owns its spinner, or the browser is leaving the page.
    keepSpinner = true;
  } catch (error) {
    handleOnError(error);
  } finally {
    if (!keepSpinner) {
      stopActionSpinner();
    }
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
