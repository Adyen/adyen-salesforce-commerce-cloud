class GooglePayConfig {
  constructor(helpers, actionHandler) {
    this.environment = window.Configuration?.environment || null;
    this.merchantAccount = window.merchantAccount || null;
    this.merchantId = window.googleMerchantID || null;
    this.showPayButton = true;
    this.buttonColor = 'white';
    this.helpers = helpers;
    this.actionHandler = actionHandler;
    this.document = document;
  }

  handleResponse = async (response, component) => {
    if (response.fullResponse?.action) {
      // Modal actions inherit the checkout's additional-details handler.
      window.orderToken = response.orderToken;
      // The checkout modal lives in the billing summary, which SFRA hides
      // during the payment stage where Google Pay submits.
      $('#action-modal').appendTo('body');
      await this.actionHandler(response.fullResponse.action);
    } else if (response.skipSummaryPage) {
      this.document.querySelector('#result').value = JSON.stringify(response);
      this.document.querySelector('#showConfirmationForm').submit();
    } else if (response.paymentError || response.error) {
      component.handleError();
    }
  };

  onSubmit = async (state, component, actions) => {
    try {
      document.querySelector('#adyenStateData').value = JSON.stringify(
        state.data,
      );
      const response = await this.helpers.paymentFromComponent(
        state.data,
        component,
        { handleComponentChanges: false },
      );
      await this.handleResponse(response, component);
      actions.resolve({
        resultCode: response.resultCode,
      });
    } catch (error) {
      actions.reject();
    }
  };

  getConfiguration = () => ({
    gatewayMerchantId: this.merchantAccount,
    merchantId: this.merchantId,
  });

  getConfig() {
    return {
      environment: this.environment,
      onSubmit: this.onSubmit,
      configuration: this.getConfiguration(),
      showPayButton: this.showPayButton,
      buttonColor: this.buttonColor,
    };
  }
}

module.exports = GooglePayConfig;
